import path from 'path';
import fs from 'fs';
import { ProblemStatement } from '../../models/ProblemStatement.js';
import { Project } from '../../models/Project.js';
import { ProjectMember } from '../../models/ProjectMember.js';
import { SolutionProposal } from '../../models/SolutionProposal.js';
import { Counter } from '../../models/Counter.js';
import logger from '../../utils/logger.js';
import { isNonEmptyString, safeTrim } from '../../utils/validation.js';
import { assertProjectWriteAccess, isAdminRole } from '../../utils/permissions.js';
import {
  validateSubprojectForProject,
  findProjectIdsByClassification,
  buildClassificationSnapshot,
} from '../../utils/classificationHelpers.js';

// Helper to check user project membership (strictly Admin or member/PM of that project)
export const checkProjectAccess = async (userId, userRole, projectId, organizationId) => {
  const access = await assertProjectWriteAccess({ _id: userId, role: userRole }, projectId, organizationId);
  return access.allowed;
};

export const getProblemStatements = async (req, res, next) => {
  const start = Date.now();
  try {
    const {
      projectId,
      subprojectId,
      practiceGroupCode,
      functionCode,
      programCode,
      status,
      priority,
      category,
      search,
      page = 1,
      limit = 10,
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

    if (status) query.status = status;
    if (priority) query.priority = priority;
    if (category) query.category = category;

    if (isNonEmptyString(search)) {
      const cleanSearch = safeTrim(search);
      const esc = cleanSearch.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
      const psMatch = cleanSearch.match(/^(?:ps[-_\s]*)?(\d+)$/i);
      const snapshotOr = [
        { statementId: { $regex: esc, $options: 'i' } },
        { title: { $regex: cleanSearch, $options: 'i' } },
        { description: { $regex: cleanSearch, $options: 'i' } },
        { clientName: { $regex: cleanSearch, $options: 'i' } },
        { 'classificationSnapshot.projectKey': { $regex: esc, $options: 'i' } },
        { 'classificationSnapshot.practiceGroupCode': { $regex: esc, $options: 'i' } },
        { 'classificationSnapshot.functionCode': { $regex: esc, $options: 'i' } },
        { 'classificationSnapshot.programCode': { $regex: esc, $options: 'i' } },
        { 'classificationSnapshot.subprojectCode': { $regex: esc, $options: 'i' } },
      ];
      if (psMatch) {
        snapshotOr.unshift({ seq: parseInt(psMatch[1], 10) });
      }
      query.$or = snapshotOr;
    }

    // Same-for-all-roles visibility on read (create/edit/delete remain member-gated)
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (safePage - 1) * safeLimit;

    const [statements, total] = await Promise.all([
      ProblemStatement.find(query)
        .populate('projectId', 'name key clientName practiceGroup function program projectManagerId')
        .populate('subprojectId', 'name code')
        .populate('identifiedById', 'name email employeeId role')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      ProblemStatement.countDocuments(query),
    ]);

    res.json({
      success: true,
      data: statements,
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

export const createProblemStatement = async (req, res, next) => {
  try {
    const { projectId, subprojectId, title, description, priority, category } = req.body;

    if (!projectId || !isNonEmptyString(title) || !isNonEmptyString(description)) {
      return res.status(400).json({
        success: false,
        message: 'Project, Title, and Description are required',
      });
    }

    const project = await Project.findOne({
      _id: projectId,
      organizationId: req.organizationId,
    });

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Project not found in your organization',
      });
    }

    const access = await assertProjectWriteAccess(req.user, projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({
        success: false,
        message: access.message,
      });
    }

    let subprojectDoc = null;
    if (subprojectId) {
      const subCheck = await validateSubprojectForProject({
        organizationId: req.organizationId,
        projectId,
        subprojectId,
      });
      if (subCheck.error) {
        return res.status(subCheck.status).json({
          success: false,
          message: subCheck.error,
          field: 'subprojectId',
        });
      }
      subprojectDoc = subCheck.subproject;
    }

    // Auto-generate statement ID (PS-XXX) using atomic counter
    const counter = await Counter.findByIdAndUpdate(
      { _id: 'problem_statement' },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    const seq = counter.seq;
    const statementId = `PS-${String(seq).padStart(3, '0')}`;

    const statement = await ProblemStatement.create({
      organizationId: req.organizationId,
      statementId,
      seq,
      projectId,
      subprojectId: subprojectId || null,
      clientName: project.clientName || '',
      classificationSnapshot: buildClassificationSnapshot(project, subprojectDoc),
      title: safeTrim(title),
      description: safeTrim(description),
      identifiedById: req.user._id,
      priority: priority || 'Medium',
      category: category || 'Process Inefficiency',
      status: 'Open',
    });

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'createProblemStatement',
      entity: statement.statementId,
      outcome: 'ok',
      msg: `Created problem statement ${statement.statementId}`,
    });

    res.status(201).json({
      success: true,
      data: statement,
      message: 'Problem statement created successfully',
    });
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'createProblemStatement', outcome: 'error', msg: err.message });
    next(err);
  }
};

