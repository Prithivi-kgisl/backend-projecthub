import path from 'path';
import fs from 'fs';
import ExcelJS from 'exceljs';
import { SolutionProposal, PROPOSAL_STATUS } from '../../models/SolutionProposal.js';
import { ProblemStatement } from '../../models/ProblemStatement.js';
import { Subproject } from '../../models/Subproject.js';
import { ProposalDocument, DOCUMENT_CATEGORY } from '../../models/ProposalDocument.js';
import { ProposalComment } from '../../models/ProposalComment.js';
import { ProposalApprovalHistory, PROPOSAL_ACTION } from '../../models/ProposalApprovalHistory.js';
import { Project } from '../../models/Project.js';
import { ProjectMember } from '../../models/ProjectMember.js';
import { User } from '../../models/User.js';
import { Counter } from '../../models/Counter.js';
import logger from '../../utils/logger.js';
import { sendFinalApprovalEmail } from '../../services/emailService.js';
import { generateProposalPdfBuffer } from '../../utils/pdfGenerator.js';
import { isAdminRole, isApproverRole, assertProjectWriteAccess } from '../../utils/permissions.js';
import { isNonEmptyString, safeTrim, sanitizeExcelCell } from '../../utils/validation.js';
import {
  validateSubprojectForProject,
  findProjectIdsByClassification,
  buildClassificationSnapshot,
} from '../../utils/classificationHelpers.js';

function buildProposalListFilter(req, paramsSource = req.query) {
  const {
    search,
    projectId,
    subprojectId,
    practiceGroupCode,
    functionCode,
    programCode,
    status,
    priority,
    proposedById,
    projectManagerId,
    startDate,
    endDate,
  } = paramsSource;
  return {
    search,
    projectId,
    subprojectId,
    practiceGroupCode,
    functionCode,
    programCode,
    status,
    priority,
    proposedById,
    projectManagerId,
    startDate,
    endDate,
  };
}

async function resolveProposalMongoQuery(organizationId, filters) {
  const query = { organizationId };
  const classProjIds = await findProjectIdsByClassification({
    organizationId,
    practiceGroupCode: filters.practiceGroupCode,
    functionCode: filters.functionCode,
    programCode: filters.programCode,
  });

  if (filters.projectId && classProjIds !== null) {
    const allowed = new Set(classProjIds.map(String));
    query.projectId = allowed.has(String(filters.projectId)) ? filters.projectId : { $in: [] };
  } else if (filters.projectId) {
    query.projectId = filters.projectId;
  } else if (classProjIds !== null) {
    query.projectId = { $in: classProjIds };
  }

  if (filters.subprojectId) query.subprojectId = filters.subprojectId;
  if (filters.status) {
    if (filters.status === 'Pending Approval' || filters.status === 'pending_review') {
      query.status = { $in: ['Pending Approval', 'Pending PM Approval', 'Pending Admin Approval', 'Submitted'] };
    } else {
      query.status = filters.status;
    }
  }
  if (filters.priority) query.priority = filters.priority;
  if (filters.proposedById) query.proposedById = filters.proposedById;
  if (filters.projectManagerId) query.projectManagerId = filters.projectManagerId;

  if (filters.startDate || filters.endDate) {
    query.createdAt = {};
    if (filters.startDate) query.createdAt.$gte = new Date(filters.startDate);
    if (filters.endDate) query.createdAt.$lte = new Date(filters.endDate);
  }

  if (isNonEmptyString(filters.search)) {
    const cleanSearch = safeTrim(filters.search);
    const esc = cleanSearch.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&');
    const spMatch = cleanSearch.match(/^(?:sp[-_\s]*)?(\d+)$/i);
    const searchOr = [
      { proposalId: { $regex: esc, $options: 'i' } },
      { title: { $regex: cleanSearch, $options: 'i' } },
      { clientName: { $regex: cleanSearch, $options: 'i' } },
      { painPoint: { $regex: cleanSearch, $options: 'i' } },
      { 'classificationSnapshot.projectKey': { $regex: esc, $options: 'i' } },
      { 'classificationSnapshot.projectName': { $regex: cleanSearch, $options: 'i' } },
      { 'classificationSnapshot.practiceGroupCode': { $regex: esc, $options: 'i' } },
      { 'classificationSnapshot.functionCode': { $regex: esc, $options: 'i' } },
      { 'classificationSnapshot.programCode': { $regex: esc, $options: 'i' } },
      { 'classificationSnapshot.subprojectCode': { $regex: esc, $options: 'i' } },
    ];
    if (spMatch) {
      searchOr.unshift({ seq: parseInt(spMatch[1], 10) });
    }
    query.$or = searchOr;
  }

  return query;
}

// Helper to record audit history
export const logProposalHistory = async ({
  organizationId,
  proposalId,
  action,
  user,
  previousStatus = '',
  newStatus = '',
  comment = '',
  metadata = {},
}) => {
  try {
    await ProposalApprovalHistory.create({
      organizationId,
      proposalId,
      action,
      userId: user._id,
      userRole: user.role,
      previousStatus,
      newStatus,
      comment,
      metadata,
      timestamp: new Date(),
    });
  } catch (err) {
    console.error('[ProposalHistory] Failed to log audit entry:', err.message);
  }
};

/**
 * GET /api/v1/proposals
 * List proposals with search, filters, pagination, and role-based visibility
 */
export const getProposals = async (req, res, next) => {
  const start = Date.now();
  try {
    const {
      sortBy = 'createdAt',
      sortOrder = 'desc',
      page = 1,
      limit = 10,
    } = req.query;

    const query = await resolveProposalMongoQuery(
      req.organizationId,
      buildProposalListFilter(req, req.query)
    );

    // Role-based visibility: every logged-in role sees all proposals in Overview and All Proposals.
    // Explicit filter overrides (e.g. proposedById for My Proposals) are respected.

    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (safePage - 1) * safeLimit;

    const sortDirection = sortOrder === 'asc' ? 1 : -1;
    const sortOptions = { [sortBy]: sortDirection };
    if (sortBy !== '_id') {
      sortOptions._id = -1;
    }

    const [proposals, total] = await Promise.all([
      SolutionProposal.find(query)
        .populate('projectId', 'name key clientName projectManagerId practiceGroup function program')
        .populate('subprojectId', 'name code')
        .populate('proposedById', 'name email employeeId role')
        .populate('projectManagerId', 'name email employeeId role')
        .populate('problemStatementId', 'statementId title')
        .sort(sortOptions)
        .skip(skip)
        .limit(safeLimit)
        .lean(),
      SolutionProposal.countDocuments(query),
    ]);

    // Attach document counts
    const proposalIds = proposals.map((p) => p._id);
    const docCounts = await ProposalDocument.aggregate([
      { $match: { proposalId: { $in: proposalIds } } },
      { $group: { _id: { proposalId: '$proposalId', category: '$category' }, count: { $sum: 1 } } },
    ]);

    const docMap = {};
    for (const item of docCounts) {
      const pid = String(item._id.proposalId);
      if (!docMap[pid]) docMap[pid] = { PROBLEM_STATEMENT: 0, SOLUTION: 0 };
      docMap[pid][item._id.category] = item.count;
    }

    const enhanced = proposals.map((p) => ({
      ...p,
      documentCounts: docMap[String(p._id)] || { PROBLEM_STATEMENT: 0, SOLUTION: 0 },
    }));

    const duration = Date.now() - start;
    if (duration > 1000) {
      logger.warn({ reqId: req.id, user: req.user?._id, role: req.user?.role, action: 'getProposals', outcome: 'ok', ms: duration, msg: `Slow query (${duration}ms) returning ${proposals.length} of ${total}` });
    } else {
      logger.info({ reqId: req.id, user: req.user?._id, role: req.user?.role, action: 'getProposals', outcome: 'ok', ms: duration, msg: `Fetched ${proposals.length} proposals (page ${safePage})` });
    }

    res.json({
      success: true,
      data: enhanced,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.ceil(total / safeLimit) || 1,
      },
    });
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'getProposals', outcome: 'error', ms: Date.now() - start, msg: err.message });
    next(err);
  }
};

