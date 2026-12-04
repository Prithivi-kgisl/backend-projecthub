import mongoose from 'mongoose';

export const PROPOSAL_ACTION = {
  CREATED: 'CREATED',
  EDITED: 'EDITED',
  SUBMITTED: 'SUBMITTED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  PM_APPROVED: 'PM_APPROVED',
  PM_REJECTED: 'PM_REJECTED',
  ADMIN_APPROVED: 'ADMIN_APPROVED',
  ADMIN_REJECTED: 'ADMIN_REJECTED',
  REVISION_REQUESTED: 'REVISION_REQUESTED',
  RESUBMITTED: 'RESUBMITTED',
  DOCUMENT_UPLOADED: 'DOCUMENT_UPLOADED',
  DOCUMENT_REMOVED: 'DOCUMENT_REMOVED',
  COMMENT_ADDED: 'COMMENT_ADDED',
  EMAIL_SENT: 'EMAIL_SENT',
  EMAIL_FAILED: 'EMAIL_FAILED',
  EMAIL_RETRIED: 'EMAIL_RETRIED',
};

const proposalApprovalHistorySchema = new mongoose.Schema({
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
  action: {
    type: String,
    enum: Object.values(PROPOSAL_ACTION),
    required: true,
    index: true,
  },
  userId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  userRole: {
    type: String,
    required: true,
  },
  previousStatus: {
    type: String,
    default: '',
  },
  newStatus: {
    type: String,
    default: '',
  },
  comment: {
    type: String,
    default: '',
  },
  metadata: {
    type: mongoose.Schema.Types.Mixed,
    default: {},
  },
  timestamp: {
    type: Date,
    default: Date.now,
    index: true,
  },
}, {
  timestamps: false,
});

proposalApprovalHistorySchema.index({ proposalId: 1, timestamp: 1 });

export const ProposalApprovalHistory = mongoose.model('ProposalApprovalHistory', proposalApprovalHistorySchema);
