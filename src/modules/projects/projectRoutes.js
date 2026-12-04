import express from 'express';
import {
  checkProjectKey,
  getClassificationOptions,
  exportProjectsExcel,
  getProjects,
  getProjectById,
  getProjectActivities,
  createProject,
  quickCreateProject,
  updateProject,
  toggleArchiveProject,
  deleteProject,
  addProjectMember,
  updateProjectMemberRole,
  removeProjectMember,
  getProjectComments,
  addProjectComment,
  updateProjectComment,
  deleteProjectComment,
} from './projectController.js';
import { protect, authorize } from '../../middleware/authMiddleware.js';
import { ROLES } from '../../config/constants.js';

const router = express.Router();

router.use(protect);

router.get('/', getProjects);
router.get('/classification-options', getClassificationOptions);
router.get('/check-key', checkProjectKey);
router.get('/export-excel', exportProjectsExcel);
router.post('/quick', quickCreateProject);
router.get('/:id', getProjectById);
router.get('/:id/activities', getProjectActivities);
router.post('/', createProject);
router.put('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER), updateProject);
router.patch('/:id/archive', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER), toggleArchiveProject);
router.delete('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER), deleteProject);

// Member management
router.post('/:id/members', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER), addProjectMember);
router.patch('/:id/members/:userId', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER), updateProjectMemberRole);
router.delete('/:id/members/:userId', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER), removeProjectMember);

// Project Comments
router.get('/:id/comments', getProjectComments);
router.post('/:id/comments', addProjectComment);
router.put('/:id/comments/:commentId', updateProjectComment);
router.delete('/:id/comments/:commentId', deleteProjectComment);

export default router;
