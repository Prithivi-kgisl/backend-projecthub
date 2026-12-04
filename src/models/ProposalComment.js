import mongoose from 'mongoose';

const proposalCommentSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  proposalId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'SolutionProposal',
    required: true,
    index: true,
  },
  authorId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  content: {
    type: String,
    required: [true, 'Comment content cannot be empty'],
    trim: true,
  },
  isRevisionRequest: {
    type: Boolean,
    default: false,
  },
}, {
  timestamps: true,
});

proposalCommentSchema.index({ proposalId: 1, createdAt: 1 });

export const ProposalComment = mongoose.model('ProposalComment', proposalCommentSchema);
