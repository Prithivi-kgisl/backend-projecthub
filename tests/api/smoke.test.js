import request from 'supertest';
import { resetDb } from './setup.js';
import { getTestApp, resetEmailCalls } from './testApp.js';
import {
  seedFiveRoleFixtures,
  createTask,
  createMilestone,
  createBug,
  createProblemStatement,
} from './factories.js';

const app = await getTestApp();

describe('Smoke Suite @smoke', () => {
  let ctx;

  beforeAll(async () => {
    await resetDb();
    resetEmailCalls();
    ctx = await seedFiveRoleFixtures(app);
  });

  it('HEALTH-001 @smoke responds healthy on /api/v1/health', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  it('PRJ-SMOKE @smoke PM creates and lists project', async () => {
    const res = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Smoke Project',
        key: 'SMK1',
        projectManagerId: ctx.users.pm._id,
        practiceGroup: ctx.classification.pg,
        function: ctx.classification.fn,
        program: ctx.classification.prog,
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 7 * 86400000).toISOString(),
        members: [ctx.users.employee._id],
      });

    expect([200, 201]).toContain(res.status);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe('Smoke Project');

    const listRes = await request(app)
      .get('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data.some((p) => p.key === 'SMK1')).toBe(true);
  });

  it('TSK-SMOKE @smoke creates task via API', async () => {
    const res = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        title: 'Smoke Task',
        projectId: ctx.projectA._id,
        assigneeId: ctx.users.employee._id,
        dueDate: new Date(Date.now() + 5 * 86400000).toISOString(),
      });

    expect([200, 201]).toContain(res.status);
    expect(res.body.success).toBe(true);
    expect(res.body.data.title).toBe('Smoke Task');
  });

  it('SUB-SMOKE @smoke creates subtask under task', async () => {
    const task = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      assigneeId: ctx.users.employee._id,
    });

    const res = await request(app)
      .post(`/api/v1/tasks/${task._id}/subtasks`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ title: 'Smoke Subtask' });

    expect([200, 201]).toContain(res.status);
    expect(res.body.success).toBe(true);
    expect(res.body.data.title).toBe('Smoke Subtask');
  });

  it('MIL-SMOKE @smoke PM creates milestone', async () => {
    const res = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Smoke Milestone',
        projectId: ctx.projectA._id,
        startDate: new Date().toISOString(),
        dueDate: new Date(Date.now() + 10 * 86400000).toISOString(),
        ownerId: ctx.users.pm._id,
      });

    expect([200, 201]).toContain(res.status);
    expect(res.body.success).toBe(true);
    expect(res.body.data.name).toBe('Smoke Milestone');
  });

  it('BUG-SMOKE @smoke QA logs bug', async () => {
    const res = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({
        title: 'Smoke Bug',
        description: 'Unexpected error on dashboard',
        projectId: ctx.projectA._id,
        severity: 'High',
      });

    expect([200, 201]).toContain(res.status);
    expect(res.body.success).toBe(true);
    expect(res.body.data.title).toBe('Smoke Bug');
  });

  it('DEP-SMOKE @smoke links task dependency', async () => {
    const milestone = await createMilestone({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      ownerId: ctx.users.pm._id,
    });
    const blocker = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      milestoneId: milestone._id,
      assigneeId: ctx.users.employee._id,
      title: 'Blocker Smoke Task',
    });

    const res = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        title: 'Blocked Smoke Task',
        projectId: ctx.projectA._id,
        dependencies: [blocker._id],
        dueDate: new Date(Date.now() + 6 * 86400000).toISOString(),
      });

    expect([200, 201]).toContain(res.status);
    expect(res.body.data.dependencies.map((d) => String(d?._id || d))).toContain(String(blocker._id));
  });

  it('SOL-SMOKE @smoke creates problem statement and solution proposal', async () => {
    const ps = await createProblemStatement({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      identifiedById: ctx.users.employee._id,
    });

    const res = await request(app)
      .post('/api/v1/proposals')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({
        projectId: ctx.projectA._id,
        problemStatementId: ps._id,
        title: 'Smoke Solution Proposal',
        painPoint: 'Slow process',
        description: 'Automated batch queue',
        expectedImprovement: '3x throughput',
        priority: 'High',
      });

    expect([200, 201]).toContain(res.status);
    expect(res.body.success).toBe(true);
    expect(res.body.data.proposalId).toMatch(/^SP-\d+/);
  });
});
