import request from 'supertest';
import { resetDb } from './setup.js';
import { getTestApp } from './testApp.js';
import { seedFiveRoleFixtures, createTask, createProject } from './factories.js';
import { Subproject } from '../../src/models/Subproject.js';

const app = await getTestApp();

describe('Bugs / Issues API (BUG)', () => {
  let ctx;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedFiveRoleFixtures(app);
  });

  it('BUG-001 @smoke QA logs bug, walks lifecycle New -> Assigned -> In Progress -> Fixed -> QA Verification -> Reopened -> Closed', async () => {
    const task = await createTask({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      assigneeId: ctx.users.employee._id,
      title: 'Checkout calculation task',
    });

    const createRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({
        title: 'Tax rounding off by $0.01',
        description: 'Cart total mismatches ledger on 18% tax rate',
        projectId: ctx.projectA._id,
        relatedTaskId: task._id,
        assignedDeveloperId: ctx.users.employee._id,
        severity: 'Critical',
        priority: 'High',
        reproductionSteps: '1. Add item $19.99\n2. Go to checkout',
      });

    expect(createRes.status).toBe(201);
    const issue = createRes.body.data;
    expect(issue.issueId).toMatch(/^BUG-\d+/);
    expect(issue.status).toBe('New');

    const transitions = [
      { token: ctx.tokens.teamLead, status: 'Assigned' },
      { token: ctx.tokens.employee, status: 'In Progress' },
      { token: ctx.tokens.employee, status: 'Fixed' },
      { token: ctx.tokens.qa, status: 'QA Verification' },
      { token: ctx.tokens.qa, status: 'Reopened' },
      { token: ctx.tokens.employee, status: 'Fixed' },
      { token: ctx.tokens.qa, status: 'Closed' },
    ];

    for (const step of transitions) {
      const res = await request(app)
        .put(`/api/v1/issues/${issue._id}`)
        .set('Authorization', `Bearer ${step.token}`)
        .send({ status: step.status });
      expect(res.status).toBe(200);
      expect(res.body.data.status).toBe(step.status);
    }

    // Comment on issue
    const commentRes = await request(app)
      .post(`/api/v1/issues/${issue._id}/comments`)
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({ comment: 'Verified fix in staging build.' });
    expect([200, 201]).toContain(commentRes.status);
  });

  it('BUG-002 Filters issues by severity, status, and search query', async () => {
    await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({
        title: 'Blocker crash on mobile safari',
        description: 'Page freezes immediately',
        projectId: ctx.projectA._id,
        severity: 'Blocker',
      });

    const filterRes = await request(app)
      .get(`/api/v1/issues?projectId=${ctx.projectA._id}&severity=Blocker&search=safari`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);

    expect(filterRes.status).toBe(200);
    expect(filterRes.body.data.length).toBeGreaterThanOrEqual(1);
    expect(filterRes.body.data.every((i) => i.severity === 'Blocker')).toBe(true);
  });

  it('BUG-003 Rejects invalid status/severity values with 4xx', async () => {
    const badCreate = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({
        title: 'Invalid Severity Bug',
        description: 'Testing enum validation',
        projectId: ctx.projectA._id,
        severity: 'ExtremeMegaBug',
      });
    expect(badCreate.status).toBeGreaterThanOrEqual(400);
    expect(badCreate.status).toBeLessThan(500);
  });

  it('BUG-004 Outsider non-member cannot create, update, comment on, or delete project issues', async () => {
    const createDenied = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .send({
        title: 'Outsider Issue Attempt',
        description: 'Should be blocked',
        projectId: ctx.projectA._id,
      });
    expect(createDenied.status).toBe(403);

    const qaCreate = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({
        title: 'Valid Member Issue',
        description: 'Created by QA',
        projectId: ctx.projectA._id,
      });
    expect(qaCreate.status).toBe(201);
    const issueId = qaCreate.body.data._id;

    const updDenied = await request(app)
      .put(`/api/v1/issues/${issueId}`)
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .send({ status: 'Closed' });
    expect(updDenied.status).toBe(403);

    const commentDenied = await request(app)
      .post(`/api/v1/issues/${issueId}/comments`)
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .send({ comment: 'Unauthorized comment' });
    expect(commentDenied.status).toBe(403);

    const delDenied = await request(app)
      .delete(`/api/v1/issues/${issueId}`)
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`);
    expect(delDenied.status).toBe(403);
  });

  it('BUG-005 Rejects cross-project subprojectId (400) and accepts own project subproject', async () => {
    const projectB = await createProject({
      organizationId: ctx.org._id,
      projectManagerId: ctx.users.pm._id,
      key: 'BUGB',
    });
    const spA = await Subproject.create({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      code: 'SP_BG_A',
      name: 'Bug Stream A',
    });
    const spB = await Subproject.create({
      organizationId: ctx.org._id,
      projectId: projectB._id,
      code: 'SP_BG_B',
      name: 'Bug Stream B',
    });

    const badRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({
        title: 'Mismatched Stream Bug',
        description: 'Wrong subproject',
        projectId: ctx.projectA._id,
        subprojectId: spB._id,
      });
    expect(badRes.status).toBe(400);

    const goodRes = await request(app)
      .post('/api/v1/issues')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`)
      .send({
        title: 'Valid Stream Bug',
        description: 'Right subproject',
        projectId: ctx.projectA._id,
        subprojectId: spA._id,
      });
    expect(goodRes.status).toBe(201);
    expect(String(goodRes.body.data.subprojectId?._id || goodRes.body.data.subprojectId)).toBe(String(spA._id));
  });
});

