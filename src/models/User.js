import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { ROLES } from '../config/constants.js';

const userSchema = new mongoose.Schema({
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    required: true,
    index: true,
  },
  employeeId: {
    type: String,
    required: [true, 'Employee ID is required'],
    trim: true,
  },
  name: {
    type: String,
    required: [true, 'Name is required'],
    trim: true,
  },
  email: {
    type: String,
    required: [true, 'Email is required'],
    unique: true,
    trim: true,
    lowercase: true,
    index: true,
  },
  password: {
    type: String,
    required: [true, 'Password is required'],
    minlength: 6,
    select: false,
  },
  phone: {
    type: String,
    trim: true,
    default: '',
  },
  profileImage: {
    type: String,
    default: '',
  },
  departmentId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Department',
  },
  teamId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Team',
  },
  designation: {
    type: String,
    required: true,
    trim: true,
  },
  reportingManagerId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  joiningDate: {
    type: Date,
    default: Date.now,
  },
  role: {
    type: String,
    enum: Object.values(ROLES),
    default: ROLES.EMPLOYEE,
    index: true,
  },
  accountStatus: {
    type: String,
    enum: ['active', 'inactive'],
    default: 'active',
  },
  resetPasswordToken: String,
  resetPasswordExpire: Date,
  refreshToken: {
    type: String,
    select: false,
  }
}, {
  timestamps: true
});

userSchema.index({ organizationId: 1, employeeId: 1 }, { unique: true });

// Pre-save password hashing
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) {
    return next();
  }
  const parsedRounds = parseInt(process.env.BCRYPT_ROUNDS || '10', 10);
  const rounds = Number.isFinite(parsedRounds) && parsedRounds >= 4 ? parsedRounds : 10;
  const salt = await bcrypt.genSalt(rounds);
  this.password = await bcrypt.hash(this.password, salt);
  next();
});

// Compare password method
userSchema.methods.matchPassword = async function (enteredPassword) {
  return await bcrypt.compare(enteredPassword, this.password);
};

export const User = mongoose.model('User', userSchema);
