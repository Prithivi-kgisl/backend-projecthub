import { Event } from '../../models/Event.js';
import { Task } from '../../models/Task.js';
import { Milestone } from '../../models/Milestone.js';

export const getEvents = async (req, res, next) => {
  try {
    const { projectId, start, end, myOnly } = req.query;
    const orgId = req.organizationId;

    const rangeStart = start ? new Date(start) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const rangeEnd = end ? new Date(end) : new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);

    const eventQuery = {
      organizationId: orgId,
      ...(projectId ? { projectId } : {}),
      $or: [
        { startDate: { $lte: rangeEnd }, endDate: { $gte: rangeStart } },
        { startDate: { $gte: rangeStart, $lte: rangeEnd }, endDate: { $exists: false } },
        { startDate: { $gte: rangeStart, $lte: rangeEnd }, endDate: null },
      ],
    };

    const taskQuery = {
      organizationId: orgId,
      ...(projectId ? { projectId } : {}),
      dueDate: {
        $gte: rangeStart,
        $lte: rangeEnd,
      },
    };

    if (myOnly === 'true') {
      eventQuery.$and = [
        { $or: [{ createdById: req.user._id }, { attendees: req.user._id }] },
      ];
      taskQuery.assigneeId = req.user._id;
    }

    const milestoneQuery = {
      organizationId: orgId,
      ...(projectId ? { projectId } : {}),
      dueDate: {
        $gte: rangeStart,
        $lte: rangeEnd,
      },
    };

    const [events, tasks, milestones] = await Promise.all([
      Event.find(eventQuery)
        .populate('projectId', 'name key')
        .populate('attendees', 'name email designation')
        .sort({ startDate: 1 }),
      Task.find(taskQuery)
        .populate('projectId', 'name key')
        .populate('subprojectId', 'code name')
        .populate('assigneeId', 'name email designation'),
      Milestone.find(milestoneQuery)
        .populate('projectId', 'name key')
        .populate('subprojectId', 'code name')
        .populate('ownerId', 'name email'),
    ]);

    // Synthesize items into standard calendar items (no hidden cap/limit)
    const normalizedEvents = [
      ...events.map((e) => {
        const s = new Date(e.startDate);
        const endD = new Date(e.endDate || e.startDate);
        const isAllDay = s.getHours() === 0 && s.getMinutes() === 0 && endD.getHours() === 0 && endD.getMinutes() === 0;
        return {
          id: e._id,
          entityType: 'event',
          title: e.title,
          description: e.description || '',
          location: e.location || '',
          startDate: e.startDate,
          endDate: e.endDate || e.startDate,
          allDay: isAllDay,
          type: e.eventType || 'Meeting',
          status: e.eventType || 'Scheduled',
          priority: 'Medium',
          projectId: e.projectId?._id,
          projectName: e.projectId?.name || '',
          projectKey: e.projectId?.key || '',
          createdById: e.createdById,
          color: '#026fc7',
          isNativeEvent: true,
        };
      }),
      ...tasks.map((t) => ({
        id: t._id,
        entityType: 'task',
        taskId: t.taskId,
        title: `Task Due: ${t.title}`,
        rawTitle: t.title,
        description: t.description || '',
        startDate: t.dueDate,
        endDate: t.dueDate,
        allDay: true,
        type: 'Task Deadline',
        status: t.status,
        priority: t.priority,
        assigneeName: t.assigneeId?.name || 'Unassigned',
        projectId: t.projectId?._id,
        projectName: t.projectId?.name || '',
        projectKey: t.projectId?.key || '',
        subprojectCode: t.subprojectId?.code || '',
        color: t.priority === 'Critical' ? '#ef4444' : t.priority === 'High' ? '#f97316' : '#f59e0b',
        isNativeEvent: false,
      })),
      ...milestones.map((m) => ({
        id: m._id,
        entityType: 'milestone',
        title: `Milestone: ${m.name}`,
        rawTitle: m.name,
        description: m.description || '',
        startDate: m.dueDate,
        endDate: m.dueDate,
        allDay: true,
        type: 'Milestone',
        status: m.status,
        priority: 'High',
        ownerName: m.ownerId?.name || '',
        projectId: m.projectId?._id,
        projectName: m.projectId?.name || '',
        projectKey: m.projectId?.key || '',
        subprojectCode: m.subprojectId?.code || '',
        color: '#8b5cf6',
        isNativeEvent: false,
      })),
    ];

    res.json({
      success: true,
      data: normalizedEvents,
    });
  } catch (err) {
    next(err);
  }
};

export const createEvent = async (req, res, next) => {
  try {
    const { title, description, projectId, eventType, startDate, endDate, attendees, location } = req.body;

    const event = await Event.create({
      organizationId: req.organizationId,
      title,
      description,
      projectId: projectId || undefined,
      eventType: eventType || 'Meeting',
      startDate,
      endDate: endDate || startDate,
      attendees: attendees || [],
      location,
      createdById: req.user._id,
    });

    res.status(201).json({
      success: true,
      message: 'Event scheduled successfully',
      data: event,
    });
  } catch (err) {
    next(err);
  }
};

export const deleteEvent = async (req, res, next) => {
  try {
    const event = await Event.findOneAndDelete({
      _id: req.params.id,
      organizationId: req.organizationId,
    });

    if (!event) {
      return res.status(404).json({ success: false, message: 'Event not found.' });
    }

    res.json({
      success: true,
      message: 'Event deleted successfully',
    });
  } catch (err) {
    next(err);
  }
};
