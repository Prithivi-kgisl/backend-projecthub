import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Organization } from '../src/models/Organization.js';
import { User } from '../src/models/User.js';
import { Project } from '../src/models/Project.js';
import { ROLES } from '../src/config/constants.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env.test'), override: true });
process.env.NODE_ENV = 'test';
process.env.PORT = '5055';
process.env.MAILER_MODE = 'mock';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.CLIENT_URL = 'http://127.0.0.1:5175';

function assertTestDatabase(uri) {
  const cleanUri = (uri || '').split('?')[0];
  const dbName = cleanUri.substring(cleanUri.lastIndexOf('/') + 1);
  if (!dbName.endsWith('_test')) {
    throw new Error(`[E2E DB GUARD] Refusing non-test DB "${dbName}"`);
  }
}

export const E2E_IDS = {
  org: new mongoose.Types.ObjectId('660000000000000000000001'),
  admin: new mongoose.Types.ObjectId('660000000000000000000011'),
  pm: new mongoose.Types.ObjectId('660000000000000000000012'),
  teamLead: new mongoose.Types.ObjectId('660000000000000000000013'),
  employee: new mongoose.Types.ObjectId('660000000000000000000014'),
  qa: new mongoose.Types.ObjectId('660000000000000000000015'),
  outsider: new mongoose.Types.ObjectId('660000000000000000000016'),
  projectA: new mongoose.Types.ObjectId('660000000000000000000021'),
};

export async function seedBaseline() {
  const collections = mongoose.connection.collections;
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({});
  }

  const org = await Organization.create({
    _id: E2E_IDS.org,
    name: 'ProjectHub E2E Org',
    domain: 'e2e.projecthub.local',
  });

  const password = 'Password123!';
  const [admin, pm, teamLead, employee, qa, outsider] = await Promise.all([
    User.create({
      _id: E2E_IDS.admin,
      organizationId: org._id,
      employeeId: 'E2E-ADM-1',
      name: 'Alice Admin',
      email: 'admin@e2e.local',
      password,
      designation: 'Administrator',
      role: ROLES.ADMIN,
    }),
    User.create({
      _id: E2E_IDS.pm,
      organizationId: org._id,
      employeeId: 'E2E-PM-1',
      name: 'Peter PM',
      email: 'pm@e2e.local',
      password,
      designation: 'Project Manager',
      role: ROLES.PROJECT_MANAGER,
    }),
    User.create({
      _id: E2E_IDS.teamLead,
      organizationId: org._id,
      employeeId: 'E2E-TL-1',
      name: 'Tara Lead',
      email: 'lead@e2e.local',
      password,
      designation: 'Team Lead',
      role: ROLES.TEAM_LEAD,
    }),
    User.create({
      _id: E2E_IDS.employee,
      organizationId: org._id,
      employeeId: 'E2E-EMP-1',
      name: 'Evan Employee',
      email: 'employee@e2e.local',
      password,
      designation: 'Developer',
      role: ROLES.EMPLOYEE,
    }),
    User.create({
      _id: E2E_IDS.qa,
      organizationId: org._id,
      employeeId: 'E2E-QA-1',
      name: 'Quinn QA',
      email: 'qa@e2e.local',
      password,
      designation: 'QA Engineer',
      role: ROLES.QA_TESTER,
    }),
    User.create({
      _id: E2E_IDS.outsider,
      organizationId: org._id,
      employeeId: 'E2E-OUT-1',
      name: 'Oscar Outsider',
      email: 'outsider@e2e.local',
      password,
      designation: 'Developer',
      role: ROLES.EMPLOYEE,
    }),
  ]);

  const pg = { code: 'PG_ENG', name: 'Engineering Practice' };
  const fn = { code: 'FN_CORE', name: 'Core Platforms' };
  const prog = { code: 'PRG_PLAT', name: 'Platform Modernization' };

  const projectA = await Project.create({
    _id: E2E_IDS.projectA,
    organizationId: org._id,
    name: 'E2E Project Alpha',
    key: 'ALPH',
    description: 'Dedicated E2E test project',
    projectManagerId: pm._id,
    clientName: 'Acme E2E',
    practiceGroup: pg,
    function: fn,
    program: prog,
    startDate: new Date(),
    endDate: new Date(Date.now() + 30 * 86400000),
    priority: 'High',
    status: 'Active',
    budget: 180000,
    plannedHours: 800,
    visibility: 'private',
    members: [pm._id, teamLead._id, employee._id, qa._id],
  });

  return {
    orgId: String(org._id),
    projectAId: String(projectA._id),
    classification: {
      practiceGroupCode: pg.code,
      practiceGroupName: pg.name,
      functionCode: fn.code,
      functionName: fn.name,
      programCode: prog.code,
      programName: prog.name,
    },
    users: {
      admin: { id: String(admin._id), email: admin.email, name: admin.name },
      pm: { id: String(pm._id), email: pm.email, name: pm.name },
      teamLead: { id: String(teamLead._id), email: teamLead.email, name: teamLead.name },
      employee: { id: String(employee._id), email: employee.email, name: employee.name },
      qa: { id: String(qa._id), email: qa.email, name: qa.name },
      outsider: { id: String(outsider._id), email: outsider.email, name: outsider.name },
    },
  };
}

async function startE2EServer() {
  const mongod = await MongoMemoryServer.create({
    instance: { dbName: 'projecthub_test' },
  });
  const uri = mongod.getUri('projecthub_test');
  assertTestDatabase(uri);
  process.env.MONGODB_URI = uri;

  await mongoose.connect(uri);
  let seeded = await seedBaseline();

  const { default: app } = await import('../src/app.js');
  const { initSocket } = await import('../src/sockets/socket.js');

  const wrapper = express();
  wrapper.post('/__test/reseed', async (req, res) => {
    try {
      seeded = await seedBaseline();
      res.json({ success: true, data: seeded });
    } catch (err) {
      res.status(500).json({ success: false, message: err.message });
    }
  });
  wrapper.get('/__test/fixtures', (req, res) => {
    res.json({ success: true, data: seeded });
  });
  wrapper.use(app);

  const server = http.createServer(wrapper);
  initSocket(server);

  const port = Number(process.env.PORT || 5055);
  server.listen(port, '127.0.0.1', () => {
    console.log(`[E2E Server] Listening on http://127.0.0.1:${port} (DB: ${uri})`);
  });

  const shutdown = async () => {
    server.close();
    await mongoose.disconnect().catch(() => {});
    await mongod.stop().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startE2EServer().catch((err) => {
  console.error('[E2E Server] Startup error:', err);
  process.exit(1);
});
