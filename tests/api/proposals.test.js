import fs from 'fs';
import path from 'path';
import request from 'supertest';
import ExcelJS from 'exceljs';
import { PDFParse } from 'pdf-parse';
import { resetDb } from './setup.js';
import { getTestApp, emailCalls, resetEmailCalls } from './testApp.js';
import { seedFiveRoleFixtures, createProblemStatement, createProposal, createProject } from './factories.js';
import { Subproject } from '../../src/models/Subproject.js';

const app = await getTestApp();

const binaryParser = (res, callback) => {
  const chunks = [];
  res.on('data', (chunk) => chunks.push(chunk));
  res.on('end', () => callback(null, Buffer.concat(chunks)));
};

describe('Solution Proposals & Problem Statements API (SOL)', () => {
  let ctx;
  const uploadedFiles = [];

  beforeAll(async () => {
    await resetDb();
    resetEmailCalls();
    ctx = await seedFiveRoleFixtures(app);
  });

  afterAll(() => {
    // Clean up any disk files created during upload tests
    for (const fileName of uploadedFiles) {
      const p = path.resolve('uploads', fileName);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore cleanup failure
        }
      }
    }
  });

  it('SOL-001 @smoke Draft -> edit 4 stages -> submit -> single-step PM or Admin approval + Revision/Rejection & Resubmit', async () => {
    const ps = await createProblemStatement({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      identifiedById: ctx.users.employee._id,
      title: 'Manual Invoice Reconciliation Bottleneck',
    });

    // Create Draft
    const draftRes = await request(app)
      .post('/api/v1/proposals')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({
        projectId: ctx.projectA._id,
        problemStatementId: ps._id,
        title: 'Automated Invoice Matcher',
        painPoint: 'Finance team spends 15h/week matching PDFs manually',
        description: 'Build OCR + rule engine pipeline',
        expectedImprovement: 'Cut reconciliation time by 85%',
        priority: 'Critical',
        category: 'Automation / AI',
        stages: {
          problemIdentification: { summary: 'Manual PDF review delays billing', affectedAreas: ['Billing'] },
          rootCause: { summary: 'No structured ERP webhook parser' },
          proposedSolution: { summary: 'Event-driven OCR microservice', approach: 'Queue + worker' },
          technicalApproach: { architecture: 'Node worker + PostgreSQL', stack: 'Node.js, Python' },
          riskAssessment: { riskSummary: 'Low accuracy on handwritten scans', mitigation: 'Human-in-the-loop queue' },
          resourcesAndEstimation: { estimatedHours: 120, teamSize: 2, timeline: '4 weeks', costEstimate: '$12,000' },
          expectedBenefits: { roi: '85% time reduction', timelineImpact: 'Saves 60h/month' },
        },
      });

    expect(draftRes.status).toBe(201);
    const proposal = draftRes.body.data;
    expect(proposal.status).toBe('Draft');
    expect(proposal.proposalId).toMatch(/^SP-\d+/);

    // Verify linked ProblemStatement counter incremented
    const psRes = await request(app)
      .get(`/api/v1/problem-statements/${ps._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(psRes.status).toBe(200);
    expect(psRes.body.data.linkedProposalCount).toBe(1);
    expect(psRes.body.data.status).toBe('Linked to Proposal');

    // Submit -> Pending Approval
    const submitRes = await request(app)
      .post(`/api/v1/proposals/${proposal._id}/submit`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.data.status).toBe('Pending Approval');

    // Pending approvals count reflects in /proposals/stats
    const statsRes = await request(app)
      .get('/api/v1/proposals/stats')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(statsRes.status).toBe(200);
    expect(statsRes.body.data.pendingReviewCount).toBeGreaterThanOrEqual(1);

    // Employee/QA/TeamLead CANNOT review (403)
    for (const nonApprover of ['employee', 'teamLead', 'qa']) {
      const denied = await request(app)
        .post(`/api/v1/proposals/${proposal._id}/review`)
        .set('Authorization', `Bearer ${ctx.tokens[nonApprover]}`)
        .send({ decision: 'Approved', comments: 'Self approve' });
      expect(denied.status).toBe(403);
    }

    // Reject without reason fails (400)
    const missingReason = await request(app)
      .post(`/api/v1/proposals/${proposal._id}/review`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ decision: 'Rejected' });
    expect(missingReason.status).toBe(400);

    // PM requests Revision Required -> returns to creator for edit & resubmit
    const revRes = await request(app)
      .post(`/api/v1/proposals/${proposal._id}/review`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ decision: 'Revision Required', reason: 'Add fallback plan for corrupted PDFs' });
    expect(revRes.status).toBe(200);
    expect(revRes.body.data.status).toBe('Revision Required');

    // Creator edits & resubmits -> Pending Approval
    await request(app)
      .put(`/api/v1/proposals/${proposal._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({ description: 'Updated with dead-letter fallback queue' });

    const resubmitRes = await request(app)
      .post(`/api/v1/proposals/${proposal._id}/submit`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.body.data.status).toBe('Pending Approval');

    // Admin approves in single step -> Approved + mocked email sent once
    resetEmailCalls();
    const approveRes = await request(app)
      .post(`/api/v1/proposals/${proposal._id}/review`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({ decision: 'Approved', comments: 'Approved for Q3 sprint' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.status).toBe('Approved');
    expect(emailCalls).toHaveLength(1);
    expect(emailCalls[0].proposalId).toBe(proposal.proposalId);

    // Rejection flow on a second proposal
    const draft2 = await createProposal({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      proposedById: ctx.users.employee._id,
      projectManagerId: ctx.users.pm._id,
      status: 'Pending Approval',
      title: 'Rejected Candidate Proposal',
    });
    const rejRes = await request(app)
      .post(`/api/v1/proposals/${draft2._id}/review`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ decision: 'Rejected', reason: 'Out of Q3 budget scope' });
    expect(rejRes.status).toBe(200);
    expect(rejRes.body.data.status).toBe('Rejected');
  });

  it('SOL-002 Concurrent approval race condition: PM and Admin approve simultaneously -> one 200, one 409, email sent once', async () => {
    resetEmailCalls();
    const prop = await createProposal({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      proposedById: ctx.users.employee._id,
      projectManagerId: ctx.users.pm._id,
      status: 'Pending Approval',
      title: 'Concurrent Approval Proposal',
    });

    const [resPm, resAdmin] = await Promise.all([
      request(app)
        .post(`/api/v1/proposals/${prop._id}/review`)
        .set('Authorization', `Bearer ${ctx.tokens.pm}`)
        .send({ decision: 'Approved', comments: 'PM fast click' }),
      request(app)
        .post(`/api/v1/proposals/${prop._id}/review`)
        .set('Authorization', `Bearer ${ctx.tokens.admin}`)
        .send({ decision: 'Approved', comments: 'Admin fast click' }),
    ]);

    const statuses = [resPm.status, resAdmin.status].sort((a, b) => a - b);
    expect(statuses).toEqual([200, 409]);
    expect(emailCalls).toHaveLength(1);
  });

  it('SOL-003 Concurrency-safe SP-XXX generation: 10 parallel creations produce 10 unique proposal IDs', async () => {
    const creations = Array.from({ length: 10 }, (_, idx) =>
      request(app)
        .post('/api/v1/proposals')
        .set('Authorization', `Bearer ${ctx.tokens.employee}`)
        .send({
          projectId: ctx.projectA._id,
          title: `Parallel Proposal #${idx + 1}`,
          painPoint: `Bottleneck ${idx + 1}`,
          description: 'Parallel atomic ID test',
        })
    );

    const results = await Promise.all(creations);
    results.forEach((r) => expect(r.status).toBe(201));

    const ids = results.map((r) => r.body.data.proposalId);
    expect(new Set(ids).size).toBe(10);
    ids.forEach((id) => expect(id).toMatch(/^SP-\d+/));
  });

  it('SOL-004 Upload category limits (max 10 Problem, max 10 Solution = 20 max) and invalid file type rejection', async () => {
    const prop = await createProposal({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      proposedById: ctx.users.employee._id,
      projectManagerId: ctx.users.pm._id,
      title: 'Upload Limit Proposal',
    });

    const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');

    // Upload 10 Problem Statement docs -> all succeed
    for (let i = 1; i <= 10; i++) {
      const up = await request(app)
        .post(`/api/v1/proposals/${prop._id}/documents`)
        .set('Authorization', `Bearer ${ctx.tokens.employee}`)
        .field('category', 'PROBLEM_STATEMENT')
        .attach('file', samplePdf, `prob-${i}.pdf`);
      expect(up.status).toBe(201);
      uploadedFiles.push(up.body.data.fileName);
    }

    // 11th Problem Statement doc -> rejected 400
    const overProb = await request(app)
      .post(`/api/v1/proposals/${prop._id}/documents`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .field('category', 'PROBLEM_STATEMENT')
      .attach('file', samplePdf, 'prob-11.pdf');
    expect(overProb.status).toBe(400);

    // Disallowed file extension (.exe) -> rejected cleanly (4xx), never leaks stack in production
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      const badExt = await request(app)
        .post(`/api/v1/proposals/${prop._id}/documents`)
        .set('Authorization', `Bearer ${ctx.tokens.employee}`)
        .field('category', 'SOLUTION')
        .attach('file', Buffer.from('binary'), 'malware.exe');
      expect(badExt.status).toBeGreaterThanOrEqual(400);
      expect(badExt.status).toBeLessThan(500);
      expect(badExt.body.stack).toBeUndefined();
      const rawBody = JSON.stringify(badExt.body || {});
      expect(rawBody).not.toMatch(/node_modules|[A-Z]:\\/i);
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
    }

    // Upload 10 Solution docs -> succeed up to 20 total
    for (let i = 1; i <= 10; i++) {
      const up = await request(app)
        .post(`/api/v1/proposals/${prop._id}/documents`)
        .set('Authorization', `Bearer ${ctx.tokens.employee}`)
        .field('category', 'SOLUTION')
        .attach('file', samplePdf, `sol-${i}.pdf`);
      expect(up.status).toBe(201);
      uploadedFiles.push(up.body.data.fileName);
    }
  });

  it('SOL-005 PDF export contains all 4 stage sections and approval history text', async () => {
    const prop = await createProposal({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      proposedById: ctx.users.employee._id,
      projectManagerId: ctx.users.pm._id,
      status: 'Pending Approval',
      title: 'PDF Audit Export Proposal',
      painPoint: 'Legacy batch sync drops records',
      stages: {
        problemIdentification: { summary: 'Stage1 Problem Marker' },
        rootCause: { summary: 'Stage1 Root Cause Marker' },
        proposedSolution: { summary: 'Stage2 Solution Architecture Marker' },
        technicalApproach: { stack: 'NodeJS Microservices' },
        riskAssessment: { riskSummary: 'Stage3 Risk Marker', mitigation: 'Retry DLQ' },
        resourcesAndEstimation: { timeline: '6 Weeks', estimatedHours: 240 },
        expectedBenefits: { roi: 'Stage4 Benefit 40% Cost Reduction' },
      },
    });

    // Verify Pending proposal PDF already includes Approval & Audit History section
    const preApprovalPdf = await request(app)
      .get(`/api/v1/proposals/${prop._id}/pdf`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .buffer(true)
      .parse(binaryParser);
    expect(preApprovalPdf.status).toBe(200);
    const preParser = new PDFParse({ data: preApprovalPdf.body });
    const preParsed = await preParser.getText();
    await preParser.destroy();
    expect(preParsed.text).toContain('APPROVAL & AUDIT HISTORY');

    await request(app)
      .post(`/api/v1/proposals/${prop._id}/review`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`)
      .send({ decision: 'Approved', comments: 'Final sign-off complete' });

    const pdfRes = await request(app)
      .get(`/api/v1/proposals/${prop._id}/pdf`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .buffer(true)
      .parse(binaryParser);

    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdfRes.body.slice(0, 5).toString()).toBe('%PDF-');

    const parser = new PDFParse({ data: pdfRes.body });
    const parsed = await parser.getText();
    await parser.destroy();
    const text = parsed.text;

    expect(text).toContain('STAGE 1');
    expect(text).toContain('STAGE 2');
    expect(text).toContain('STAGE 3');
    expect(text).toContain('STAGE 4');
    expect(text).toContain('APPROVAL & AUDIT HISTORY');
    expect(text).toContain('Final sign-off complete');
    expect(text).toContain('PDF Audit Export Proposal');
    expect(parsed.total).toBeGreaterThanOrEqual(1);
    expect(parsed.total).toBeLessThanOrEqual(4);
    expect(text).toContain(`Page 1 of ${parsed.total}`);
    if (Array.isArray(parsed.pages)) {
      for (const pg of parsed.pages) {
        const cleaned = (pg.text || '')
          .replace(/PROJECTHUB SOLUTION PROPOSAL/g, '')
          .replace(/ID:\s*SP-\d+/g, '')
          .replace(/Confidential - For Internal Use Only/g, '')
          .replace(/Page \d+ of \d+/g, '')
          .trim();
        expect(cleaned.length).toBeGreaterThan(20);
      }
    }
  });

  it('SOL-006 Excel export returns valid XLSX workbook and neutralizes = formula injection (BUG-APP-007 if unescaped)', async () => {
    await createProposal({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      proposedById: ctx.users.employee._id,
      projectManagerId: ctx.users.pm._id,
      title: '=SUM(1,1)+CMD',
      painPoint: 'Formula injection test',
    });

    const xlsxRes = await request(app)
      .get('/api/v1/proposals/export-excel')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .buffer(true)
      .parse(binaryParser);

    expect(xlsxRes.status).toBe(200);
    expect(xlsxRes.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.body);
    const sheet = wb.getWorksheet('Solution Proposals');
    expect(sheet).toBeDefined();
    expect(sheet.rowCount).toBeGreaterThanOrEqual(2);

    const titles = [];
    sheet.eachRow((row, rowNumber) => {
      if (rowNumber > 1) {
        titles.push(String(row.getCell(2).value ?? ''));
      }
    });

    const injectedCell = titles.find((v) => v.includes('SUM(1,1)+CMD'));
    expect(injectedCell).toBeDefined();
    // Formula injection defense: cell text must NOT begin with raw '='
    expect(injectedCell.startsWith('=')).toBe(false);
  });

  it('SOL-007 Problem Statements: only assigned project members can create; outsider returns 403 (BUG-APP-008 if open)', async () => {
    const res = await request(app)
      .post('/api/v1/problem-statements')
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .send({
        projectId: ctx.projectA._id,
        title: 'Outsider Problem Statement',
        description: 'Should be blocked by project membership rule',
      });

    expect(res.status).toBe(403);
  });

  it('SOL-008 Outsider non-member cannot upload documents to Problem Statements or Proposals', async () => {
    const stmt = await createProblemStatement({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      identifiedById: ctx.users.employee._id,
    });
    const prop = await createProposal({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      proposedById: ctx.users.employee._id,
      projectManagerId: ctx.users.pm._id,
    });

    const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF');

    const psUp = await request(app)
      .post(`/api/v1/problem-statements/${stmt._id}/documents`)
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .attach('file', samplePdf, 'outsider-ps.pdf');
    expect(psUp.status).toBe(403);

    const propUp = await request(app)
      .post(`/api/v1/proposals/${prop._id}/documents`)
      .set('Authorization', `Bearer ${ctx.tokens.outsider}`)
      .field('category', 'SOLUTION')
      .attach('file', samplePdf, 'outsider-sol.pdf');
    expect(propUp.status).toBe(403);
  });

  it('SOL-009 Classification inheritance, cross-project subproject rejection, filters, stats grouping, PDF & Excel formula safety', async () => {
    const pgFin = { code: 'PG_FIN', name: 'Finance Systems' };
    const fnTax = { code: 'FN_TAX', name: 'Tax Compliance' };
    const prgVat = { code: 'PRG_VAT', name: '=HACK_PROGRAM' };

    const projectB = await createProject({
      organizationId: ctx.org._id,
      projectManagerId: ctx.users.pm._id,
      members: [ctx.users.pm._id, ctx.users.employee._id, ctx.users.teamLead._id],
      key: 'VAT26',
      name: 'VAT Portal 2026',
      practiceGroup: pgFin,
      function: fnTax,
      program: prgVat,
    });

    const spA = await Subproject.create({
      organizationId: ctx.org._id,
      projectId: ctx.projectA._id,
      code: 'SP_ORIG',
      name: 'Original Stream',
    });
    const spB = await Subproject.create({
      organizationId: ctx.org._id,
      projectId: projectB._id,
      code: 'SP_LED',
      name: 'Ledger Stream',
    });

    // Reject cross-project subprojectId on problem statement and proposal
    const badPs = await request(app)
      .post('/api/v1/problem-statements')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({
        projectId: projectB._id,
        subprojectId: spA._id,
        title: 'Bad Subproject PS',
        description: 'Cross project subproject must fail',
      });
    expect(badPs.status).toBe(400);

    const badProp = await request(app)
      .post('/api/v1/proposals')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({
        projectId: projectB._id,
        subprojectId: spA._id,
        title: 'Bad Subproject Proposal',
      });
    expect(badProp.status).toBe(400);

    // Valid Problem Statement & Proposal inherit hierarchy & project Director
    const goodPs = await request(app)
      .post('/api/v1/problem-statements')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({
        projectId: projectB._id,
        subprojectId: spB._id,
        title: 'VAT Reconciliation Delay',
        description: 'Monthly tax exports stall under peak load',
      });
    expect(goodPs.status).toBe(201);
    expect(goodPs.body.data.classificationSnapshot?.programCode).toBe('PRG_VAT');

    const goodProp = await request(app)
      .post('/api/v1/proposals')
      .set('Authorization', `Bearer ${ctx.tokens.employee}`)
      .send({
        projectId: projectB._id,
        subprojectId: spB._id,
        problemStatementId: goodPs.body.data._id,
        title: 'Async VAT Ledger Pipeline',
        priority: 'High',
        painPoint: 'Synchronous SQL locks during monthly close',
        proposedSolution: 'Batch worker queue with ledger snapshots',
      });
    expect(goodProp.status).toBe(201);
    const prop = goodProp.body.data;
    expect(prop.classificationSnapshot?.practiceGroupCode).toBe('PG_FIN');

    // Submit & Approve -> restores original approval email recipients (PM email / optional DIRECTOR_EMAIL)
    await request(app)
      .post(`/api/v1/proposals/${prop._id}/submit`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    resetEmailCalls();
    const approveRes = await request(app)
      .post(`/api/v1/proposals/${prop._id}/review`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .send({ decision: 'Approved', comments: 'Approve pipeline' });
    expect(approveRes.status).toBe(200);
    expect(emailCalls).toHaveLength(1);
    expect(emailCalls[0].recipients).toContain(ctx.users.pm.email);

    // Classification filters + same data for all roles
    const empFiltered = await request(app)
      .get(`/api/v1/proposals?practiceGroupCode=PG_FIN&functionCode=FN_TAX&programCode=PRG_VAT&subprojectId=${spB._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.employee}`);
    const adminFiltered = await request(app)
      .get(`/api/v1/proposals?practiceGroupCode=PG_FIN&functionCode=FN_TAX&programCode=PRG_VAT&subprojectId=${spB._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.admin}`);
    expect(empFiltered.status).toBe(200);
    expect(empFiltered.body.data).toHaveLength(1);
    expect(adminFiltered.body.data).toHaveLength(1);
    expect(empFiltered.body.data[0].proposalId).toBe(prop.proposalId);

    const psFiltered = await request(app)
      .get(`/api/v1/problem-statements?programCode=PRG_VAT&subprojectId=${spB._id}`)
      .set('Authorization', `Bearer ${ctx.tokens.qa}`);
    expect(psFiltered.status).toBe(200);
    expect(psFiltered.body.data).toHaveLength(1);
    expect(psFiltered.body.data[0].statementId).toBe(goodPs.body.data.statementId);

    // Stats grouping by practiceGroup & program
    const pgStatsRes = await request(app)
      .get('/api/v1/proposals/stats?groupBy=practiceGroup')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(pgStatsRes.status).toBe(200);
    expect(pgStatsRes.body.data.byProject.some((g) => g.key === 'PG_FIN' && g.count === 1)).toBe(true);

    const prgStatsRes = await request(app)
      .get('/api/v1/proposals/stats?groupBy=program')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`);
    expect(prgStatsRes.status).toBe(200);
    expect(prgStatsRes.body.data.byProject.some((g) => g.key === 'PRG_VAT' && g.count === 1)).toBe(true);

    // PDF includes hierarchy metadata
    const pdfRes = await request(app)
      .get(`/api/v1/proposals/${prop._id}/pdf`)
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .buffer(true)
      .parse(binaryParser);
    expect(pdfRes.status).toBe(200);
    const parser = new PDFParse({ data: pdfRes.body });
    const pdfText = (await parser.getText()).text;
    await parser.destroy();
    expect(pdfText).toContain('VAT26');
    expect(pdfText).toContain('SP_LED');
    expect(pdfText).toContain('PG_FIN');
    expect(pdfText).toContain('FN_TAX');
    expect(pdfText).toContain('PRG_VAT');

    // Excel export includes hierarchy columns and escapes '=' in hierarchy/program names
    const xlsxRes = await request(app)
      .get('/api/v1/proposals/export-excel?practiceGroupCode=PG_FIN')
      .set('Authorization', `Bearer ${ctx.tokens.pm}`)
      .buffer(true)
      .parse(binaryParser);
    expect(xlsxRes.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.body);
    const sheet = wb.getWorksheet('Solution Proposals');
    const headers = sheet.getRow(1).values;
    expect(headers).toContain('Practice Group');
    expect(headers).toContain('Function');
    expect(headers).toContain('Program');
    expect(headers).toContain('Project Key');
    expect(headers).toContain('Sub Project Code');
    expect(headers).not.toContain('Director / Sponsor');
    const programColIdx = headers.indexOf('Program');
    const programCell = String(sheet.getRow(2).getCell(programColIdx).value ?? '');
    expect(programCell).toContain('HACK_PROGRAM');
    expect(programCell.startsWith('=')).toBe(false);
  });
});