/**
 * GET /api/v1/proposals/stats
 * Dashboard aggregation across matching records
 */
export const getProposalStats = async (req, res, next) => {
  const start = Date.now();
  try {
    const groupBy = ['project', 'practiceGroup', 'program'].includes(req.query.groupBy)
      ? req.query.groupBy
      : 'project';

    const match = await resolveProposalMongoQuery(
      req.organizationId,
      buildProposalListFilter(req, req.query)
    );

    const statusSegFields = {
      count: { $sum: 1 },
      draftCount: { $sum: { $cond: [{ $eq: ['$status', 'Draft'] }, 1, 0] } },
      pendingCount: {
        $sum: {
          $cond: [
            {
              $in: [
                '$status',
                ['Pending Approval', 'Pending PM Approval', 'Pending Admin Approval', 'Submitted'],
              ],
            },
            1,
            0,
          ],
        },
      },
      approvedCount: { $sum: { $cond: [{ $eq: ['$status', 'Approved'] }, 1, 0] } },
      revisionCount: { $sum: { $cond: [{ $eq: ['$status', 'Revision Required'] }, 1, 0] } },
      rejectedCount: { $sum: { $cond: [{ $eq: ['$status', 'Rejected'] }, 1, 0] } },
    };

    const groupedPipeline =
      groupBy === 'project'
        ? [
            { $match: match },
            { $group: { _id: '$projectId', ...statusSegFields } },
            { $sort: { count: -1 } },
            { $limit: 8 },
            {
              $lookup: {
                from: 'projects',
                localField: '_id',
                foreignField: '_id',
                as: 'project',
              },
            },
            { $unwind: { path: '$project', preserveNullAndEmptyArrays: true } },
            {
              $project: {
                projectId: '$_id',
                groupKey: '$project.key',
                name: '$project.name',
                key: '$project.key',
                count: 1,
                byStatus: {
                  Draft: '$draftCount',
                  'Pending Approval': '$pendingCount',
                  Approved: '$approvedCount',
                  'Revision Required': '$revisionCount',
                  Rejected: '$rejectedCount',
                },
              },
            },
          ]
        : [
            { $match: match },
            {
              $lookup: {
                from: 'projects',
                localField: 'projectId',
                foreignField: '_id',
                as: 'project',
              },
            },
            { $unwind: { path: '$project', preserveNullAndEmptyArrays: true } },
            {
              $group: {
                _id:
                  groupBy === 'practiceGroup'
                    ? {
                        code: { $ifNull: ['$project.practiceGroup.code', 'UNCLASSIFIED'] },
                        name: { $ifNull: ['$project.practiceGroup.name', 'Unclassified'] },
                      }
                    : {
                        code: { $ifNull: ['$project.program.code', 'UNCLASSIFIED'] },
                        name: { $ifNull: ['$project.program.name', 'Unclassified'] },
                      },
                ...statusSegFields,
              },
            },
            { $sort: { count: -1 } },
            { $limit: 8 },
            {
              $project: {
                groupKey: '$_id.code',
                key: '$_id.code',
                name: {
                  $cond: [
                    { $eq: ['$_id.code', ''] },
                    'Unclassified',
                    '$_id.name',
                  ],
                },
                count: 1,
                byStatus: {
                  Draft: '$draftCount',
                  'Pending Approval': '$pendingCount',
                  Approved: '$approvedCount',
                  'Revision Required': '$revisionCount',
                  Rejected: '$rejectedCount',
                },
              },
            },
          ];

    const [statusStats, projectStats, monthlyStats, recentSubmitted, recentApproved] = await Promise.all([
      // Totals by Status
      SolutionProposal.aggregate([
        { $match: match },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),

      // Portfolio Breakdown (Project | Practice Group | Program)
      SolutionProposal.aggregate(groupedPipeline),

      // Monthly Trend (Last 6 Months)
      SolutionProposal.aggregate([
        {
          $match: {
            ...match,
            createdAt: { $gte: new Date(Date.now() - 180 * 24 * 60 * 60 * 1000) },
          },
        },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' },
              status: '$status',
            },
            count: { $sum: 1 },
          },
        },
        { $sort: { '_id.year': 1, '_id.month': 1 } },
      ]),

      // Recently Submitted
      SolutionProposal.find({
        ...match,
        status: { $in: ['Pending Approval', 'Submitted', 'Pending PM Approval', 'Pending Admin Approval'] },
      })
        .populate('projectId', 'name key')
        .populate('proposedById', 'name email')
        .sort({ submissionDate: -1, updatedAt: -1 })
        .limit(5)
        .lean(),

      // Recently Approved
      SolutionProposal.find({
        ...match,
        status: 'Approved',
      })
        .populate('projectId', 'name key')
        .populate('proposedById', 'name email')
        .sort({ 'approval.reviewedAt': -1, 'adminApproval.reviewedAt': -1, updatedAt: -1 })
        .limit(5)
        .lean(),
    ]);

    // Format status map
    const byStatus = {
      Total: 0,
      Draft: 0,
      'Pending Approval': 0,
      Approved: 0,
      Rejected: 0,
      'Revision Required': 0,
    };

    statusStats.forEach((s) => {
      if (
        s._id === 'Pending PM Approval' ||
        s._id === 'Pending Admin Approval' ||
        s._id === 'Submitted' ||
        s._id === 'Pending Approval'
      ) {
        byStatus['Pending Approval'] += s.count;
      } else if (byStatus[s._id] !== undefined) {
        byStatus[s._id] += s.count;
      }
      byStatus.Total += s.count;
    });

    const pendingReviewCount = byStatus['Pending Approval'];

    const duration = Date.now() - start;
    if (duration > 1000) {
      logger.warn({ reqId: req.id, user: req.user?._id, role: req.user?.role, action: 'getProposalStats', outcome: 'ok', ms: duration, msg: `Slow stats query (${duration}ms)` });
    } else {
      logger.info({ reqId: req.id, user: req.user?._id, role: req.user?.role, action: 'getProposalStats', outcome: 'ok', ms: duration, msg: `Computed stats: total=${byStatus.Total}, pending=${pendingReviewCount}` });
    }

    res.json({
      success: true,
      data: {
        byStatus,
        pendingReviewCount,
        groupBy,
        byProject: projectStats,
        monthlyTrend: monthlyStats,
        recentSubmitted,
        recentApproved,
      },
    });
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'getProposalStats', outcome: 'error', ms: Date.now() - start, msg: err.message });
    next(err);
  }
};

