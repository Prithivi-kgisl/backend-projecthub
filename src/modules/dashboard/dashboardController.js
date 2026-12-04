import { Project } from '../../models/Project.js';
import { Task } from '../../models/Task.js';
import { User } from '../../models/User.js';
import { TimeEntry } from '../../models/TimeEntry.js';
import { Activity } from '../../models/Activity.js';
import { Notification } from '../../models/Notification.js';
import { Department } from '../../models/Department.js';
import { Milestone } from '../../models/Milestone.js';
import { TASK_STATUS, PROJECT_STATUS } from '../../config/constants.js';

export const getAdminDashboardMetrics = async (req, res, next) => {
  try {
    const orgId = req.organizationId;
    const now = new Date();

    // 1. Project stats
    const [
      totalProjects,
      activeProjects,
      completedProjects,
      totalEmployees,
      totalTasks,
      completedTasks,
      overdueTasks,
      timeEntriesTotal,
      recentProjects,
      upcomingMilestones,
    ] = await Promise.all([
      Project.countDocuments({ organizationId: orgId }),
      Project.countDocuments({ organizationId: orgId, status: PROJECT_STATUS.ACTIVE }),
      Project.countDocuments({ organizationId: orgId, status: PROJECT_STATUS.COMPLETED }),
      User.countDocuments({ organizationId: orgId, accountStatus: 'active' }),
      Task.countDocuments({ organizationId: orgId }),
      Task.countDocuments({ organizationId: orgId, status: TASK_STATUS.COMPLETED }),
      Task.countDocuments({
        organizationId: orgId,
        status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
        dueDate: { $lt: now },
      }),
      TimeEntry.aggregate([
        { $match: { organizationId: orgId } },
        { $group: { _id: null, totalHours: { $sum: '$hours' } } },
      ]),
      Project.find({ organizationId: orgId })
        .populate('projectManagerId', 'name')
        .sort({ updatedAt: -1 })
        .limit(5),
      Milestone.find({
        organizationId: orgId,
        dueDate: { $gte: now },
        status: { $ne: 'Completed' },
      })
        .populate('projectId', 'name key')
        .sort({ dueDate: 1 })
        .limit(5),
    ]);

    // 2. Project Status Distribution Chart
    const projectStatusDistribution = await Project.aggregate([
      { $match: { organizationId: orgId } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    // 3. Task Status Distribution Chart
    const taskStatusDistribution = await Task.aggregate([
      { $match: { organizationId: orgId } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]);

    // 4. Department Workload
    const departments = await Department.find({ organizationId: orgId });
    const departmentWorkload = await Promise.all(
      departments.map(async (dept) => {
        const userIds = await User.find({ departmentId: dept._id }).distinct('_id');
        const taskCount = await Task.countDocuments({
          organizationId: orgId,
          assigneeId: { $in: userIds },
          status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
        });
        return {
          name: dept.name,
          code: dept.code,
          activeTasks: taskCount,
        };
      })
    );

    // 5. Total delayed projects
    const delayedProjects = await Project.countDocuments({
      organizationId: orgId,
      status: { $ne: PROJECT_STATUS.COMPLETED },
      endDate: { $lt: now },
    });

    res.json({
      success: true,
      data: {
        metrics: {
          totalProjects,
          activeProjects,
          completedProjects,
          delayedProjects,
          totalEmployees,
          totalTasks,
          completedTasks,
          pendingTasks: totalTasks - completedTasks,
          overdueTasks,
          totalWorkingHours: Math.round(timeEntriesTotal[0]?.totalHours || 0),
        },
        charts: {
          projectStatus: projectStatusDistribution.map((item) => ({
            name: item._id,
            value: item.count,
          })),
          taskStatus: taskStatusDistribution.map((item) => ({
            name: item._id,
            value: item.count,
          })),
          departmentWorkload,
        },
        recentProjects,
        upcomingMilestones,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const getEmployeeDashboardMetrics = async (req, res, next) => {
  try {
    const orgId = req.organizationId;
    const userId = req.user._id;
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59);

    const [
      myAssignedTasks,
      todayTasks,
      completedTasks,
      overdueTasks,
      myProjects,
      myHoursResult,
      upcomingDeadlines,
      recentNotifications,
    ] = await Promise.all([
      Task.countDocuments({
        organizationId: orgId,
        assigneeId: userId,
        status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
      }),
      Task.countDocuments({
        organizationId: orgId,
        assigneeId: userId,
        dueDate: { $gte: startOfToday, $lte: endOfToday },
      }),
      Task.countDocuments({
        organizationId: orgId,
        assigneeId: userId,
        status: TASK_STATUS.COMPLETED,
      }),
      Task.countDocuments({
        organizationId: orgId,
        assigneeId: userId,
        status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
        dueDate: { $lt: now },
      }),
      Project.find({
        organizationId: orgId,
        members: userId,
      })
        .populate('projectManagerId', 'name')
        .sort({ updatedAt: -1 })
        .limit(6),
      TimeEntry.aggregate([
        { $match: { organizationId: orgId, userId } },
        { $group: { _id: null, totalHours: { $sum: '$hours' } } },
      ]),
      Task.find({
        organizationId: orgId,
        assigneeId: userId,
        status: { $nin: [TASK_STATUS.COMPLETED, TASK_STATUS.CLOSED] },
        dueDate: { $gte: now },
      })
        .populate('projectId', 'name key')
        .sort({ dueDate: 1 })
        .limit(6),
      Notification.find({
        organizationId: orgId,
        recipientId: userId,
      })
        .sort({ createdAt: -1 })
        .limit(5),
    ]);

    res.json({
      success: true,
      data: {
        metrics: {
          myAssignedTasks,
          todayTasks,
          pendingTasks: myAssignedTasks,
          completedTasks,
          overdueTasks,
          myProjectsCount: myProjects.length,
          myLoggedHours: Math.round(myHoursResult[0]?.totalHours || 0),
        },
        myProjects,
        upcomingDeadlines,
        recentNotifications,
      },
    });
  } catch (err) {
    next(err);
  }
};
