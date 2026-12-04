import { Project } from '../../models/Project.js';
import { ProjectMember } from '../../models/ProjectMember.js';
import { Task } from '../../models/Task.js';
import { Milestone } from '../../models/Milestone.js';
import { Issue } from '../../models/Issue.js';
import { TimeEntry } from '../../models/TimeEntry.js';
import { Document } from '../../models/Document.js';
import { Activity } from '../../models/Activity.js';
import { User } from '../../models/User.js';
import ExcelJS from 'exceljs';
import { TaskComment } from '../../models/TaskComment.js';
import { Subproject } from '../../models/Subproject.js';
import { SolutionProposal } from '../../models/SolutionProposal.js';
import { TASK_STATUS, PROJECT_STATUS, ROLES } from '../../config/constants.js';
import logger from '../../utils/logger.js';
import { canManageProject, buildProjectPermissions, isAdminOrPMRole, ADMIN_OR_PM_ROLES } from '../../utils/permissions.js';
import {
  PROJECT_KEY_REGEX,
  HIERARCHY_CODE_REGEX,
  validateProjectClassification,
} from '../../utils/classificationHelpers.js';
import { isNonEmptyString, safeTrim, safeUpper, sanitizeExcelCell, validateDateRange } from '../../utils/validation.js';

const BUDGET_ROLES = ADMIN_OR_PM_ROLES;
const classificationOptionsCache = new Map();
const OPTIONS_CACHE_TTL_MS = 5000;

function invalidateClassificationOptionsCache(orgId) {
  const prefix = `${String(orgId)}:`;
  for (const k of classificationOptionsCache.keys()) {
    if (k.startsWith(prefix)) classificationOptionsCache.delete(k);
  }
}

export const getClassificationOptions = async (req, res, next) => {
  try {
    const level = safeTrim(req.query.level || '');
    if (!['practiceGroup', 'function', 'program'].includes(level)) {
      return res.status(400).json({
        success: false,
        message: 'level query parameter must be practiceGroup, function, or program.',
      });
    }

    const pgCode = safeUpper(safeTrim(req.query.practiceGroupCode || ''));
    const fnCode = safeUpper(safeTrim(req.query.functionCode || ''));
    const q = safeTrim(req.query.q || '');
    const safeLimit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));

    const cacheKey = `${String(req.organizationId)}:${level}:${pgCode}:${fnCode}:${q.toLowerCase()}:${safeLimit}`;
    if (process.env.NODE_ENV !== 'test') {
      const cached = classificationOptionsCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return res.json({ success: true, data: cached.data, count: cached.data.length });
      }
    }

    const matchStage = {
      organizationId: req.organizationId,
      [`${level}.code`]: { $exists: true, $ne: '' },
    };

    if ((level === 'function' || level === 'program') && pgCode) {
      matchStage['practiceGroup.code'] = pgCode;
    }
    if (level === 'program' && fnCode) {
      matchStage['function.code'] = fnCode;
    }
    if (q) {
      const esc = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      matchStage.$or = [
        { [`${level}.code`]: { $regex: esc, $options: 'i' } },
        { [`${level}.name`]: { $regex: esc, $options: 'i' } },
      ];
    }

    const options = await Project.aggregate([
      { $match: matchStage },
      {
        $group: {
          _id: `$${level}.code`,
          name: { $first: `$${level}.name` },
          count: { $sum: 1 },
        },
      },
      { $project: { _id: 0, code: '$_id', name: 1, count: 1 } },
      { $sort: { code: 1 } },
      { $limit: safeLimit },
    ]);

    if (process.env.NODE_ENV !== 'test') {
      classificationOptionsCache.set(cacheKey, {
        data: options,
        expiresAt: Date.now() + OPTIONS_CACHE_TTL_MS,
      });
    }

    res.json({ success: true, data: options, count: options.length });
  } catch (err) {
    next(err);
  }
};

export const checkProjectKey = async (req, res, next) => {
  try {
    const rawKey = req.query.key;
    const excludeId = req.query.excludeId;
    const cleanKey = safeUpper(safeTrim(rawKey || ''));
    if (!cleanKey) {
      return res.json({ success: true, available: false, validFormat: false, message: 'Project Key is required.' });
    }
    if (!PROJECT_KEY_REGEX.test(cleanKey)) {
      return res.json({
        success: true,
        available: false,
        validFormat: false,
        message: 'Project Key must be 2-12 uppercase letters or digits.',
      });
    }
    const query = { organizationId: req.organizationId, key: cleanKey };
    if (excludeId) query._id = { $ne: excludeId };
    const existing = await Project.findOne(query).select('_id').lean();
    res.json({
      success: true,
      available: !existing,
      validFormat: true,
      message: existing ? `Project Key '${cleanKey}' is already in use.` : `Project Key '${cleanKey}' is available.`,
    });
  } catch (err) {
    next(err);
  }
};

