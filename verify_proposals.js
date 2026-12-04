import dotenv from 'dotenv';
dotenv.config();
import mongoose from 'mongoose';
import http from 'http';
import app from './src/app.js';
import { User } from './src/models/User.js';
import { Project } from './src/models/Project.js';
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

async function runTests() {
  console.log('====================================================');
  console.log(' SOLUTION PROPOSALS MODULE BACKEND TEST SUITE');
  console.log('====================================================');

  await mongoose.connect(process.env.MONGODB_URI);

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  const port = server.address().port;
  const baseUrl = `http://127.0.0.1:${port}/api/v1`;

  console.log(`Test server active on ${baseUrl}`);

  // Fetch test users
  const adminUser = await User.findOne({ role: 'super_admin' }).lean();
  const pmUser = await User.findOne({ role: 'project_manager' }).lean();
  const devUser = await User.findOne({ role: 'employee' }).lean();
  const otherDev = await User.findOne({ role: 'employee', _id: { $ne: devUser._id } }).lean();

  const adminToken = generateTokens(adminUser).accessToken;
  const pmToken = generateTokens(pmUser).accessToken;
  const devToken = generateTokens(devUser).accessToken;
  const otherDevToken = generateTokens(otherDev).accessToken;

  // Fetch or setup test project
  let testProject = await Project.findOne().lean();
  if (!testProject) {
    testProject = await Project.create({
      organizationId: adminUser.organizationId,
      name: 'Test Proposal Project',
      key: 'TPP',
      clientName: 'Client Alpha',
      projectManagerId: pmUser._id,
      startDate: new Date(),
      endDate: new Date(Date.now() + 180 * 24 * 60 * 60 * 1000),
      members: [devUser._id],
    });
  } else {
    // Ensure devUser is in members and pmUser is PM for deterministic testing
    await Project.findByIdAndUpdate(testProject._id, {
      $addToSet: { members: devUser._id },
      projectManagerId: pmUser._id,
    });
    testProject = await Project.findById(testProject._id).lean();
  }

  // 1. Test CSV Import
  console.log('\n[Test 1: CSV Controlled Import]');
  const importRes = await fetch(`${baseUrl}/proposals/import-csv`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({}),
  });
  const importData = await importRes.json();
  assert(importRes.status === 200 && importData.success, 'CSV Import endpoint executed successfully');
  assert(importData.data.totalRows >= 50, `Parsed at least 50 CSV rows (got ${importData.data.totalRows})`);

  // Idempotent re-import check
  const reimportRes = await fetch(`${baseUrl}/proposals/import-csv`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({}),
  });
  const reimportData = await reimportRes.json();
  assert(reimportData.data.importedProjects === 0, 'Re-import is idempotent: 0 duplicate projects created');

  // 2. Test Problem Statement Creation & Validation
  console.log('\n[Test 2: Problem Statements API]');
  const psRes = await fetch(`${baseUrl}/problem-statements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
    body: JSON.stringify({
      projectId: testProject._id,
      title: 'Legacy Invoicing Pipeline Bottleneck',
      description: 'Monthly invoicing runs exceed 48 hours causing billing reconciliation delays.',
      priority: 'High',
      category: 'Process Inefficiency',
    }),
  });
  const psData = await psRes.json();
  assert(psRes.status === 201 && psData.success, 'Problem statement created by assigned developer');
  assert(psData.data.statementId.startsWith('PS-'), `Auto-generated Statement ID format valid: ${psData.data.statementId}`);
  const testPSId = psData.data._id;

  // Unassigned project rejection test
  const unassignedProj = await Project.create({
    organizationId: adminUser.organizationId,
    name: 'Restricted Confidential Project',
    key: 'RCP',
    clientName: 'Secret Client',
    projectManagerId: pmUser._id,
    startDate: new Date(),
    endDate: new Date(),
    members: [],
  });

  const unassignedPsRes = await fetch(`${baseUrl}/problem-statements`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${otherDevToken}` },
    body: JSON.stringify({
      projectId: unassignedProj._id,
      title: 'Unauthorized Attempt',
      description: 'Should be rejected',
    }),
  });
  assert(unassignedPsRes.status === 403, 'Creation rejected with 403 for user not assigned to project');

  // 3. Test Proposal Creation (Draft)
  console.log('\n[Test 3: Proposal Draft Creation & Role Access]');
  const propRes = await fetch(`${baseUrl}/proposals`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
    body: JSON.stringify({
      projectId: testProject._id,
      problemStatementId: testPSId,
      title: 'Automated Invoice Generation Engine',
      painPoint: 'Manual CSV aggregation taking 48 hours',
      description: 'Build asynchronous microservice queue with retry logic',
      priority: 'High',
      category: 'Process Inefficiency',
      stages: {
        problemIdentification: { impactLevel: 'High', affectedUsers: 'Billing team' },
        proposedSolution: { title: 'Batch Queue Invoicing Service' },
        resourcesAndEstimation: { estimatedEffortHours: 80 },
      },
    }),
  });
  const propData = await propRes.json();
  assert(propRes.status === 201 && propData.success, 'Draft proposal created by developer');
  assert(propData.data.proposalId.startsWith('PROP-'), `Auto-generated Proposal ID format valid: ${propData.data.proposalId}`);
  assert(propData.data.status === 'Draft', 'Initial status is Draft');
  const testPropId = propData.data._id;

  // Verify problem statement linked status
  const updatedPS = await ProblemStatement.findById(testPSId);
  assert(updatedPS.status === 'Linked to Proposal', 'Problem Statement status updated to "Linked to Proposal"');
  assert(updatedPS.linkedProposalCount >= 1, 'Problem Statement linked proposal counter incremented');

  // 4. Test Document Upload Category Limit (Max 10 per category)
  console.log('\n[Test 4: Document Upload & Strict Category Limit]');
  // Simulate 10 document uploads for category 'PROBLEM_STATEMENT'
  for (let i = 1; i <= 10; i++) {
    await ProposalDocument.create({
      organizationId: adminUser.organizationId,
      proposalId: testPropId,
      category: 'PROBLEM_STATEMENT',
      originalName: `Problem_Report_${i}.pdf`,
      fileName: `mock_prob_${i}.pdf`,
      fileUrl: `/uploads/mock_prob_${i}.pdf`,
      fileType: 'pdf',
      fileSize: 1024 * i,
      uploadedById: devUser._id,
    });
  }
  const docCount = await ProposalDocument.countDocuments({ proposalId: testPropId, category: 'PROBLEM_STATEMENT' });
  assert(docCount === 10, 'Created 10 documents under PROBLEM_STATEMENT category');

  // Attempt 11th document upload via API - must reject with 400
  const formDataBoundary = '----WebKitFormBoundaryXYZ';
  const postBody =
    `--${formDataBoundary}\r\n` +
    `Content-Disposition: form-data; name="category"\r\n\r\n` +
    `PROBLEM_STATEMENT\r\n` +
    `--${formDataBoundary}\r\n` +
    `Content-Disposition: form-data; name="file"; filename="overflow.pdf"\r\n` +
    `Content-Type: application/pdf\r\n\r\n` +
    `%PDF-1.4 mock\r\n` +
    `--${formDataBoundary}--\r\n`;

  const overflowRes = await fetch(`${baseUrl}/proposals/${testPropId}/documents`, {
    method: 'POST',
    headers: {
      'Content-Type': `multipart/form-data; boundary=${formDataBoundary}`,
      Authorization: `Bearer ${devToken}`,
    },
    body: postBody,
  });
  const overflowData = await overflowRes.json();
  assert(overflowRes.status === 400, '11th document in PROBLEM_STATEMENT category rejected with 400');
  assert(overflowData.message.includes('Maximum 10 documents allowed'), 'Error message specifically notes category limit');

  // 5. Test Sequential Approval Workflow Enforcement
  console.log('\n[Test 5: Sequential Approval Workflow Enforcement]');

  // Step 5.1: Try Admin Review while still in Draft -> must reject
  const prematureAdminRes = await fetch(`${baseUrl}/proposals/${testPropId}/admin-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ decision: 'Approved', comments: 'Looks good' }),
  });
  assert(prematureAdminRes.status === 400, 'Premature Admin review blocked with 400 before PM approval');

  // Step 5.2: Developer submits proposal -> moves to Pending PM Approval
  const submitRes = await fetch(`${baseUrl}/proposals/${testPropId}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
  });
  const submitData = await submitRes.json();
  assert(submitRes.status === 200 && submitData.data.status === 'Pending PM Approval', 'Proposal submitted to "Pending PM Approval"');

  // Step 5.3: Self-approval rejection check (PM cannot approve if PM created proposal)
  const pmOwnedProp = await SolutionProposal.create({
    organizationId: adminUser.organizationId,
    proposalId: 'PROP-2026-SELF',
    projectId: testProject._id,
    clientName: 'Self Client',
    proposedById: pmUser._id,
    projectManagerId: pmUser._id,
    title: 'Self Proposed Task',
    painPoint: 'Testing self approval block',
    status: 'Pending PM Approval',
  });

  const selfApprovalRes = await fetch(`${baseUrl}/proposals/${pmOwnedProp._id}/pm-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pmToken}` },
    body: JSON.stringify({ decision: 'Approved' }),
  });
  assert(selfApprovalRes.status === 403, 'Self-approval strictly rejected with 403 Conflict of Interest');

  // Step 5.4: PM Revision Request
  const pmReviseRes = await fetch(`${baseUrl}/proposals/${testPropId}/pm-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pmToken}` },
    body: JSON.stringify({ decision: 'Revision Required', reason: 'Please elaborate on stage 5 risk mitigations' }),
  });
  const pmReviseData = await pmReviseRes.json();
  assert(pmReviseRes.status === 200 && pmReviseData.data.status === 'Revision Required', 'PM Revision request transitions to "Revision Required"');

  // Step 5.5: Developer updates content & resubmits
  await fetch(`${baseUrl}/proposals/${testPropId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
    body: JSON.stringify({
      stages: { riskAssessment: { mitigationStrategy: 'Fallback queue configured on SQS' } },
    }),
  });

  const resubmitRes = await fetch(`${baseUrl}/proposals/${testPropId}/submit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${devToken}` },
  });
  assert(resubmitRes.status === 200, 'Developer resubmission succeeded');

  // Step 5.6: PM Approves -> moves to Pending Admin Approval
  const pmApproveRes = await fetch(`${baseUrl}/proposals/${testPropId}/pm-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pmToken}` },
    body: JSON.stringify({ decision: 'Approved', comments: 'Stage 5 details verified' }),
  });
  const pmApproveData = await pmApproveRes.json();
  assert(pmApproveRes.status === 200 && pmApproveData.data.status === 'Pending Admin Approval', 'PM Approval transitions proposal to "Pending Admin Approval"');

  // Step 5.7: Admin Approves -> moves to Approved, triggers email & PDF
  const adminApproveRes = await fetch(`${baseUrl}/proposals/${testPropId}/admin-review`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ decision: 'Approved', comments: 'Budget and technical scope sanctioned' }),
  });
  const adminApproveData = await adminApproveRes.json();
  assert(adminApproveRes.status === 200 && adminApproveData.data.status === 'Approved', 'Admin Approval transitions proposal to "Approved"');
  assert(['SENT', 'PENDING'].includes(adminApproveData.data.emailDelivery.status), `Final Approval email recorded status: ${adminApproveData.data.emailDelivery.status}`);

  // 6. Test PDF Download
  console.log('\n[Test 6: Proposal Summary PDF Generation]');
  const pdfRes = await fetch(`${baseUrl}/proposals/${testPropId}/pdf`, {
    headers: { Authorization: `Bearer ${devToken}` },
  });
  const pdfContentType = pdfRes.headers.get('content-type');
  const pdfBuffer = await pdfRes.arrayBuffer();
  assert(pdfRes.status === 200, 'PDF download endpoint returned 200');
  assert(pdfContentType.includes('application/pdf'), 'Content-Type is application/pdf');
  assert(pdfBuffer.byteLength > 500, `PDF buffer length valid (${pdfBuffer.byteLength} bytes)`);

  // 7. Test Dashboard Stats Aggregation
  console.log('\n[Test 7: Dashboard Aggregation API]');
  const statsRes = await fetch(`${baseUrl}/proposals/stats`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const statsData = await statsRes.json();
  assert(statsRes.status === 200 && statsData.success, 'Dashboard stats API returned 200');
  assert(statsData.data.byStatus.Total >= 1, `Total proposals aggregation is accurate (${statsData.data.byStatus.Total})`);
  assert(statsData.data.byStatus.Approved >= 1, `Approved proposals counter is accurate (${statsData.data.byStatus.Approved})`);

  // 8. Test Comments Thread
  console.log('\n[Test 8: Proposal Comments Thread]');
  const commentRes = await fetch(`${baseUrl}/proposals/${testPropId}/comments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ content: 'Congratulations on proposal sign-off!' }),
  });
  assert(commentRes.status === 201, 'Comment added successfully');

  // Verify Audit History
  const detailRes = await fetch(`${baseUrl}/proposals/${testPropId}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const detailData = await detailRes.json();
  assert(detailData.data.history.length >= 5, `Audit history tracked all lifecycle transitions (${detailData.data.history.length} entries)`);

  console.log('====================================================');
  console.log(` RESULTS: ${passed} passed, ${failed} failed`);
  console.log('====================================================');

  await new Promise((resolve) => server.close(resolve));
  await mongoose.disconnect();

  if (failed > 0) process.exit(1);
}

runTests().catch((err) => {
  console.error('Fatal Test Runner Error:', err);
  process.exit(1);
});
