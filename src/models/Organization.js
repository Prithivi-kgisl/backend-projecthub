import mongoose from 'mongoose';

const organizationSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Organization name is required'],
    trim: true,
  },
  domain: {
    type: String,
    trim: true,
  },
  logo: {
    type: String,
    default: '',
  },
  settings: {
    workDays: {
      type: [String],
      default: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
    },
    workHoursPerDay: {
      type: Number,
      default: 8,
    },
    fiscalYearStart: {
      type: String,
      default: 'January',
    },
    timeZone: {
      type: String,
      default: 'Asia/Kolkata',
    }
  }
}, {
  timestamps: true
});

export const Organization = mongoose.model('Organization', organizationSchema);
