import { TimeEntry } from '../../models/TimeEntry.js';
import { Timesheet } from '../../models/Timesheet.js';
import { Task } from '../../models/Task.js';
import { Project } from '../../models/Project.js';
import { Activity } from '../../models/Activity.js';
import { Notification } from '../../models/Notification.js';
import { TIMESHEET_STATUS, ROLES } from '../../config/constants.js';
import logger from '../../utils/logger.js';

export const getTimeEntries = async (req, res, next) => {
  try {
    const {
      projectId,
      userId,
      status,
      startDate,
      endDate,
      myEntries = 'false',
    } = req.query;

    const query = { organizationId: req.organizationId };

    if (projectId) query.projectId = projectId;
    if (status) query.status = status;

    if (myEntries === 'true' || req.user.role === ROLES.EMPLOYEE) {
      query.userId = req.user._id;
    } else if (userId) {
      query.userId = userId;
    }

    if (startDate && endDate) {
      query.date = { $gte: new Date(startDate), $lte: new Date(endDate) };
    }

    const isPaginated = req.query.page !== undefined || req.query.limit !== undefined;
    const safePage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (safePage - 1) * safeLimit;

    let entriesQuery = TimeEntry.find(query)
      .populate('userId', 'name email designation employeeId')
      .populate('projectId', 'name key')
      .populate('taskId', 'title taskId')
      .populate('approvedById', 'name email')
      .sort({ date: -1 });

    if (isPaginated) {
      entriesQuery = entriesQuery.skip(skip).limit(safeLimit);
    }

    const [entries, total, runningTimer] = await Promise.all([
      entriesQuery,
      TimeEntry.countDocuments(query),
      TimeEntry.findOne({ organizationId: req.organizationId, userId: req.user._id, isTimerRunning: true })
        .populate('projectId', 'name key')
        .populate('taskId', 'title taskId'),
    ]);

    res.json({
      success: true,
      data: entries,
      runningTimer,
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

export const createTimeEntry = async (req, res, next) => {
  try {
    const {
      projectId,
      taskId,
      date,
      hours,
      description,
      isBillable = true,
    } = req.body;

    const entry = await TimeEntry.create({
      organizationId: req.organizationId,
      userId: req.user._id,
      projectId,
      taskId: taskId || undefined,
      date: date || new Date(),
      hours: parseFloat(hours),
      description,
      isBillable,
      status: TIMESHEET_STATUS.DRAFT,
    });

    res.status(201).json({
      success: true,
      message: 'Time entry logged successfully',
      data: entry,
    });
  } catch (err) {
    next(err);
  }
};

export const quickCreateTimeEntry = async (req, res, next) => {
  try {
    const { description, hours = 1, projectId } = req.body;

    let targetProject = null;
    if (projectId) {
      targetProject = await Project.findById(projectId);
    } else {
      targetProject = await Project.findOne({
        organizationId: req.organizationId,
        isArchived: false,
      });
    }

    const entry = await TimeEntry.create({
      organizationId: req.organizationId,
      userId: req.user._id,
      projectId: targetProject._id,
      date: new Date(),
      hours: parseFloat(hours),
      description: description || 'Logged time',
      status: TIMESHEET_STATUS.DRAFT,
    });

    res.status(201).json({
      success: true,
      data: entry,
    });
  } catch (err) {
    next(err);
  }
};

export const startTimer = async (req, res, next) => {
  try {
    const { projectId, taskId, description } = req.body;

    // Check if there is already an active running timer for this user
    const existing = await TimeEntry.findOne({
      userId: req.user._id,
      isTimerRunning: true,
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'A timer is already active. Please stop the current timer before starting a new one.',
        activeTimer: existing,
      });
    }

    const entry = await TimeEntry.create({
      organizationId: req.organizationId,
      userId: req.user._id,
      projectId,
      taskId: taskId || undefined,
      date: new Date(),
      hours: 0.1,
      description: description || 'Active work session',
      isTimerRunning: true,
      timerStartedAt: new Date(),
      status: TIMESHEET_STATUS.DRAFT,
    });

    res.status(201).json({
      success: true,
      message: 'Timer started',
      data: entry,
    });
  } catch (err) {
    next(err);
  }
};

export const stopTimer = async (req, res, next) => {
  try {
    const entry = await TimeEntry.findOne({
      _id: req.params.id,
      userId: req.user._id,
      isTimerRunning: true,
    });

    if (!entry) {
      return res.status(404).json({
        success: false,
        message: 'Active timer not found.',
      });
    }

    const now = new Date();
    const durationMs = now.getTime() - new Date(entry.timerStartedAt).getTime();
    const durationHours = Math.max(0.1, parseFloat((durationMs / (1000 * 60 * 60)).toFixed(2)));

    entry.hours = durationHours;
    entry.isTimerRunning = false;
    entry.timerStartedAt = undefined;
    if (req.body.description) entry.description = req.body.description;

    await entry.save();

    res.json({
      success: true,
      message: `Timer stopped. Logged ${durationHours} hours.`,
      data: entry,
    });
  } catch (err) {
    next(err);
  }
};

export const submitTimesheets = async (req, res, next) => {
  try {
    const { entryIds } = req.body;

    const query = {
      organizationId: req.organizationId,
      userId: req.user._id,
      status: TIMESHEET_STATUS.DRAFT,
    };

    if (entryIds && entryIds.length > 0) {
      query._id = { $in: entryIds };
    }

    const result = await TimeEntry.updateMany(query, {
      status: TIMESHEET_STATUS.SUBMITTED,
    });

    res.json({
      success: true,
      message: `Submitted ${result.modifiedCount} time entries for approval.`,
    });
  } catch (err) {
    next(err);
  }
};

export const reviewTimeEntry = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { action, notes } = req.body; // action: 'approve' or 'reject'

    const entry = await TimeEntry.findOne({
      _id: id,
      organizationId: req.organizationId,
    }).populate('userId', 'name email');

    if (!entry) {
      return res.status(404).json({ success: false, message: 'Time entry not found.' });
    }

    const isApproved = action === 'approve';
    entry.status = isApproved ? TIMESHEET_STATUS.APPROVED : TIMESHEET_STATUS.REJECTED;
    entry.approvedById = req.user._id;
    entry.approvalNotes = notes || '';

    await entry.save();

    // Create notification for employee
    await Notification.create({
      organizationId: req.organizationId,
      recipientId: entry.userId._id,
      senderId: req.user._id,
      title: isApproved ? 'Timesheet Approved' : 'Timesheet Entry Rejected',
      message: `Your time entry for ${entry.hours} hours was ${entry.status.toLowerCase()} by ${req.user.name}.`,
      type: isApproved ? 'timesheet_approved' : 'timesheet_rejected',
      link: '/timesheets',
    });

    res.json({
      success: true,
      message: `Time entry ${entry.status.toLowerCase()}.`,
      data: entry,
    });
  } catch (err) {
    next(err);
  }
};

export const updateTimeEntry = async (req, res, next) => {
  try {
    const entry = await TimeEntry.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!entry) {
      return res.status(404).json({ success: false, message: 'Time entry not found.' });
    }

    const isOwner = String(entry.userId) === String(req.user._id);
    const isAdminOrPM = [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER].includes(req.user.role);
    if (!isOwner && !isAdminOrPM) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to edit this time entry.',
      });
    }

    if ([TIMESHEET_STATUS.APPROVED, TIMESHEET_STATUS.SUBMITTED].includes(entry.status)) {
      return res.status(403).json({
        success: false,
        message: `Timesheet entry is locked in '${entry.status}' status and cannot be edited.`,
      });
    }

    if (req.body.hours !== undefined && (Number.isNaN(parseFloat(req.body.hours)) || parseFloat(req.body.hours) <= 0)) {
      return res.status(400).json({ success: false, message: 'Hours must be greater than 0.' });
    }

    const fields = ['projectId', 'taskId', 'date', 'hours', 'description', 'isBillable'];
    const changedFields = [];
    fields.forEach((f) => {
      if (req.body[f] !== undefined) {
        const val =
          f === 'hours'
            ? parseFloat(req.body[f])
            : f === 'taskId'
            ? (req.body[f] || undefined)
            : req.body[f];
        if (String(entry[f] ?? '') !== String(val ?? '')) {
          changedFields.push(f);
        }
        entry[f] = val;
      }
    });

    await entry.save();

    const populated = await TimeEntry.findById(entry._id)
      .populate('userId', 'name email employeeId designation')
      .populate('projectId', 'name key')
      .populate('taskId', 'taskId title');

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateTimeEntry',
      entity: 'TimeEntry',
      outcome: 'ok',
      msg: `Updated time entry ${entry._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      message: 'Time entry updated successfully.',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteTimeEntry = async (req, res, next) => {
  try {
    const entry = await TimeEntry.findOneAndDelete({
      _id: req.params.id,
      organizationId: req.organizationId,
      userId: req.user._id,
      status: TIMESHEET_STATUS.DRAFT,
    });

    if (!entry) {
      return res.status(404).json({
        success: false,
        message: 'Time entry not found or cannot be deleted once submitted/approved.',
      });
    }

    res.json({
      success: true,
      message: 'Time entry deleted.',
    });
  } catch (err) {
    next(err);
  }
};
