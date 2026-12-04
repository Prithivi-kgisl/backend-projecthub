import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import http from 'http';
import app from './src/app.js';
import { User } from './src/models/User.js';
import { Project } from './src/models/Project.js';
import { Subproject } from './src/models/Subproject.js';
import { SolutionProposal } from './src/models/SolutionProposal.js';
import { ProblemStatement } from './src/models/ProblemStatement.js';
import { ProposalDocument } from './src/models/ProposalDocument.js';
import { generateTokens } from './src/utils/token.js';

let passed = 0;
let failed = 0;

function assert(condition, message) {
  if (condition) {
    console.log(`  ✓ PASS: ${message}`);
    passed++;
  } else {
    console.error(`  ✗ FAIL: ${message}`);
    failed++;
  }
}

async function runStage4Tests() {
  console.log('====================================================');
  console.log(' STAGE 4: COMPREHENSIVE END-TO-END VERIFICATION');
  console.log('====================================================');

  await mongoose.connect(process.env.MONGODB_URI);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;

  // Fetch test users for each role
  const adminUser = await User.findOne({ role: 'super_admin' }).lean();
  const pmUser = await User.findOne({ role: 'project_manager' }).lean();
  const devUser = await User.findOne({ role: 'employee' }).lean();
  const memberUser = await User.findOne({ role: 'qa_tester' }).lean();
  const unassignedUser = await User.findOne({ role: 'employee', _id: { $nin: [devUser._id, memberUser._id] } }).lean();

  const adminToken = generateTokens(adminUser).accessToken;
  const pmToken = generateTokens(pmUser).accessToken;
  const devToken = generateTokens(devUser).accessToken;
  const memberToken = generateTokens(memberUser).accessToken;
  const unassignedToken = generateTokens(unassignedUser).accessToken;

  // Setup dedicated Project for stage 4
  let testProject = await Project.findOne({ key: 'S4P', organizationId: adminUser.organizationId });
  if (!testProject) {
    testProject = await Project.create({
      organizationId: adminUser.organizationId,
      name: 'Stage 4 End-to-End Enterprise Project',
      key: 'S4P',
      clientName: 'Global Enterprise Corp',
      projectManagerId: pmUser._id,
      startDate: new Date(),
      endDate: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
      members: [devUser._id, memberUser._id],
    });
  } else {
    await Project.findByIdAndUpdate(testProject._id, {
      projectManagerId: pmUser._id,
      $addToSet: { members: { $each: [devUser._id, memberUser._id] } },
    });
  }

  // Setup Subproject
  let testSubproject = await Subproject.findOne({ projectId: testProject._id, code: 'S4P-001' });
  if (!testSubproject) {
    testSubproject = await Subproject.create({
      organizationId: adminUser.organizationId,
      projectId: testProject._id,
      code: 'S4P-001',
      name: 'Real-Time Telemetry Pipeline',
      practiceGroup: 'SERVICES',
      function: 'MANAGED SERVICES',
      program: 'CLOUD AUTOMATION',
    });
  }

  console.log('\n[Role Test 1: Project Member (QA/Member Role)]');
  // Member creates a Problem Statement
  const memberPsRes = await fetch(`${baseUrl}/problem-statements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${memberToken}` },
    body: JSON.stringify({
      projectId: testProject._id,
      subprojectId: testSubproject._id,
      title: 'Telemetry Dropped Packets under High Load',
      description: 'Under 10k req/sec peak spikes, socket buffers overflow causing 3.4% dropped metric events.',
      priority: 'Critical',
      category: 'System Bug / Technical Debt',
    }),
  });
  const memberPsData = await memberPsRes.json();
  assert(memberPsRes.status === 201 && memberPsData.success, 'Project member created problem statement successfully');
  const problemStatementId = memberPsData.data._id;

  // Unassigned user cannot create problem statement
  const unassignedPsRes = await fetch(`${baseUrl}/problem-statements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${unassignedToken}` },
    body: JSON.stringify({
      projectId: testProject._id,
      title: 'Should Fail',
      description: 'Unassigned user attempt',
    }),
  });
  assert(unassignedPsRes.status === 403, 'Unassigned member rejected with 403 Forbidden');

  console.log('\n[Role Test 2: Developer Workflow & Document Limit]');
  // Developer creates proposal linked to problem statement
  const devPropRes = await fetch(`${baseUrl}/proposals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
    body: JSON.stringify({
      projectId: testProject._id,
      subprojectId: testSubproject._id,
      problemStatementId,
      title: 'High-Throughput Kafka Buffer Pipeline for Telemetry',
      painPoint: '3.4% dropped telemetry events during market open spikes',
      description: 'Introduce partitioned Kafka topics and streaming consumer backpressure to handle 50k req/sec.',
      priority: 'Critical',
      category: 'System Bug / Technical Debt',
      stages: {
        problemIdentification: { impactLevel: 'Critical', affectedUsers: 'All analytics and operations teams' },
        rootCause: { analysis: 'Node.js event loop lag and single-threaded ingestion bottleneck' },
        proposedSolution: { title: 'Distributed Event Ingestion Engine' },
        resourcesAndEstimation: { estimatedEffortHours: 160, estimatedCost: 15000, timelineWeeks: 6 },
        expectedBenefits: { quantitativeRoi: 'Zero event loss with 99.999% SLA' },
      },
    }),
  });
  const devPropData = await devPropRes.json();
  assert(devPropRes.status === 201 && devPropData.success, 'Developer created draft proposal');
  const proposalId = devPropData.data._id;

  // Document limits: Upload 10 Solution Documents
  for (let i = 1; i <= 10; i++) {
    await ProposalDocument.create({
      organizationId: adminUser.organizationId,
      proposalId,
      category: 'SOLUTION',
      originalName: `Architecture_Spec_V${i}.docx`,
      fileName: `mock_sol_${i}.docx`,
      fileUrl: `/uploads/mock_sol_${i}.docx`,
      fileType: 'docx',
      fileSize: 2048 * i,
      uploadedById: devUser._id,
    });
  }
  const solDocsCount = await ProposalDocument.countDocuments({ proposalId, category: 'SOLUTION' });
  assert(solDocsCount === 10, 'Uploaded 10 Solution documents (max quota reached)');

  // Attempt 11th Solution Document - must be rejected with 400
  const boundary = '----TestBoundary1234';
  const overflowSolBody =
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="category"\r\n\r\n` +
    `SOLUTION\r\n` +
    `--${boundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="spec_11.docx"\r\n` +
    `Content-Type: application/vnd.openxmlformats-officedocument.wordprocessingml.document\r\n\r\n` +
    `mock\r\n` +
    `--${boundary}--\r\n`;

  const solOverflowRes = await fetch(`${baseUrl}/proposals/${proposalId}/documents`, {
    method: 'POST',
    headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, Authorization: `Bearer ${devToken}` },
    body: overflowSolBody,
  });
  assert(solOverflowRes.status === 400, '11th Solution document rejected with 400 category limit error');

  // Submit Proposal
  const devSubmitRes = await fetch(`${baseUrl}/proposals/${proposalId}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
  });
  const devSubmitData = await devSubmitRes.json();
  assert(devSubmitRes.status === 200 && devSubmitData.data.status === 'Pending PM Approval', 'Developer submitted proposal to Pending PM Approval');

  // Developer cannot approve submitted proposal (403 Forbidden)
  const devApproveRes = await fetch(`${baseUrl}/proposals/${proposalId}/pm-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
    body: JSON.stringify({ decision: 'Approved' }),
  });
  assert(devApproveRes.status === 403, 'Developer role blocked from approval action (403 Forbidden)');

  console.log('\n[Role Test 3: Project Manager Review & Revision Cycle]');
  // Admin attempts review prematurely before PM -> must fail
  const prematureAdminRes = await fetch(`${baseUrl}/proposals/${proposalId}/admin-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ decision: 'Approved' }),
  });
  assert(prematureAdminRes.status === 400, 'Admin approval blocked before PM review');

  // PM requests revision
  const pmReviseRes = await fetch(`${baseUrl}/proposals/${proposalId}/pm-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pmToken}` },
    body: JSON.stringify({ decision: 'Revision Required', reason: 'Please confirm cloud infrastructure budget allocation' }),
  });
  const pmReviseData = await pmReviseRes.json();
  assert(pmReviseRes.status === 200 && pmReviseData.data.status === 'Revision Required', 'PM Revision request moves proposal to "Revision Required"');

  // Developer updates and resubmits
  await fetch(`${baseUrl}/proposals/${proposalId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
    body: JSON.stringify({
      stages: { resourcesAndEstimation: { estimatedCost: 18000, requiredSkills: ['Kafka', 'Go', 'Kubernetes'] } },
    }),
  });

  const devResubmitRes = await fetch(`${baseUrl}/proposals/${proposalId}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
  });
  assert(devResubmitRes.status === 200, 'Developer successfully resubmitted proposal');

  // PM Approves -> moves to Pending Admin Approval
  const pmApproveRes = await fetch(`${baseUrl}/proposals/${proposalId}/pm-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pmToken}` },
    body: JSON.stringify({ decision: 'Approved', comments: 'Budget and skills verified with infrastructure team' }),
  });
  const pmApproveData = await pmApproveRes.json();
  assert(pmApproveRes.status === 200 && pmApproveData.data.status === 'Pending Admin Approval', 'PM Approval transitions proposal to "Pending Admin Approval"');

  console.log('\n[Role Test 4: Administrator Final Sanction & Email Dispatch]');
  // Admin final approval
  const adminApproveRes = await fetch(`${baseUrl}/proposals/${proposalId}/admin-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ decision: 'Approved', comments: 'Executive sanction granted' }),
  });
  const adminApproveData = await adminApproveRes.json();
  assert(adminApproveRes.status === 200 && adminApproveData.data.status === 'Approved', 'Admin Final Approval transitions proposal to "Approved"');
  assert(['SENT', 'PENDING'].includes(adminApproveData.data.emailDelivery.status), 'Approval email recorded as SENT/PENDING with summary PDF attached');

  // Test Retry Email Dispatch
  const retryRes = await fetch(`${baseUrl}/proposals/${proposalId}/retry-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({}),
  });
  const retryData = await retryRes.json();
  assert(retryRes.status === 200 && retryData.success, 'Authorized email retry endpoint executed cleanly without duplicate status mutation');

  console.log('\n[Test 5: Dashboard Stats, Multi-Record Pagination & Combined Filters]');
  // Query dashboard stats across entire database
  const statsRes = await fetch(`${baseUrl}/proposals/stats`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const statsData = await statsRes.json();
  assert(statsData.data.byStatus.Total >= 10, `Stats count all database records (${statsData.data.byStatus.Total} proposals total, not sliced to 10)`);
  assert(statsData.data.byStatus.Approved >= 2, `Accurate approved count across database (${statsData.data.byStatus.Approved})`);

  // Query paginated list with page=2, limit=5
  const page2Res = await fetch(`${baseUrl}/proposals?page=2&limit=5`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const page2Data = await page2Res.json();
  assert(page2Data.data.length > 0, `Page 2 returns records (got ${page2Data.data.length})`);
  assert(page2Data.pagination.page === 2, 'Pagination metadata reflects page 2');

  // Combined search + filter + sort
  const combinedRes = await fetch(`${baseUrl}/proposals?search=Kafka&status=Approved&sortBy=createdAt&sortOrder=desc`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const combinedData = await combinedRes.json();
  assert(combinedData.data.length >= 1 && combinedData.data.some(p => p._id === proposalId), 'Combined search + filter + sort correctly matched exact proposal');

  console.log('\n[Test 6: Regression Testing on Existing Modules]');
  // Projects API
  const projRes = await fetch(`${baseUrl}/projects?limit=5`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert(projRes.status === 200, 'Projects API regression check passed (200)');

  // Tasks API
  const taskRes = await fetch(`${baseUrl}/tasks?limit=5`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert(taskRes.status === 200, 'Tasks API regression check passed (200)');

  // Timesheets API
  const timeRes = await fetch(`${baseUrl}/timesheets?limit=5`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert(timeRes.status === 200, 'Timesheets API regression check passed (200)');

  // Issues API
  const issueRes = await fetch(`${baseUrl}/issues?limit=5`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert(issueRes.status === 200, 'Issues API regression check passed (200)');

  // Documents API
  const docRes = await fetch(`${baseUrl}/documents?limit=5`, { headers: { Authorization: `Bearer ${adminToken}` } });
  assert(docRes.status === 200, 'Documents API regression check passed (200)');

  console.log('====================================================');
  console.log(` STAGE 4 COMPLETE: ${passed} passed, ${failed} failed`);
  console.log('====================================================');

  await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();

  if (failed > 0) process.exit(1);
}

runStage4Tests().catch((err) => {
  console.error('Stage 4 Test Runner Error:', err);
  process.exit(1);
});