export const getProjects = async (req, res, next) => {
  try {
    const {
      page,
      limit,
      search = '',
      status,
      priority,
      practiceGroupCode,
      functionCode,
      programCode,
      archived = 'false',
      myProjects = 'false',
    } = req.query;

    const query = {
      organizationId: req.organizationId,
      isArchived: archived === 'true',
    };

    if (isNonEmptyString(search)) {
      const cleanSearch = safeTrim(search);
      query.$or = [
        { name: { $regex: cleanSearch, $options: 'i' } },
        { key: { $regex: cleanSearch, $options: 'i' } },
        { clientName: { $regex: cleanSearch, $options: 'i' } },
        { 'practiceGroup.code': { $regex: cleanSearch, $options: 'i' } },
        { 'practiceGroup.name': { $regex: cleanSearch, $options: 'i' } },
        { 'function.code': { $regex: cleanSearch, $options: 'i' } },
        { 'function.name': { $regex: cleanSearch, $options: 'i' } },
        { 'program.code': { $regex: cleanSearch, $options: 'i' } },
        { 'program.name': { $regex: cleanSearch, $options: 'i' } },
      ];
    }

    if (status) query.status = status;
    if (priority) query.priority = priority;
    if (isNonEmptyString(practiceGroupCode)) query['practiceGroup.code'] = safeUpper(safeTrim(practiceGroupCode));
    if (isNonEmptyString(functionCode)) query['function.code'] = safeUpper(safeTrim(functionCode));
    if (isNonEmptyString(programCode)) query['program.code'] = safeUpper(safeTrim(programCode));

    if (myProjects === 'true') {
      query.members = req.user._id;
    }

    const isPaginated = page !== undefined || limit !== undefined;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 12));
    const skip = (safePage - 1) * safeLimit;

    let projectQuery = Project.find(query)
      .populate('projectManagerId', 'name email employeeId')
      .populate('members', 'name email designation employeeId')
      .sort({ updatedAt: -1 });

    if (isPaginated) {
      projectQuery = projectQuery.skip(skip).limit(safeLimit);
    }

    const [projects, total] = await Promise.all([
      projectQuery,
      Project.countDocuments(query),
    ]);

    const canSeeBudget = BUDGET_ROLES.includes(req.user.role);

    // Compute progress percentage & counts for each project dynamically
    const projectsWithProgress = await Promise.all(
      projects.map(async (p) => {
        const [totalTasks, completedTasks, bugCount] = await Promise.all([
          Task.countDocuments({ projectId: p._id }),
          Task.countDocuments({ projectId: p._id, status: TASK_STATUS.COMPLETED }),
          Issue.countDocuments({ projectId: p._id }),
        ]);

        const progress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
        const obj = p.toObject();
        if (!canSeeBudget) delete obj.budget;

        return {
          ...obj,
          totalTasks,
          completedTasks,
          bugCount,
          progress,
          permissions: buildProjectPermissions(req.user, obj),
        };
      })
    );

    res.json({
      success: true,
      data: projectsWithProgress,
      pagination: {
        page: isPaginated ? safePage : 1,
        limit: isPaginated ? safeLimit : total,
        total,
        pages: isPaginated ? (Math.ceil(total / safeLimit) || 1) : 1,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getProjectById = async (req, res, next) => {
  try {
    const project = await Project.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('projectManagerId', 'name email designation employeeId')
      .populate('members', 'name email designation employeeId role');

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.',
      });
    }

    // Dynamic stats
    const [
      totalTasks,
      completedTasks,
      inProgressTasks,
      openBugs,
      milestonesCount,
      documentsCount,
      timeEntriesTotal,
      projectMembers,
      subprojects,
      proposalsCount,
    ] = await Promise.all([
      Task.countDocuments({ projectId: project._id }),
      Task.countDocuments({ projectId: project._id, status: TASK_STATUS.COMPLETED }),
      Task.countDocuments({ projectId: project._id, status: TASK_STATUS.IN_PROGRESS }),
      Issue.countDocuments({ projectId: project._id, status: { $ne: 'Closed' } }),
      Milestone.countDocuments({ projectId: project._id }),
      Document.countDocuments({ projectId: project._id }),
      TimeEntry.aggregate([
        { $match: { projectId: project._id } },
        { $group: { _id: null, total: { $sum: '$hours' } } },
      ]),
      ProjectMember.find({ projectId: project._id })
        .populate('userId', 'name email designation employeeId role')
        .lean(),
      Subproject.find({ projectId: project._id, organizationId: req.organizationId })
        .sort({ code: 1, name: 1 })
        .lean(),
      SolutionProposal.countDocuments({ projectId: project._id, organizationId: req.organizationId }),
    ]);

    const progress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
    const actualLoggedHours = timeEntriesTotal[0]?.total || 0;
    const projectObj = project.toObject();
    if (!BUDGET_ROLES.includes(req.user.role)) {
      delete projectObj.budget;
    }

    res.json({
      success: true,
      data: {
        ...projectObj,
        projectMembers,
        subprojects,
        hasLinkedItems: totalTasks > 0 || proposalsCount > 0,
        permissions: buildProjectPermissions(req.user, projectObj),
        stats: {
          totalTasks,
          completedTasks,
          inProgressTasks,
          openBugs,
          milestonesCount,
          documentsCount,
          subprojectsCount: subprojects.length,
          progress,
          actualLoggedHours: Math.round(actualLoggedHours),
        },
      },
    });
  } catch (err) {
    next(err);
  }
};

