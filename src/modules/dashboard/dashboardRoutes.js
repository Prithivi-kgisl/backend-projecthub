import express from 'express';
import {
  getAdminDashboardMetrics,
  getEmployeeDashboardMetrics,
} from './dashboardController.js';
import { protect, authorize } from '../../middleware/authMiddleware.js';

const router = express.Router();

router.use(protect);

router.get('/admin', authorize('super_admin', 'admin', 'project_manager'), getAdminDashboardMetrics);
router.get('/employee', getEmployeeDashboardMetrics);

export default router;
