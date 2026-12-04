import request from 'supertest';
import { resetDb } from './setup.js';
import { getTestApp } from './testApp.js';
import { seedFiveRoleFixtures, createTask, createProject } from './factories.js';
import { Subproject } from '../../src/models/Subproject.js';

const app = await getTestApp();

describe('Milestones API (MIL)', () => {
  let ctx;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedFiveRoleFixtures(app);
  });

  it('MIL-001 @smoke creates, updates, lists, and computes dynamic task progress', async () => {
    const startDate = new Date().toISOString();
    const dueDate = new Date(Date.now() + 14 * 86400000).toISOString();

    const createRes = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Phase 1 Beta Release',
        description: 'Deliver core workflows',
        projectId: ctx.projectA._id,
        startDate,
        dueDate,
        ownerId: ctx.users.pm._id,
        status: 'Upcoming',
      });

    expect(createRes.status).toBe(201);
    const milestoneId = createRes.body.data._id;

    // Link two tasks to the milestone: 1 Open, 1 Completed => 50% progress
    await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      milestoneId,
      assigneeId: ctx.users.employee._id,
      status: 'Open',
      title: 'Milestone Task 1',
    });
    const t2 = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      milestoneId,
      assigneeId: ctx.users.employee._id,
      status: 'Completed',
      title: 'Milestone Task 2',
    });

    const listRes = await request(app)
      .get(`/api/v1/milestones?projectId=${ctx.projectA._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(listRes.status).toBe(200);

    const found = listRes.body.data.find((m) => String(m._id) === String(milestoneId));
    expect(found).toBeDefined();
    expect(found.totalTasks).toBe(2);
    expect(found.completedTasks).toBe(1);
    expect(found.progress).toBe(50);

    // Complete remaining task -> expect 100% progress
    const firstOpen = (
      await request(app)
        .get(`/api/v1/tasks?milestoneId=${milestoneId}&status=Open`)
        .set('Authorization', `Bearer ${ctx.tokens.pm}`)
    ).body.data[0];

    await request(app)
      .put(`/api/v1/tasks/${firstOpen._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ status: 'Completed' });

    const listRes2 = await request(app)
      .get(`/api/v1/milestones?projectId=${ctx.projectA._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    const updatedFound = listRes2.body.data.find((m) => String(m._id) === String(milestoneId));
    expect(updatedFound.progress).toBe(100);

    // Update milestone metadata
    const updRes = await request(app)
      .put(`/api/v1/milestones/${milestoneId}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ name: 'Phase 1 GA Release', status: 'In Progress' });
    expect(updRes.status).toBe(200);
    expect(updRes.body.data.name).toBe('Phase 1 GA Release');
    expect(t2).toBeDefined();
  });

  it('MIL-002 Rejects dueDate earlier than startDate on create (BUG-APP-004 if allowed) and on update', async () => {
    const validRes = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Date Validation Milestone',
        projectId: ctx.projectA._id,
        startDate: '2026-07-01T00:00:00.000Z',
        dueDate: '2026-07-20T00:00:00.000Z',
        ownerId: ctx.users.pm._id,
      });
    expect(validRes.status).toBe(201);

    const invalidUpdate = await request(app)
      .put(`/api/v1/milestones/${validRes.body.data._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        startDate: '2026-07-25T00:00:00.000Z',
        dueDate: '2026-07-10T00:00:00.000Z',
      });
    expect(invalidUpdate.status).toBe(400);

    const invalidCreate = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Inverted Milestone',
        projectId: ctx.projectA._id,
        startDate: '2026-08-20T00:00:00.000Z',
        dueDate: '2026-08-01T00:00:00.000Z',
        ownerId: ctx.users.pm._id,
      });
    expect(invalidCreate.status).toBe(400);
  });

  it('MIL-003 Role restriction: Employee cannot delete milestones (BUG-APP-005 if allowed)', async () => {
    const createRes = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'PM Protected Milestone',
        projectId: ctx.projectA._id,
        startDate: new Date().toISOString(),
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
        ownerId: ctx.users.pm._id,
      });
    const mId = createRes.body.data._id;

    const empDelete = await request(app)
      .delete(`/api/v1/milestones/${mId}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect([403, 404]).toContain(empDelete.status);
  });

  it('MIL-004 Non-member cannot create or update project milestones', async () => {
    const createDenied = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .send({
        name: 'Unauthorized Milestone',
        projectId: ctx.projectA._id,
        startDate: new Date().toISOString(),
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
      });
    expect(createDenied.status).toBe(403);

    const validCreate = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Member Milestone',
        projectId: ctx.projectA._id,
        startDate: new Date().toISOString(),
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
      });
    expect(validCreate.status).toBe(201);

    const updDenied = await request(app)
      .put(`/api/v1/milestones/${validCreate.body.data._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .send({ name: 'Hijacked Milestone' });
    expect(updDenied.status).toBe(403);
  });

  it('MIL-005 Rejects cross-project subprojectId on create and update (400), accepts project subproject', async () => {
    const projectB = await createProject({
      organizationId: ctx.org._id,
      projectManagerId: ctx.users.pm._id,
      key: 'MSB1',
    });
    const spA = await Subproject.create({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      code: 'SP_MS_A',
      name: 'MS Stream A',
    });
    const spB = await Subproject.create({
      organizationId: ctx.org._id,
      projectId: projectB._id,
      code: 'SP_MS_B',
      name: 'MS Stream B',
    });

    const badCreate = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Wrong Subproject Milestone',
        projectId: ctx.projectA._id,
        subprojectId: spB._id,
        startDate: new Date().toISOString(),
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
      });
    expect(badCreate.status).toBe(400);

    const goodCreate = await request(app)
      .post('/api/v1/milestones')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Valid Subproject Milestone',
        projectId: ctx.projectA._id,
        subprojectId: spA._id,
        startDate: new Date().toISOString(),
        dueDate: new Date(Date.now() + 7 * 86400000).toISOString(),
      });
    expect(goodCreate.status).toBe(201);
    expect(String(goodCreate.body.data.subprojectId?._id || goodCreate.body.data.subprojectId)).toBe(String(spA._id));

    const badUpdate = await request(app)
      .put(`/api/v1/milestones/${goodCreate.body.data._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ subprojectId: spB._id });
    expect(badUpdate.status).toBe(400);
  });
});

