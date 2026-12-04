import { Project } from '../../models/Project.js';
import { Task } from '../../models/Task.js';
import { User } from '../../models/User.js';
import { TimeEntry } from '../../models/TimeEntry.js';
import { Issue } from '../../models/Issue.js';
import { Milestone } from '../../models/Milestone.js';
import { Department } from '../../models/Department.js';
import { TASK_STATUS, PROJECT_STATUS, ROLES } from '../../config/constants.js';

export const getReportsData = async (req, res, next) => {
  try {
    const { reportType = 'project_progress', projectId, departmentId, employeeId, startDate, endDate } = req.query;
    const orgId = req.organizationId;
    const canSeeBudget = [ROLES.SUPER_ADMIN, ROLES.ADMIN, ROLES.PROJECT_MANAGER].includes(req.user.role);

    if (reportType === 'project_progress') {
      const projects = await Project.find({ organizationId: orgId })
        .populate('projectManagerId', 'name')
        .sort({ createdAt: -1 });

      const data = await Promise.all(
        projects.map(async (p) => {
          const totalTasks = await Task.countDocuments({ projectId: p._id });
          const completedTasks = await Task.countDocuments({ projectId: p._id, status: TASK_STATUS.COMPLETED });
          const time = await TimeEntry.aggregate([
            { $match: { projectId: p._id } },
            { $group: { _id: null, total: { $sum: '$hours' } } },
          ]);
          const row = {
            id: p._id,
            name: p.name,
            key: p.key,
            manager: p.projectManagerId?.name || 'Unassigned',
            status: p.status,
            priority: p.priority,
            totalTasks,
            completedTasks,
            progress: totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0,
            loggedHours: Math.round(time[0]?.total || 0),
          };
          if (canSeeBudget) row.budget = p.budget;
          return row;
        })
      );

      return res.json({ success: true, reportType, data });
    }

    if (reportType === 'task_completion') {
      const query = { organizationId: orgId };
      if (projectId) query.projectId = projectId;
      if (employeeId) query.assigneeId = employeeId;

      const tasks = await Task.find(query)
        .populate('projectId', 'name key')
        .populate('assigneeId', 'name')
        .sort({ dueDate: 1 });

      return res.json({ success: true, reportType, data: tasks });
    }

    if (reportType === 'overdue_tasks') {
      const now = new Date();
      const tasks = await Task.find({
        organizationId: orgId,
        status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
        dueDate: { $lt: now },
      })
        .populate('projectId', 'name key')
        .populate('assigneeId', 'name email designation')
        .sort({ dueDate: 1 });

      return res.json({ success: true, reportType, data: tasks });
    }

    if (reportType === 'timesheet_report') {
      const query = { organizationId: orgId };
      if (projectId) query.projectId = projectId;
      if (employeeId) query.userId = employeeId;

      const entries = await TimeEntry.find(query)
        .populate('userId', 'name employeeId designation')
        .populate('projectId', 'name key')
        .populate('taskId', 'title taskId')
        .sort({ date: -1 });

      return res.json({ success: true, reportType, data: entries });
    }

    if (reportType === 'bug_report') {
      const issues = await Issue.find({ organizationId: orgId })
        .populate('projectId', 'name key')
        .populate('reportedById', 'name')
        .populate('assignedDeveloperId', 'name')
        .sort({ createdAt: -1 });

      const severityDistribution = await Issue.aggregate([
        { $match: { organizationId: orgId } },
        { $group: { _id: '$severity', count: { $sum: 1 } } },
      ]);

      return res.json({
        success: true,
        reportType,
        data: issues,
        charts: severityDistribution,
      });
    }

    if (reportType === 'employee_workload') {
      const employees = await User.find({ organizationId: orgId, accountStatus: 'active' })
        .populate('departmentId', 'name code')
        .limit(30);

      const workload = await Promise.all(
        employees.map(async (emp) => {
          const activeTasks = await Task.countDocuments({
            assigneeId: emp._id,
            status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
          });
          const time = await TimeEntry.aggregate([
            { $match: { userId: emp._id } },
            { $group: { _id: null, total: { $sum: '$hours' } } },
          ]);
          return {
            employeeId: emp.employeeId,
            name: emp.name,
            department: emp.departmentId?.name || 'General',
            designation: emp.designation,
            activeTasks,
            totalHoursLogged: Math.round(time[0]?.total || 0),
          };
        })
      );

      return res.json({ success: true, reportType, data: workload });
    }

    // Default fallback
    res.json({ success: true, reportType, data: [] });
  } catch (err) {
    next(err);
  }
};