export const createProject = async (req, res, next) => {
  try {
    const {
      name,
      key,
      description,
      projectManagerId,
      clientName,
      practiceGroup,
      function: func,
      program,
      practiceGroupCode,
      practiceGroupName,
      functionCode,
      functionName,
      programCode,
      programName,
      subprojects = [],
      startDate,
      endDate,
      priority,
      status,
      budget,
      plannedHours,
      visibility,
      members = [],
    } = req.body;

    if (!isNonEmptyString(name) || !isNonEmptyString(key)) {
      return res.status(400).json({
        success: false,
        message: 'Project name and key are required.',
      });
    }

    const cleanKey = safeUpper(safeTrim(key));
    if (!PROJECT_KEY_REGEX.test(cleanKey)) {
      return res.status(400).json({
        success: false,
        message: 'Project Key must be 2-12 uppercase alphanumeric characters.',
      });
    }

    const hierarchy = await validateProjectClassification({
      organizationId: req.organizationId,
      practiceGroup,
      function: func,
      program,
      practiceGroupCode,
      practiceGroupName,
      functionCode,
      functionName,
      programCode,
      programName,
    });
    if (hierarchy.error) {
      return res.status(hierarchy.status || 400).json({
        success: false,
        message: hierarchy.error,
      });
    }

    const dateErr = validateDateRange(startDate, endDate, { startLabel: 'Start date', endLabel: 'End date' });
    if (dateErr) {
      return res.status(400).json({
        success: false,
        message: dateErr,
      });
    }

    const canManageBudget = BUDGET_ROLES.includes(req.user.role);
    if (!canManageBudget && budget !== undefined && budget !== '' && budget !== null) {
      logger.warn({ reqId: req.id, user: req.user._id, role: req.user.role, action: 'createProject', entity: 'Project', outcome: 'denied', msg: 'Unauthorized budget field' });
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to set project budget.',
      });
    }

    // Validate optional subprojects inline before creating project
    const seenSubCodes = new Set();
    const cleanedSubprojects = [];
    if (Array.isArray(subprojects)) {
      for (const sp of subprojects) {
        if (!sp || (!isNonEmptyString(sp.code) && !isNonEmptyString(sp.name))) continue;
        if (!isNonEmptyString(sp.code) || !isNonEmptyString(sp.name)) {
          return res.status(400).json({
            success: false,
            message: 'Each Sub Project requires both a Code and a Name.',
          });
        }
        const spCode = safeUpper(safeTrim(sp.code));
        if (!HIERARCHY_CODE_REGEX.test(spCode)) {
          return res.status(400).json({
            success: false,
            message: `Invalid Sub Project code '${spCode}'. Use 2-20 characters (letters, digits, hyphen, underscore).`,
          });
        }
        if (seenSubCodes.has(spCode)) {
          return res.status(400).json({
            success: false,
            message: `Duplicate Sub Project code '${spCode}' in project form.`,
          });
        }
        seenSubCodes.add(spCode);
        cleanedSubprojects.push({
          code: spCode,
          name: safeTrim(sp.name),
        });
      }
    }

    // Check unique key
    const existing = await Project.findOne({
      organizationId: req.organizationId,
      key: cleanKey,
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'A project with this key already exists.',
      });
    }

    const assignedPM = projectManagerId || req.user._id;
    const allMembers = Array.from(new Set([assignedPM.toString(), ...members.map((m) => m.toString())]));

    const project = await Project.create({
      organizationId: req.organizationId,
      name: safeTrim(name),
      key: cleanKey,
      description,
      projectManagerId: assignedPM,
      clientName: clientName ? safeTrim(clientName) : '',
      ...hierarchy.classification,
      startDate,
      endDate,
      priority,
      status: status || PROJECT_STATUS.PLANNING,
      budget: canManageBudget ? (Number(budget) || 0) : 0,
      plannedHours: Number(plannedHours) || 0,
      visibility: visibility || 'private',
      members: allMembers,
    });

    // Create optional subprojects
    if (cleanedSubprojects.length > 0) {
      await Promise.all(
        cleanedSubprojects.map((sp) =>
          Subproject.create({
            organizationId: req.organizationId,
            projectId: project._id,
            code: sp.code,
            name: sp.name,
            practiceGroupCode: hierarchy.classification.practiceGroup.code,
            practiceGroup: hierarchy.classification.practiceGroup.name,
            functionCode: hierarchy.classification.function.code,
            function: hierarchy.classification.function.name,
            programCode: hierarchy.classification.program.code,
            program: hierarchy.classification.program.name,
            status: 'Active',
          })
        )
      );
    }

    invalidateClassificationOptionsCache(req.organizationId);

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'createProject',
      entity: project._id,
      outcome: 'ok',
      msg: `Created project ${project.key} under ${hierarchy.classification.practiceGroup.code}>${hierarchy.classification.function.code}>${hierarchy.classification.program.code} (${cleanedSubprojects.length} subprojects)`,
    });

    // Create Project Member records
    await Promise.all(
      allMembers.map((uid) =>
        ProjectMember.findOneAndUpdate(
          { projectId: project._id, userId: uid },
          {
            organizationId: req.organizationId,
            roleInProject: String(uid) === String(assignedPM) ? 'Manager' : 'Member',
          },
          { upsert: true, new: true }
        )
      )
    );

    // Activity log
    await Activity.create({
      organizationId: req.organizationId,
      projectId: project._id,
      userId: req.user._id,
      action: 'created_project',
      entityType: 'Project',
      entityId: project._id,
      details: `Project "${project.name}" (${project.key}) created`,
    });

    res.status(201).json({
      success: true,
      message: 'Project created successfully',
      data: {
        ...project.toObject(),
        permissions: buildProjectPermissions(req.user, project),
      },
    });
  } catch (err) {
    next(err);
  }
};

