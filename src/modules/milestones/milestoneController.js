import { Milestone } from '../../models/Milestone.js';
import { Task } from '../../models/Task.js';
import { TASK_STATUS } from '../../config/constants.js';
import logger from '../../utils/logger.js';
import { validateDateRange, isNonEmptyString, safeTrim } from '../../utils/validation.js';
import { assertProjectWriteAccess } from '../../utils/permissions.js';
import { validateSubprojectForProject } from '../../utils/classificationHelpers.js';

export const getMilestones = async (req, res, next) => {
  try {
    const { projectId, subprojectId, status, page, limit } = req.query;
    const query = { organizationId: req.organizationId };

    if (projectId) query.projectId = projectId;
    if (subprojectId) query.subprojectId = subprojectId;
    if (status) query.status = status;

    const isPaginated = page !== undefined || limit !== undefined;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (safePage - 1) * safeLimit;

    let milestoneQuery = Milestone.find(query)
      .populate('projectId', 'name key')
      .populate('subprojectId', 'code name status')
      .populate('ownerId', 'name email designation')
      .sort({ dueDate: 1 });

    if (isPaginated) {
      milestoneQuery = milestoneQuery.skip(skip).limit(safeLimit);
    }

    const [milestones, total] = await Promise.all([
      milestoneQuery,
      Milestone.countDocuments(query),
    ]);

    // Calculate dynamic progress percentage from linked tasks
    const milestonesWithProgress = await Promise.all(
      milestones.map(async (m) => {
        const [totalTasks, completedTasks] = await Promise.all([
          Task.countDocuments({ milestoneId: m._id }),
          Task.countDocuments({ milestoneId: m._id, status: TASK_STATUS.COMPLETED }),
        ]);

        const progress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;
        const isOverdue = m.status !== 'Completed' && new Date(m.dueDate) < new Date();

        return {
          ...m.toObject(),
          totalTasks,
          completedTasks,
          progress,
          isOverdue,
        };
      })
    );

    res.json({
      success: true,
      data: milestonesWithProgress,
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

export const createMilestone = async (req, res, next) => {
  try {
    const { name, description, projectId, subprojectId, startDate, dueDate, ownerId, status } = req.body;

    if (!isNonEmptyString(name)) {
      return res.status(400).json({ success: false, message: 'Milestone name is required.', field: 'name' });
    }

    const access = await assertProjectWriteAccess(req.user, projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message, field: 'projectId' });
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

    const effectiveStart = startDate || new Date();
    const dateError = validateDateRange(effectiveStart, dueDate, { startLabel: 'Start date', endLabel: 'Due date' });
    if (dateError) {
      return res.status(400).json({ success: false, message: dateError, field: 'dueDate' });
    }

    const milestone = await Milestone.create({
      organizationId: req.organizationId,
      name: safeTrim(name),
      description,
      projectId,
      subprojectId: subprojectId || null,
      startDate: effectiveStart,
      dueDate,
      ownerId: ownerId || req.user._id,
      status: status || 'Upcoming',
    });

    res.status(201).json({
      success: true,
      message: 'Milestone created successfully',
      data: milestone,
    });
  } catch (err) {
    next(err);
  }
};

export const updateMilestone = async (req, res, next) => {
  try {
    const milestone = await Milestone.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!milestone) {
      return res.status(404).json({ success: false, message: 'Milestone not found.' });
    }

    const currentAccess = await assertProjectWriteAccess(req.user, milestone.projectId, req.organizationId);
    if (!currentAccess.allowed) {
      return res.status(currentAccess.status).json({ success: false, message: currentAccess.message });
    }
    if (req.body.projectId && String(req.body.projectId) !== String(milestone.projectId)) {
      const targetAccess = await assertProjectWriteAccess(req.user, req.body.projectId, req.organizationId);
      if (!targetAccess.allowed) {
        return res.status(targetAccess.status).json({ success: false, message: targetAccess.message, field: 'projectId' });
      }
    }

    if (req.body.name !== undefined && !isNonEmptyString(req.body.name)) {
      return res.status(400).json({ success: false, message: 'Milestone name is required.', field: 'name' });
    }

    const nextStart = req.body.startDate || milestone.startDate;
    const nextDue = req.body.dueDate || milestone.dueDate;
    const dateError = validateDateRange(nextStart, nextDue, { startLabel: 'Start date', endLabel: 'Due date' });
    if (dateError) {
      return res.status(400).json({ success: false, message: dateError, field: 'dueDate' });
    }

    const effectiveProjectId = req.body.projectId || milestone.projectId;
    if (req.body.subprojectId) {
      const subCheck = await validateSubprojectForProject({
        organizationId: req.organizationId,
        projectId: effectiveProjectId,
        subprojectId: req.body.subprojectId,
      });
      if (subCheck.error) {
        return res.status(subCheck.status).json({ success: false, message: subCheck.error, field: 'subprojectId' });
      }
    }

    const fields = ['name', 'description', 'projectId', 'subprojectId', 'startDate', 'dueDate', 'ownerId', 'status'];
    const changedFields = [];
    fields.forEach((f) => {
      if (req.body[f] !== undefined) {
        const val =
          f === 'name'
            ? safeTrim(req.body[f])
            : f === 'ownerId'
            ? (req.body[f] || undefined)
            : f === 'subprojectId'
            ? (req.body[f] || null)
            : req.body[f];
        if (String(milestone[f] ?? '') !== String(val ?? '')) {
          changedFields.push(f);
        }
        milestone[f] = val;
      }
    });

    await milestone.save();

    const populated = await Milestone.findById(milestone._id)
      .populate('projectId', 'name key')
      .populate('subprojectId', 'code name status')
      .populate('ownerId', 'name email designation');

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateMilestone',
      entity: 'Milestone',
      outcome: 'ok',
      msg: `Updated milestone ${milestone._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      message: 'Milestone updated successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteMilestone = async (req, res, next) => {
  try {
    const milestone = await Milestone.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!milestone) {
      return res.status(404).json({ success: false, message: 'Milestone not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, milestone.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    await milestone.deleteOne();

    // Unlink tasks
    await Task.updateMany({ milestoneId: milestone._id }, { $unset: { milestoneId: 1 } });

    res.json({
      success: true,
      message: 'Milestone deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};