/**
 * GET /api/v1/proposals/export-excel
 * Stream filtered proposals as an Excel spreadsheet using ExcelJS
 */
export const exportProposalsExcel = async (req, res, next) => {
  const start = Date.now();
  try {
    const {
      sortBy = 'createdAt',
      sortOrder = 'desc',
    } = req.query;

    const query = await resolveProposalMongoQuery(
      req.organizationId,
      buildProposalListFilter(req, req.query)
    );

    const sortDirection = sortOrder === 'asc' ? 1 : -1;
    const sortOptions = { [sortBy]: sortDirection };
    if (sortBy !== '_id') sortOptions._id = -1;

    const proposals = await SolutionProposal.find(query)
      .populate('projectId', 'name key clientName practiceGroup function program')
      .populate('subprojectId', 'name code')
      .populate('proposedById', 'name email employeeId')
      .populate('projectManagerId', 'name email employeeId')
      .sort(sortOptions)
      .lean();

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'ProjectHub';
    workbook.created = new Date();
    const sheet = workbook.addWorksheet('Solution Proposals', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'Proposal ID', key: 'proposalId', width: 14 },
      { header: 'Title', key: 'title', width: 36 },
      { header: 'Practice Group Code', key: 'pgCode', width: 18 },
      { header: 'Practice Group', key: 'pgName', width: 22 },
      { header: 'Function Code', key: 'fnCode', width: 16 },
      { header: 'Function', key: 'fnName', width: 22 },
      { header: 'Program Code', key: 'progCode', width: 16 },
      { header: 'Program', key: 'progName', width: 26 },
      { header: 'Project Key', key: 'projectKey', width: 14 },
      { header: 'Project Name', key: 'project', width: 28 },
      { header: 'Sub Project Code', key: 'subCode', width: 16 },
      { header: 'Sub Project Name', key: 'subproject', width: 22 },
      { header: 'Client', key: 'client', width: 22 },
      { header: 'Proposed By', key: 'proposedBy', width: 26 },
      { header: 'Project Manager', key: 'pm', width: 26 },
      { header: 'Status', key: 'status', width: 18 },
      { header: 'Priority', key: 'priority', width: 14 },
      { header: 'Category', key: 'category', width: 22 },
      { header: 'Created Date', key: 'createdAt', width: 18 },
      { header: 'Submission Date', key: 'submissionDate', width: 18 },
      { header: 'Last Updated', key: 'updatedAt', width: 18 },
    ];

    // Style the header row
    const headerRow = sheet.getRow(1);
    headerRow.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' },
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
    headerRow.height = 26;

    proposals.forEach((p) => {
      const snap = p.classificationSnapshot || {};
      const row = sheet.addRow({
        proposalId: sanitizeExcelCell(p.proposalId),
        title: sanitizeExcelCell(p.title),
        pgCode: sanitizeExcelCell(snap.practiceGroupCode || p.projectId?.practiceGroup?.code || '—'),
        pgName: sanitizeExcelCell(snap.practiceGroupName || p.projectId?.practiceGroup?.name || '—'),
        fnCode: sanitizeExcelCell(snap.functionCode || p.projectId?.function?.code || '—'),
        fnName: sanitizeExcelCell(snap.functionName || p.projectId?.function?.name || '—'),
        progCode: sanitizeExcelCell(snap.programCode || p.projectId?.program?.code || '—'),
        progName: sanitizeExcelCell(snap.programName || p.projectId?.program?.name || '—'),
        projectKey: sanitizeExcelCell(snap.projectKey || p.projectId?.key || '—'),
        project: sanitizeExcelCell(snap.projectName || p.projectId?.name || '—'),
        subCode: sanitizeExcelCell(snap.subprojectCode || p.subprojectId?.code || '—'),
        subproject: sanitizeExcelCell(snap.subprojectName || p.subprojectId?.name || '—'),
        client: sanitizeExcelCell(p.clientName || p.projectId?.clientName || '—'),
        proposedBy: sanitizeExcelCell(p.proposedById ? `${p.proposedById.name} (${p.proposedById.email || ''})` : '—'),
        pm: sanitizeExcelCell(p.projectManagerId ? `${p.projectManagerId.name} (${p.projectManagerId.email || ''})` : '—'),
        status: sanitizeExcelCell(p.status),
        priority: sanitizeExcelCell(p.priority),
        category: sanitizeExcelCell(p.category || '—'),
        createdAt: p.createdAt ? new Date(p.createdAt).toISOString().replace('T', ' ').substring(0, 16) : '—',
        submissionDate: p.submissionDate ? new Date(p.submissionDate).toISOString().replace('T', ' ').substring(0, 16) : '—',
        updatedAt: p.updatedAt ? new Date(p.updatedAt).toISOString().replace('T', ' ').substring(0, 16) : '—',
      });
      row.alignment = { vertical: 'middle' };
      row.font = { name: 'Calibri', size: 10 };
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="solution_proposals_export.xlsx"');

    await workbook.xlsx.write(res);
    res.end();

    const duration = Date.now() - start;
    logger.info({
      reqId: req.id,
      user: req.user?._id,
      role: req.user?.role,
      action: 'exportProposalsExcel',
      outcome: 'ok',
      ms: duration,
      msg: `Exported ${proposals.length} proposals to Excel`,
    });
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'exportProposalsExcel', outcome: 'error', ms: Date.now() - start, msg: err.message });
    next(err);
  }
};

/**
 * POST /api/v1/proposals
 * Create a draft proposal
 */
