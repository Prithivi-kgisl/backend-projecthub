import mongoose from 'mongoose';

const problemStatementSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  statementId: {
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
  clientName: {
    type: String,
    default: '',
    trim: true,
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
  title: {
    type: String,
    required: [true, 'Problem statement title is required'],
    trim: true,
  },
  description: {
    type: String,
    required: [true, 'Problem description is required'],
    trim: true,
  },
  identifiedById: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true,
  },
  identifiedDate: {
    type: Date,
    default: Date.now,
  },
  priority: {
    type: String,
    enum: ['Low', 'Medium', 'High', 'Critical'],
    default: 'Medium',
    index: true,
  },
  category: {
    type: String,
    enum: [
      'Process Inefficiency',
      'System Bug / Technical Debt',
      'Cost Reduction',
      'Compliance / Security',
      'Feature Enhancement',
      'Operational Delay',
      'Other'
    ],
    default: 'Process Inefficiency',
  },
  status: {
    type: String,
    enum: ['Open', 'Linked to Proposal', 'Closed'],
    default: 'Open',
    index: true,
  },
  documents: [{
    originalName: String,
    fileName: String,
    fileUrl: String,
    fileType: String,
    fileSize: Number,
    uploadedById: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    uploadedAt: { type: Date, default: Date.now }
  }],
  linkedProposalCount: {
    type: Number,
    default: 0,
  },
  isImported: {
    type: Boolean,
    default: false,
  }
}, {
  timestamps: true,
});

problemStatementSchema.index({ organizationId: 1, projectId: 1, status: 1 });

export const ProblemStatement = mongoose.model('ProblemStatement', problemStatementSchema);
