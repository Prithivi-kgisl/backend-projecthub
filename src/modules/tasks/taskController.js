import mongoose from 'mongoose';
import { Task } from '../../models/Task.js';
import { Subtask } from '../../models/Subtask.js';
import { TaskComment } from '../../models/TaskComment.js';
import { Project } from '../../models/Project.js';
import { ProjectMember } from '../../models/ProjectMember.js';
import { Activity } from '../../models/Activity.js';
import { emitToProject, emitToUser } from '../../sockets/socket.js';
import { TASK_STATUS, TASK_PRIORITY } from '../../config/constants.js';
import logger from '../../utils/logger.js';
import { safeTrim, isNonEmptyString } from '../../utils/validation.js';
import {
  assertProjectWriteAccess,
  isUserProjectMember,
  isAdminOrPMRole,
} from '../../utils/permissions.js';
import {
  validateSubprojectForProject,
  findProjectIdsByClassification,
} from '../../utils/classificationHelpers.js';

const TASK_STATUS_VALUES = Object.values(TASK_STATUS);

// Serialize Kanban reorder/move per organization to eliminate concurrent read-compute-write races
const orgReorderQueues = new Map();
function withOrgReorderLock(orgId, work) {
  const key = String(orgId || 'global');
  const prev = orgReorderQueues.get(key) || Promise.resolve();
  const next = prev.then(work, work);
  const cleanup = next.finally(() => {
    if (orgReorderQueues.get(key) === cleanup) {
      orgReorderQueues.delete(key);
    }
  });
  orgReorderQueues.set(key, cleanup);
  return next;
}

async function computeMemberProjectSet(user, tasks) {
  if (!user || isAdminOrPMRole(user) || tasks.length === 0) return null;
  const pIds = [...new Set(tasks.map((t) => String(t.projectId?._id || t.projectId)).filter(Boolean))];
  if (pIds.length === 0) return new Set();
  const [projs, memberships] = await Promise.all([
    Project.find({ _id: { $in: pIds } }).select('projectManagerId members').lean(),
    ProjectMember.find({ projectId: { $in: pIds }, userId: user._id }).select('projectId').lean(),
  ]);
  const set = new Set(memberships.map((m) => String(m.projectId)));
  projs.forEach((p) => {
    if (
      String(p.projectManagerId) === String(user._id) ||
      (Array.isArray(p.members) && p.members.some((m) => String(m) === String(user._id)))
    ) {
      set.add(String(p._id));
    }
  });
  return set;
}

async function enrichTasksWithDetails(tasks, user) {
  if (!tasks || tasks.length === 0) return [];
  const taskIds = tasks.map((t) => t._id);
  const [allSubtasks, memberSet] = await Promise.all([
    Subtask.find({ taskId: { $in: taskIds } })
      .populate('assigneeId', 'name email designation employeeId')
      .sort({ createdAt: 1 }),
    computeMemberProjectSet(user, tasks),
  ]);

  const subtasksByTaskId = {};
  allSubtasks.forEach((s) => {
    const tid = s.taskId.toString();
    if (!subtasksByTaskId[tid]) subtasksByTaskId[tid] = [];
    subtasksByTaskId[tid].push(s);
  });

  const isPrivileged = isAdminOrPMRole(user);
  return tasks.map((t) => {
    const plain = typeof t.toObject === 'function' ? t.toObject() : t;
    const subs = subtasksByTaskId[plain._id.toString()] || [];
    const completedSubtasks = subs.filter(
      (s) => s.isCompleted || s.status === TASK_STATUS.COMPLETED
    ).length;

    const deps = plain.dependencies || [];
    const blockers = deps.filter(
      (d) => d && d.status !== TASK_STATUS.COMPLETED && d.status !== TASK_STATUS.CLOSED
    );
    const isBlocked = blockers.length > 0;
    const pid = String(plain.projectId?._id || plain.projectId || '');
    const canEdit = isPrivileged || Boolean(memberSet?.has(pid));

    return {
      ...plain,
      subtasks: subs,
      subtaskStats: { total: subs.length, completed: completedSubtasks },
      isBlocked,
      blockers,
      permissions: { canEdit, canDelete: canEdit },
    };
  });
}

// Status advancement progression rank
export const STATUS_PROGRESSION = {
  [TASK_STATUS.OPEN]: 0,
  [TASK_STATUS.ON_HOLD]: 0,
  [TASK_STATUS.IN_PROGRESS]: 1,
  [TASK_STATUS.IN_REVIEW]: 2,
  [TASK_STATUS.COMPLETED]: 3,
  [TASK_STATUS.CLOSED]: 4,
};

