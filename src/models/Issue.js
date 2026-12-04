import mongoose from 'mongoose';
import { BUG_STATUS, BUG_SEVERITY } from '../config/constants.js';

const issueSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  issueId: {
    type: String,
    required: true,
    trim: true,
    index: true,
  },
  title: {
    type: String,
    required: [true, 'Issue title is required'],
    trim: true,
  },
  description: {
    type: String,
    required: true,
  },
  projectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    required: true,
    index: true,
  },
  subprojectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Subproject',
    default: null,
    index: true,
  },
  relatedTaskId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Task',
  },
  reportedById: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  assignedDeveloperId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true,
  },
  priority: {
    type: String,
    enum: ['Low', 'Medium', 'High', 'Critical'],
    default: 'Medium',
  },
  severity: {
    type: String,
    enum: Object.values(BUG_SEVERITY),
    default: BUG_SEVERITY.MEDIUM,
  },
  status: {
    type: String,
    enum: Object.values(BUG_STATUS),
    default: BUG_STATUS.NEW,
    index: true,
  },
  reproductionSteps: {
    type: String,
    default: '',
  },
  attachments: [{
    name: String,
    url: String,
    size: Number,
    uploadedAt: {
      type: Date,
      default: Date.now,
    }
  }],
  comments: [{
    authorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    comment: String,
    createdAt: {
      type: Date,
      default: Date.now,
    }
  }]
}, {
  timestamps: true
});

issueSchema.index({ organizationId: 1, issueId: 1 }, { unique: true });

export const Issue = mongoose.model('Issue', issueSchema);
