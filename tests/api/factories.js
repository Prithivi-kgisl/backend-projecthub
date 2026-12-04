import request from 'supertest';
import { Organization } from '../../src/models/Organization.js';
import { User } from '../../src/models/User.js';
import { Project } from '../../src/models/Project.js';
import { Task } from '../../src/models/Task.js';
import { Subtask } from '../../src/models/Subtask.js';
import { Milestone } from '../../src/models/Milestone.js';
import { Issue } from '../../src/models/Issue.js';
import { ProblemStatement } from '../../src/models/ProblemStatement.js';
import { SolutionProposal } from '../../src/models/SolutionProposal.js';
import { Subproject } from '../../src/models/Subproject.js';
import { ROLES } from '../../src/config/constants.js';

let counter = 1;
const nextSeq = () => counter++;

export const DEFAULT_PASSWORD = 'Password123!';

export async function createOrganization(overrides = {}) {
  const n = nextSeq();
  return Organization.create({
    name: `Test Org ${n}`,
    domain: `testorg${n}.local`,
    ...overrides,
  });
}

const ROLE_DESIGNATIONS = {
  [ROLES.SUPER_ADMIN]: 'Super Administrator',
  [ROLES.ADMIN]: 'System Administrator',
  [ROLES.PROJECT_MANAGER]: 'Project Manager',
  [ROLES.TEAM_LEAD]: 'Technical Team Lead',
  [ROLES.EMPLOYEE]: 'Software Engineer',
  [ROLES.QA_TESTER]: 'QA Engineer',
  [ROLES.CLIENT]: 'Client Stakeholder',
};

export async function createUser(role, organizationId, overrides = {}) {
  const n = nextSeq();
  const safeRole = role || ROLES.EMPLOYEE;
  return User.create({
    organizationId,
    employeeId: `EMP-TEST-${String(n).padStart(4, '0')}`,
    name: overrides.name || `${safeRole.replace('_', ' ')} ${n}`,
    email: overrides.email || `${safeRole}.${n}@test.projecthub.local`,
    password: overrides.password || DEFAULT_PASSWORD,
    designation: overrides.designation || ROLE_DESIGNATIONS[safeRole] || 'Staff',
    role: safeRole,
    accountStatus: 'active',
    ...overrides,
  });
}

export async function loginAs(app, userOrCredentials, password = DEFAULT_PASSWORD) {
  const email = typeof userOrCredentials === 'string' ? userOrCredentials : userOrCredentials.email;
  const res = await request(app)
    .post('/api/v1/auth/login')
    .send({ email, password });

  if (res.status !== 200 || !res.body?.token) {
    throw new Error(`Login failed for ${email}: status=${res.status}, body=${JSON.stringify(res.body)}`);
  }
  return res.body.token;
}

export async function seedFiveRoleFixtures(app) {
  const org = await createOrganization({ name: 'ProjectHub QA Corp' });

  const [admin, pm, teamLead, employee, qa, outsider] = await Promise.all([
    createUser(ROLES.ADMIN, org._id, { name: 'Alice Admin', email: `admin.${nextSeq()}@test.local` }),
    createUser(ROLES.PROJECT_MANAGER, org._id, { name: 'Peter PM', email: `pm.${nextSeq()}@test.local` }),
    createUser(ROLES.TEAM_LEAD, org._id, { name: 'Tara Lead', email: `lead.${nextSeq()}@test.local` }),
    createUser(ROLES.EMPLOYEE, org._id, { name: 'Evan Employee', email: `emp.${nextSeq()}@test.local` }),
    createUser(ROLES.QA_TESTER, org._id, { name: 'Quinn QA', email: `qa.${nextSeq()}@test.local` }),
    createUser(ROLES.EMPLOYEE, org._id, { name: 'Oscar Outsider', email: `outsider.${nextSeq()}@test.local` }),
  ]);

  const [adminToken, pmToken, teamLeadToken, employeeToken, qaToken, outsiderToken] = await Promise.all([
    loginAs(app, admin),
    loginAs(app, pm),
    loginAs(app, teamLead),
    loginAs(app, employee),
    loginAs(app, qa),
    loginAs(app, outsider),
  ]);

  const pg = { code: `PG${nextSeq()}`, name: 'Engineering Practice' };
  const fn = { code: `FN${nextSeq()}`, name: 'Core Platforms' };
  const prog = { code: `PRG${nextSeq()}`, name: 'Digital Transformation' };

  const now = new Date();
  const future = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);

  const projectA = await Project.create({
    organizationId: org._id,
    name: 'Project Alpha',
    key: `ALPH${nextSeq()}`,
    description: 'Primary test project for ProjectHub',
    projectManagerId: pm._id,
    clientName: 'Acme Enterprise',
    practiceGroup: pg,
    function: fn,
    program: prog,
    startDate: now,
    endDate: future,
    priority: 'High',
    status: 'Active',
    budget: 250000,
    plannedHours: 1000,
    visibility: 'private',
    members: [pm._id, teamLead._id, employee._id, qa._id],
  });

  return {
    org,
    classification: { pg, fn, prog },
    users: { admin, pm, teamLead, employee, qa, outsider },
    tokens: {
      admin: adminToken,
      pm: pmToken,
      teamLead: teamLeadToken,
      employee: employeeToken,
      qa: qaToken,
      outsider: outsiderToken,
    },
    projectA,
  };
}

