import mongoose from 'mongoose';

export const DOCUMENT_CATEGORY = {
  PROBLEM_STATEMENT: 'PROBLEM_STATEMENT',
  SOLUTION: 'SOLUTION',
};

const proposalDocumentSchema = new mongoose.Schema({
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
  category: {
    type: String,
    enum: Object.values(DOCUMENT_CATEGORY),
    required: true,
    index: true,
  },
  originalName: {
    type: String,
    required: true,
    trim: true,
  },
  fileName: {
    type: String,
    required: true,
  },
  fileUrl: {
    type: String,
    required: true,
  },
  fileType: {
    type: String,
    required: true,
  },
  fileSize: {
    type: Number,
    required: true,
  },
  uploadedById: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
}, {
  timestamps: true,
});

proposalDocumentSchema.index({ proposalId: 1, category: 1 });

export const ProposalDocument = mongoose.model('ProposalDocument', proposalDocumentSchema);
