import { Department } from '../../models/Department.js';
import { User } from '../../models/User.js';
import { Team } from '../../models/Team.js';
import logger from '../../utils/logger.js';
import { isNonEmptyString, safeTrim, safeUpper } from '../../utils/validation.js';

export const getDepartments = async (req, res, next) => {
  try {
    const departments = await Department.find({
      organizationId: req.organizationId,
      isActive: true,
    })
      .populate('headOfDepartment', 'name email designation employeeId')
      .sort({ name: 1 });

    // Attach employee counts per department
    const deptsWithCounts = await Promise.all(
      departments.map(async (dept) => {
        const employeeCount = await User.countDocuments({
          organizationId: req.organizationId,
          departmentId: dept._id,
          accountStatus: 'active',
        });
        const teamCount = await Team.countDocuments({
          organizationId: req.organizationId,
          departmentId: dept._id,
        });
        return {
          ...dept.toObject(),
          employeeCount,
          teamCount,
        };
      })
    );

    res.json({
      success: true,
      data: deptsWithCounts,
    });
  } catch (err) {
    next(err);
  }
};

export const createDepartment = async (req, res, next) => {
  try {
    const { name, code, description, headOfDepartment } = req.body;

    if (!isNonEmptyString(name) || !isNonEmptyString(code)) {
      return res.status(400).json({ success: false, message: 'Department name and code are required.' });
    }
    const cleanCode = safeUpper(safeTrim(code));

    const existing = await Department.findOne({
      organizationId: req.organizationId,
      code: cleanCode,
    });

    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'A department with this code already exists.',
      });
    }

    const department = await Department.create({
      organizationId: req.organizationId,
      name: safeTrim(name),
      code: cleanCode,
      description,
      headOfDepartment: headOfDepartment || undefined,
    });

    res.status(201).json({
      success: true,
      message: 'Department created successfully',
      data: department,
    });
  } catch (err) {
    next(err);
  }
};

export const updateDepartment = async (req, res, next) => {
  try {
    const { name, description, headOfDepartment, isActive } = req.body;

    const department = await Department.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!department) {
      return res.status(404).json({
        success: false,
        message: 'Department not found.',
      });
    }

    const changedFields = [];
    if (name && name !== department.name) { department.name = name; changedFields.push('name'); }
    if (description !== undefined && description !== department.description) { department.description = description; changedFields.push('description'); }
    if (headOfDepartment !== undefined && String(headOfDepartment || '') !== String(department.headOfDepartment || '')) { department.headOfDepartment = headOfDepartment || null; changedFields.push('headOfDepartment'); }
    if (isActive !== undefined && isActive !== department.isActive) { department.isActive = isActive; changedFields.push('isActive'); }

    await department.save();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateDepartment',
      entity: 'Department',
      outcome: 'ok',
      msg: `Updated department ${department._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      message: 'Department updated successfully',
      data: department,
    });
  } catch (err) {
    next(err);
  }
};

export const getTeams = async (req, res, next) => {
  try {
    const { departmentId } = req.query;
    const query = { organizationId: req.organizationId };
    if (departmentId) query.departmentId = departmentId;

    const teams = await Team.find(query)
      .populate('departmentId', 'name code')
      .populate('teamLeadId', 'name email designation employeeId')
      .populate('members', 'name email designation employeeId')
      .sort({ name: 1 });

    res.json({
      success: true,
      data: teams,
    });
  } catch (err) {
    next(err);
  }
};

export const createTeam = async (req, res, next) => {
  try {
    const { name, departmentId, teamLeadId, description, members } = req.body;

    const team = await Team.create({
      organizationId: req.organizationId,
      name,
      departmentId,
      teamLeadId: teamLeadId || undefined,
      description,
      members: members || [],
    });

    const populated = await Team.findById(team._id)
      .populate('departmentId', 'name code')
      .populate('teamLeadId', 'name email designation');

    res.status(201).json({
      success: true,
      message: 'Team created successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const updateTeam = async (req, res, next) => {
  try {
    const { name, departmentId, teamLeadId, description, members, isActive } = req.body;

    const team = await Team.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!team) {
      return res.status(404).json({
        success: false,
        message: 'Team not found.',
      });
    }

    const changedFields = [];
    if (name && name !== team.name) { team.name = name; changedFields.push('name'); }
    if (departmentId && String(departmentId) !== String(team.departmentId)) { team.departmentId = departmentId; changedFields.push('departmentId'); }
    if (teamLeadId !== undefined && String(teamLeadId || '') !== String(team.teamLeadId || '')) { team.teamLeadId = teamLeadId || null; changedFields.push('teamLeadId'); }
    if (description !== undefined && description !== team.description) { team.description = description; changedFields.push('description'); }
    if (members !== undefined) { team.members = members; changedFields.push('members'); }
    if (isActive !== undefined && isActive !== team.isActive) { team.isActive = isActive; changedFields.push('isActive'); }

    await team.save();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateTeam',
      entity: 'Team',
      outcome: 'ok',
      msg: `Updated team ${team._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    const populated = await Team.findById(team._id)
      .populate('departmentId', 'name code')
      .populate('teamLeadId', 'name email designation')
      .populate('members', 'name email designation employeeId');

    res.json({
      success: true,
      message: 'Team updated successfully',
      data: populated,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteTeam = async (req, res, next) => {
  try {
    const team = await Team.findOneAndDelete({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!team) {
      return res.status(404).json({
        success: false,
        message: 'Team not found.',
      });
    }

    res.json({
      success: true,
      message: 'Team deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};