export const createProposal = async (req, res, next) => {
  const start = Date.now();
  try {
    const {
      projectId,
      subprojectId,
      problemStatementId,
      title,
      painPoint,
      description,
      currentProcess,
      expectedImprovement,
      priority = 'Medium',
      category = 'Process Inefficiency',
      stages = {},
      submitImmediately = false,
    } = req.body;

    if (!projectId || !isNonEmptyString(title)) {
      return res.status(400).json({
        success: false,
        message: 'Project and Proposal Title are required',
      });
    }

    if (submitImmediately && !isNonEmptyString(painPoint)) {
      return res.status(400).json({
        success: false,
        message: 'Pain Point / Problem Description is required before submitting for approval',
      });
    }

    const project = await Project.findOne({
      _id: projectId,
      organizationId: req.organizationId,
    });

    if (!project) {
      return res.status(404).json({
        success: false,
        message: 'Selected project not found in your organization',
      });
    }

    // Allow any authenticated user in the organization to create proposals on projects
    // (open creation across roles)

    // Validate subproject belongs to this project if provided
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
        });
      }
      subprojectDoc = subCheck.subproject;
    }

    // Auto-generate proposal ID (SP-XXX) using atomic counter
    const counter = await Counter.findByIdAndUpdate(
      { _id: 'proposal' },
      { $inc: { seq: 1 } },
      { new: true, upsert: true }
    );
    const seq = counter.seq;
    const proposalId = `SP-${String(seq).padStart(3, '0')}`;

    const proposal = await SolutionProposal.create({
      organizationId: req.organizationId,
      proposalId,
      seq,
      projectId,
      subprojectId: subprojectId || null,
      problemStatementId: problemStatementId || null,
      clientName: project.clientName || '',
      proposedById: req.user._id,
      projectManagerId: project.projectManagerId,
      classificationSnapshot: buildClassificationSnapshot(project, subprojectDoc),
      title: safeTrim(title),
      painPoint: safeTrim(painPoint),
      description: safeTrim(description),
      currentProcess: safeTrim(currentProcess),
      expectedImprovement: safeTrim(expectedImprovement),
      priority,
      category,
      stages: {
        problemIdentification: stages.problemIdentification || {},
        rootCause: stages.rootCause || {},
        proposedSolution: stages.proposedSolution || {},
        technicalApproach: stages.technicalApproach || {},
        riskAssessment: stages.riskAssessment || {},
        resourcesAndEstimation: stages.resourcesAndEstimation || {},
        expectedBenefits: stages.expectedBenefits || {},
      },
      status: submitImmediately ? PROPOSAL_STATUS.PENDING_APPROVAL : PROPOSAL_STATUS.DRAFT,
      submissionDate: submitImmediately ? new Date() : null,
    });

    // If linked to problem statement, update statement count & status
    if (problemStatementId) {
      await ProblemStatement.findByIdAndUpdate(problemStatementId, {
        $inc: { linkedProposalCount: 1 },
        status: 'Linked to Proposal',
      });
    }

    await logProposalHistory({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      action: submitImmediately ? PROPOSAL_ACTION.SUBMITTED : PROPOSAL_ACTION.CREATED,
      user: req.user,
      newStatus: submitImmediately ? PROPOSAL_STATUS.PENDING_APPROVAL : PROPOSAL_STATUS.DRAFT,
      comment: submitImmediately ? 'Proposal created and submitted for approval' : 'Proposal draft created',
    });

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'createProposal',
      entity: proposal.proposalId,
      outcome: 'ok',
      ms: Date.now() - start,
      msg: `Created proposal ${proposal.proposalId} (status: ${proposal.status})`,
    });

    res.status(201).json({
      success: true,
      data: proposal,
      message: submitImmediately
        ? 'Proposal submitted successfully for approval'
        : 'Proposal draft created successfully',
    });
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'createProposal', outcome: 'error', ms: Date.now() - start, msg: err.message });
    next(err);
  }
};

/**
 * GET /api/v1/proposals/:id
 * Get full proposal details with 7 stages, documents, comments, and audit history
 */
export const getProposalById = async (req, res, next) => {
  try {
    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('projectId', 'name key clientName practiceGroup function program projectManagerId members')
      .populate('subprojectId', 'name code program practiceGroup function')
      .populate('proposedById', 'name email employeeId role')
      .populate('projectManagerId', 'name email employeeId role')
      .populate('problemStatementId', 'statementId title description priority category')
      .populate('pmApproval.reviewedBy', 'name email role')
      .populate('adminApproval.reviewedBy', 'name email role')
      .lean();

    if (!proposal) {
      return res.status(404).json({
        success: false,
        message: 'Solution proposal not found',
      });
    }

    // Allow all authenticated users within the organization to view proposal details
    // (matches getProposals organization-level visibility)

    // Fetch associated documents, comments, and audit history in parallel
    const [documents, comments, history] = await Promise.all([
      ProposalDocument.find({ proposalId: proposal._id })
        .populate('uploadedById', 'name email employeeId role')
        .sort({ createdAt: -1 })
        .lean(),
      ProposalComment.find({ proposalId: proposal._id })
        .populate('authorId', 'name email employeeId role')
        .sort({ createdAt: 1 })
        .lean(),
      ProposalApprovalHistory.find({ proposalId: proposal._id })
        .populate('userId', 'name email employeeId role')
        .sort({ timestamp: 1 })
        .lean(),
    ]);

    const problemDocs = documents.filter((d) => d.category === DOCUMENT_CATEGORY.PROBLEM_STATEMENT);
    const solutionDocs = documents.filter((d) => d.category === DOCUMENT_CATEGORY.SOLUTION);

    res.json({
      success: true,
      data: {
        ...proposal,
        documents: {
          all: documents,
          problemStatement: problemDocs,
          solution: solutionDocs,
          problemCount: problemDocs.length,
          solutionCount: solutionDocs.length,
          totalCount: documents.length,
        },
        comments,
        history,
      },
    });
  } catch (err) {
    next(err);
  }
};

/**
 * PUT /api/v1/proposals/:id
 * Update proposal details (Draft or Revision Required only, creator only)
 */
