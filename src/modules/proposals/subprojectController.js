import { Subproject } from '../../models/Subproject.js';
import { Project } from '../../models/Project.js';
import { Task } from '../../models/Task.js';
import { Subtask } from '../../models/Subtask.js';
import { Issue } from '../../models/Issue.js';
import { Milestone } from '../../models/Milestone.js';
import { ProblemStatement } from '../../models/ProblemStatement.js';
import { SolutionProposal } from '../../models/SolutionProposal.js';
import logger from '../../utils/logger.js';
import { canManageProject } from '../../utils/permissions.js';
import { HIERARCHY_CODE_REGEX } from '../../utils/classificationHelpers.js';
import { isNonEmptyString, safeTrim, safeUpper } from '../../utils/validation.js';

export const getSubprojects = async (req, res, next) => {
  try {
    const { projectId, status } = req.query;
    const query = { organizationId: req.organizationId };

    if (projectId) query.projectId = projectId;
    if (status) query.status = status;

    const subprojects = await Subproject.find(query)
      .populate('projectId', 'name key clientName')
      .sort({ code: 1, name: 1 });

    res.json({
      success: true,
      data: subprojects,
      count: subprojects.length,
    });
  } catch (err) {
    next(err);
  }
};

export const createSubproject = async (req, res, next) => {
  try {
    const {
      projectId,
      code,
      name,
      status = 'Active',
      programCode,
      program,
      practiceGroupCode,
      practiceGroup,
      functionCode,
      function: func,
    } = req.body;

    if (!projectId || !isNonEmptyString(code) || !isNonEmptyString(name)) {
      return res.status(400).json({
        success: false,
        message: 'Project ID, Subproject Code, and Name are required',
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

    if (!canManageProject(req.user, project)) {
      return res.status(403).json({
        success: false,
        message: 'Only an Administrator or the Project Manager can manage subprojects.',
      });
    }

    const cleanCode = safeUpper(safeTrim(code));
    if (!HIERARCHY_CODE_REGEX.test(cleanCode)) {
      return res.status(400).json({
        success: false,
        message: 'Subproject code must be 2-20 characters (letters, digits, hyphen, underscore).',
      });
    }

    const existing = await Subproject.findOne({
      projectId,
      code: cleanCode,
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: `Subproject code '${cleanCode}' already exists for this project`,
      });
    }

    const subproject = await Subproject.create({
      organizationId: req.organizationId,
      projectId,
      code: cleanCode,
      name: safeTrim(name),
      status: ['Active', 'Inactive', 'Completed'].includes(status) ? status : 'Active',
      programCode: programCode ?? project.program?.code ?? '',
      program: program ?? project.program?.name ?? '',
      practiceGroupCode: practiceGroupCode ?? project.practiceGroup?.code ?? '',
      practiceGroup: practiceGroup ?? project.practiceGroup?.name ?? '',
      functionCode: functionCode ?? project.function?.code ?? '',
      function: func ?? project.function?.name ?? '',
    });

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'createSubproject',
      entity: subproject._id,
      outcome: 'ok',
      msg: `Created Subproject ${cleanCode} on project ${project.key}`,
    });

    res.status(201).json({
      success: true,
      data: subproject,
      message: 'Subproject created successfully',
    });
  } catch (err) {
    next(err);
  }
};

