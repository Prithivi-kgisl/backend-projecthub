import request from 'supertest';
import { resetDb } from './setup.js';
import { getTestApp } from './testApp.js';
import { seedFiveRoleFixtures, createTask } from './factories.js';
import { Subtask } from '../../src/models/Subtask.js';

const app = await getTestApp();

describe('Subtasks API (SUB)', () => {
  let ctx;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedFiveRoleFixtures(app);
  });

  it('SUB-001 @smoke creates, edits, toggles, and deletes subtasks while updating parent detail', async () => {
    const parent = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      assigneeId: ctx.users.employee._id,
      title: 'Parent Feature Task',
    });

    const add1 = await request(app)
      .post(`/api/v1/tasks/${parent._id}/subtasks`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ title: 'Design API schema' });
    expect(add1.status).toBe(201);

    const add2 = await request(app)
      .post(`/api/v1/tasks/${parent._id}/subtasks`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ title: 'Write unit tests' });
    expect(add2.status).toBe(201);

    const sub1Id = add1.body.data._id;
    const sub2Id = add2.body.data._id;

    // Toggle sub1 complete
    const toggleRes = await request(app)
      .patch(`/api/v1/tasks/${parent._id}/subtasks/${sub1Id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(toggleRes.status).toBe(200);
    expect(toggleRes.body.data.isCompleted).toBe(true);
    expect(toggleRes.body.data.status).toBe('Completed');

    // Update sub2 title and status
    const editRes = await request(app)
      .put(`/api/v1/tasks/${parent._id}/subtasks/${sub2Id}`)
      .set('Authorization', `Bearer ${ctx.tokens.teamLead}`)
      .send({ title: 'Write integration tests', status: 'In Progress' });
    expect(editRes.status).toBe(200);
    expect(editRes.body.data.title).toBe('Write integration tests');
    expect(editRes.body.data.status).toBe('In Progress');

    // Verify parent task shows accurate subtask list/counts
    const parentDetail = await request(app)
      .get(`/api/v1/tasks/${parent._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(parentDetail.status).toBe(200);
    expect(parentDetail.body.data.subtasks).toHaveLength(2);
    const completedCount = parentDetail.body.data.subtasks.filter((s) => s.isCompleted).length;
    expect(completedCount).toBe(1);

    // Delete sub2
    const delRes = await request(app)
      .delete(`/api/v1/tasks/${parent._id}/subtasks/${sub2Id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(delRes.status).toBe(200);

    const afterDelDetail = await request(app)
      .get(`/api/v1/tasks/${parent._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(afterDelDetail.body.data.subtasks).toHaveLength(1);
  });

  it('SUB-002 Deleting parent task cascades and removes its subtasks', async () => {
    const parent = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      assigneeId: ctx.users.employee._id,
      title: 'Disposable Parent',
    });

    await request(app)
      .post(`/api/v1/tasks/${parent._id}/subtasks`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ title: 'Orphan candidate 1' });
    await request(app)
      .post(`/api/v1/tasks/${parent._id}/subtasks`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ title: 'Orphan candidate 2' });

    const beforeCount = await Subtask.countDocuments({ taskId: parent._id });
    expect(beforeCount).toBe(2);

    const delParent = await request(app)
      .delete(`/api/v1/tasks/${parent._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(delParent.status).toBe(200);

    const afterCount = await Subtask.countDocuments({ taskId: parent._id });
    expect(afterCount).toBe(0);
  });
});