export const updateProposal = async (req, res, next) => {
  try {
    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!proposal) {
      return res.status(404).json({
        success: false,
        message: 'Proposal not found',
      });
    }

    const isCreator = String(proposal.proposedById) === String(req.user._id);
    if (!isCreator && !['admin', 'super_admin'].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Only the creator can edit this proposal',
      });
    }

    if (![PROPOSAL_STATUS.DRAFT, PROPOSAL_STATUS.REVISION_REQUIRED].includes(proposal.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot edit proposal in '${proposal.status}' status. Only Draft or Revision Required proposals can be edited.`,
      });
    }

    const {
      title,
      painPoint,
      description,
      currentProcess,
      expectedImprovement,
      priority,
      category,
      subprojectId,
      stages,
    } = req.body;

    if (isNonEmptyString(title)) proposal.title = safeTrim(title);
    if (painPoint !== undefined) proposal.painPoint = safeTrim(painPoint);
    if (description !== undefined) proposal.description = safeTrim(description);
    if (currentProcess !== undefined) proposal.currentProcess = safeTrim(currentProcess);
    if (expectedImprovement !== undefined) proposal.expectedImprovement = safeTrim(expectedImprovement);
    if (priority) proposal.priority = priority;
    if (category) proposal.category = category;
    if (subprojectId !== undefined) {
      let nextSubDoc = null;
      if (subprojectId) {
        const subCheck = await validateSubprojectForProject({
          organizationId: req.organizationId,
          projectId: proposal.projectId,
          subprojectId,
        });
        if (subCheck.error) {
          return res.status(subCheck.status).json({ success: false, message: subCheck.error });
        }
        nextSubDoc = subCheck.subproject;
      }
      proposal.subprojectId = subprojectId || null;
      const proj = await Project.findById(proposal.projectId).lean();
      if (proj) {
        proposal.classificationSnapshot = buildClassificationSnapshot(proj, nextSubDoc);
      }
    }

    if (stages) {
      proposal.stages = {
        problemIdentification: { ...proposal.stages.problemIdentification, ...(stages.problemIdentification || {}) },
        rootCause: { ...proposal.stages.rootCause, ...(stages.rootCause || {}) },
        proposedSolution: { ...proposal.stages.proposedSolution, ...(stages.proposedSolution || {}) },
        technicalApproach: { ...proposal.stages.technicalApproach, ...(stages.technicalApproach || {}) },
        riskAssessment: { ...proposal.stages.riskAssessment, ...(stages.riskAssessment || {}) },
        resourcesAndEstimation: { ...proposal.stages.resourcesAndEstimation, ...(stages.resourcesAndEstimation || {}) },
        expectedBenefits: { ...proposal.stages.expectedBenefits, ...(stages.expectedBenefits || {}) },
      };
    }

    await proposal.save();

    await logProposalHistory({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      action: PROPOSAL_ACTION.EDITED,
      user: req.user,
      comment: 'Proposal content updated',
    });

    res.json({
      success: true,
      data: proposal,
      message: 'Proposal updated successfully',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * DELETE /api/v1/proposals/:id
 * Delete proposal (creator or admin only, Draft only)
 */
export const deleteProposal = async (req, res, next) => {
  try {
    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!proposal) {
      return res.status(404).json({
        success: false,
        message: 'Proposal not found',
      });
    }

    const isCreator = String(proposal.proposedById) === String(req.user._id);
    const isAdmin = ['admin', 'super_admin'].includes(req.user.role);

    if (!isCreator && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to delete this proposal',
      });
    }

    if (proposal.status !== PROPOSAL_STATUS.DRAFT) {
      return res.status(400).json({
        success: false,
        message: 'Only proposals in Draft status can be deleted',
      });
    }

    // Clean up associated documents and comments
    await Promise.all([
      ProposalDocument.deleteMany({ proposalId: proposal._id }),
      ProposalComment.deleteMany({ proposalId: proposal._id }),
      ProposalApprovalHistory.deleteMany({ proposalId: proposal._id }),
      proposal.deleteOne(),
    ]);

    res.json({
      success: true,
      message: 'Proposal and associated assets deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/v1/proposals/:id/submit
 * Submit proposal for approval (validates required fields, moves to Pending PM Approval)
 */
export const submitProposal = async (req, res, next) => {
  try {
    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!proposal) {
      return res.status(404).json({
        success: false,
        message: 'Proposal not found',
      });
    }

    const isCreator = String(proposal.proposedById) === String(req.user._id);
    if (!isCreator && !['admin', 'super_admin'].includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Only the proposal creator can submit it for approval',
      });
    }

    if (![PROPOSAL_STATUS.DRAFT, PROPOSAL_STATUS.REVISION_REQUIRED].includes(proposal.status)) {
      return res.status(400).json({
        success: false,
        message: `Proposal in '${proposal.status}' status cannot be submitted`,
      });
    }

    // Essential validation on submit
    if (!proposal.title || !proposal.title.trim()) {
      return res.status(400).json({ success: false, message: 'Proposal title is required before submission' });
    }
    if (!proposal.painPoint || !proposal.painPoint.trim()) {
      return res.status(400).json({ success: false, message: 'Pain Point / Problem description is required before submission' });
    }

    const isResubmission = proposal.status === PROPOSAL_STATUS.REVISION_REQUIRED;
    const prevStatus = proposal.status;
    const newStatus = PROPOSAL_STATUS.PENDING_APPROVAL;

    proposal.status = newStatus;
    proposal.submissionDate = new Date();
    proposal.revisionReason = '';
    proposal.rejectionReason = '';

    // Reset approval structures for a clean cycle
    proposal.approval = { reviewedBy: null, reviewedAt: null, decision: null, comments: '' };
    proposal.pmApproval = { reviewedBy: null, reviewedAt: null, decision: null, comments: '' };
    proposal.adminApproval = { reviewedBy: null, reviewedAt: null, decision: null, comments: '' };

    await proposal.save();

    await logProposalHistory({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      action: isResubmission ? PROPOSAL_ACTION.RESUBMITTED : PROPOSAL_ACTION.SUBMITTED,
      user: req.user,
      previousStatus: prevStatus,
      newStatus,
      comment: isResubmission ? 'Proposal resubmitted after revision' : 'Proposal submitted for approval',
    });

    res.json({
      success: true,
      data: proposal,
      message: 'Proposal submitted successfully for approval',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/v1/proposals/:id/review
 * Unified review action for either Project Manager OR Admin
 * Decisions: Approve, Reject, or Request Revision
 */
export const reviewProposal = async (req, res, next) => {
  try {
    const { decision, comments = '', reason = '' } = req.body;

    if (!['Approved', 'Rejected', 'Revision Required'].includes(decision)) {
      return res.status(400).json({
        success: false,
        message: "Invalid review decision. Must be 'Approved', 'Rejected', or 'Revision Required'",
      });
    }

    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('projectId', 'name key clientName projectManagerId')
      .populate('subprojectId', 'name code')
      .populate('proposedById', 'name email')
      .populate('projectManagerId', 'name email');

    if (!proposal) {
      return res.status(404).json({ success: false, message: 'Proposal not found' });
    }

    // Workflow validation: must be in Pending Approval (or legacy Pending review)
    const validPendingStatuses = [
      PROPOSAL_STATUS.PENDING_APPROVAL,
      'Pending Approval',
      PROPOSAL_STATUS.PENDING_PM_APPROVAL,
      PROPOSAL_STATUS.PENDING_ADMIN_APPROVAL,
      PROPOSAL_STATUS.SUBMITTED,
    ];
    if (!validPendingStatuses.includes(proposal.status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot perform review on proposal with status '${proposal.status}'. It must be 'Pending Approval'`,
      });
    }

    // Role check: Admin or Project Manager can approve, reject or request revision on any Pending Approval proposal
    const isAdmin = isAdminRole(req.user);
    const canReview = isApproverRole(req.user);

    if (!canReview) {
      return res.status(403).json({
        success: false,
        message: 'Only an Administrator or Project Manager can approve or reject proposals',
      });
    }

    const prevStatus = proposal.status;
    let newStatus = '';
    let action = '';
    const safeComments = typeof comments === 'string' ? comments.trim() : '';
    const safeReason = typeof reason === 'string' ? reason.trim() : '';

    if (decision === 'Approved') {
      newStatus = PROPOSAL_STATUS.APPROVED;
      action = PROPOSAL_ACTION.APPROVED;
    } else if (decision === 'Rejected') {
      if (!safeReason && !safeComments) {
        return res.status(400).json({ success: false, message: 'Rejection reason is required' });
      }
      newStatus = PROPOSAL_STATUS.REJECTED;
      action = PROPOSAL_ACTION.REJECTED;
    } else if (decision === 'Revision Required') {
      if (!safeReason && !safeComments) {
        return res.status(400).json({ success: false, message: 'Revision reason is required' });
      }
      newStatus = PROPOSAL_STATUS.REVISION_REQUIRED;
      action = PROPOSAL_ACTION.REVISION_REQUESTED;
    }

    const reviewComment = safeComments || safeReason;
    const approvalPayload = {
      reviewedBy: req.user._id,
      reviewedAt: new Date(),
      decision,
      comments: reviewComment,
    };

    const updateFields = {
      status: newStatus,
      approval: approvalPayload,
      ...(isAdmin ? { adminApproval: approvalPayload } : { pmApproval: approvalPayload }),
      ...(decision === 'Rejected' ? { rejectionReason: reviewComment } : {}),
      ...(decision === 'Revision Required' ? { revisionReason: reviewComment } : {}),
    };

    // Atomic update filtered on Pending Approval to prevent race conditions & double decisions
    const updatedProposal = await SolutionProposal.findOneAndUpdate(
      {
        _id: req.params.id,
        organizationId: req.organizationId,
        status: { $in: validPendingStatuses },
      },
      { $set: updateFields },
      { new: true }
    )
      .populate('projectId', 'name key clientName projectManagerId practiceGroup function program')
      .populate('subprojectId', 'name code')
      .populate('proposedById', 'name email')
      .populate('projectManagerId', 'name email');

    if (!updatedProposal) {
      const current = await SolutionProposal.findById(req.params.id).populate('approval.reviewedBy', 'name');
      const decidedByName = current?.approval?.reviewedBy?.name || 'another reviewer';
      return res.status(409).json({
        success: false,
        message: `Already decided by ${decidedByName}`,
      });
    }

    // If fully Approved, dispatch final approval email (once, no duplicates)
    if (newStatus === PROPOSAL_STATUS.APPROVED && updatedProposal.emailDelivery?.status !== 'SENT') {
      updatedProposal.emailDelivery.status = 'PENDING';
      await updatedProposal.save();

      // Fetch solution docs to attach
      const solutionDocs = await ProposalDocument.find({
        proposalId: updatedProposal._id,
        category: DOCUMENT_CATEGORY.SOLUTION,
      }).lean();

      // Dispatch email
      const emailResult = await sendFinalApprovalEmail({
        proposal: updatedProposal,
        pmUser: updatedProposal.projectManagerId,
        clientEmail: req.body.clientEmail || null,
        directorEmail: req.body.directorEmail || process.env.DIRECTOR_EMAIL || null,
        solutionDocs,
      });

      if (emailResult.success) {
        updatedProposal.emailDelivery = {
          status: 'SENT',
          sentAt: emailResult.sentAt,
          recipients: emailResult.recipients,
          error: '',
          retryCount: updatedProposal.emailDelivery?.retryCount || 0,
        };
        await updatedProposal.save();
        await logProposalHistory({
          organizationId: req.organizationId,
          proposalId: updatedProposal._id,
          action: PROPOSAL_ACTION.EMAIL_SENT,
          user: req.user,
          comment: `Approval email dispatched to: ${emailResult.recipients.join(', ')}`,
        });
      } else {
        updatedProposal.emailDelivery = {
          status: 'FAILED',
          sentAt: null,
          recipients: emailResult.recipients || [],
          error: emailResult.error || 'Dispatch error',
          retryCount: ((updatedProposal.emailDelivery && updatedProposal.emailDelivery.retryCount) || 0) + 1,
        };
        await updatedProposal.save();
        await logProposalHistory({
          organizationId: req.organizationId,
          proposalId: updatedProposal._id,
          action: PROPOSAL_ACTION.EMAIL_FAILED,
          user: req.user,
          comment: `Approval email failed: ${emailResult.error || 'Failed to dispatch'}`,
        });
      }
    }

    await logProposalHistory({
      organizationId: req.organizationId,
      proposalId: updatedProposal._id,
      action,
      user: req.user,
      previousStatus: prevStatus,
      newStatus,
      comment: reviewComment,
    });

    res.json({
      success: true,
      data: updatedProposal,
      message: `Review complete: Proposal moved to '${newStatus}'`,
    });
  } catch (err) {
    next(err);
  }
};

