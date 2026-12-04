import request from 'supertest';
import { resetDb } from './setup.js';
import { getTestApp } from './testApp.js';
import { seedFiveRoleFixtures, createTask } from './factories.js';

const app = await getTestApp();

describe('Task Dependencies API (DEP)', () => {
  let ctx;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedFiveRoleFixtures(app);
  });

  it('DEP-001 @smoke rejects self, 2-node, and 3-node cycles cleanly with 400', async () => {
    const taskA = await createTask({ organizationId: ctx.org._id, projectId: ctx.projectA._id, title: 'Dep Node A' });
    const taskB = await createTask({ organizationId: ctx.org._id, projectId: ctx.projectA._id, title: 'Dep Node B' });
    const taskC = await createTask({ organizationId: ctx.org._id, projectId: ctx.projectA._id, title: 'Dep Node C' });

    // Self cycle: A depends on A
    const selfRes = await request(app)
      .post(`/api/v1/tasks/${taskA._id}/dependencies`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ prerequisiteId: taskA._id });
    expect(selfRes.status).toBe(400);

    // A depends on B -> OK
    const bBeforeA = await request(app)
      .post(`/api/v1/tasks/${taskA._id}/dependencies`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ prerequisiteId: taskB._id });
    expect(bBeforeA.status).toBe(200);

    // 2-node cycle: B depends on A -> 400
    const twoCycle = await request(app)
      .post(`/api/v1/tasks/${taskB._id}/dependencies`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ prerequisiteId: taskA._id });
    expect(twoCycle.status).toBe(400);

    // B depends on C -> OK (chain: A <- B <- C)
    const cBeforeB = await request(app)
      .post(`/api/v1/tasks/${taskB._id}/dependencies`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ prerequisiteId: taskC._id });
    expect(cBeforeB.status).toBe(200);

    // 3-node cycle: C depends on A -> 400
    const threeCycle = await request(app)
      .post(`/api/v1/tasks/${taskC._id}/dependencies`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ prerequisiteId: taskA._id });
    expect(threeCycle.status).toBe(400);
  });

  it('DEP-002 blocks advancement across update, status patch, and Kanban reorder while prerequisite is incomplete; unblocks when done; re-blocks on reopen', async () => {
    const prereq = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      title: 'Prerequisite Backend API',
      status: 'Open',
    });
    const dependent = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      title: 'Dependent UI Screen',
      status: 'Open',
      dependencies: [prereq._id],
    });

    // Verify task detail reports isBlocked: true
    const detailBlocked = await request(app)
      .get(`/api/v1/tasks/${dependent._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(detailBlocked.status).toBe(200);
    expect(detailBlocked.body.data.isBlocked).toBe(true);

    // Blocked on PUT /tasks/:id
    const putBlocked = await request(app)
      .put(`/api/v1/tasks/${dependent._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ status: 'In Progress' });
    expect(putBlocked.status).toBe(400);

    // Blocked on PATCH /tasks/:id/status
    const patchBlocked = await request(app)
      .patch(`/api/v1/tasks/${dependent._id}/status`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ status: 'Completed' });
    expect(patchBlocked.status).toBe(400);

    // Blocked on PATCH /tasks/reorder (BUG-APP-006 if reorderTasks skips checkTaskBlocking)
    const reorderBlocked = await request(app)
      .patch('/api/v1/tasks/reorder')
      .set('Authorization', `Bearer ${ctx.tokens.teamLead}`)
      .send({
        items: [{ _id: dependent._id, status: 'In Progress', order: 0 }],
      });
    expect(reorderBlocked.status).toBe(400);

    // Complete prerequisite -> unblocks dependent
    const completePrereq = await request(app)
      .patch(`/api/v1/tasks/${prereq._id}/status`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ status: 'Completed' });
    expect(completePrereq.status).toBe(200);

    const detailUnblocked = await request(app)
      .get(`/api/v1/tasks/${dependent._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(detailUnblocked.body.data.isBlocked).toBe(false);

    const startDependent = await request(app)
      .patch(`/api/v1/tasks/${dependent._id}/status`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ status: 'In Progress' });
    expect(startDependent.status).toBe(200);

    // Reopen prerequisite -> re-blocks dependent from completing
    await request(app)
      .patch(`/api/v1/tasks/${prereq._id}/status`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ status: 'In Progress' });

    const detailReblocked = await request(app)
      .get(`/api/v1/tasks/${dependent._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(detailReblocked.body.data.isBlocked).toBe(true);

    const completeDependentBlocked = await request(app)
      .patch(`/api/v1/tasks/${dependent._id}/status`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ status: 'Completed' });
    expect(completeDependentBlocked.status).toBe(400);
  });

  it('DEP-003 Removes dependency cleanly via DELETE endpoint', async () => {
    const p1 = await createTask({ organizationId: ctx.org._id, projectId: ctx.projectA._id, title: 'Temp Blocker' });
    const child = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      title: 'Temp Child',
      dependencies: [p1._id],
    });

    const delRes = await request(app)
      .delete(`/api/v1/tasks/${child._id}/dependencies/${p1._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(delRes.status).toBe(200);

    const detail = await request(app)
      .get(`/api/v1/tasks/${child._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(detail.body.data.isBlocked).toBe(false);
    expect(detail.body.data.dependencies).toHaveLength(0);
  });
});
