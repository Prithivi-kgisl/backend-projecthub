import express from 'express';
import mongoose from 'mongoose';
import authRoutes from '../modules/auth/authRoutes.js';
import userRoutes from '../modules/users/userRoutes.js';
import departmentRoutes from '../modules/departments/departmentRoutes.js';
import dashboardRoutes from '../modules/dashboard/dashboardRoutes.js';
import projectRoutes from '../modules/projects/projectRoutes.js';
import taskRoutes from '../modules/tasks/taskRoutes.js';
import milestoneRoutes from '../modules/milestones/milestoneRoutes.js';
import calendarRoutes from '../modules/calendar/calendarRoutes.js';
import timesheetRoutes from '../modules/timesheets/timesheetRoutes.js';
import issueRoutes from '../modules/issues/issueRoutes.js';
import documentRoutes from '../modules/documents/documentRoutes.js';
import notificationRoutes from '../modules/notifications/notificationRoutes.js';
import reportRoutes from '../modules/reports/reportRoutes.js';
import proposalRoutes from '../modules/proposals/proposalRoutes.js';
import problemStatementRoutes from '../modules/proposals/problemStatementRoutes.js';
import subprojectRoutes from '../modules/proposals/subprojectRoutes.js';

const router = express.Router();

// Health check
router.get('/health', (req, res) => {
  const isConnected = mongoose.connection.readyState === 1;
  res.json({
    success: true,
    message: 'ProjectHub API v1 is operational',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    db: isConnected ? 'connected' : 'disconnected',
  });
});

// Modular Routes
router.use('/auth', authRoutes);
router.use('/users', userRoutes);
router.use('/departments', departmentRoutes);
router.use('/dashboard', dashboardRoutes);
router.use('/projects', projectRoutes);
router.use('/tasks', taskRoutes);
router.use('/milestones', milestoneRoutes);
router.use('/calendar', calendarRoutes);
router.use('/timesheets', timesheetRoutes);
router.use('/issues', issueRoutes);
router.use('/documents', documentRoutes);
router.use('/notifications', notificationRoutes);
router.use('/reports', reportRoutes);
router.use('/proposals', proposalRoutes);
router.use('/problem-statements', problemStatementRoutes);
router.use('/subprojects', subprojectRoutes);

export default router;
