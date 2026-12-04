import express from 'express';
import {
  getTimeEntries,
  createTimeEntry,
  quickCreateTimeEntry,
  startTimer,
  stopTimer,
  submitTimesheets,
  reviewTimeEntry,
  updateTimeEntry,
  deleteTimeEntry,
} from './timesheetController.js';
import { protect, authorize } from '../../middleware/authMiddleware.js';
import { ROLES } from '../../config/constants.js';

const router = express.Router();

router.use(protect);

router.get('/', getTimeEntries);
router.post('/', createTimeEntry);
router.post('/quick', quickCreateTimeEntry);
router.post('/timer/start', startTimer);
router.patch('/timer/:id/stop', stopTimer);
router.post('/submit', submitTimesheets);
router.put('/:id', updateTimeEntry);
router.delete('/:id', deleteTimeEntry);

// Approval actions (Lead, PM, Admin)
router.patch(
  '/:id/review',
  authorize(ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER, ROLES.TEAM_LEAD),
  reviewTimeEntry
);

export default router;
