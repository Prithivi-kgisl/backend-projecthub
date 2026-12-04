import mongoose from 'mongoose';

export const PROPOSAL_STATUS = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Pending Approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  REVISION_REQUIRED: 'Revision Required',
};

const solutionProposalSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  proposalId: {
    type: String,
    required: true,
    unique: true,
    trim: true,
    index: true,
  },
  seq: {
    type: Number,
    index: true,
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
  problemStatementId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'ProblemStatement',
    default: null,
    index: true,
  },
  clientName: {
    type: String,
    default: '',
    trim: true,
  },
  proposedById: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  projectManagerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  classificationSnapshot: {
    practiceGroupCode: { type: String, default: '' },
    practiceGroupName: { type: String, default: '' },
    functionCode: { type: String, default: '' },
    functionName: { type: String, default: '' },
    programCode: { type: String, default: '' },
    programName: { type: String, default: '' },
    projectKey: { type: String, default: '' },
    projectName: { type: String, default: '' },
    subprojectCode: { type: String, default: '' },
    subprojectName: { type: String, default: '' },
  },

  // Problem Information
  title: {
    type: String,
    required: [true, 'Proposal title is required'],
    trim: true,
  },
  painPoint: {
    type: String,
    trim: true,
    default: '',
  },
  description: {
    type: String,
    trim: true,
    default: '',
  },
  currentProcess: {
    type: String,
    trim: true,
    default: '',
  },
  expectedImprovement: {
    type: String,
    trim: true,
    default: '',
  },
  priority: {
    type: String,
    enum: ['Low', 'Medium', 'High', 'Critical'],
    default: 'Medium',
    index: true,
  },
  category: {
    type: String,
    default: 'Process Inefficiency',
  },

  // Solution Stages (Structured in 4 stages, with legacy 7-stage backward compatibility)
  stages: {
    // Stage 1: Problem & Root Cause
    problemAndRootCause: {
      painPoint: { type: String, default: '' },
      businessImpact: { type: String, default: '' },
      rootCause: { type: String, default: '' },
    },
    // Stage 2: Proposed Solution
    proposedSolution: {
      solutionDescription: { type: String, default: '' },
      howItSolves: { type: String, default: '' },
      expectedOutcome: { type: String, default: '' },
      // legacy support
      title: { type: String, default: '' },
      summary: { type: String, default: '' },
      description: { type: String, default: '' },
      solutionApproach: { type: String, default: '' },
    },
    // Stage 3: Implementation & Risks
    implementationAndRisks: {
      technicalApproach: { type: String, default: '' },
      risksAndMitigation: { type: String, default: '' },
      dependencies: { type: String, default: '' },
    },
    // Stage 4: Resources, Timeline & Benefits
    resourcesTimelineBenefits: {
      requiredResources: { type: String, default: '' },
      estimatedTimeline: { type: String, default: '' },
      expectedBenefits: { type: String, default: '' },
    },

    // Legacy 7 stages subdocuments preserved for zero-data-loss compatibility
    problemIdentification: {
      details: { type: String, default: '' },
      impactLevel: { type: String, default: '' },
      affectedUsers: { type: String, default: '' },
    },
    rootCause: {
      analysis: { type: String, default: '' },
      underlyingCauses: [{ type: String }],
    },
    technicalApproach: {
      architectureOverview: { type: String, default: '' },
      toolsTechnologies: [{ type: String }],
      implementationSteps: { type: String, default: '' },
    },
    riskAssessment: {
      identifiedRisks: [{ type: String }],
      mitigationStrategy: { type: String, default: '' },
    },
    resourcesAndEstimation: {
      estimatedEffortHours: { type: Number, default: 0 },
      estimatedCost: { type: Number, default: 0 },
      timelineWeeks: { type: Number, default: 0 },
      requiredSkills: [{ type: String }],
    },
    expectedBenefits: {
      quantitativeRoi: { type: String, default: '' },
      qualitativeBenefits: { type: String, default: '' },
      businessValue: { type: String, default: '' },
    },
  },

  // Approval Workflow State
  status: {
    type: String,
    enum: [
      'Draft',
      'Pending Approval',
      'Approved',
      'Rejected',
      'Revision Required',
      'Submitted',
      'Pending PM Approval',
      'Pending Admin Approval',
    ],
    default: PROPOSAL_STATUS.DRAFT,
    index: true,
  },
  submissionDate: {
    type: Date,
    default: null,
  },

  // Single Approval Step (Either PM or Admin)
  approval: {
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    role: { type: String, default: '' },
    decision: { type: String, enum: ['Approved', 'Rejected', 'Revision Required', null], default: null },
    comments: { type: String, default: '' },
  },

  // Legacy Review Metadata for backward compatibility
  pmApproval: {
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    decision: { type: String, enum: ['Approved', 'Rejected', 'Revision Required', null], default: null },
    comments: { type: String, default: '' },
  },

  // Admin Review Metadata
  adminApproval: {
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
    decision: { type: String, enum: ['Approved', 'Rejected', 'Revision Required', null], default: null },
    comments: { type: String, default: '' },
  },

  // Revision / Rejection Details
  rejectionReason: {
    type: String,
    default: '',
  },
  revisionReason: {
    type: String,
    default: '',
  },

  // Final Email Dispatch Metadata
  emailDelivery: {
    status: {
      type: String,
      enum: ['NOT_REQUIRED', 'PENDING', 'SENT', 'FAILED'],
      default: 'NOT_REQUIRED',
    },
    sentAt: { type: Date },
    recipients: [{ type: String }],
    error: { type: String, default: '' },
    retryCount: { type: Number, default: 0 },
  },

  isImported: {
    type: Boolean,
    default: false,
    index: true,
  },
}, {
  timestamps: true,
  toJSON: { virtuals: true },
  toObject: { virtuals: true },
});

// Indexes for fast filtered queries and dashboard aggregation
solutionProposalSchema.index({ organizationId: 1, projectId: 1, status: 1 });
solutionProposalSchema.index({ organizationId: 1, proposedById: 1, status: 1 });
solutionProposalSchema.index({ organizationId: 1, projectManagerId: 1, status: 1 });
solutionProposalSchema.index({ organizationId: 1, status: 1, createdAt: -1 });

export const SolutionProposal = mongoose.model('SolutionProposal', solutionProposalSchema);
