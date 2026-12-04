import mongoose from 'mongoose';

const milestoneSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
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
  name: {
    type: String,
    required: [true, 'Milestone name is required'],
    trim: true,
  },
  description: {
    type: String,
    default: '',
  },
  startDate: {
    type: Date,
    required: true,
  },
  dueDate: {
    type: Date,
    required: true,
    index: true,
  },
  ownerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  status: {
    type: String,
    enum: ['Upcoming', 'In Progress', 'Completed', 'Cancelled'],
    default: 'Upcoming',
  }
}, {
  timestamps: true
});

export const Milestone = mongoose.model('Milestone', milestoneSchema);
