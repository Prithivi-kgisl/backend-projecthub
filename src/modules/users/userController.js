import { User } from '../../models/User.js';
import { Department } from '../../models/Department.js';
import { Team } from '../../models/Team.js';
import { ROLES } from '../../config/constants.js';
import logger from '../../utils/logger.js';
import { isNonEmptyString, safeLower, safeTrim } from '../../utils/validation.js';

export const getUsers = async (req, res, next) => {
  try {
    const {
      page = 1,
      limit = 20,
      search = '',
      departmentId,
      teamId,
      role,
      status,
    } = req.query;

    const query = { organizationId: req.organizationId };

    if (search) {
      query.$or = [
        { name: { $regex: search, $options: 'i' } },
        { email: { $regex: search, $options: 'i' } },
        { employeeId: { $regex: search, $options: 'i' } },
        { designation: { $regex: search, $options: 'i' } },
      ];
    }

    if (departmentId) query.departmentId = departmentId;
    if (teamId) query.teamId = teamId;
    if (role) query.role = role;
    if (status) query.accountStatus = status;

    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 10));
    const skip = (safePage - 1) * safeLimit;

    const [users, total] = await Promise.all([
      User.find(query)
        .populate('departmentId', 'name code')
        .populate('teamId', 'name')
        .populate('reportingManagerId', 'name employeeId')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit),
      User.countDocuments(query),
    ]);

    res.json({
      success: true,
      data: users,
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

export const getUserById = async (req, res, next) => {
  try {
    const user = await User.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    })
      .populate('departmentId', 'name code description')
      .populate('teamId', 'name description')
      .populate('reportingManagerId', 'name email designation employeeId');

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Employee not found.',
      });
    }

    res.json({
      success: true,
      data: user,
    });
  } catch (err) {
    next(err);
  }
};

export const createUser = async (req, res, next) => {
  try {
    const {
      name,
      email,
      password = 'password123',
      phone,
      departmentId,
      teamId,
      designation,
      reportingManagerId,
      role = ROLES.EMPLOYEE,
      joiningDate,
    } = req.body;

    if (!isNonEmptyString(email)) {
      return res.status(400).json({ success: false, message: 'Email address is required.', field: 'email' });
    }
    const cleanEmail = safeLower(safeTrim(email));

    // Check if email already exists
    const existing = await User.findOne({ email: cleanEmail });
    if (existing) {
      return res.status(400).json({
        success: false,
        message: 'A user with this email address already exists.',
      });
    }

    // Generate next Employee ID
    const count = await User.countDocuments({ organizationId: req.organizationId });
    const employeeId = `EMP-${String(count + 101).padStart(3, '0')}`;

    const user = await User.create({
      organizationId: req.organizationId,
      employeeId,
      name,
      email: cleanEmail,
      password,
      phone,
      departmentId: departmentId || undefined,
      teamId: teamId || undefined,
      designation,
      reportingManagerId: reportingManagerId || undefined,
      role,
      joiningDate: joiningDate || Date.now(),
      accountStatus: 'active',
    });

    res.status(201).json({
      success: true,
      message: 'Employee created successfully',
      data: user,
    });
  } catch (err) {
    next(err);
  }
};

export const updateUser = async (req, res, next) => {
  try {
    const {
      name,
      phone,
      departmentId,
      teamId,
      designation,
      reportingManagerId,
      role,
      accountStatus,
    } = req.body;

    const user = await User.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Employee not found.',
      });
    }

    const changedFields = [];
    if (name && name !== user.name) { user.name = name; changedFields.push('name'); }
    if (phone !== undefined && phone !== user.phone) { user.phone = phone; changedFields.push('phone'); }
    if (departmentId !== undefined && String(departmentId || '') !== String(user.departmentId || '')) { user.departmentId = departmentId || null; changedFields.push('departmentId'); }
    if (teamId !== undefined && String(teamId || '') !== String(user.teamId || '')) { user.teamId = teamId || null; changedFields.push('teamId'); }
    if (designation && designation !== user.designation) { user.designation = designation; changedFields.push('designation'); }
    if (reportingManagerId !== undefined && String(reportingManagerId || '') !== String(user.reportingManagerId || '')) { user.reportingManagerId = reportingManagerId || null; changedFields.push('reportingManagerId'); }
    if (role && role !== user.role) { user.role = role; changedFields.push('role'); }
    if (accountStatus && accountStatus !== user.accountStatus) { user.accountStatus = accountStatus; changedFields.push('accountStatus'); }

    await user.save();

    logger.info({
      reqId: req.id,
      user: req.user._id,
      role: req.user.role,
      action: 'updateUser',
      entity: 'User',
      outcome: 'ok',
      msg: `Updated user ${user._id} fields: [${changedFields.join(', ') || 'none'}]`,
    });

    res.json({
      success: true,
      message: 'Employee updated successfully',
      data: user,
    });
  } catch (err) {
    next(err);
  }
};

export const toggleUserStatus = async (req, res, next) => {
  try {
    const user = await User.findOne({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Employee not found.',
      });
    }

    user.accountStatus = user.accountStatus === 'active' ? 'inactive' : 'active';
    await user.save();

    res.json({
      success: true,
      message: `Employee marked as ${user.accountStatus}`,
      data: user,
    });
  } catch (err) {
    next(err);
  }
};