export const getProblemStatementById = async (req, res, next) => {
  try {
    const statement = await ProblemStatement.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('projectId', 'name key clientName practiceGroup function program projectManagerId')
      .populate('subprojectId', 'name code')
      .populate('identifiedById', 'name email employeeId role')
      .lean();

    if (!statement) {
      return res.status(404).json({
        success: false,
        message: 'Problem statement not found',
      });
    }

    // Find linked proposals
    const linkedProposals = await SolutionProposal.find({
      problemStatementId: statement._id,
      organizationId: req.organizationId,
    })
      .select('proposalId title status priority createdAt')
      .lean();

    res.json({
      success: true,
      data: {
        ...statement,
        linkedProposals,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const updateProblemStatement = async (req, res, next) => {
  try {
    const statement = await ProblemStatement.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!statement) {
      return res.status(404).json({
        success: false,
        message: 'Problem statement not found',
      });
    }

    const access = await assertProjectWriteAccess(req.user, statement.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({
        success: false,
        message: access.message,
      });
    }

    const isCreator = String(statement.identifiedById) === String(req.user._id);
    const isAdmin = isAdminRole(req.user);

    if (!isCreator && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'Only the creator or an administrator can update this problem statement',
      });
    }

    const { title, description, priority, category, status } = req.body;
    const changedFields = [];
    if (isNonEmptyString(title) && safeTrim(title) !== statement.title) { statement.title = safeTrim(title); changedFields.push('title'); }
    if (isNonEmptyString(description) && safeTrim(description) !== statement.description) { statement.description = safeTrim(description); changedFields.push('description'); }
    if (priority && priority !== statement.priority) { statement.priority = priority; changedFields.push('priority'); }
    if (category && category !== statement.category) { statement.category = category; changedFields.push('category'); }
    if (status && status !== statement.status) { statement.status = status; changedFields.push('status'); }

    await statement.save();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateProblemStatement',
      entity: 'ProblemStatement',
      outcome: 'ok',
      msg: `Updated problem statement ${statement._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      data: statement,
      message: 'Problem statement updated successfully',
    });
  } catch (err) {
    next(err);
  }
};

export const deleteProblemStatement = async (req, res, next) => {
  try {
    const statement = await ProblemStatement.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!statement) {
      return res.status(404).json({
        success: false,
        message: 'Problem statement not found',
      });
    }

    const access = await assertProjectWriteAccess(req.user, statement.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({
        success: false,
        message: access.message,
      });
    }

    const isCreator = String(statement.identifiedById) === String(req.user._id);
    const isAdmin = isAdminRole(req.user);

    if (!isCreator && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to delete this problem statement',
      });
    }

    // Check if linked to active or approved proposal
    const activeProposal = await SolutionProposal.findOne({
      problemStatementId: statement._id,
      status: { $in: ['Submitted', 'Pending PM Approval', 'Pending Admin Approval', 'Approved'] },
    });

    if (activeProposal) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete problem statement because it is linked to active proposal ${activeProposal.proposalId}`,
      });
    }

    await statement.deleteOne();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'deleteProblemStatement',
      entity: statement.statementId,
      outcome: 'ok',
      msg: `Deleted problem statement ${statement.statementId}`,
    });

    res.json({
      success: true,
      message: 'Problem statement deleted successfully',
    });
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'deleteProblemStatement', entity: req.params.id, outcome: 'error', msg: err.message });
    next(err);
  }
};