export const updateSubproject = async (req, res, next) => {
  try {
    const subproject = await Subproject.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });
    if (!subproject) {
      return res.status(404).json({ success: false, message: 'Subproject not found.' });
    }

    const project = await Project.findOne({
      _id: subproject.projectId,
      organizationId: req.organizationId,
    });
    if (!canManageProject(req.user, project)) {
      return res.status(403).json({
        success: false,
        message: 'Only an Administrator or the Project Manager can update subprojects.',
      });
    }

    const changed = [];
    if (req.body.code !== undefined) {
      if (!isNonEmptyString(req.body.code)) {
        return res.status(400).json({ success: false, message: 'Subproject code is required.' });
      }
      const nextCode = safeUpper(safeTrim(req.body.code));
      if (!HIERARCHY_CODE_REGEX.test(nextCode)) {
        return res.status(400).json({
          success: false,
          message: 'Subproject code must be 2-20 characters (letters, digits, hyphen, underscore).',
        });
      }
      if (nextCode !== subproject.code) {
        const dup = await Subproject.findOne({
          projectId: subproject.projectId,
          code: nextCode,
          _id: { $ne: subproject._id },
        });
        if (dup) {
          return res.status(400).json({
            success: false,
            message: `Subproject code '${nextCode}' already exists for this project`,
          });
        }
        changed.push('code');
        subproject.code = nextCode;
      }
    }

    if (req.body.name !== undefined) {
      if (!isNonEmptyString(req.body.name)) {
        return res.status(400).json({ success: false, message: 'Subproject name is required.' });
      }
      const nextName = safeTrim(req.body.name);
      if (nextName !== subproject.name) {
        changed.push('name');
        subproject.name = nextName;
      }
    }

    if (req.body.status !== undefined && ['Active', 'Inactive', 'Completed'].includes(req.body.status)) {
      if (req.body.status !== subproject.status) {
        changed.push('status');
        subproject.status = req.body.status;
      }
    }

    await subproject.save();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateSubproject',
      entity: subproject._id,
      outcome: 'ok',
      msg: `Updated Subproject ${subproject._id} fields: [${changed.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      data: subproject,
      message: 'Subproject updated successfully',
    });
  } catch (err) {
    next(err);
  }
};

export const toggleSubprojectStatus = async (req, res, next) => {
  try {
    const subproject = await Subproject.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });
    if (!subproject) {
      return res.status(404).json({ success: false, message: 'Subproject not found.' });
    }

    const project = await Project.findOne({
      _id: subproject.projectId,
      organizationId: req.organizationId,
    });
    if (!canManageProject(req.user, project)) {
      return res.status(403).json({
        success: false,
        message: 'Only an Administrator or the Project Manager can update subprojects.',
      });
    }

    subproject.status = subproject.status === 'Inactive' ? 'Active' : 'Inactive';
    await subproject.save();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'toggleSubprojectStatus',
      entity: subproject._id,
      outcome: 'ok',
      msg: `Set Subproject ${subproject.code} status=${subproject.status}`,
    });

    res.json({
      success: true,
      data: subproject,
      message: `Subproject set to ${subproject.status}.`,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteSubproject = async (req, res, next) => {
  try {
    const subproject = await Subproject.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });
    if (!subproject) {
      return res.status(404).json({ success: false, message: 'Subproject not found.' });
    }

    const project = await Project.findOne({
      _id: subproject.projectId,
      organizationId: req.organizationId,
    });
    if (!canManageProject(req.user, project)) {
      return res.status(403).json({
        success: false,
        message: 'Only an Administrator or the Project Manager can delete subprojects.',
      });
    }

    const [tasksCnt, subtasksCnt, issuesCnt, milestonesCnt, psCnt, propCnt] = await Promise.all([
      Task.countDocuments({ organizationId: req.organizationId, subprojectId: subproject._id }),
      Subtask.countDocuments({ organizationId: req.organizationId, subprojectId: subproject._id }),
      Issue.countDocuments({ organizationId: req.organizationId, subprojectId: subproject._id }),
      Milestone.countDocuments({ organizationId: req.organizationId, subprojectId: subproject._id }),
      ProblemStatement.countDocuments({ organizationId: req.organizationId, subprojectId: subproject._id }),
      SolutionProposal.countDocuments({ organizationId: req.organizationId, subprojectId: subproject._id }),
    ]);

    const parts = [];
    if (tasksCnt > 0) parts.push(`${tasksCnt} task(s)`);
    if (subtasksCnt > 0) parts.push(`${subtasksCnt} subtask(s)`);
    if (issuesCnt > 0) parts.push(`${issuesCnt} issue(s)`);
    if (milestonesCnt > 0) parts.push(`${milestonesCnt} milestone(s)`);
    if (psCnt > 0) parts.push(`${psCnt} problem statement(s)`);
    if (propCnt > 0) parts.push(`${propCnt} proposal(s)`);

    if (parts.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Cannot delete Subproject '${subproject.code}' because it is referenced by ${parts.join(', ')}. Deactivate it instead.`,
        canDeactivate: true,
      });
    }

    await subproject.deleteOne();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'deleteSubproject',
      entity: subproject._id,
      outcome: 'ok',
      msg: `Deleted Subproject ${subproject.code}`,
    });

    res.json({ success: true, message: 'Subproject deleted successfully.' });
  } catch (err) {
    next(err);
  }
};
