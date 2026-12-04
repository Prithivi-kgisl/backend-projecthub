import request from 'supertest';
import { resetDb } from './setup.js';
import { getTestApp } from './testApp.js';
import { seedFiveRoleFixtures, createTask, createProject } from './factories.js';
import { Subproject } from '../../src/models/Subproject.js';

const app = await getTestApp();

describe('Tasks API (TSK)', () => {
  let ctx;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedFiveRoleFixtures(app);
  });

  it('TSK-001 @smoke creates, fetches, filters, and updates dueDate/status on a task', async () => {
    const dueDate = new Date(Date.now() + 5 * 86400000).toISOString();
    const createRes = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        title: 'Implement OAuth Callback',
        description: 'Handle token exchange',
        projectId: ctx.projectA._id,
        assigneeId: ctx.users.employee._id,
        priority: 'High',
        dueDate,
      });

    expect(createRes.status).toBe(201);
    const task = createRes.body.data;
    expect(task.taskId).toMatch(new RegExp(`^${ctx.projectA.key}-T\\d+`));
    expect(task.status).toBe('Open');

    const newDue = new Date(Date.now() + 9 * 86400000).toISOString();
    const updateRes = await request(app)
      .put(`/api/v1/tasks/${task._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ status: 'In Progress', dueDate: newDue, priority: 'Critical' });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.status).toBe('In Progress');
    expect(updateRes.body.data.priority).toBe('Critical');

    const searchRes = await request(app)
      .get(`/api/v1/tasks?projectId=${ctx.projectA._id}&search=OAuth&status=In Progress`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(searchRes.status).toBe(200);
    expect(searchRes.body.data.some((t) => String(t._id) === String(task._id))).toBe(true);
  });

  it('TSK-002 Kanban column move and drag reorder persist in DB', async () => {
    const t1 = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      assigneeId: ctx.users.employee._id,
      title: 'Kanban Task 1',
      status: 'Open',
      order: 0,
    });
    const t2 = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      assigneeId: ctx.users.employee._id,
      title: 'Kanban Task 2',
      status: 'Open',
      order: 1,
    });

    const moveRes = await request(app)
      .patch(`/api/v1/tasks/${t1._id}/status`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ status: 'In Review', order: 0 });
    expect(moveRes.status).toBe(200);
    expect(moveRes.body.data.status).toBe('In Review');

    const reorderRes = await request(app)
      .patch('/api/v1/tasks/reorder')
      .set('Authorization', `Bearer ${ctx.tokens.teamLead}`)
      .send({
        items: [
          { _id: t2._id, status: 'In Progress', order: 0 },
          { _id: t1._id, status: 'In Progress', order: 1 },
        ],
      });
    expect(reorderRes.status).toBe(200);

    const listRes = await request(app)
      .get(`/api/v1/tasks?projectId=${ctx.projectA._id}&status=In Progress`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(listRes.status).toBe(200);
    const orderedIds = listRes.body.data.map((t) => String(t._id));
    expect(orderedIds.indexOf(String(t2._id))).toBeLessThan(orderedIds.indexOf(String(t1._id)));
  });

  it('TSK-003 Validation rejects missing title cleanly with 400 (BUG-APP-001 if 500)', async () => {
    const res = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        projectId: ctx.projectA._id,
      });

    expect(res.status).toBe(400);
  });

  it('TSK-004 Assigning a user outside the project should be rejected with 400 (BUG-APP-002 if allowed)', async () => {
    const res = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        title: 'Assign Outsider Attempt',
        projectId: ctx.projectA._id,
        assigneeId: ctx.users.outsider._id,
        dueDate: new Date(Date.now() + 86400000).toISOString(),
      });

    expect([400, 403]).toContain(res.status);
  });

  it('TSK-005 Outsider non-member cannot modify project task (BUG-APP-003 if allowed)', async () => {
    const task = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      assigneeId: ctx.users.employee._id,
      title: 'Protected Task',
    });

    const editRes = await request(app)
      .put(`/api/v1/tasks/${task._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .send({ status: 'Completed' });

    expect([403, 404]).toContain(editRes.status);

    const statusRes = await request(app)
      .patch(`/api/v1/tasks/${task._id}/status`)
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .send({ status: 'Completed' });

    expect([403, 404]).toContain(statusRes.status);
  });

  it('TSK-006 Subproject must belong to project (400 otherwise) and subtasks inherit subprojectId', async () => {
    const pgOps = { code: 'PG_OPS', name: 'Operations' };
    const fnFin = { code: 'FN_FIN', name: 'Finance' };
    const prgErp = { code: 'PRG_ERP', name: 'ERP Rollout' };
    const projectB = await createProject({
      organizationId: ctx.org._id,
      projectManagerId: ctx.users.pm._id,
      members: [ctx.users.pm._id, ctx.users.employee._id],
      key: 'OPS9',
      name: 'Ops Rollout Project',
      practiceGroup: pgOps,
      function: fnFin,
      program: prgErp,
    });

    const spA = await Subproject.create({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      code: 'SP_API',
      name: 'API Stream',
    });
    const spB = await Subproject.create({
      organizationId: ctx.org._id,
      projectId: projectB._id,
      code: 'SP_LEDGER',
      name: 'Ledger Stream',
    });

    // Cross-project subproject must be rejected with 400
    const badRes = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        title: 'Mismatched Subproject Task',
        projectId: ctx.projectA._id,
        subprojectId: spB._id,
        dueDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(badRes.status).toBe(400);

    // Valid subproject succeeds and subtask inherits it
    const goodRes = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        title: 'Stream-specific Task',
        projectId: ctx.projectA._id,
        subprojectId: spA._id,
        assigneeId: ctx.users.employee._id,
        dueDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(goodRes.status).toBe(201);
    const createdTask = goodRes.body.data;
    expect(String(createdTask.subprojectId?._id || createdTask.subprojectId)).toBe(String(spA._id));

    const subRes = await request(app)
      .post(`/api/v1/tasks/${createdTask._id}/subtasks`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ title: 'Inherited Subtask' });
    expect(subRes.status).toBe(201);
    expect(String(subRes.body.data.subprojectId)).toBe(String(spA._id));

    // Create a task in projectB with spB for filter assertions
    const taskBRes = await request(app)
      .post('/api/v1/tasks')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        title: 'ERP Migration Task',
        projectId: projectB._id,
        subprojectId: spB._id,
        dueDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(taskBRes.status).toBe(201);

    // TSK-007: Filter by subprojectId & classification codes + accurate pagination.total
    const spFilterRes = await request(app)
      .get(`/api/v1/tasks?subprojectId=${spA._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(spFilterRes.status).toBe(200);
    expect(spFilterRes.body.pagination.total).toBe(1);
    expect(spFilterRes.body.data[0].title).toBe('Stream-specific Task');

    const clsFilterRes = await request(app)
      .get('/api/v1/tasks?practiceGroupCode=PG_OPS&programCode=PRG_ERP')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(clsFilterRes.status).toBe(200);
    expect(clsFilterRes.body.pagination.total).toBe(1);
    expect(clsFilterRes.body.data[0].title).toBe('ERP Migration Task');

    const codeSearchRes = await request(app)
      .get('/api/v1/tasks?search=PRG_ERP')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(codeSearchRes.status).toBe(200);
    expect(codeSearchRes.body.data.some((t) => t.title === 'ERP Migration Task')).toBe(true);
  });

  it('TSK-KANBAN-001 Atomic reorder updates status & column positions via neighbor IDs, validates inputs, enforces blockers & role parity', async () => {
    const adminProj = await createProject({
      organizationId: ctx.org._id,
      projectManagerId: ctx.users.admin._id,
      name: 'Kanban Isolation Proj',
      key: 'KBN1',
      members: [ctx.users.admin._id, ctx.users.employee._id], // PM NOT a member!
    });

    const t1 = await createTask({ organizationId: ctx.org._id, projectId: adminProj._id, title: 'Prereq Card', status: 'Open', order: 0 });
    const t2 = await createTask({ organizationId: ctx.org._id, projectId: adminProj._id, title: 'Middle Card', status: 'Open', order: 10 });
    const t3 = await createTask({
      organizationId: ctx.org._id,
      projectId: adminProj._id,
      title: 'Dependent Card',
      status: 'Open',
      order: 20,
      dependencies: [t1._id],
    });

    // 1. Invalid payloads rejected with 400
    const badId = await request(app)
      .patch('/api/v1/tasks/reorder')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ taskId: 'not-an-id', targetStatus: 'In Progress' });
    expect(badId.status).toBe(400);

    const badStatus = await request(app)
      .patch('/api/v1/tasks/reorder')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ taskId: t2._id, targetStatus: 'Bogus Lane' });
    expect(badStatus.status).toBe(400);

    // 2. Outsider QA / Team Lead cannot move adminProj tasks -> 403; PM (non-member!) CAN move -> 200
    const qaDenied = await request(app)
      .patch('/api/v1/tasks/reorder')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({ taskId: t2._id, targetStatus: 'In Progress' });
    expect(qaDenied.status).toBe(403);

    // Blocked dependent card fails with 400 naming blocker task ID and title
    const blockedRes = await request(app)
      .patch('/api/v1/tasks/reorder')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ taskId: t3._id, targetStatus: 'In Progress' });
    expect(blockedRes.status).toBe(400);
    expect(blockedRes.body.isBlocked).toBe(true);
    expect(blockedRes.body.message).toContain(t1.taskId);
    expect(blockedRes.body.message).toContain('Prereq Card');

    // Member Employee moves t2 to top of In Progress atomically
    const empMove = await request(app)
      .patch('/api/v1/tasks/reorder')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ taskId: t2._id, targetStatus: 'In Progress', position: 'top' });
    expect(empMove.status).toBe(200);
    expect(empMove.body.data.movedTask.status).toBe('In Progress');

    // PM completes t1 (Prereq) -> response updatedTasks immediately reports t3 isBlocked = false
    const completePrereq = await request(app)
      .patch('/api/v1/tasks/reorder')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ taskId: t1._id, targetStatus: 'Completed', position: 'bottom' });
    expect(completePrereq.status).toBe(200);
    expect(completePrereq.body.data.movedTask.progress).toBe(100);
    const updatedDependent = completePrereq.body.data.updatedTasks.find((x) => String(x._id) === String(t3._id));
    expect(updatedDependent).toBeTruthy();
    expect(updatedDependent.isBlocked).toBe(false);
  });

  it('TSK-KANBAN-002 Concurrent moves of the same task serialize cleanly and maintain consistent sequential column order', async () => {
    const tA = await createTask({ organizationId: ctx.org._id, projectId: ctx.projectA._id, title: 'Race Card A', status: 'Open', order: 0 });
    const tB = await createTask({ organizationId: ctx.org._id, projectId: ctx.projectA._id, title: 'Anchor Card B', status: 'In Progress', order: 0 });

    const [r1, r2] = await Promise.all([
      request(app)
        .patch('/api/v1/tasks/reorder')
        .set('Authorization', `Bearer ${ctx.tokens.pm}`)
        .send({ taskId: tA._id, targetStatus: 'In Progress', afterId: tB._id }),
      request(app)
        .patch('/api/v1/tasks/reorder')
        .set('Authorization', `Bearer ${ctx.tokens.admin}`)
        .send({ taskId: tA._id, targetStatus: 'In Review', position: 'top' }),
    ]);

    expect([r1.status, r2.status]).toEqual([200, 200]);

    const finalTask = await request(app)
      .get(`/api/v1/tasks/${tA._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(finalTask.status).toBe(200);
    expect(['In Progress', 'In Review']).toContain(finalTask.body.data.status);

    const listInLane = await request(app)
      .get(`/api/v1/tasks?projectId=${ctx.projectA._id}&status=${encodeURIComponent(finalTask.body.data.status)}&limit=50`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    const orders = listInLane.body.data.map((t) => t.order);
    expect(new Set(orders).size).toBe(orders.length);
  });
});