export const uploadProblemStatementDocument = async (req, res, next) => {
  const start = Date.now();
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    const statement = await ProblemStatement.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!statement) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(404).json({ success: false, message: 'Problem statement not found' });
    }

    const access = await assertProjectWriteAccess(req.user, statement.projectId, req.organizationId);
    if (!access.allowed) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(access.status).json({ success: false, message: access.message });
    }

    if (!statement.documents) statement.documents = [];
    if (statement.documents.length >= 10) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({ success: false, message: 'Maximum limit of 10 documents per problem statement reached' });
    }

    const docEntry = {
      originalName: req.file.originalname,
      fileName: req.file.filename,
      fileUrl: `/uploads/${req.file.filename}`,
      fileType: req.file.mimetype,
      fileSize: req.file.size,
      uploadedById: req.user._id,
      uploadedAt: new Date(),
    };

    statement.documents.push(docEntry);
    await statement.save();

    const createdDoc = statement.documents[statement.documents.length - 1];

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'uploadProblemStatementDocument',
      entity: statement.statementId,
      outcome: 'ok',
      ms: Date.now() - start,
      msg: `Uploaded document ${createdDoc.originalName} (${createdDoc.fileSize} bytes)`,
    });

    res.status(201).json({
      success: true,
      data: createdDoc,
      message: 'Document uploaded successfully',
    });
  } catch (err) {
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    logger.error({ reqId: req.id, user: req.user?._id, action: 'uploadProblemStatementDocument', outcome: 'error', ms: Date.now() - start, msg: err.message });
    next(err);
  }
};

export const downloadProblemStatementDocument = async (req, res, next) => {
  const start = Date.now();
  try {
    const statement = await ProblemStatement.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!statement) {
      return res.status(404).json({ success: false, message: 'Problem statement not found' });
    }

    const doc = (statement.documents || []).id(req.params.docId) ||
      (statement.documents || []).find(d => String(d._id) === String(req.params.docId));

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    const filePath = path.resolve('uploads', doc.fileName);
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'File not found on storage server' });
    }

    logger.info({
      reqId: req.id,
      user: req.user?._id,
      role: req.user?.role,
      action: 'downloadProblemStatementDocument',
      entity: doc._id,
      outcome: 'ok',
      ms: Date.now() - start,
      msg: `Serving document: ${doc.originalName} (inline=${req.query.inline || false})`,
    });

    if (req.query.inline === 'true') {
      res.setHeader('Content-Disposition', `inline; filename="${doc.originalName}"`);
      res.setHeader('Content-Type', doc.fileType || 'application/octet-stream');
      res.sendFile(filePath);
    } else {
      res.download(filePath, doc.originalName);
    }
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'downloadProblemStatementDocument', outcome: 'error', ms: Date.now() - start, msg: err.message });
    next(err);
  }
};

export const deleteProblemStatementDocument = async (req, res, next) => {
  try {
    const statement = await ProblemStatement.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!statement) {
      return res.status(404).json({ success: false, message: 'Problem statement not found' });
    }

    const access = await assertProjectWriteAccess(req.user, statement.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    const docIndex = (statement.documents || []).findIndex(d => String(d._id) === String(req.params.docId));
    if (docIndex === -1) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    const doc = statement.documents[docIndex];
    const filePath = path.resolve('uploads', doc.fileName);
    if (fs.existsSync(filePath)) {
      try { fs.unlinkSync(filePath); } catch (e) {}
    }

    statement.documents.splice(docIndex, 1);
    await statement.save();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'deleteProblemStatementDocument',
      entity: req.params.docId,
      outcome: 'ok',
      msg: `Deleted document ${doc.originalName}`,
    });

    res.json({
      success: true,
      message: 'Document deleted successfully',
    });
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'deleteProblemStatementDocument', outcome: 'error', msg: err.message });
    next(err);
  }
};