// Check if moving to targetStatus is blocked by incomplete prerequisite tasks
export const checkTaskBlocking = async (task, targetStatus) => {
  if (!task.dependencies || task.dependencies.length === 0) return null;

  const currentLevel = STATUS_PROGRESSION[task.status] ?? 0;
  const targetLevel = STATUS_PROGRESSION[targetStatus] ?? 0;

  // Moving forward in status
  const isAdvancing =
    targetLevel > currentLevel ||
    (task.status === TASK_STATUS.OPEN && targetStatus !== TASK_STATUS.OPEN && targetStatus !== TASK_STATUS.ON_HOLD);

  if (!isAdvancing) return null;

  const prereqs = await Task.find({
    _id: { $in: task.dependencies },
  }).select('taskId title status');

  const blockers = prereqs.filter(
    (p) => p.status !== TASK_STATUS.COMPLETED && p.status !== TASK_STATUS.CLOSED
  );

  if (blockers.length > 0) {
    const blockerList = blockers.map((b) => `${b.taskId}: "${b.title}" (${b.status})`).join(', ');
    return `Cannot advance task status to "${targetStatus}". Blocked by incomplete prerequisite task(s): ${blockerList}`;
  }

  return null;
};

// Graph cycle detection to prevent circular dependencies (A->B->A or longer chains)
export const wouldCreateCycle = async (taskId, candidatePrereqIds) => {
  const targetIdStr = taskId.toString();
  const visited = new Set();
  const queue = candidatePrereqIds.map((id) => id.toString());

  while (queue.length > 0) {
    const currentId = queue.shift();
    if (currentId === targetIdStr) {
      return true; // Cycle detected: candidate prereq depends on taskId
    }
    if (!visited.has(currentId)) {
      visited.add(currentId);
      const node = await Task.findById(currentId).select('dependencies');
      if (node && Array.isArray(node.dependencies)) {
        for (const depId of node.dependencies) {
          queue.push(depId.toString());
        }
      }
    }
  }

  return false;
};