export const quickCreateProject = async (req, res, next) => {
  try {
    const { name, description } = req.body;
    const count = await Project.countDocuments({ organizationId: req.organizationId });
    const key = `PRJ${count + 1}`;

    const now = new Date();
    const endDate = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000);

    const project = await Project.create({
      organizationId: req.organizationId,
      name,
      key,
      description: description || '',
      projectManagerId: req.user._id,
      startDate: now,
      endDate,
      members: [req.user._id],
    });

    res.status(201).json({
      success: true,
      data: project,
    });
  } catch (err) {
    next(err);
  }
};

export const updateProject = async (req, res, next) => {
  try {
    const project = await Project.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.',
      });
    }

    if (!canManageProject(req.user, project)) {
      logger.warn({ reqId: req.id, user: req.user._id, role: req.user.role, action: 'updateProject', entity: project._id, outcome: 'denied', msg: 'Unauthorized project edit attempt' });
      return res.status(403).json({
        success: false,
        message: 'Only an Administrator or the Project Manager of this project can edit it.',
      });
    }

    const canManageBudget = BUDGET_ROLES.includes(req.user.role);
    if (req.body.budget !== undefined && !canManageBudget) {
      logger.warn({ reqId: req.id, user: req.user._id, role: req.user.role, action: 'updateProject', entity: project._id, outcome: 'denied', msg: 'Unauthorized budget edit attempt' });
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to modify project budget.',
      });
    }

    if (req.body.name !== undefined && !String(req.body.name).trim()) {
      return res.status(400).json({
        success: false,
        message: 'Project name is required.',
      });
    }

    const nextStart = req.body.startDate ? new Date(req.body.startDate) : new Date(project.startDate);
    const nextEnd = req.body.endDate ? new Date(req.body.endDate) : new Date(project.endDate);
    if (nextEnd < nextStart) {
      return res.status(400).json({
        success: false,
        message: 'End date cannot be before start date.',
      });
    }

    const warnings = [];
    const changedFields = [];

    // Handle optional Project Key update (Project Managers and Administrators; warns when linked items exist)
    if (req.body.key !== undefined) {
      const candidateKey = safeUpper(safeTrim(req.body.key));
      if (candidateKey !== project.key) {
        if (canManageProject(req.user, project)) {
          if (!isNonEmptyString(req.body.key) || !PROJECT_KEY_REGEX.test(candidateKey)) {
            return res.status(400).json({
              success: false,
              message: 'Project Key must be 2-12 uppercase alphanumeric characters.',
            });
          }
          const dupKey = await Project.findOne({
            organizationId: req.organizationId,
            key: candidateKey,
            _id: { $ne: project._id },
          });
          if (dupKey) {
            return res.status(400).json({
              success: false,
              message: 'A project with this key already exists.',
            });
          }
          const [hasTask, hasProp] = await Promise.all([
            Task.exists({ projectId: project._id }),
            SolutionProposal.exists({ projectId: project._id }),
          ]);
          project.key = candidateKey;
          changedFields.push('key');
          if (hasTask || hasProp) {
            warnings.push('Project key changed; existing tasks and proposals remain linked via internal project ID.');
          }
        } else {
          const [hasTask, hasProp] = await Promise.all([
            Task.exists({ projectId: project._id }),
            SolutionProposal.exists({ projectId: project._id }),
          ]);
          if (hasTask || hasProp) {
            return res.status(403).json({
              success: false,
              message: 'Only an Administrator can change the Project Key after tasks or proposals exist.',
            });
          }
          // Ignore non-admin key mass-assignment on legacy/empty projects
        }
      }
    }

    // Classification update: validate only when user sends any classification fields (legacy projects remain editable)
    const sentClassification =
      req.body.practiceGroup !== undefined ||
      req.body.function !== undefined ||
      req.body.program !== undefined ||
      req.body.practiceGroupCode !== undefined ||
      req.body.functionCode !== undefined ||
      req.body.programCode !== undefined;
    if (sentClassification) {
      const hierarchy = await validateProjectClassification({
        organizationId: req.organizationId,
        practiceGroup: req.body.practiceGroup ?? project.practiceGroup,
        function: req.body.function ?? project.function,
        program: req.body.program ?? project.program,
        practiceGroupCode: req.body.practiceGroupCode,
        practiceGroupName: req.body.practiceGroupName,
        functionCode: req.body.functionCode,
        functionName: req.body.functionName,
        programCode: req.body.programCode,
        programName: req.body.programName,
        excludeProjectId: project._id,
      });
      if (hierarchy.error) {
        return res.status(hierarchy.status || 400).json({ success: false, message: hierarchy.error });
      }
      const nextCls = hierarchy.classification;
      if (
        nextCls.practiceGroup.code !== project.practiceGroup?.code ||
        nextCls.practiceGroup.name !== project.practiceGroup?.name
      ) {
        changedFields.push('practiceGroup');
      }
      if (
        nextCls.function.code !== project.function?.code ||
        nextCls.function.name !== project.function?.name
      ) {
        changedFields.push('function');
      }
      if (
        nextCls.program.code !== project.program?.code ||
        nextCls.program.name !== project.program?.name
      ) {
        changedFields.push('program');
      }
      project.practiceGroup = nextCls.practiceGroup;
      project.function = nextCls.function;
      project.program = nextCls.program;
    }

    const updatable = [
      'name',
      'description',
      'projectManagerId',
      'clientName',
      'startDate',
      'endDate',
      'priority',
      'status',
      'plannedHours',
      'visibility',
    ];
    if (canManageBudget) {
      updatable.push('budget');
    }

    updatable.forEach((field) => {
      if (req.body[field] !== undefined) {
        const nextVal =
          field === 'name' || field === 'clientName'
            ? safeTrim(req.body[field] || '')
            : field === 'budget' || field === 'plannedHours'
            ? Number(req.body[field]) || 0
            : req.body[field];
        const prevVal = project[field] instanceof Date
          ? project[field].toISOString().split('T')[0]
          : String(project[field] ?? '');
        const cmpNext = nextVal instanceof Date
          ? nextVal.toISOString().split('T')[0]
          : String(nextVal ?? '');
        if (prevVal !== cmpNext) {
          changedFields.push(field);
        }
        project[field] = nextVal;
      }
    });

    if (req.body.status !== undefined) {
      if (req.body.status === PROJECT_STATUS.ARCHIVED) {
        project.isArchived = true;
      } else if (project.isArchived && req.body.status !== PROJECT_STATUS.ARCHIVED) {
        project.isArchived = false;
      }
    }

    if (Array.isArray(req.body.members) || req.body.projectManagerId !== undefined) {
      const nextPmId = String(project.projectManagerId);
      const prevMemberIds = (project.members || []).map((m) => String(m));
      const baseMembers = Array.isArray(req.body.members)
        ? req.body.members.map((m) => String(m))
        : prevMemberIds;
      const nextMemberIds = Array.from(new Set([nextPmId, ...baseMembers.filter(Boolean)]));

      const removedIds = prevMemberIds.filter((id) => !nextMemberIds.includes(id));
      if (removedIds.length > 0) {
        const openAssigned = await Task.find({
          projectId: project._id,
          assigneeId: { $in: removedIds },
          status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
        }).populate('assigneeId', 'name').lean();

        const countByUser = {};
        for (const t of openAssigned) {
          const uname = t.assigneeId?.name || 'Removed member';
          countByUser[uname] = (countByUser[uname] || 0) + 1;
        }
        for (const [uname, cnt] of Object.entries(countByUser)) {
          warnings.push(`${uname} still has ${cnt} open assigned task(s); tasks remain assigned.`);
        }

        await ProjectMember.deleteMany({
          projectId: project._id,
          userId: { $in: removedIds },
        });
      }

      await Promise.all(
        nextMemberIds.map((uid) =>
          ProjectMember.findOneAndUpdate(
            { projectId: project._id, userId: uid },
            uid === nextPmId
              ? { organizationId: req.organizationId, roleInProject: 'Manager' }
              : { $setOnInsert: { organizationId: req.organizationId, roleInProject: 'Member' } },
            { upsert: true, new: true }
          )
        )
      );

      if (prevMemberIds.sort().join(',') !== [...nextMemberIds].sort().join(',')) {
        changedFields.push('members');
      }
      project.members = nextMemberIds;
    }

    await project.save();
    invalidateClassificationOptionsCache(req.organizationId);

    const populated = await Project.findById(project._id)
      .populate('projectManagerId', 'name email designation employeeId')
      .populate('members', 'name email designation employeeId role');

    const responseData = populated ? populated.toObject() : project.toObject();
    if (!canManageBudget) {
      delete responseData.budget;
    }
    responseData.permissions = buildProjectPermissions(req.user, responseData);

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateProject',
      entity: 'Project',
      outcome: 'ok',
      msg: `Updated project ${project._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    await Activity.create({
      organizationId: req.organizationId,
      projectId: project._id,
      userId: req.user._id,
      action: 'updated_project',
      entityType: 'Project',
      entityId: project._id,
      details: `Project updated (${changedFields.join(', ') || 'details'})`,
    });

    res.json({
      success: true,
      message: 'Project updated successfully',
      data: responseData,
      warnings,
    });
  } catch (err) {
    next(err);
  }
};

export const toggleArchiveProject = async (req, res, next) => {
  try {
    const project = await Project.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.',
      });
    }

    if (!canManageProject(req.user, project)) {
      return res.status(403).json({
        success: false,
        message: 'Only an Administrator or the Project Manager of this project can archive or restore it.',
      });
    }

    project.isArchived = !project.isArchived;
    if (project.isArchived) {
      project.status = PROJECT_STATUS.ARCHIVED;
    } else {
      project.status = PROJECT_STATUS.ACTIVE;
    }

    await project.save();

    res.json({
      success: true,
      message: project.isArchived ? 'Project moved to archive' : 'Project restored to active portfolio',
      data: project,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteProject = async (req, res, next) => {
  try {
    const project = await Project.findOneAndDelete({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found.',
      });
    }

    // Cascade delete associated project items
    invalidateClassificationOptionsCache(req.organizationId);
    await Promise.all([
      ProjectMember.deleteMany({ projectId: project._id }),
      Task.deleteMany({ projectId: project._id }),
      Milestone.deleteMany({ projectId: project._id }),
      Issue.deleteMany({ projectId: project._id }),
      Document.deleteMany({ projectId: project._id }),
      Activity.deleteMany({ projectId: project._id }),
    ]);

    res.json({
      success: true,
      message: 'Project and associated resources deleted successfully.',
    });
  } catch (err) {
    next(err);
  }
};

export const addProjectMember = async (req, res, next) => {
  try {
    const { userId, roleInProject = 'Member' } = req.body;
    const project = await Project.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found.' });
    }

    if (!canManageProject(req.user, project)) {
      return res.status(403).json({ success: false, message: 'Only an Administrator or the Project Manager can manage team members.' });
    }

    if (!project.members.map(String).includes(String(userId))) {
      project.members.push(userId);
      await project.save();
    }

    const memberRecord = await ProjectMember.findOneAndUpdate(
      { projectId: project._id, userId },
      { organizationId: req.organizationId, roleInProject },
      { upsert: true, new: true }
    );

    logger.info({ reqId: req.id, user: req.user._id, role: req.user.role, action: 'addProjectMember', entity: 'ProjectMember', outcome: 'ok', msg: `Updated member ${userId} on project ${project._id} fields: [roleInProject]` });

    res.json({
      success: true,
      message: 'Team member saved on project.',
      data: memberRecord,
    });
  } catch (err) {
    next(err);
  }
};

export const updateProjectMemberRole = async (req, res, next) => {
  try {
    const { userId } = req.params;
    const { roleInProject } = req.body;

    if (!['Manager', 'Lead', 'Member', 'Viewer'].includes(roleInProject)) {
      return res.status(400).json({ success: false, message: 'Invalid project role.' });
    }

    const project = await Project.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found.' });
    }

    if (!canManageProject(req.user, project)) {
      return res.status(403).json({ success: false, message: 'Only an Administrator or the Project Manager can edit member roles.' });
    }

    const memberRecord = await ProjectMember.findOneAndUpdate(
      { projectId: project._id, userId },
      { organizationId: req.organizationId, roleInProject },
      { upsert: true, new: true }
    ).populate('userId', 'name email designation employeeId role');

    logger.info({ reqId: req.id, user: req.user._id, role: req.user.role, action: 'updateProjectMemberRole', entity: 'ProjectMember', outcome: 'ok', msg: `Updated member ${userId} on project ${project._id} fields: [roleInProject]` });

    res.json({
      success: true,
      message: 'Member project role updated.',
      data: memberRecord,
    });
  } catch (err) {
    next(err);
  }
};

export const removeProjectMember = async (req, res, next) => {
  try {
    const { userId } = req.params;
    const project = await Project.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!project) {
      return res.status(404).json({ success: false, message: 'Project not found.' });
    }

    if (!canManageProject(req.user, project)) {
      return res.status(403).json({ success: false, message: 'Only an Administrator or the Project Manager can remove team members.' });
    }

    if (String(project.projectManagerId) === String(userId)) {
      return res.status(400).json({ success: false, message: 'Cannot remove the assigned Project Manager from members.' });
    }

    const assignedOpenCount = await Task.countDocuments({
      projectId: project._id,
      assigneeId: userId,
      status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
    });

    project.members = project.members.filter((m) => m.toString() !== userId);
    await project.save();

    await ProjectMember.deleteOne({ projectId: project._id, userId });

    const warnings = assignedOpenCount > 0
      ? [`Member has ${assignedOpenCount} open assigned task(s); tasks remain assigned.`]
      : [];

    res.json({
      success: true,
      message: 'Member removed from project.',
      data: project,
      warnings,
    });
  } catch (err) {
    next(err);
  }
};

export const getProjectActivities = async (req, res, next) => {
  try {
    const { page = 1, limit = 15 } = req.query;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 15));
    const skip = (safePage - 1) * safeLimit;

    const query = {
      organizationId: req.organizationId,
      projectId: req.params.id,
    };

    const [activities, total] = await Promise.all([
      Activity.find(query)
        .populate('userId', 'name email designation employeeId')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit),
      Activity.countDocuments(query),
    ]);

    res.json({
      success: true,
      data: activities,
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

// ==================== PROJECT COMMENTS ====================

export const getProjectComments = async (req, res, next) => {
  try {
    const { id: projectId } = req.params;
    const { page = 1, limit = 20 } = req.query;

    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 20));
    const skip = (safePage - 1) * safeLimit;

    // Find all task IDs belonging to this project so we also include task-linked comments
    const projectTasks = await Task.find({ projectId }).select('_id');
    const taskIds = projectTasks.map((t) => t._id);

    const query = {
      organizationId: req.organizationId,
      $or: [
        { projectId: projectId },
        { taskId: { $in: taskIds } },
      ],
    };

    const [comments, total] = await Promise.all([
      TaskComment.find(query)
        .populate('authorId', 'name email designation role')
        .populate('taskId', 'taskId title')
        .sort({ createdAt: 1 })
        .skip(skip)
        .limit(safeLimit),
      TaskComment.countDocuments(query),
    ]);

    res.json({
      success: true,
      data: comments,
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

export const addProjectComment = async (req, res, next) => {
  try {
    const { id: projectId } = req.params;
    const { content, taskId } = req.body;

    if (!isNonEmptyString(content)) {
      return res.status(400).json({ success: false, message: 'Comment content is required.' });
    }

    const comment = await TaskComment.create({
      organizationId: req.organizationId,
      projectId,
      taskId: taskId || undefined,
      authorId: req.user._id,
      content: safeTrim(content),
    });

    const populated = await TaskComment.findById(comment._id)
      .populate('authorId', 'name email designation role')
      .populate('taskId', 'taskId title');

    res.status(201).json({
      success: true,
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const updateProjectComment = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const { content } = req.body;

    if (!isNonEmptyString(content)) {
      return res.status(400).json({ success: false, message: 'Content is required.' });
    }

    const comment = await TaskComment.findById(commentId);
    if (!comment) {
      return res.status(404).json({ success: false, message: 'Comment not found.' });
    }

    const isAuthor = comment.authorId.toString() === req.user._id.toString();
    const canModerate = isAdminOrPMRole(req.user);
    if (!isAuthor && !canModerate) {
      return res.status(403).json({ success: false, message: 'Not authorized to edit this comment.' });
    }

    comment.content = safeTrim(content);
    await comment.save();

    const populated = await TaskComment.findById(comment._id)
      .populate('authorId', 'name email designation role')
      .populate('taskId', 'taskId title');

    res.json({
      success: true,
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteProjectComment = async (req, res, next) => {
  try {
    const { commentId } = req.params;
    const comment = await TaskComment.findById(commentId);
    if (!comment) {
      return res.status(404).json({ success: false, message: 'Comment not found.' });
    }

    const isAuthor = comment.authorId.toString() === req.user._id.toString();
    const canModerate = isAdminOrPMRole(req.user);
    if (!isAuthor && !canModerate) {
      return res.status(403).json({ success: false, message: 'Not authorized to delete this comment.' });
    }

    await TaskComment.findByIdAndDelete(commentId);

    res.json({
      success: true,
      message: 'Comment deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};

export const exportProjectsExcel = async (req, res, next) => {
  try {
    const {
      search = '',
      status,
      priority,
      practiceGroupCode,
      functionCode,
      programCode,
      archived = 'false',
    } = req.query;

    const query = {
      organizationId: req.organizationId,
      isArchived: archived === 'true',
    };

    if (isNonEmptyString(search)) {
      const cleanSearch = safeTrim(search);
      query.$or = [
        { name: { $regex: cleanSearch, $options: 'i' } },
        { key: { $regex: cleanSearch, $options: 'i' } },
        { clientName: { $regex: cleanSearch, $options: 'i' } },
        { 'practiceGroup.code': { $regex: cleanSearch, $options: 'i' } },
        { 'practiceGroup.name': { $regex: cleanSearch, $options: 'i' } },
        { 'function.code': { $regex: cleanSearch, $options: 'i' } },
        { 'function.name': { $regex: cleanSearch, $options: 'i' } },
        { 'program.code': { $regex: cleanSearch, $options: 'i' } },
        { 'program.name': { $regex: cleanSearch, $options: 'i' } },
      ];
    }

    if (status) query.status = status;
    if (priority) query.priority = priority;
    if (isNonEmptyString(practiceGroupCode)) query['practiceGroup.code'] = safeUpper(safeTrim(practiceGroupCode));
    if (isNonEmptyString(functionCode)) query['function.code'] = safeUpper(safeTrim(functionCode));
    if (isNonEmptyString(programCode)) query['program.code'] = safeUpper(safeTrim(programCode));

    const projects = await Project.find(query)
      .populate('projectManagerId', 'name')
      .sort({ updatedAt: -1 })
      .lean();

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'ProjectHub Enterprise';
    const sheet = workbook.addWorksheet('Projects');

    sheet.columns = [
      { header: 'Practice Group Code', key: 'pgCode', width: 18 },
      { header: 'Practice Group', key: 'pgName', width: 24 },
      { header: 'Function Code', key: 'fnCode', width: 16 },
      { header: 'Function', key: 'fnName', width: 24 },
      { header: 'Program Code', key: 'progCode', width: 16 },
      { header: 'Program', key: 'progName', width: 28 },
      { header: 'Project Key', key: 'key', width: 14 },
      { header: 'Project Name', key: 'name', width: 32 },
      { header: 'Client', key: 'clientName', width: 24 },
      { header: 'Project Manager', key: 'pmName', width: 22 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Priority', key: 'priority', width: 12 },
    ];

    sheet.getRow(1).font = { bold: true };

    for (const p of projects) {
      sheet.addRow({
        pgCode: sanitizeExcelCell(p.practiceGroup?.code || '—'),
        pgName: sanitizeExcelCell(p.practiceGroup?.name || '—'),
        fnCode: sanitizeExcelCell(p.function?.code || '—'),
        fnName: sanitizeExcelCell(p.function?.name || '—'),
        progCode: sanitizeExcelCell(p.program?.code || '—'),
        progName: sanitizeExcelCell(p.program?.name || '—'),
        key: sanitizeExcelCell(p.key || '—'),
        name: sanitizeExcelCell(p.name || '—'),
        clientName: sanitizeExcelCell(p.clientName || '—'),
        pmName: sanitizeExcelCell(p.projectManagerId?.name || '—'),
        status: sanitizeExcelCell(p.status || '—'),
        priority: sanitizeExcelCell(p.priority || '—'),
      });
    }

    const buffer = await workbook.xlsx.writeBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="ProjectHub_Projects_${new Date().toISOString().split('T')[0]}.xlsx"`
    );
    res.send(Buffer.from(buffer));
  } catch (err) {
    next(err);
  }
};
