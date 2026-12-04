import { Notification } from '../../models/Notification.js';

export const getNotifications = async (req, res, next) => {
  try {
    const { page = 1, limit = 15 } = req.query;
    const safePage = Math.max(1, parseInt(page, 10) || 1);
    const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 15));
    const skip = (safePage - 1) * safeLimit;

    const notifQuery = {
      organizationId: req.organizationId,
      recipientId: req.user._id,
    };

    const [notifications, total, unreadCount] = await Promise.all([
      Notification.find(notifQuery)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(safeLimit),
      Notification.countDocuments(notifQuery),
      Notification.countDocuments({
        ...notifQuery,
        isRead: false,
      }),
    ]);

    res.json({
      success: true,
      data: notifications,
      unreadCount,
      pagination: {
        page: safePage,
        limit: safeLimit,
        total,
        pages: Math.ceil(total / safeLimit) || 1,
      },
    });
  } catch (err) {
    next(err);
  }
};

export const markAsRead = async (req, res, next) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      {
        _id: req.params.id,
        recipientId: req.user._id,
      },
      { isRead: true },
      { new: true }
    );

    res.json({
      success: true,
      data: notification,
    });
  } catch (err) {
    next(err);
  }
};

export const markAllAsRead = async (req, res, next) => {
  try {
    await Notification.updateMany(
      {
        recipientId: req.user._id,
        isRead: false,
      },
      { isRead: true }
    );

    res.json({
      success: true,
      message: 'All notifications marked as read',
    });
  } catch (err) {
    next(err);
  }
};
