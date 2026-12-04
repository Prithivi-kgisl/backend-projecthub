import mongoose from 'mongoose';
import { PROJECT_STATUS, PROJECT_PRIORITY } from '../config/constants.js';

const projectSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  name: {
    type: String,
    required: [true, 'Project name is required'],
    trim: true,
  },
  key: {
    type: String,
    required: [true, 'Project key is required'],
    uppercase: true,
    trim: true,
  },
  description: {
    type: String,
    default: '',
  },
  projectManagerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  clientName: {
    type: String,
    default: '',
  },
  practiceGroup: {
    code: { type: String, trim: true, uppercase: true, default: '' },
    name: { type: String, trim: true, default: '' },
  },
  function: {
    code: { type: String, trim: true, uppercase: true, default: '' },
    name: { type: String, trim: true, default: '' },
  },
  program: {
    code: { type: String, trim: true, uppercase: true, default: '' },
    name: { type: String, trim: true, default: '' },
  },
  startDate: {
    type: Date,
    required: true,
  },
  endDate: {
    type: Date,
    required: true,
  },
  priority: {
    type: String,
    enum: Object.values(PROJECT_PRIORITY),
    default: PROJECT_PRIORITY.MEDIUM,
  },
  status: {
    type: String,
    enum: Object.values(PROJECT_STATUS),
    default: PROJECT_STATUS.PLANNING,
    index: true,
  },
  budget: {
    type: Number,
    default: 0,
  },
  plannedHours: {
    type: Number,
    default: 0,
  },
  visibility: {
    type: String,
    enum: ['private', 'public'],
    default: 'private',
  },
  isArchived: {
    type: Boolean,
    default: false,
    index: true,
  },
  members: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }]
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true }
});

projectSchema.index({ organizationId: 1, key: 1 }, { unique: true });
projectSchema.index({ organizationId: 1, 'practiceGroup.code': 1 });
projectSchema.index({ organizationId: 1, 'function.code': 1 });
projectSchema.index({ organizationId: 1, 'program.code': 1 });
projectSchema.index({ organizationId: 1, 'practiceGroup.code': 1, 'function.code': 1, 'program.code': 1 });

export const Project = mongoose.model('Project', projectSchema);