export const pmReview = reviewProposal;
export const adminReview = reviewProposal;

/**
 * POST /api/v1/proposals/:id/retry-email
 * Authorized retry for sending final approval email
 */
export const retryApprovalEmail = async (req, res, next) => {
  try {
    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('projectId', 'name key clientName projectManagerId practiceGroup function program')
      .populate('subprojectId', 'name code')
      .populate('proposedById', 'name email')
      .populate('projectManagerId', 'name email');

    if (!proposal) {
      return res.status(404).json({ success: false, message: 'Proposal not found' });
    }

    if (proposal.status !== PROPOSAL_STATUS.APPROVED) {
      return res.status(400).json({
        success: false,
        message: 'Email retry is only available for fully Approved proposals',
      });
    }

    const solutionDocs = await ProposalDocument.find({
      proposalId: proposal._id,
      category: DOCUMENT_CATEGORY.SOLUTION,
    }).lean();

    const emailResult = await sendFinalApprovalEmail({
      proposal,
      pmUser: proposal.projectManagerId,
      clientEmail: req.body.clientEmail || null,
      directorEmail: req.body.directorEmail || process.env.DIRECTOR_EMAIL || null,
      solutionDocs,
    });

    proposal.emailDelivery = {
      status: emailResult.success ? 'SENT' : 'FAILED',
      sentAt: emailResult.success ? emailResult.sentAt : null,
      recipients: emailResult.recipients || [],
      error: emailResult.success ? '' : emailResult.error,
      retryCount: (proposal.emailDelivery.retryCount || 0) + 1,
    };

    await proposal.save();

    await logProposalHistory({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      action: PROPOSAL_ACTION.EMAIL_RETRIED,
      user: req.user,
      comment: emailResult.success
        ? `Approval email retry succeeded to: ${(emailResult.recipients || []).join(', ')}`
        : `Approval email retry failed: ${emailResult.error}`,
    });

    res.json({
      success: emailResult.success,
      data: proposal.emailDelivery,
      message: emailResult.success ? 'Approval email retry sent successfully' : 'Approval email retry failed',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/v1/proposals/:id/documents
 * Upload document with strict category limit: max 10 per category (20 total)
 */
export const uploadProposalDocument = async (req, res, next) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    const { category } = req.body;
    if (![DOCUMENT_CATEGORY.PROBLEM_STATEMENT, DOCUMENT_CATEGORY.SOLUTION].includes(category)) {
      // Remove uploaded file if category is invalid
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({
        success: false,
        message: "Invalid document category. Must be 'PROBLEM_STATEMENT' or 'SOLUTION'",
      });
    }

    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!proposal) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(404).json({ success: false, message: 'Proposal not found' });
    }

    const access = await assertProjectWriteAccess(req.user, proposal.projectId, req.organizationId);
    if (!access.allowed) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(access.status).json({ success: false, message: access.message });
    }

    // Check category limit: max 10 for this category
    const categoryDocCount = await ProposalDocument.countDocuments({
      proposalId: proposal._id,
      category,
    });

    if (categoryDocCount >= 10) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({
        success: false,
        message: `Maximum 10 documents allowed for category '${category}'. Delete an existing document to upload a new one.`,
      });
    }

    // Check total limit: max 20 total
    const totalDocCount = await ProposalDocument.countDocuments({ proposalId: proposal._id });
    if (totalDocCount >= 20) {
      if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
      return res.status(400).json({
        success: false,
        message: 'Maximum 20 documents allowed per proposal across all categories',
      });
    }

    const doc = await ProposalDocument.create({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      category,
      originalName: req.file.originalname,
      fileName: req.file.filename,
      fileUrl: `/uploads/${req.file.filename}`,
      fileType: path.extname(req.file.originalname).replace('.', '').toLowerCase(),
      fileSize: req.file.size,
      uploadedById: req.user._id,
    });

    await logProposalHistory({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      action: PROPOSAL_ACTION.DOCUMENT_UPLOADED,
      user: req.user,
      comment: `Uploaded document '${doc.originalName}' (${doc.category})`,
      metadata: { documentId: doc._id, fileName: doc.fileName },
    });

    res.status(201).json({
      success: true,
      data: doc,
      message: 'Document uploaded successfully',
    });
  } catch (err) {
    if (req.file && fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    next(err);
  }
};

