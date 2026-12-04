import mongoose from 'mongoose';
import { TIMESHEET_STATUS } from '../config/constants.js';

const timeEntrySchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  projectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    required: true,
    index: true,
  },
  taskId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Task',
  },
  date: {
    type: Date,
    required: true,
    index: true,
  },
  hours: {
    type: Number,
    required: true,
    min: 0.1,
    max: 24,
  },
  description: {
    type: String,
    required: [true, 'Work description is required'],
    trim: true,
  },
  isBillable: {
    type: Boolean,
    default: true,
  },
  status: {
    type: String,
    enum: Object.values(TIMESHEET_STATUS),
    default: TIMESHEET_STATUS.DRAFT,
    index: true,
  },
  approvedById: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  approvalNotes: {
    type: String,
    default: '',
  },
  timesheetId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Timesheet',
  },
  isTimerRunning: {
    type: Boolean,
    default: false,
  },
  timerStartedAt: {
    type: Date,
  }
}, {
  timestamps: true
});

export const TimeEntry = mongoose.model('TimeEntry', timeEntrySchema);
