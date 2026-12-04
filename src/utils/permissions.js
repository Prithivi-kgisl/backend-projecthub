import mongoose from 'mongoose';
import { ROLES } from '../config/constants.js';
import { Project } from '../models/Project.js';
import { ProjectMember } from '../models/ProjectMember.js';

export const ADMIN_ROLES = Object.freeze([ROLES.SUPER_ADMIN, ROLES.ADMIN]);
export const ADMIN_OR_PM_ROLES = Object.freeze([...ADMIN_ROLES, ROLES.PROJECT_MANAGER]);
export const PROPOSAL_APPROVER_ROLES = ADMIN_OR_PM_ROLES;

export const isAdminRole = (userOrRole) => {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return ADMIN_ROLES.includes(role);
};

export const isAdminOrPMRole = (userOrRole) => {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return ADMIN_OR_PM_ROLES.includes(role);
};

export const isApproverRole = isAdminOrPMRole;

export const canManageProject = (user, project) => {
  if (!user || !project) return false;
  if (!isAdminOrPMRole(user)) return false;
  if (
    project.organizationId &&
    user.organizationId &&
    String(project.organizationId?._id || project.organizationId) !==
      String(user.organizationId?._id || user.organizationId)
  ) {
    return false;
  }
  return true;
};

export const buildProjectPermissions = (user, project) => {
  const allowed = canManageProject(user, project);
  return {
    canEdit: allowed,
    canDelete: allowed,
    canArchive: allowed,
    canManageMembers: allowed,
  };
};

export const isUserProjectMember = async (userId, project) => {
  if (!userId || !project) return false;
  const targetId = String(userId?._id || userId);
  if (project.projectManagerId && String(project.projectManagerId?._id || project.projectManagerId) === targetId) {
    return true;
  }
  if (Array.isArray(project.members) && project.members.some((m) => String(m?._id || m) === targetId)) {
    return true;
  }
  return Boolean(await ProjectMember.exists({ projectId: project._id, userId: targetId }));
};

export const assertProjectWriteAccess = async (user, projectId, organizationId) => {
  if (!user || !user._id) {
    return { allowed: false, status: 401, message: 'Not authorized' };
  }
  if (!projectId || !mongoose.Types.ObjectId.isValid(projectId)) {
    return { allowed: false, status: 400, message: 'Invalid project ID.' };
  }

  const query = { _id: projectId };
  if (organizationId) query.organizationId = organizationId;

  const project = await Project.findOne(query).select('_id key projectManagerId members organizationId');
  if (!project) {
    return { allowed: false, status: 404, message: 'Project not found.' };
  }

  if (isAdminOrPMRole(user)) {
    return { allowed: true, project };
  }

  const isMember = await isUserProjectMember(user._id, project);
  if (!isMember) {
    return {
      allowed: false,
      status: 403,
      message: 'You do not have write permission for this project.',
    };
  }

  return { allowed: true, project };
};
