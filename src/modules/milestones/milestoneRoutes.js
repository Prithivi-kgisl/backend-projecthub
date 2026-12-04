import express from 'express';
import {
  getMilestones,
  createMilestone,
  updateMilestone,
  deleteMilestone,
} from './milestoneController.js';
import { protect, authorize } from '../../middleware/authMiddleware.js';
import { ROLES } from '../../config/constants.js';

const router = express.Router();

router.use(protect);

router.get('/', getMilestones);
router.post('/', createMilestone);
router.put('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER), updateMilestone);
router.delete('/:id', authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER), deleteMilestone);

export default router;
