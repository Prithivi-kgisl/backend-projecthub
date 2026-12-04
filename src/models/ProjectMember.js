import mongoose from 'mongoose';

const projectMemberSchema = new mongoose.Schema({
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
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  roleInProject: {
    type: String,
    enum: ['Manager', 'Lead', 'Member', 'Viewer'],
    default: 'Member',
  },
  assignedAt: {
    type: Date,
    default: Date.now,
  }
}, {
  timestamps: true
});

projectMemberSchema.index({ projectId: 1, userId: 1 }, { unique: true });

export const ProjectMember = mongoose.model('ProjectMember', projectMemberSchema);