/**
 * DELETE /api/v1/proposals/:id/documents/:docId
 * Remove proposal document
 */
export const deleteProposalDocument = async (req, res, next) => {
  try {
    const doc = await ProposalDocument.findOne({
      _id: req.params.docId,
      proposalId: req.params.id,
      organizationId: req.organizationId,
    });

    if (!doc) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    const proposal = await SolutionProposal.findById(req.params.id);
    if (!proposal) {
      return res.status(404).json({ success: false, message: 'Proposal not found' });
    }

    const access = await assertProjectWriteAccess(req.user, proposal.projectId, req.organizationId);
    if (!access.allowed) {
      return res.status(access.status).json({ success: false, message: access.message });
    }

    // Permissions check
    const isUploader = String(doc.uploadedById) === String(req.user._id);
    const isCreator = String(proposal.proposedById) === String(req.user._id);
    const isAdmin = isAdminRole(req.user);

    if (!isUploader && !isCreator && !isAdmin) {
      return res.status(403).json({
        success: false,
        message: 'You are not authorized to delete this document',
      });
    }

    if (proposal.status === PROPOSAL_STATUS.APPROVED && !isAdmin) {
      return res.status(400).json({
        success: false,
        message: 'Cannot remove documents from an Approved proposal',
      });
    }

    // Delete file from disk if exists
    const diskPath = path.resolve('uploads', doc.fileName);
    if (fs.existsSync(diskPath)) {
      try {
        fs.unlinkSync(diskPath);
      } catch (e) {
        console.warn('Could not remove file from disk:', e.message);
      }
    }

    await doc.deleteOne();

    await logProposalHistory({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      action: PROPOSAL_ACTION.DOCUMENT_REMOVED,
      user: req.user,
      comment: `Removed document '${doc.originalName}' (${doc.category})`,
    });

    res.json({
      success: true,
      message: 'Document deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * GET /api/v1/proposals/:id/documents/:docId/download
 * Secure download of proposal document
 */
export const downloadProposalDocument = async (req, res, next) => {
  const start = Date.now();
  try {
    const doc = await ProposalDocument.findOne({
      _id: req.params.docId,
      proposalId: req.params.id,
      organizationId: req.organizationId,
    });

    if (!doc) {
      logger.warn({ reqId: req.id, user: req.user?._id, action: 'downloadProposalDocument', entity: req.params.docId, outcome: 'error', msg: 'Document not found' });
      return res.status(404).json({ success: false, message: 'Document not found' });
    }

    const filePath = path.resolve('uploads', doc.fileName);
    if (!fs.existsSync(filePath)) {
      logger.warn({ reqId: req.id, user: req.user?._id, action: 'downloadProposalDocument', entity: req.params.docId, outcome: 'error', msg: 'File not found on storage server' });
      return res.status(404).json({ success: false, message: 'File not found on storage server' });
    }

    logger.info({
      reqId: req.id,
      user: req.user?._id,
      role: req.user?.role,
      action: 'downloadProposalDocument',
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
    logger.error({ reqId: req.id, user: req.user?._id, action: 'downloadProposalDocument', entity: req.params.docId, outcome: 'error', ms: Date.now() - start, msg: err.message });
    next(err);
  }
};

/**
 * GET /api/v1/proposals/:id/pdf
 * Generate and download Proposal Summary PDF
 */
export const downloadProposalPdf = async (req, res, next) => {
  const start = Date.now();
  try {
    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('projectId', 'name key clientName practiceGroup function program')
      .populate('subprojectId', 'name code')
      .populate('proposedById', 'name email')
      .populate('projectManagerId', 'name email')
      .lean();

    if (!proposal) {
      logger.warn({ reqId: req.id, user: req.user?._id, role: req.user?.role, action: 'downloadProposalPdf', entity: req.params.id, outcome: 'error', msg: 'Proposal not found' });
      return res.status(404).json({ success: false, message: 'Proposal not found' });
    }

    const [allDocs, history] = await Promise.all([
      ProposalDocument.find({ proposalId: proposal._id }).lean(),
      ProposalApprovalHistory.find({ proposalId: proposal._id }).populate('userId', 'name email').sort({ timestamp: -1 }).lean(),
    ]);

    const pdfBuffer = await generateProposalPdfBuffer(proposal, allDocs, history);
    const fileName = `${proposal.proposalId}_Summary.pdf`;

    logger.info({
      reqId: req.id,
      user: req.user?._id,
      role: req.user?.role,
      action: 'downloadProposalPdf',
      entity: proposal.proposalId,
      outcome: 'ok',
      ms: Date.now() - start,
      msg: `PDF generated successfully (${pdfBuffer.length} bytes)`,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (err) {
    logger.error({ reqId: req.id, user: req.user?._id, action: 'downloadProposalPdf', entity: req.params.id, outcome: 'error', ms: Date.now() - start, msg: err.message });
    next(err);
  }
};

/**
 * POST /api/v1/proposals/:id/comments
 * Add comment to proposal discussion thread
 */
export const addProposalComment = async (req, res, next) => {
  try {
    const rawComment = typeof req.body.content === 'string' ? req.body.content : req.body.text;
    const commentContent = safeTrim(rawComment);
    const isRevisionRequest = Boolean(req.body.isRevisionRequest);

    if (!commentContent) {
      return res.status(400).json({ success: false, message: 'Comment content cannot be empty' });
    }

    const proposal = await SolutionProposal.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!proposal) {
      return res.status(404).json({ success: false, message: 'Proposal not found' });
    }

    const comment = await ProposalComment.create({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      authorId: req.user._id,
      content: commentContent,
      isRevisionRequest,
    });

    await comment.populate('authorId', 'name email employeeId role');

    await logProposalHistory({
      organizationId: req.organizationId,
      proposalId: proposal._id,
      action: PROPOSAL_ACTION.COMMENT_ADDED,
      user: req.user,
      comment: isRevisionRequest ? `Revision note added: ${commentContent.substring(0, 60)}` : 'Comment added to thread',
    });

    res.status(201).json({
      success: true,
      data: comment,
      message: 'Comment added successfully',
    });
  } catch (err) {
    next(err);
  }
};

/**
 * POST /api/v1/proposals/import-csv
 * Controlled idempotent import of Projects, Subprojects, and Proposals
 */
export const importCsvData = async (req, res, next) => {
  try {
    let csvText = req.body.csvText;

    // Fallback to reading server's data file if not provided in body
    if (!csvText) {
      const csvPath = path.resolve('data/input_projects_subprojects.csv');
      if (fs.existsSync(csvPath)) {
        csvText = fs.readFileSync(csvPath, 'utf8');
      }
    }

    if (!csvText) {
      return res.status(400).json({
        success: false,
        message: 'No CSV data provided or found in data directory',
      });
    }

    const lines = csvText.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length <= 1) {
      return res.status(400).json({ success: false, message: 'CSV has no data rows' });
    }

    // Find default PM and Admin
    const defaultPM = await User.findOne({
      organizationId: req.organizationId,
      role: 'project_manager',
    }) || req.user;

    const defaultDev = await User.findOne({
      organizationId: req.organizationId,
      role: 'employee',
    }) || req.user;

    const summary = {
      totalRows: lines.length - 1,
      importedProjects: 0,
      existingProjectsMatched: 0,
      importedSubprojects: 0,
      skippedSubprojects: 0,
      importedProposals: 0,
      errors: [],
    };

    const projectCache = {};

    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      const matches = [];
      let cur = '', inQuotes = false;
      for (let c = 0; c < line.length; c++) {
        const char = line[c];
        if (char === '"') inQuotes = !inQuotes;
        else if (char === ',' && !inQuotes) {
          matches.push(cur.trim());
          cur = '';
        } else cur += char;
      }
      matches.push(cur.trim());

      if (matches.length < 8) continue;

      const [
        practiceGroupCode,
        practiceGroup,
        functionCode,
        func,
        programCode,
        program,
        projectKey,
        rawProjectName,
        subProjectCode,
        rawSubProjectName,
      ] = matches;

      const projectName = (rawProjectName || '').replace(/_x000D_\n/g, ' ').trim();
      const subProjectName = (rawSubProjectName || '').trim();

      if (!projectKey || !projectName) continue;

      // 1. Get or create project (idempotent, never overwrite existing)
      let project = projectCache[projectKey];
      if (!project) {
        project = await Project.findOne({
          organizationId: req.organizationId,
          $or: [{ key: projectKey }, { name: projectName }],
        });

        if (!project) {
          project = await Project.create({
            organizationId: req.organizationId,
            key: projectKey.toUpperCase().substring(0, 10),
            name: projectName,
            clientName: projectName,
            projectManagerId: defaultPM._id,
            startDate: new Date(),
            endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
            priority: 'Medium',
            status: 'Active',
            members: [defaultDev._id],
          });
          summary.importedProjects++;
        } else {
          summary.existingProjectsMatched++;
        }
        projectCache[projectKey] = project;
      }

      // 2. Get or create subproject if code exists
      let subproject = null;
      if (subProjectCode && subProjectName) {
        subproject = await Subproject.findOne({
          projectId: project._id,
          code: subProjectCode.trim().toUpperCase(),
        });

        if (!subproject) {
          subproject = await Subproject.create({
            organizationId: req.organizationId,
            projectId: project._id,
            code: subProjectCode.trim().toUpperCase(),
            name: subProjectName,
            practiceGroupCode,
            practiceGroup,
            functionCode,
            function: func,
            programCode,
            program,
            status: 'Active',
            isImported: true,
          });
          summary.importedSubprojects++;
        } else {
          summary.skippedSubprojects++;
        }
      }

      // 3. Optional sample proposal generation from genuine pain points (only for first 5 to seed demo proposals)
      if (summary.importedProposals < 5 && subproject) {
        const existingProp = await SolutionProposal.findOne({
          projectId: project._id,
          subprojectId: subproject._id,
          isImported: true,
        });

        if (!existingProp) {
          const year = new Date().getFullYear();
          const count = await SolutionProposal.countDocuments({ organizationId: req.organizationId });
          const propId = `PROP-${year}-${String(count + 1).padStart(4, '0')}`;

          await SolutionProposal.create({
            organizationId: req.organizationId,
            proposalId: propId,
            projectId: project._id,
            subprojectId: subproject._id,
            clientName: project.clientName,
            proposedById: defaultDev._id,
            projectManagerId: project.projectManagerId,
            title: `Operational Automation & Process Enhancement for ${subproject.name}`,
            painPoint: `High turnaround delays and manual coordination overhead observed in ${program || 'standard operations'}.`,
            description: `Implement systematic automated pipelines and consolidated audit tracking to reduce manual touchpoints in ${subproject.name}.`,
            priority: 'High',
            category: 'Process Inefficiency',
            stages: {
              problemIdentification: {
                details: `Manual intervention in ${subproject.name} slows delivery response time.`,
                impactLevel: 'High',
                affectedUsers: 'Operations Team & Client stakeholders',
              },
              proposedSolution: {
                title: `Automated Workflow Pipeline for ${project.name}`,
                summary: 'End-to-end digital integration with real-time status reporting.',
                description: 'Replaces spreadsheet tracking with ProjectHub solution proposal tracking.',
              },
              resourcesAndEstimation: {
                estimatedEffortHours: 120,
                timelineWeeks: 4,
              },
            },
            status: PROPOSAL_STATUS.DRAFT,
            isImported: true,
          });
          summary.importedProposals++;
        }
      }
    }

    res.json({
      success: true,
      data: summary,
      message: `CSV Import completed successfully: ${summary.importedProjects} projects created, ${summary.importedSubprojects} subprojects created.`,
    });
  } catch (err) {
    next(err);
  }
};
