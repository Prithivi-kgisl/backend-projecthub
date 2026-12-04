import mongoose from 'mongoose';
import { TASK_STATUS, TASK_PRIORITY } from '../config/constants.js';

const subtaskSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
  },
  taskId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Task',
    required: true,
    index: true,
  },
  subtaskId: {
    type: String,
    trim: true,
  },
  title: {
    type: String,
    required: [true, 'Subtask title is required'],
    trim: true,
  },
  projectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
  },
  subprojectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Subproject',
    default: null,
    index: true,
  },
  isCompleted: {
    type: Boolean,
    default: false,
  },
  status: {
    type: String,
    enum: Object.values(TASK_STATUS),
    default: TASK_STATUS.OPEN,
  },
  priority: {
    type: String,
    enum: Object.values(TASK_PRIORITY),
    default: TASK_PRIORITY.MEDIUM,
  },
  assigneeId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  dueDate: {
    type: Date,
  }
}, {
  timestamps: true
});

export const Subtask = mongoose.model('Subtask', subtaskSchema);
