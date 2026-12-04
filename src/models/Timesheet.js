import mongoose from 'mongoose';
import { TIMESHEET_STATUS } from '../config/constants.js';

const timesheetSchema = new mongoose.Schema({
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
  startDate: {
    type: Date,
    required: true,
  },
  endDate: {
    type: Date,
    required: true,
  },
  totalHours: {
    type: Number,
    default: 0,
  },
  status: {
    type: String,
    enum: Object.values(TIMESHEET_STATUS),
    default: TIMESHEET_STATUS.DRAFT,
    index: true,
  },
  submittedAt: Date,
  approvedAt: Date,
  approvedById: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  remarks: {
    type: String,
    default: '',
  }
}, {
  timestamps: true
});

export const Timesheet = mongoose.model('Timesheet', timesheetSchema);
