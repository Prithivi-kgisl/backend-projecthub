import express from 'express';
import {
  getDepartments,
  createDepartment,
  updateDepartment,
  getTeams,
  createTeam,
  updateTeam,
  deleteTeam,
} from './departmentController.js';
import { protect, authorize } from '../../middleware/authMiddleware.js';
import { ROLES } from '../../config/constants.js';

const router = express.Router();

router.use(protect);

router.get('/', getDepartments);
router.post('/', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), createDepartment);
router.put('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), updateDepartment);

router.get('/teams/all', getTeams);
router.post('/teams', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), createTeam);
router.put('/teams/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), updateTeam);
router.delete('/teams/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN), deleteTeam);

export default router;
