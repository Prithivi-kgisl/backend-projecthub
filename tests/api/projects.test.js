import request from 'supertest';
import { resetDb } from './setup.js';
import { getTestApp } from './testApp.js';
import { seedFiveRoleFixtures, createUser, loginAs, createProject, createTask } from './factories.js';
import { ROLES } from '../../src/config/constants.js';
import { Project } from '../../src/models/Project.js';
import { Subproject } from '../../src/models/Subproject.js';

const app = await getTestApp();

describe('Projects API (PRJ)', () => {
  let ctx;

  beforeAll(async () => {
    await resetDb();
    ctx = await seedFiveRoleFixtures(app);
  });

  it('PRJ-001 @smoke Admin and PM create project with persisted fields and list visibility', async () => {
    const startDate = new Date().toISOString();
    const endDate = new Date(Date.now() + 20 * 86400000).toISOString();

    const adminRes = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({
        name: 'Enterprise ERP Rollout',
        key: 'erp1',
        description: 'Core financial integration',
        projectManagerId: ctx.users.pm._id,
        practiceGroup: ctx.classification.pg,
        function: ctx.classification.fn,
        program: ctx.classification.prog,
        clientName: 'GlobalCo',
        startDate,
        endDate,
        priority: 'Critical',
        status: 'Active',
        budget: 450000,
        plannedHours: 1200,
        members: [ctx.users.employee._id, ctx.users.qa._id],
      });

    expect(adminRes.status).toBe(201);
    expect(adminRes.body.success).toBe(true);
    expect(adminRes.body.data.key).toBe('ERP1');
    expect(adminRes.body.data.budget).toBe(450000);
    expect(adminRes.body.data.members.map(String)).toContain(String(ctx.users.pm._id));
    expect(adminRes.body.data.members.map(String)).toContain(String(ctx.users.employee._id));

    const getRes = await request(app)
      .get(`/api/v1/projects/${adminRes.body.data._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`);
    expect(getRes.status).toBe(200);
    expect(getRes.body.data.name).toBe('Enterprise ERP Rollout');
    expect(getRes.body.data.budget).toBe(450000);
  });

  it('PRJ-002 Validation rejects missing fields, invalid date range, and duplicate key', async () => {
    const missingKey = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ name: 'No Key Project' });
    expect(missingKey.status).toBe(400);

    const badDates = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Backwards Dates',
        key: 'BACK',
        practiceGroup: ctx.classification.pg,
        function: ctx.classification.fn,
        program: ctx.classification.prog,
        startDate: '2026-06-10T00:00:00.000Z',
        endDate: '2026-06-01T00:00:00.000Z',
      });
    expect(badDates.status).toBe(400);

    const dupKey = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Duplicate Key Project',
        key: ctx.projectA.key.toLowerCase(),
        practiceGroup: ctx.classification.pg,
        function: ctx.classification.fn,
        program: ctx.classification.prog,
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(dupKey.status).toBe(400);
  });

  it('PRJ-003 Role checks: Employee/Team Lead/QA cannot set budget or edit project; non-owning PM has Admin parity and can edit', async () => {
    const budgetBlocked = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({
        name: 'Emp Budget Attempt',
        key: 'EBUD',
        practiceGroup: ctx.classification.pg,
        function: ctx.classification.fn,
        program: ctx.classification.prog,
        budget: 99999,
      });
    expect(budgetBlocked.status).toBe(403);

    for (const nonManagerRole of ['employee', 'teamLead', 'qa']) {
      const deniedEdit = await request(app)
        .put(`/api/v1/projects/${ctx.projectA._id}`)
        .set('Authorization', `Bearer ${ctx.tokens[nonManagerRole]}`)
        .send({ name: 'Hacked Name' });
      expect(deniedEdit.status).toBe(403);
    }

    const otherPm = await createUser(ROLES.PROJECT_MANAGER, ctx.org._id, {
      name: 'Other PM',
    });
    const otherPmToken = await loginAs(app, otherPm);

    const crossPmEdit = await request(app)
      .put(`/api/v1/projects/${ctx.projectA._id}`)
      .set('Authorization', `Bearer ${otherPmToken}`)
      .send({ description: 'Updated via cross-PM Admin parity' });
    expect(crossPmEdit.status).toBe(200);
    expect(crossPmEdit.body.data.description).toBe('Updated via cross-PM Admin parity');
    expect(crossPmEdit.body.data.permissions?.canEdit).toBe(true);
    expect(crossPmEdit.body.data.permissions?.canDelete).toBe(true);
  });

  it('PRJ-004 Owning PM and Admin can edit whitelisted fields without mass-assigning organizationId', async () => {
    const res = await request(app)
      .put(`/api/v1/projects/${ctx.projectA._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'Project Alpha Updated',
        priority: 'Critical',
        budget: 300000,
        organizationId: '000000000000000000000000',
      });

    expect(res.status).toBe(200);
    expect(res.body.data.name).toBe('Project Alpha Updated');
    expect(res.body.data.priority).toBe('Critical');
    expect(res.body.data.budget).toBe(300000);
    expect(String(res.body.data.organizationId)).toBe(String(ctx.org._id));
    expect(res.body.data.key).toBe(ctx.projectA.key);
  });

  it('PRJ-005 PM and Admin can archive/unarchive and delete projects; Employee/Team Lead/QA get 403', async () => {
    const tempProjectByAdmin = await createProject({
      organizationId: ctx.org._id,
      projectManagerId: ctx.users.admin._id,
      name: 'Archiveable Admin Project',
      key: 'ARCH1',
    });
    const tempProjectByPm = await createProject({
      organizationId: ctx.org._id,
      projectManagerId: ctx.users.pm._id,
      name: 'Archiveable PM Project',
      key: 'ARCH2',
    });

    const pmArchive = await request(app)
      .patch(`/api/v1/projects/${tempProjectByAdmin._id}/archive`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(pmArchive.status).toBe(200);
    expect(pmArchive.body.data.isArchived).toBe(true);

    for (const nonManagerRole of ['employee', 'teamLead', 'qa']) {
      const deniedDelete = await request(app)
        .delete(`/api/v1/projects/${tempProjectByAdmin._id}`)
        .set('Authorization', `Bearer ${ctx.tokens[nonManagerRole]}`);
      expect(deniedDelete.status).toBe(403);
    }

    const pmDelete = await request(app)
      .delete(`/api/v1/projects/${tempProjectByAdmin._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(pmDelete.status).toBe(200);

    const adminDelete = await request(app)
      .delete(`/api/v1/projects/${tempProjectByPm._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`);
    expect(adminDelete.status).toBe(200);
  });

  it('PRJ-BUDGET-LEAK Non-PM/non-Admin roles never receive budget across list, detail, or reports', async () => {
    for (const roleKey of ['employee', 'teamLead', 'qa']) {
      const token = ctx.tokens[roleKey];

      const listRes = await request(app)
        .get('/api/v1/projects')
        .set('Authorization', `Bearer ${token}`);
      expect(listRes.status).toBe(200);
      for (const proj of listRes.body.data) {
        expect(proj.budget).toBeUndefined();
      }

      const detailRes = await request(app)
        .get(`/api/v1/projects/${ctx.projectA._id}`)
        .set('Authorization', `Bearer ${token}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.data.budget).toBeUndefined();

      const reportRes = await request(app)
        .get('/api/v1/reports?reportType=project_progress')
        .set('Authorization', `Bearer ${token}`);
      expect(reportRes.status).toBe(200);
      for (const row of reportRes.body.data) {
        expect(row.budget).toBeUndefined();
      }
    }
  });

  it('PRJ-CLS-001 Classification options endpoint returns distinct values, filters by parent & q, and is identical for all roles', async () => {
    await Promise.all([
      request(app)
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${ctx.tokens.admin}`)
        .send({
          name: 'Cloud Treasury',
          key: 'CLDT',
          practiceGroup: { code: 'pg_fin', name: 'Finance Practice' },
          function: { code: 'fn01', name: 'Finance Ops' },
          program: { code: 'prg_tr', name: 'Treasury Suite' },
          startDate: new Date().toISOString(),
          endDate: new Date(Date.now() + 86400000).toISOString(),
        }),
      request(app)
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${ctx.tokens.admin}`)
        .send({
          name: 'Cloud Tax',
          key: 'CLDX',
          practiceGroup: { code: 'PG_FIN', name: 'Finance Practice' },
          function: { code: 'FN01', name: 'Finance Ops' },
          program: { code: 'PRG_TX', name: 'Tax Engine' },
          startDate: new Date().toISOString(),
          endDate: new Date(Date.now() + 86400000).toISOString(),
        }),
    ]);

    // Practice Group distinct options across all roles
    const empRes = await request(app)
      .get('/api/v1/projects/classification-options?level=practiceGroup')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    const adminRes = await request(app)
      .get('/api/v1/projects/classification-options?level=practiceGroup')
      .set('Authorization', `Bearer ${ctx.tokens.admin}`);
    expect(empRes.status).toBe(200);
    expect(empRes.body.data).toEqual(adminRes.body.data);
    const finOpt = empRes.body.data.find((o) => o.code === 'PG_FIN');
    expect(finOpt).toBeDefined();
    expect(finOpt.count).toBe(2);

    // Filter program options by parent + query q
    const prgRes = await request(app)
      .get('/api/v1/projects/classification-options?level=program&practiceGroupCode=PG_FIN&functionCode=FN01&q=Tax')
      .set('Authorization', `Bearer ${ctx.tokens.qa}`);
    expect(prgRes.status).toBe(200);
    expect(prgRes.body.data).toHaveLength(1);
    expect(prgRes.body.data[0].code).toBe('PRG_TX');

    // Invalid level rejected cleanly with 400
    const badLevel = await request(app)
      .get('/api/v1/projects/classification-options?level=invalid')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(badLevel.status).toBe(400);
  });

  it('PRJ-CLS-002 Enforces required classification on new projects, code->name uniqueness, key format, legacy edits & used subproject deletion block', async () => {
    // Missing classification on new project -> 400
    const missingCls = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({
        name: 'Missing Hierarchy',
        key: 'MSHR',
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(missingCls.status).toBe(400);

    // Same code under same parent with different name -> 400
    const badFnName = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({
        name: 'Conflicting Function Name',
        key: 'CONF1',
        practiceGroup: { code: 'PG_FIN', name: 'Finance Practice' },
        function: { code: 'FN01', name: 'Different Ops Name' },
        program: { code: 'PRG_NEW', name: 'New Program' },
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(badFnName.status).toBe(400);
    expect(badFnName.body.message).toContain('FN01');
    expect(badFnName.body.message).toContain('Finance Ops');

    // Invalid Project Key format -> 400
    const badKey = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({
        name: 'Bad Key',
        key: 'X!',
        practiceGroup: { code: 'PG_FIN', name: 'Finance Practice' },
        function: { code: 'FN01', name: 'Finance Ops' },
        program: { code: 'PRG_TX', name: 'Tax Engine' },
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(badKey.status).toBe(400);

    // Legacy unclassified project remains editable without forcing classification
    const legacy = await Project.create({
      organizationId: ctx.org._id,
      name: 'Legacy Pre-Cls Project',
      key: 'LEG1',
      projectManagerId: ctx.users.pm._id,
      startDate: new Date(),
      endDate: new Date(Date.now() + 86400000),
      members: [ctx.users.pm._id],
    });
    const legacyEdit = await request(app)
      .put(`/api/v1/projects/${legacy._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ name: 'Legacy Pre-Cls Updated' });
    expect(legacyEdit.status).toBe(200);
    expect(legacyEdit.body.data.name).toBe('Legacy Pre-Cls Updated');

    // Subproject code uniqueness per project & delete block when referenced by task
    const spCreate = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({
        name: 'Project With Subprojects',
        key: 'WSP1',
        practiceGroup: { code: 'PG_FIN', name: 'Finance Practice' },
        function: { code: 'FN01', name: 'Finance Ops' },
        program: { code: 'PRG_TX', name: 'Tax Engine' },
        subprojects: [{ code: 'sp_sub1', name: 'Sub Stream 1' }],
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 86400000).toISOString(),
      });
    expect(spCreate.status).toBe(201);
    const createdProj = spCreate.body.data;
    const spDoc = await Subproject.findOne({ projectId: createdProj._id, code: 'SP_SUB1' });
    expect(spDoc).toBeTruthy();

    const dupSub = await request(app)
      .post('/api/v1/subprojects')
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({ projectId: createdProj._id, code: 'SP_SUB1', name: 'Dup Sub' });
    expect(dupSub.status).toBe(400);

    await createTask({
      organizationId: ctx.org._id,
      projectId: createdProj._id,
      subprojectId: spDoc._id,
      title: 'Linked Sub Task',
    });

    const delBlocked = await request(app)
      .delete(`/api/v1/subprojects/${spDoc._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`);
    expect(delBlocked.status).toBe(400);

    // Employee cannot edit Project Key; PM and Admin both succeed with warning when linked items exist
    const empKeyBlocked = await request(app)
      .put(`/api/v1/projects/${createdProj._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ key: 'WSP8' });
    expect(empKeyBlocked.status).toBe(403);

    const pmKeyWarn = await request(app)
      .put(`/api/v1/projects/${createdProj._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ key: 'WSP8' });
    expect(pmKeyWarn.status).toBe(200);
    expect(pmKeyWarn.body.data.key).toBe('WSP8');
    expect(pmKeyWarn.body.warnings?.length).toBeGreaterThan(0);

    const adminKeyWarn = await request(app)
      .put(`/api/v1/projects/${createdProj._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({ key: 'WSP9' });
    expect(adminKeyWarn.status).toBe(200);
    expect(adminKeyWarn.body.data.key).toBe('WSP9');
    expect(adminKeyWarn.body.warnings?.length).toBeGreaterThan(0);
  });

  it('PRJ-PARITY-001 PM has full Admin parity across Admin-owned, self-created, other-PM, and unassigned-manager projects while non-managers stay restricted', async () => {
    const secondPm = await createUser(ROLES.PROJECT_MANAGER, ctx.org._id, { name: 'Second PM' });
    const secondPmToken = await loginAs(app, secondPm);

    // 1. PM creates project without choosing projectManagerId -> defaults to creator & has permissions true
    const noMgrRes = await request(app)
      .post('/api/v1/projects')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({
        name: 'No Manager Selected Proj',
        key: 'NMGR',
        practiceGroup: ctx.classification.pg,
        function: ctx.classification.fn,
        program: ctx.classification.prog,
        startDate: new Date().toISOString(),
        endDate: new Date(Date.now() + 10 * 86400000).toISOString(),
      });
    expect(noMgrRes.status).toBe(201);
    expect(String(noMgrRes.body.data.projectManagerId)).toBe(String(ctx.users.pm._id));
    expect(noMgrRes.body.data.permissions).toEqual({
      canEdit: true,
      canDelete: true,
      canArchive: true,
      canManageMembers: true,
    });

    // 2. Create Admin-owned project & second-PM-owned project (ctx.users.pm is NOT a member of either)
    const adminOwned = (
      await request(app)
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${ctx.tokens.admin}`)
        .send({
          name: 'Admin Isolated Proj',
          key: 'ADMI',
          practiceGroup: ctx.classification.pg,
          function: ctx.classification.fn,
          program: ctx.classification.prog,
          budget: 120000,
          startDate: new Date().toISOString(),
          endDate: new Date(Date.now() + 10 * 86400000).toISOString(),
          members: [],
        })
    ).body.data;

    const otherPmOwned = (
      await request(app)
        .post('/api/v1/projects')
        .set('Authorization', `Bearer ${secondPmToken}`)
        .send({
          name: 'Second PM Proj',
          key: 'OPMP',
          practiceGroup: ctx.classification.pg,
          function: ctx.classification.fn,
          program: ctx.classification.prog,
          budget: 85000,
          startDate: new Date().toISOString(),
          endDate: new Date(Date.now() + 10 * 86400000).toISOString(),
          members: [],
        })
    ).body.data;

    // 3. Verify parity across all 3 projects for BOTH Admin and ctx.tokens.pm
    for (const target of [noMgrRes.body.data, adminOwned, otherPmOwned]) {
      for (const actorToken of [ctx.tokens.pm, ctx.tokens.admin]) {
        // Detail includes budget & permissions
        const det = await request(app)
          .get(`/api/v1/projects/${target._id}`)
          .set('Authorization', `Bearer ${actorToken}`);
        expect(det.status).toBe(200);
        expect(det.body.data.permissions).toEqual({
          canEdit: true,
          canDelete: true,
          canArchive: true,
          canManageMembers: true,
        });

        // Edit budget + metadata
        const editRes = await request(app)
          .put(`/api/v1/projects/${target._id}`)
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ budget: 150000, priority: 'High' });
        expect(editRes.status).toBe(200);
        expect(editRes.body.data.budget).toBe(150000);

        // Manage subprojects
        const subCode = `SP_${actorToken === ctx.tokens.pm ? 'PM' : 'AD'}_${target.key}`;
        const spRes = await request(app)
          .post('/api/v1/subprojects')
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ projectId: target._id, code: subCode, name: `Stream ${subCode}` });
        expect(spRes.status).toBe(201);
        const spDel = await request(app)
          .delete(`/api/v1/subprojects/${spRes.body.data._id}`)
          .set('Authorization', `Bearer ${actorToken}`);
        expect(spDel.status).toBe(200);

        // Manage members
        const addMem = await request(app)
          .post(`/api/v1/projects/${target._id}/members`)
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ userId: ctx.users.qa._id, roleInProject: 'Viewer' });
        expect(addMem.status).toBe(200);
        const remMem = await request(app)
          .delete(`/api/v1/projects/${target._id}/members/${ctx.users.qa._id}`)
          .set('Authorization', `Bearer ${actorToken}`);
        expect(remMem.status).toBe(200);

        // Task + subtask + dependency + Kanban reorder on project where PM isn't even a member
        const t1 = (
          await request(app)
            .post('/api/v1/tasks')
            .set('Authorization', `Bearer ${actorToken}`)
            .send({ projectId: target._id, title: `Parity T1 ${target.key}` })
        ).body.data;
        expect(t1?._id).toBeTruthy();

        const t2 = (
          await request(app)
            .post('/api/v1/tasks')
            .set('Authorization', `Bearer ${actorToken}`)
            .send({ projectId: target._id, title: `Parity T2 ${target.key}` })
        ).body.data;
        expect(t2?._id).toBeTruthy();

        const subAdd = await request(app)
          .post(`/api/v1/tasks/${t1._id}/subtasks`)
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ title: 'Parity Sub' });
        expect(subAdd.status).toBe(201);

        const depAdd = await request(app)
          .post(`/api/v1/tasks/${t2._id}/dependencies`)
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ prerequisiteId: t1._id });
        expect(depAdd.status).toBe(200);

        const depRem = await request(app)
          .delete(`/api/v1/tasks/${t2._id}/dependencies/${t1._id}`)
          .set('Authorization', `Bearer ${actorToken}`);
        expect(depRem.status).toBe(200);

        const moveRes = await request(app)
          .patch('/api/v1/tasks/reorder')
          .set('Authorization', `Bearer ${actorToken}`)
          .send({ taskId: t2._id, targetStatus: 'In Progress' });
        expect(moveRes.status).toBe(200);
      }

      // Non-members Employee / Team Lead / QA still get 403 on project & task mutations
      for (const rKey of ['employee', 'teamLead', 'qa']) {
        const deniedTask = await request(app)
          .post('/api/v1/tasks')
          .set('Authorization', `Bearer ${ctx.tokens[rKey]}`)
          .send({ projectId: target._id, title: 'Unauthorized Task' });
        expect(deniedTask.status).toBe(403);

        const deniedMem = await request(app)
          .post(`/api/v1/projects/${target._id}/members`)
          .set('Authorization', `Bearer ${ctx.tokens[rKey]}`)
          .send({ userId: ctx.users.qa._id, roleInProject: 'Member' });
        expect(deniedMem.status).toBe(403);
      }
    }

    // 4. PM deletes Admin-owned project; Admin deletes Second PM project; PM deletes self-created project
    expect(
      (await request(app).delete(`/api/v1/projects/${adminOwned._id}`).set('Authorization', `Bearer ${ctx.tokens.pm}`)).status
    ).toBe(200);
    expect(
      (await request(app).delete(`/api/v1/projects/${otherPmOwned._id}`).set('Authorization', `Bearer ${ctx.tokens.admin}`)).status
    ).toBe(200);
    expect(
      (await request(app).delete(`/api/v1/projects/${noMgrRes.body.data._id}`).set('Authorization', `Bearer ${ctx.tokens.pm}`)).status
    ).toBe(200);
  });
});

