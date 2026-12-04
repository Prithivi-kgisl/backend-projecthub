import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

async function check() {
  await mongoose.connect(process.env.MONGODB_URI);
  const users = await mongoose.connection.collection('users').find({}, { projection: { email: 1, role: 1, accountStatus: 1, organizationId: 1 } }).toArray();
  console.log('USERS IN DB:', users.length);
  for (const u of users) {
    console.log(`- ${u.email} | role: ${u.role} | status: ${u.accountStatus} | org: ${u.organizationId}`);
  }
  await mongoose.disconnect();
}
check();