export const getTasks = async (req, res, next) => {
  try {
    const {
      projectId,
      subprojectId,
      practiceGroupCode,
      functionCode,
      programCode,
      assigneeId,
      status,
      priority,
      milestoneId,
      search,
      overdue,
      myTasks,
      hasDependencies,
      page = 1,
      limit = 50,
    } = req.query;

    const query = { organizationId: req.organizationId };

    if (subprojectId) query.subprojectId = subprojectId;

    const classProjIds = await findProjectIdsByClassification({
      organizationId: req.organizationId,
      practiceGroupCode,
      functionCode,
      programCode,
    });
    if (projectId && classProjIds !== null) {
      const allowed = new Set(classProjIds.map(String));
      query.projectId = allowed.has(String(projectId)) ? projectId : { $in: [] };
    } else if (projectId) {
      query.projectId = projectId;
    } else if (classProjIds !== null) {
      query.projectId = { $in: classProjIds };
    }

    if (assigneeId) query.assigneeId = assigneeId;
    if (status) query.status = status;
    if (priority) query.priority = priority;
    if (milestoneId) query.milestoneId = milestoneId;

    if (myTasks === 'true') {
      query.assigneeId = req.user._id;
    }

    if (hasDependencies === 'true') {
      query['dependencies.0'] = { $exists: true };
    }

    if (overdue === 'true') {
      query.status = { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] };
      query.dueDate = { $lt: new Date() };
    }

    if (isNonEmptyString(search)) {
      const cleanSearch = safeTrim(search);
      // Find subtasks & classified projects matching search
      const [matchingSubtasks, matchingProjects] = await Promise.all([
        Subtask.find({
          organizationId: req.organizationId,
          title: { $regex: cleanSearch, $options: 'i' },
        }).select('taskId'),
        Project.find({
          organizationId: req.organizationId,
          $or: [
            { key: { $regex: cleanSearch, $options: 'i' } },
            { name: { $regex: cleanSearch, $options: 'i' } },
            { 'practiceGroup.code': { $regex: cleanSearch, $options: 'i' } },
            { 'function.code': { $regex: cleanSearch, $options: 'i' } },
            { 'program.code': { $regex: cleanSearch, $options: 'i' } },
          ],
        }).distinct('_id'),
      ]);
      const subtaskParentIds = matchingSubtasks.map((s) => s.taskId);

      query.$or = [
        { title: { $regex: cleanSearch, $options: 'i' } },
        { taskId: { $regex: cleanSearch, $options: 'i' } },
        { description: { $regex: cleanSearch, $options: 'i' } },
        { _id: { $in: subtaskParentIds } },
        ...(matchingProjects.length > 0 ? [{ projectId: { $in: matchingProjects } }] : []),
      ];
    }

    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (safePage - 1) * safeLimit;

    const [tasks, total] = await Promise.all([
      Task.find(query)
        .populate('projectId', 'name key practiceGroup function program')
        .populate('subprojectId', 'code name status')
        .populate('assigneeId', 'name email designation employeeId')
        .populate('collaborators', 'name email')
        .populate('milestoneId', 'name')
        .populate('dependencies', 'taskId title status priority dueDate assigneeId')
        .sort({ order: 1, dueDate: 1, _id: 1 })
        .skip(skip)
        .limit(safeLimit),
      Task.countDocuments(query),
    ]);

    const tasksWithDetails = await enrichTasksWithDetails(tasks, req.user);

    res.json({
      success: true,
      data: tasksWithDetails,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.ceil(total / safeLimit) || 1,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getTaskById = async (req, res, next) => {
  try {
    const task = await Task.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('projectId', 'name key practiceGroup function program')
      .populate('subprojectId', 'code name status')
      .populate('assigneeId', 'name email designation employeeId')
      .populate('collaborators', 'name email designation employeeId')
      .populate('milestoneId', 'name dueDate status')
      .populate('dependencies', 'taskId title status priority dueDate assigneeId');

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const subtasks = await Subtask.find({ taskId: task._id })
      .populate('assigneeId', 'name email designation employeeId')
      .sort({ createdAt: 1 });

    const deps = task.dependencies || [];
    const blockers = deps.filter(
      (d) => d && d.status !== TASK_STATUS.COMPLETED && d.status !== TASK_STATUS.CLOSED
    );
    const isBlocked = blockers.length > 0;

    const canEdit =
      isAdminOrPMRole(req.user) ||
      Boolean((await computeMemberProjectSet(req.user, [task]))?.has(String(task.projectId?._id || task.projectId)));

    res.json({
      success: true,
      data: {
        ...task.toObject(),
        subtasks,
        isBlocked,
        blockers,
        permissions: { canEdit, canDelete: canEdit },
      },
    });
  } catch (err) {
    next(err);
  }
};

export const createTask = async (req, res, next) => {
  try {
    const {
      title,
      description,
      projectId,
      subprojectId,
      milestoneId,
      assigneeId,
      collaborators,
      priority = TASK_PRIORITY.MEDIUM,
      status = TASK_STATUS.OPEN,
      startDate,
      dueDate,
      estimatedHours = 0,
      dependencies = [],
    } = req.body;

    const access = await assertProjectWriteAccess(req.user, projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message, field: 'projectId' });
    }
    const project = access.project;

    if (!isNonEmptyString(title)) {
      return res.status(400).json({ success: false, message: 'Task title is required.', field: 'title' });
    }

    if (subprojectId) {
      const subCheck = await validateSubprojectForProject({
        organizationId: req.organizationId,
        projectId,
        subprojectId,
      });
      if (subCheck.error) {
        return res.status(subCheck.status).json({ success: false, message: subCheck.error, field: 'subprojectId' });
      }
    }

    if (assigneeId) {
      const assigneeOk = await isUserProjectMember(assigneeId, project);
      if (!assigneeOk) {
        return res.status(400).json({
          success: false,
          message: 'Assignee must be a member of this project.',
          field: 'assigneeId',
        });
      }
    }

    const taskCount = await Task.countDocuments({ projectId });
    const taskId = `${project.key}-T${taskCount + 101}`;

    const validDependencies = Array.isArray(dependencies) ? dependencies.filter(Boolean) : [];

    const task = await Task.create({
      organizationId: req.organizationId,
      taskId,
      title: safeTrim(title),
      description,
      projectId,
      subprojectId: subprojectId || null,
      milestoneId: milestoneId || undefined,
      assigneeId: assigneeId || undefined,
      collaborators: collaborators || [],
      priority,
      status,
      startDate: startDate || new Date(),
      dueDate: dueDate || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      estimatedHours,
      order: taskCount,
      dependencies: validDependencies,
    });

    // Real-time broadcast
    emitToProject(projectId, 'task_created', task);
    if (assigneeId) {
      emitToUser(assigneeId, 'task_assigned', task);
    }

    await Activity.create({
      organizationId: req.organizationId,
      projectId,
      userId: req.user._id,
      action: 'created_task',
      entityType: 'Task',
      entityId: task._id,
      details: `Created task "${task.title}" (${task.taskId})`,
    });

    const populated = await Task.findById(task._id)
      .populate('projectId', 'name key practiceGroup function program')
      .populate('subprojectId', 'code name status')
      .populate('assigneeId', 'name email designation employeeId')
      .populate('dependencies', 'taskId title status priority dueDate assigneeId');

    res.status(201).json({
      success: true,
      message: 'Task created successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const quickCreateTask = async (req, res, next) => {
  try {
    const { title, description, projectId } = req.body;

    let targetProject = null;
    if (projectId) {
      targetProject = await Project.findById(projectId);
    } else {
      targetProject = await Project.findOne({
        organizationId: req.organizationId,
        status: { $ne: 'Archived' },
      });
    }

    if (!targetProject) {
      return res.status(400).json({
        success: false,
        message: 'No active project available. Please create a project first.',
      });
    }

    const access = await assertProjectWriteAccess(req.user, targetProject._id, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message, field: 'projectId' });
    }

    if (!isNonEmptyString(title)) {
      return res.status(400).json({ success: false, message: 'Task title is required.', field: 'title' });
    }

    const count = await Task.countDocuments({ projectId: targetProject._id });
    const taskId = `${targetProject.key}-T${count + 101}`;

    const task = await Task.create({
      organizationId: req.organizationId,
      taskId,
      title: safeTrim(title),
      description: description || '',
      projectId: targetProject._id,
      assigneeId: req.user._id,
      dueDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
    });

    res.status(201).json({
      success: true,
      data: task,
    });
  } catch (err) {
    next(err);
  }
};

export const updateTask = async (req, res, next) => {
  try {
    const task = await Task.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, task.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    if (req.body.assigneeId) {
      const assigneeOk = await isUserProjectMember(req.body.assigneeId, access.project);
      if (!assigneeOk) {
        return res.status(400).json({
          success: false,
          message: 'Assignee must be a member of this project.',
          field: 'assigneeId',
        });
      }
    }

    // Check blocking rules if status is changing
    if (req.body.status && req.body.status !== task.status) {
      const blockError = await checkTaskBlocking(task, req.body.status);
      if (blockError) {
        return res.status(400).json({
          success: false,
          message: blockError,
          isBlocked: true,
        });
      }
    }

    // If updating dependencies, check for cycles
    if (req.body.dependencies !== undefined) {
      const newDeps = Array.isArray(req.body.dependencies) ? req.body.dependencies : [];
      if (newDeps.length > 0) {
        const isCycle = await wouldCreateCycle(task._id, newDeps);
        if (isCycle) {
          return res.status(400).json({
            success: false,
            message: 'Circular dependency detected. This mapping would create an infinite dependency loop.',
          });
        }
      }
      task.dependencies = newDeps;
    }

    if (req.body.subprojectId) {
      const subCheck = await validateSubprojectForProject({
        organizationId: req.organizationId,
        projectId: task.projectId,
        subprojectId: req.body.subprojectId,
      });
      if (subCheck.error) {
        return res.status(subCheck.status).json({ success: false, message: subCheck.error, field: 'subprojectId' });
      }
    }

    const fields = [
      'title',
      'description',
      'subprojectId',
      'milestoneId',
      'assigneeId',
      'collaborators',
      'priority',
      'status',
      'startDate',
      'dueDate',
      'estimatedHours',
      'progress',
      'order',
    ];

    const changedFields = [];
    fields.forEach((f) => {
      if (req.body[f] !== undefined) {
        const val =
          f === 'milestoneId' || f === 'assigneeId'
            ? (req.body[f] || undefined)
            : f === 'subprojectId'
            ? (req.body[f] || null)
            : req.body[f];
        if (String(task[f] ?? '') !== String(val ?? '')) {
          changedFields.push(f);
        }
        task[f] = val;
      }
    });

    if (task.status === TASK_STATUS.COMPLETED && task.progress < 100) {
      task.progress = 100;
    }

    await task.save();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateTask',
      entity: 'Task',
      outcome: 'ok',
      msg: `Updated task ${task._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    emitToProject(task.projectId, 'task_updated', task);

    const populated = await Task.findById(task._id)
      .populate('projectId', 'name key practiceGroup function program')
      .populate('subprojectId', 'code name status')
      .populate('assigneeId', 'name email designation employeeId')
      .populate('dependencies', 'taskId title status priority dueDate assigneeId');

    res.json({
      success: true,
      message: 'Task updated successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const updateTaskStatus = async (req, res, next) => {
  try {
    const { status, order } = req.body;
    const task = await Task.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, task.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    // Check dependency blocking rules
    if (status && status !== task.status) {
      const blockError = await checkTaskBlocking(task, status);
      if (blockError) {
        return res.status(400).json({
          success: false,
          message: blockError,
          isBlocked: true,
        });
      }
    }

    task.status = status;
    if (order !== undefined) task.order = order;
    if (status === TASK_STATUS.COMPLETED) {
      task.progress = 100;
    }

    await task.save();

    emitToProject(task.projectId, 'task_status_changed', {
      taskId: task._id,
      status: task.status,
    });

    res.json({
      success: true,
      message: 'Task status updated successfully',
      data: task,
    });
  } catch (err) {
    next(err);
  }
};

export const reorderTasks = async (req, res, next) => {
  try {
    const rawItems = req.body.items || req.body.updates;
    const { taskId, targetStatus, targetOrder, beforeId, afterId, position } = req.body;

    if ((!rawItems || (Array.isArray(rawItems) && rawItems.length === 0)) && !taskId) {
      return res.status(400).json({
        success: false,
        message: 'No reorder items or taskId provided.',
      });
    }

    // Legacy array mode (used by direct bulk callers & dependency tests)
    if (Array.isArray(rawItems) && rawItems.length > 0) {
      const ids = rawItems.map((i) => i.id || i._id || i.taskId).filter(Boolean);
      if (ids.length !== rawItems.length || ids.some((id) => !mongoose.Types.ObjectId.isValid(id))) {
        return res.status(400).json({ success: false, message: 'All reorder items must have valid task IDs.' });
      }
      for (const item of rawItems) {
        if (item.status !== undefined && !TASK_STATUS_VALUES.includes(item.status)) {
          return res.status(400).json({ success: false, message: `Invalid status "${item.status}".` });
        }
      }

      const outcome = await withOrgReorderLock(req.organizationId, async () => {
        const taskDocs = await Task.find({
          _id: { $in: ids },
          organizationId: req.organizationId,
        });
        if (taskDocs.length !== new Set(ids.map(String)).size) {
          return { status: 404, body: { success: false, message: 'One or more tasks were not found.' } };
        }

        const uniqueProjectIds = [...new Set(taskDocs.map((t) => String(t.projectId)).filter(Boolean))];
        for (const pid of uniqueProjectIds) {
          const access = await assertProjectWriteAccess(req.user, pid, req.organizationId);
          if (!access.allowed) {
            return { status: access.status, body: { success: false, message: access.message } };
          }
        }

        const docById = new Map(taskDocs.map((d) => [String(d._id), d]));
        for (const item of rawItems) {
          if (item.status) {
            const tId = String(item.id || item._id || item.taskId);
            const taskDoc = docById.get(tId);
            if (taskDoc && taskDoc.status !== item.status) {
              const blockError = await checkTaskBlocking(taskDoc, item.status);
              if (blockError) {
                return { status: 400, body: { success: false, message: blockError, isBlocked: true } };
              }
            }
          }
        }

        const bulkOps = rawItems.map((item) => {
          const update = {};
          if (item.order !== undefined) update.order = item.order;
          if (item.status) {
            update.status = item.status;
            if (item.status === TASK_STATUS.COMPLETED) update.progress = 100;
          }
          return {
            updateOne: {
              filter: { _id: item.id || item._id || item.taskId, organizationId: req.organizationId },
              update: { $set: update },
            },
          };
        });

        const result = await Task.bulkWrite(bulkOps);
        const refreshed = await Task.find({
          _id: { $in: ids },
          organizationId: req.organizationId,
        })
          .populate('projectId', 'name key practiceGroup function program')
          .populate('subprojectId', 'code name status')
          .populate('assigneeId', 'name email designation employeeId')
          .populate('collaborators', 'name email')
          .populate('milestoneId', 'name')
          .populate('dependencies', 'taskId title status priority dueDate assigneeId')
          .sort({ order: 1, dueDate: 1, _id: 1 });

        const enriched = await enrichTasksWithDetails(refreshed, req.user);
        return {
          status: 200,
          body: {
            success: true,
            message: 'Tasks reordered successfully',
            updatedCount: result.modifiedCount ?? rawItems.length,
            data: { updatedTasks: enriched },
          },
        };
      });

      return res.status(outcome.status).json(outcome.body);
    }

    // Atomic single-card move mode (computes exact column orders on server from full DB state)
    if (!mongoose.Types.ObjectId.isValid(taskId)) {
      return res.status(400).json({ success: false, message: 'Invalid taskId.' });
    }
    if (targetStatus !== undefined && !TASK_STATUS_VALUES.includes(targetStatus)) {
      return res.status(400).json({ success: false, message: `Invalid target status "${targetStatus}".` });
    }
    if (beforeId && !mongoose.Types.ObjectId.isValid(beforeId)) {
      return res.status(400).json({ success: false, message: 'Invalid beforeId.' });
    }
    if (afterId && !mongoose.Types.ObjectId.isValid(afterId)) {
      return res.status(400).json({ success: false, message: 'Invalid afterId.' });
    }

    const outcome = await withOrgReorderLock(req.organizationId, async () => {
      const movedTask = await Task.findOne({
        _id: taskId,
        organizationId: req.organizationId,
      });
      if (!movedTask) {
        return { status: 404, body: { success: false, message: 'Task not found.' } };
      }

      const access = await assertProjectWriteAccess(req.user, movedTask.projectId, req.organizationId);
      if (!access.allowed) {
        return { status: access.status, body: { success: false, message: access.message } };
      }

      const nextStatus = targetStatus || movedTask.status;
      const sourceStatus = movedTask.status;
      const isSameColumn = sourceStatus === nextStatus;

      if (!isSameColumn) {
        const blockError = await checkTaskBlocking(movedTask, nextStatus);
        if (blockError) {
          logger.warn({
            reqId: req.id,
            user: req.user._id,
            role: req.user.role,
            action: 'reorderTasks',
            entity: movedTask._id,
            outcome: 'blocked',
            msg: blockError,
          });
          return {
            status: 400,
            body: { success: false, message: blockError, isBlocked: true },
          };
        }
      }

      // Compute full authoritative ordering across both affected columns in this organization
      const affectedStatuses = isSameColumn ? [nextStatus] : [sourceStatus, nextStatus];
      const allColumnDocs = await Task.find({
        organizationId: req.organizationId,
        status: { $in: affectedStatuses },
      })
        .select('_id status order dueDate progress')
        .sort({ order: 1, dueDate: 1, _id: 1 })
        .lean();

      const destDocs = allColumnDocs.filter(
        (d) => d.status === nextStatus && String(d._id) !== String(movedTask._id)
      );
      const sourceDocs = isSameColumn
        ? []
        : allColumnDocs.filter(
            (d) => d.status === sourceStatus && String(d._id) !== String(movedTask._id)
          );

      let insertIdx = destDocs.length;
      if (targetOrder !== undefined && targetOrder !== null && !beforeId && !afterId) {
        const numericSlot = Math.max(0, Math.round(Number(targetOrder) / 10));
        insertIdx = Math.min(destDocs.length, numericSlot);
      } else if (afterId) {
        const idxAfter = destDocs.findIndex((d) => String(d._id) === String(afterId));
        if (idxAfter !== -1) {
          insertIdx = idxAfter;
        } else if (beforeId) {
          const idxBefore = destDocs.findIndex((d) => String(d._id) === String(beforeId));
          if (idxBefore !== -1) insertIdx = idxBefore + 1;
        }
      } else if (beforeId) {
        const idxBefore = destDocs.findIndex((d) => String(d._id) === String(beforeId));
        if (idxBefore !== -1) insertIdx = idxBefore + 1;
      } else if (position === 'top') {
        insertIdx = 0;
      }

      destDocs.splice(insertIdx, 0, {
        _id: movedTask._id,
        status: nextStatus,
        progress: nextStatus === TASK_STATUS.COMPLETED ? 100 : movedTask.progress,
      });

      const bulkOps = [];
      destDocs.forEach((doc, idx) => {
        const $set = { order: idx * 10 };
        if (String(doc._id) === String(movedTask._id)) {
          $set.status = nextStatus;
          if (nextStatus === TASK_STATUS.COMPLETED) {
            $set.progress = 100;
          }
        }
        bulkOps.push({
          updateOne: {
            filter: { _id: doc._id, organizationId: req.organizationId },
            update: { $set },
          },
        });
      });

      sourceDocs.forEach((doc, idx) => {
        bulkOps.push({
          updateOne: {
            filter: { _id: doc._id, organizationId: req.organizationId },
            update: { $set: { order: idx * 10 } },
          },
        });
      });

      const result = bulkOps.length > 0 ? await Task.bulkWrite(bulkOps) : { modifiedCount: 0 };

      if (!isSameColumn) {
        emitToProject(movedTask.projectId, 'task_status_changed', {
          taskId: movedTask._id,
          status: nextStatus,
        });
      }

      logger.info({
        reqId: req.id,
        user: req.user._id,
        role: req.user.role,
        action: 'reorderTasks',
        entity: movedTask._id,
        outcome: 'ok',
        msg: `Moved ${movedTask.taskId} ${sourceStatus} -> ${nextStatus} (slot ${insertIdx})`,
      });

      // Return refreshed tasks for affected columns + any dependent tasks whose blocked state may have changed
      const updatedTasksDocs = await Task.find({
        organizationId: req.organizationId,
        $or: [
          { status: { $in: affectedStatuses } },
          { dependencies: movedTask._id },
        ],
      })
        .populate('projectId', 'name key practiceGroup function program')
        .populate('subprojectId', 'code name status')
        .populate('assigneeId', 'name email designation employeeId')
        .populate('collaborators', 'name email')
        .populate('milestoneId', 'name')
        .populate('dependencies', 'taskId title status priority dueDate assigneeId')
        .sort({ order: 1, dueDate: 1, _id: 1 });

      const enrichedUpdated = await enrichTasksWithDetails(updatedTasksDocs, req.user);
      const enrichedMoved = enrichedUpdated.find((t) => String(t._id) === String(movedTask._id)) || null;

      return {
        status: 200,
        body: {
          success: true,
          message: 'Tasks reordered successfully',
          updatedCount: result.modifiedCount ?? bulkOps.length,
          data: {
            movedTask: enrichedMoved,
            updatedTasks: enrichedUpdated,
          },
        },
      };
    });

    return res.status(outcome.status).json(outcome.body);
  } catch (err) {
    next(err);
  }
};

export const deleteTask = async (req, res, next) => {
  try {
    const task = await Task.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, task.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    await task.deleteOne();

    // Clean up subtasks, comments, and remove this task from any other tasks' dependencies
    await Promise.all([
      Subtask.deleteMany({ taskId: task._id }),
      TaskComment.deleteMany({ taskId: task._id }),
      Task.updateMany(
        { dependencies: task._id },
        { $pull: { dependencies: task._id } }
      ),
    ]);

    emitToProject(task.projectId, 'task_deleted', { taskId: task._id });

    res.json({
      success: true,
      message: 'Task deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};

// ==================== SUBTASKS ====================

export const addSubtask = async (req, res, next) => {
  try {
    const { title, assigneeId, dueDate, priority, status } = req.body;
    if (!isNonEmptyString(title)) {
      return res.status(400).json({ success: false, message: 'Subtask title is required.', field: 'title' });
    }

    const parentTask = await Task.findOne({
      _id: req.params.taskId,
      organizationId: req.organizationId,
    });

    if (!parentTask) {
      return res.status(404).json({ success: false, message: 'Parent task not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, parentTask.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }
    if (assigneeId && !(await isUserProjectMember(assigneeId, access.project))) {
      return res.status(400).json({ success: false, message: 'Assignee must be a member of this project.', field: 'assigneeId' });
    }

    const existingCount = await Subtask.countDocuments({ taskId: parentTask._id });
    const subtaskId = `${parentTask.taskId}-S${existingCount + 1}`;

    const subtask = await Subtask.create({
      organizationId: req.organizationId,
      taskId: parentTask._id,
      subtaskId,
      title: safeTrim(title),
      projectId: parentTask.projectId,
      subprojectId: parentTask.subprojectId || null,
      assigneeId: assigneeId || parentTask.assigneeId || req.user._id,
      dueDate: dueDate || parentTask.dueDate,
      priority: priority || parentTask.priority || TASK_PRIORITY.MEDIUM,
      status: status || TASK_STATUS.OPEN,
      isCompleted: status === TASK_STATUS.COMPLETED,
    });

    const populated = await Subtask.findById(subtask._id)
      .populate('assigneeId', 'name email designation employeeId');

    res.status(201).json({
      success: true,
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const toggleSubtask = async (req, res, next) => {
  try {
    const subtask = await Subtask.findOne({
      _id: req.params.subtaskId,
      organizationId: req.organizationId,
    });
    if (!subtask) {
      return res.status(404).json({ success: false, message: 'Subtask not found.' });
    }

    let projectId = subtask.projectId;
    if (!projectId) {
      const parentTask = await Task.findById(subtask.taskId).select('projectId');
      projectId = parentTask?.projectId;
    }
    const access = await assertProjectWriteAccess(req.user, projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    subtask.isCompleted = !subtask.isCompleted;
    subtask.status = subtask.isCompleted ? TASK_STATUS.COMPLETED : TASK_STATUS.OPEN;
    await subtask.save();

    res.json({
      success: true,
      data: subtask,
    });
  } catch (err) {
    next(err);
  }
};

export const updateSubtask = async (req, res, next) => {
  try {
    const subtask = await Subtask.findOne({
      _id: req.params.subtaskId,
      taskId: req.params.taskId,
      organizationId: req.organizationId,
    });

    if (!subtask) {
      return res.status(404).json({ success: false, message: 'Subtask not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, subtask.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    if (req.body.assigneeId && !(await isUserProjectMember(req.body.assigneeId, access.project))) {
      return res.status(400).json({ success: false, message: 'Assignee must be a member of this project.', field: 'assigneeId' });
    }

    if (req.body.title !== undefined && !isNonEmptyString(req.body.title)) {
      return res.status(400).json({ success: false, message: 'Subtask title cannot be empty.', field: 'title' });
    }

    const fields = ['title', 'assigneeId', 'dueDate', 'priority', 'status'];
    const changedFields = [];
    fields.forEach((f) => {
      if (req.body[f] !== undefined) {
        const val = f === 'title' ? safeTrim(req.body[f]) : f === 'assigneeId' ? (req.body[f] || undefined) : req.body[f];
        if (String(subtask[f] ?? '') !== String(val ?? '')) {
          changedFields.push(f);
        }
        subtask[f] = val;
      }
    });

    if (req.body.status !== undefined) {
      subtask.isCompleted = subtask.status === TASK_STATUS.COMPLETED;
    }

    await subtask.save();

    const populated = await Subtask.findById(subtask._id)
      .populate('assigneeId', 'name email designation employeeId');

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateSubtask',
      entity: 'Subtask',
      outcome: 'ok',
      msg: `Updated subtask ${subtask._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      message: 'Subtask updated successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteSubtask = async (req, res, next) => {
  try {
    const subtask = await Subtask.findOne({
      _id: req.params.subtaskId,
      taskId: req.params.taskId,
      organizationId: req.organizationId,
    });
    if (!subtask) {
      return res.status(404).json({ success: false, message: 'Subtask not found.' });
    }
    const access = await assertProjectWriteAccess(req.user, subtask.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }
    await subtask.deleteOne();
    res.json({ success: true, message: 'Subtask deleted successfully' });
  } catch (err) {
    next(err);
  }
};

// ==================== DEPENDENCIES ====================

export const addTaskDependencies = async (req, res, next) => {
  try {
    const { prerequisiteIds, prerequisiteId } = req.body;
    const task = await Task.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, task.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    const idsToAdd = (Array.isArray(prerequisiteIds) ? prerequisiteIds : [prerequisiteId]).filter(Boolean);
    if (idsToAdd.length === 0) {
      return res.status(400).json({ success: false, message: 'No prerequisite task IDs provided.' });
    }

    // Verify all prerequisites belong to the same project and not self
    for (const prereqId of idsToAdd) {
      if (prereqId.toString() === task._id.toString()) {
        return res.status(400).json({
          success: false,
          message: 'A task cannot depend on itself.',
        });
      }
    }

    const prereqTasks = await Task.find({
      _id: { $in: idsToAdd },
      projectId: task.projectId,
      organizationId: req.organizationId,
    });

    if (prereqTasks.length !== idsToAdd.length) {
      return res.status(400).json({
        success: false,
        message: 'All prerequisite tasks must belong to the same project.',
      });
    }

    // Check for circular dependencies
    const isCycle = await wouldCreateCycle(task._id, idsToAdd);
    if (isCycle) {
      return res.status(400).json({
        success: false,
        message: 'Circular dependency detected. This mapping would create an infinite dependency loop.',
      });
    }

    // Add unique prerequisites
    const existing = new Set((task.dependencies || []).map((d) => d.toString()));
    idsToAdd.forEach((id) => existing.add(id.toString()));
    task.dependencies = Array.from(existing);

    await task.save();

    const populated = await Task.findById(task._id)
      .populate('dependencies', 'taskId title status priority dueDate assigneeId')
      .populate('assigneeId', 'name email designation employeeId');

    res.json({
      success: true,
      message: 'Dependencies added successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const removeTaskDependency = async (req, res, next) => {
  try {
    const { id, prereqId } = req.params;
    const task = await Task.findOne({
      _id: id,
      organizationId: req.organizationId,
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, task.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    task.dependencies = (task.dependencies || []).filter(
      (d) => d.toString() !== prereqId.toString()
    );

    await task.save();

    const populated = await Task.findById(task._id)
      .populate('dependencies', 'taskId title status priority dueDate assigneeId');

    res.json({
      success: true,
      message: 'Dependency removed successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

// ==================== COMMENTS ====================

export const addComment = async (req, res, next) => {
  try {
    const { content } = req.body;
    if (!isNonEmptyString(content)) {
      return res.status(400).json({ success: false, message: 'Comment content is required.' });
    }
    const task = await Task.findOne({
      _id: req.params.taskId,
      organizationId: req.organizationId,
    });
    if (!task) {
      return res.status(404).json({ success: false, message: 'Task not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, task.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    const comment = await TaskComment.create({
      organizationId: req.organizationId,
      projectId: task.projectId,
      taskId: task._id,
      authorId: req.user._id,
      content: safeTrim(content),
    });

    const populated = await TaskComment.findById(comment._id).populate(
      'authorId',
      'name email designation'
    );

    res.status(201).json({
      success: true,
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};
