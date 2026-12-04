import mongoose from 'mongoose';

const activitySchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  projectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    index: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  action: {
    type: String,
    required: true, // e.g. 'created_task', 'updated_status', 'logged_time', 'added_member'
  },
  entityType: {
    type: String,
    required: true, // 'Task', 'Project', 'Milestone', 'Issue', 'Timesheet', 'Document'
  },
  entityId: {
    type: mongoose.Schema.Types.ObjectId,
  },
  details: {
    type: String,
    default: '',
  }
}, {
  timestamps: true
});

export const Activity = mongoose.model('Activity', activitySchema);
