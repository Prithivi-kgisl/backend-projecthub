import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectDB, disconnectDB } from '../config/db.js';
import { Organization } from '../models/Organization.js';
import { User } from '../models/User.js';
import { ROLES } from '../config/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export async function createOrUpdateAdmin({
  email = process.env.ADMIN_EMAIL,
  password = process.env.ADMIN_PASSWORD,
  name = process.env.ADMIN_NAME,
} = {}) {
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const rawPassword = typeof password === 'string' ? password : '';

  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    throw new Error('ADMIN_EMAIL is missing or invalid.');
  }
  if (!cleanName) {
    throw new Error('ADMIN_NAME is missing or empty.');
  }
  if (!rawPassword || rawPassword.length < 6) {
    throw new Error('ADMIN_PASSWORD is missing or shorter than 6 characters.');
  }

  let org = await Organization.findOne().sort({ createdAt: 1 });
  if (!org) {
    const emailDomain = cleanEmail.split('@')[1] || 'projecthub.local';
    org = await Organization.create({
      name: process.env.ORG_NAME?.trim() || 'ProjectHub Organization',
      domain: emailDomain,
    });
  }

  let user = await User.findOne({ email: cleanEmail }).select('+password');
  if (user) {
    user.name = cleanName;
    user.role = ROLES.SUPER_ADMIN;
    user.accountStatus = 'active';
    user.password = rawPassword;
    if (!user.designation) user.designation = 'System Administrator';
    await user.save();
    return { action: 'updated', user: { id: String(user._id), email: user.email, name: user.name, role: user.role } };
  }

  let empIndex = 1;
  let employeeId = `ADMIN-${String(empIndex).padStart(3, '0')}`;
  while (await User.exists({ organizationId: org._id, employeeId })) {
    empIndex += 1;
    employeeId = `ADMIN-${String(empIndex).padStart(3, '0')}`;
  }

  user = await User.create({
    organizationId: org._id,
    employeeId,
    name: cleanName,
    email: cleanEmail,
    password: rawPassword,
    designation: 'System Administrator',
    role: ROLES.SUPER_ADMIN,
    accountStatus: 'active',
  });

  return { action: 'created', user: { id: String(user._id), email: user.email, name: user.name, role: user.role } };
}

const isDirectRun =
  process.argv[1] &&
  import.meta.url === `file:///${path.resolve(process.argv[1]).replace(/\\/g, '/')}`;

if (isDirectRun) {
  (async () => {
    try {
      await connectDB();
      const result = await createOrUpdateAdmin();
      console.log(
        `[create-admin] Super Admin ${result.action}: ${result.user.name} <${result.user.email}> (role: ${result.user.role})`
      );
      await disconnectDB();
      process.exit(0);
    } catch (err) {
      console.error(`[create-admin] Failed: ${err.message}`);
      await disconnectDB().catch(() => {});
      process.exit(1);
    }
  })();
}
