import { verifyAccessToken } from '../utils/token.js';
import { User } from '../models/User.js';
import { ProjectMember } from '../models/ProjectMember.js';
import logger from '../utils/logger.js';

export const protect = async (req, res, next) => {
  let token = null;

  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer ')) {
    token = req.headers.authorization.split(' ')[1];
  } else if (req.cookies && req.cookies.token) {
    token = req.cookies.token;
  }

  if (!token) {
    logger.warn({ reqId: req.id, user: 'anonymous', role: 'none', action: 'auth', outcome: 'denied', msg: 'No token provided' });
    return res.status(401).json({
      success: false,
      message: 'Not authorized to access this route. No token provided.',
    });
  }

  try {
    const decoded = verifyAccessToken(token);
    const user = await User.findById(decoded.id).select('-refreshToken');

    if (!user) {
      logger.warn({ reqId: req.id, user: decoded.id, role: 'unknown', action: 'auth', outcome: 'denied', msg: 'User no longer exists' });
      return res.status(401).json({
        success: false,
        message: 'The user belonging to this token no longer exists.',
      });
    }

    if (user.accountStatus === 'inactive') {
      logger.warn({ reqId: req.id, user: user._id, role: user.role, action: 'auth', outcome: 'denied', msg: 'Account deactivated' });
      return res.status(403).json({
        success: false,
        message: 'Your account has been deactivated. Please contact your administrator.',
      });
    }

    req.user = user;
    req.organizationId = user.organizationId;
    next();
  } catch (err) {
    logger.warn({ reqId: req.id, user: 'anonymous', role: 'none', action: 'auth', outcome: 'denied', msg: 'Invalid or expired token' });
    return res.status(401).json({
      success: false,
      message: 'Not authorized. Invalid or expired token.',
    });
  }
};

export const authorize = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      logger.warn({ reqId: req.id, user: 'anonymous', role: 'none', action: 'authorize', outcome: 'denied', msg: 'Not authenticated' });
      return res.status(401).json({
        success: false,
        message: 'Authentication required before checking authorization.',
      });
    }

    if (!roles.includes(req.user.role)) {
      logger.warn({ reqId: req.id, user: req.user._id, role: req.user.role, action: 'authorize', outcome: 'denied', msg: `Role '${req.user.role}' not permitted` });
      return res.status(403).json({
        success: false,
        message: `Role '${req.user.role}' is not authorized to access this resource.`,
      });
    }

    next();
  };
};

export const checkProjectAccess = async (req, res, next) => {
  const projectId = req.params.projectId || req.body.projectId || req.query.projectId;

  if (!projectId) {
    return next();
  }

  // Super admins and admins have global access
  if (req.user.role === 'super_admin' || req.user.role === 'admin') {
    return next();
  }

  const membership = await ProjectMember.findOne({
    projectId,
    userId: req.user._id,
  });

  if (!membership) {
    logger.warn({ reqId: req.id, user: req.user._id, role: req.user.role, action: 'checkProjectAccess', entity: projectId, outcome: 'denied', msg: 'Not a project member' });
    return res.status(403).json({
      success: false,
      message: 'You are not a member of this project and do not have access permission.',
    });
  }

  req.projectRole = membership.roleInProject;
  next();
};