export async function createProject({ organizationId, projectManagerId, members = [], ...overrides }) {
  const n = nextSeq();
  const start = new Date();
  const end = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000);
  return Project.create({
    organizationId,
    name: overrides.name || `Project ${n}`,
    key: overrides.key || `PRJ${n}`,
    description: 'Factory project',
    projectManagerId,
    clientName: 'Client Corp',
    practiceGroup: overrides.practiceGroup || { code: 'PG_DEF', name: 'Engineering Practice' },
    function: overrides.function || { code: 'FN_DEF', name: 'Core Platforms' },
    program: overrides.program || { code: 'PRG_DEF', name: 'Digital Transformation' },
    startDate: start,
    endDate: end,
    priority: 'Medium',
    status: 'Active',
    budget: 50000,
    members: members.length ? members : [projectManagerId],
    ...overrides,
  });
}

export async function createMilestone({ organizationId, projectId, ownerId, ...overrides }) {
  const n = nextSeq();
  const startDate = new Date();
  const dueDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
  return Milestone.create({
    organizationId,
    projectId,
    name: overrides.name || `Milestone ${n}`,
    description: 'Factory milestone',
    startDate,
    dueDate,
    ownerId,
    status: 'Upcoming',
    ...overrides,
  });
}

export async function createTask({ organizationId, projectId, assigneeId, ...overrides }) {
  const n = nextSeq();
  return Task.create({
    organizationId,
    taskId: overrides.taskId || `TSK-${String(n).padStart(4, '0')}`,
    title: overrides.title || `Task ${n}`,
    description: 'Factory task description',
    projectId,
    assigneeId,
    dueDate: overrides.dueDate || new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    priority: 'Medium',
    status: 'Open',
    order: n,
    ...overrides,
  });
}

export async function createSubtask({ organizationId, taskId, projectId, ...overrides }) {
  const n = nextSeq();
  return Subtask.create({
    organizationId,
    taskId,
    projectId,
    subtaskId: `SUB-${String(n).padStart(4, '0')}`,
    title: overrides.title || `Subtask ${n}`,
    status: 'Open',
    isCompleted: false,
    ...overrides,
  });
}

export async function createBug({ organizationId, projectId, reportedById, ...overrides }) {
  const n = nextSeq();
  return Issue.create({
    organizationId,
    issueId: overrides.issueId || `BUG-${String(n).padStart(4, '0')}`,
    title: overrides.title || `Bug ${n}`,
    description: overrides.description || 'Bug steps to reproduce',
    projectId,
    reportedById,
    severity: 'Medium',
    priority: 'Medium',
    status: 'New',
    ...overrides,
  });
}

export async function createProblemStatement({ organizationId, projectId, identifiedById, ...overrides }) {
  const n = nextSeq();
  return ProblemStatement.create({
    organizationId,
    statementId: overrides.statementId || `PS-${String(n).padStart(4, '0')}`,
    seq: n,
    projectId,
    title: overrides.title || `Problem Statement ${n}`,
    description: overrides.description || 'Operational bottleneck causing delays',
    identifiedById,
    priority: 'High',
    status: 'Open',
    ...overrides,
  });
}

export async function createProposal({ organizationId, projectId, proposedById, projectManagerId, ...overrides }) {
  const n = nextSeq();
  return SolutionProposal.create({
    organizationId,
    proposalId: overrides.proposalId || `SP-${String(n).padStart(4, '0')}`,
    seq: n,
    projectId,
    proposedById,
    projectManagerId,
    title: overrides.title || `Solution Proposal ${n}`,
    painPoint: 'Slow manual process',
    description: 'Automate workflow steps',
    expectedImprovement: '50% faster turnaround',
    priority: 'High',
    status: 'Draft',
    ...overrides,
  });
}

