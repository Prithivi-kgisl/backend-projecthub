import { Issue } from '../../models/Issue.js';
import { Project } from '../../models/Project.js';
import { Activity } from '../../models/Activity.js';
import { Notification } from '../../models/Notification.js';
import { emitToProject, emitToUser } from '../../sockets/socket.js';
import { BUG_STATUS, BUG_SEVERITY } from '../../config/constants.js';
import logger from '../../utils/logger.js';
import { assertProjectWriteAccess } from '../../utils/permissions.js';
import { validateSubprojectForProject } from '../../utils/classificationHelpers.js';
import { isNonEmptyString, safeTrim } from '../../utils/validation.js';

export const getIssues = async (req, res, next) => {
  try {
    const {
      projectId,
      subprojectId,
      assignedDeveloperId,
      status,
      severity,
      search,
      myIssues = 'false',
    } = req.query;

    const query = { organizationId: req.organizationId };

    if (projectId) query.projectId = projectId;
    if (subprojectId) query.subprojectId = subprojectId;
    if (status) query.status = status;
    if (severity) query.severity = severity;

    if (myIssues === 'true') {
      query.assignedDeveloperId = req.user._id;
    } else if (assignedDeveloperId) {
      query.assignedDeveloperId = assignedDeveloperId;
    }

    if (search) {
      query.$or = [
        { title: { $regex: search, $options: 'i' } },
        { issueId: { $regex: search, $options: 'i' } },
        { description: { $regex: search, $options: 'i' } },
      ];
    }

    const isPaginated = req.query.page !== undefined || req.query.limit !== undefined;
    const safePage = Math.max(1, parseInt(req.query.page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
    const skip = (safePage - 1) * safeLimit;

    let issueQuery = Issue.find(query)
      .populate('projectId', 'name key practiceGroup program')
      .populate('subprojectId', 'code name status')
      .populate('reportedById', 'name email designation')
      .populate('assignedDeveloperId', 'name email designation employeeId')
      .populate('relatedTaskId', 'title taskId')
      .sort({ createdAt: -1 });

    if (isPaginated) {
      issueQuery = issueQuery.skip(skip).limit(safeLimit);
    }

    const [issues, total] = await Promise.all([
      issueQuery,
      Issue.countDocuments(query),
    ]);

    res.json({
      success: true,
      data: issues,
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

export const getIssueById = async (req, res, next) => {
  try {
    const issue = await Issue.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('projectId', 'name key practiceGroup program')
      .populate('subprojectId', 'code name status')
      .populate('reportedById', 'name email designation employeeId')
      .populate('assignedDeveloperId', 'name email designation employeeId')
      .populate('relatedTaskId', 'title taskId')
      .populate('comments.authorId', 'name email designation');

    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found.' });
    }

    res.json({
      success: true,
      data: issue,
    });
  } catch (err) {
    next(err);
  }
};

export const createIssue = async (req, res, next) => {
  try {
    const {
      title,
      description,
      projectId,
      subprojectId,
      relatedTaskId,
      assignedDeveloperId,
      priority = 'Medium',
      severity = BUG_SEVERITY.MEDIUM,
      reproductionSteps = '',
    } = req.body;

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

    const count = await Issue.countDocuments({ organizationId: req.organizationId });
    const issueId = `BUG-${String(count + 101).padStart(3, '0')}`;

    const issue = await Issue.create({
      organizationId: req.organizationId,
      issueId,
      title,
      description,
      projectId,
      subprojectId: subprojectId || null,
      relatedTaskId: relatedTaskId || undefined,
      reportedById: req.user._id,
      assignedDeveloperId: assignedDeveloperId || undefined,
      priority,
      severity,
      status: BUG_STATUS.NEW,
      reproductionSteps,
    });

    emitToProject(projectId, 'issue_created', issue);
    if (assignedDeveloperId) {
      emitToUser(assignedDeveloperId, 'issue_assigned', issue);
      await Notification.create({
        organizationId: req.organizationId,
        recipientId: assignedDeveloperId,
        senderId: req.user._id,
        title: 'New Bug Assigned',
        message: `You were assigned to resolve ${issue.issueId}: "${issue.title}".`,
        type: 'bug_assigned',
        link: '/issues',
      });
    }

    await Activity.create({
      organizationId: req.organizationId,
      projectId,
      userId: req.user._id,
      action: 'created_bug',
      entityType: 'Issue',
      entityId: issue._id,
      details: `Reported issue ${issue.issueId} (${issue.severity})`,
    });

    res.status(201).json({
      success: true,
      message: 'Bug reported successfully',
      data: issue,
    });
  } catch (err) {
    next(err);
  }
};

export const quickCreateIssue = async (req, res, next) => {
  try {
    const { title, description, projectId } = req.body;

    let targetProject = null;
    if (projectId) {
      targetProject = await Project.findById(projectId);
    } else {
      targetProject = await Project.findOne({
        organizationId: req.organizationId,
        isArchived: false,
      });
    }

    if (!targetProject) {
      return res.status(400).json({ success: false, message: 'Invalid project ID.' });
    }
    if (!isNonEmptyString(title)) {
      return res.status(400).json({ success: false, message: 'Issue title is required.', field: 'title' });
    }
    const access = await assertProjectWriteAccess(req.user, targetProject._id, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message, field: 'projectId' });
    }

    const count = await Issue.countDocuments({ organizationId: req.organizationId });
    const issueId = `BUG-${String(count + 101).padStart(3, '0')}`;

    const issue = await Issue.create({
      organizationId: req.organizationId,
      issueId,
      title: safeTrim(title),
      description: description || 'Bug reported via quick-create',
      projectId: targetProject._id,
      reportedById: req.user._id,
      severity: BUG_SEVERITY.MEDIUM,
      status: BUG_STATUS.NEW,
    });

    res.status(201).json({
      success: true,
      data: issue,
    });
  } catch (err) {
    next(err);
  }
};

export const updateIssue = async (req, res, next) => {
  try {
    const issue = await Issue.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, issue.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    if (req.body.title !== undefined && !isNonEmptyString(req.body.title)) {
      return res.status(400).json({ success: false, message: 'Issue title cannot be empty.' });
    }

    const nextProjId = req.body.projectId || issue.projectId;
    if (req.body.subprojectId) {
      const subCheck = await validateSubprojectForProject({
        organizationId: req.organizationId,
        projectId: nextProjId,
        subprojectId: req.body.subprojectId,
      });
      if (subCheck.error) {
        return res.status(subCheck.status).json({ success: false, message: subCheck.error, field: 'subprojectId' });
      }
    }

    const fields = [
      'title',
      'description',
      'projectId',
      'subprojectId',
      'assignedDeveloperId',
      'priority',
      'severity',
      'status',
      'reproductionSteps',
    ];

    const changedFields = [];
    fields.forEach((f) => {
      if (req.body[f] !== undefined) {
        const val =
          f === 'title'
            ? String(req.body[f]).trim()
            : f === 'assignedDeveloperId'
            ? (req.body[f] || undefined)
            : f === 'subprojectId'
            ? (req.body[f] || null)
            : req.body[f];
        if (String(issue[f] ?? '') !== String(val ?? '')) {
          changedFields.push(f);
        }
        issue[f] = val;
      }
    });

    await issue.save();

    emitToProject(issue.projectId, 'issue_updated', issue);

    const populated = await Issue.findById(issue._id)
      .populate('projectId', 'name key practiceGroup program')
      .populate('subprojectId', 'code name status')
      .populate('reportedById', 'name email designation')
      .populate('assignedDeveloperId', 'name email designation employeeId');

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateIssue',
      entity: 'Issue',
      outcome: 'ok',
      msg: `Updated issue ${issue._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      message: 'Issue updated successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const addIssueComment = async (req, res, next) => {
  try {
    const { comment } = req.body;
    const issue = await Issue.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, issue.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }
    if (!isNonEmptyString(comment)) {
      return res.status(400).json({ success: false, message: 'Comment text is required.' });
    }

    issue.comments.push({
      authorId: req.user._id,
      comment: safeTrim(comment),
      createdAt: new Date(),
    });

    await issue.save();

    const populated = await Issue.findById(issue._id)
      .populate('comments.authorId', 'name email designation');

    res.status(201).json({
      success: true,
      data: populated.comments[populated.comments.length - 1],
    });
  } catch (err) {
    next(err);
  }
};

export const deleteIssue = async (req, res, next) => {
  try {
    const issue = await Issue.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!issue) {
      return res.status(404).json({ success: false, message: 'Issue not found.' });
    }

    const access = await assertProjectWriteAccess(req.user, issue.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    await issue.deleteOne();

    res.json({
      success: true,
      message: 'Issue deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};
