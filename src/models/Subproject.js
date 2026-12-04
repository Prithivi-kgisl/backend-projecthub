import mongoose from 'mongoose';

const subprojectSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  projectId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Project',
    required: true,
    index: true,
  },
  code: {
    type: String,
    trim: true,
    uppercase: true,
    default: '',
  },
  name: {
    type: String,
    required: [true, 'Subproject name is required'],
    trim: true,
  },
  programCode: {
    type: String,
    trim: true,
    default: '',
  },
  program: {
    type: String,
    trim: true,
    default: '',
  },
  practiceGroupCode: {
    type: String,
    trim: true,
    default: '',
  },
  practiceGroup: {
    type: String,
    trim: true,
    default: '',
  },
  functionCode: {
    type: String,
    trim: true,
    default: '',
  },
  function: {
    type: String,
    trim: true,
    default: '',
  },
  status: {
    type: String,
    enum: ['Active', 'Inactive', 'Completed'],
    default: 'Active',
    index: true,
  },
  isImported: {
    type: Boolean,
    default: false,
  }
}, {
  timestamps: true,
});

subprojectSchema.index(
  { projectId: 1, code: 1 },
  { unique: true, partialFilterExpression: { code: { $type: 'string', $gt: '' } } }
);
subprojectSchema.index({ organizationId: 1, projectId: 1 });

export const Subproject = mongoose.model('Subproject', subprojectSchema);
