import dotenv from 'dotenv';
dotenv.config();

import mongoose from 'mongoose';
import { SolutionProposal, PROPOSAL_STATUS } from '../src/models/SolutionProposal.js';
import { Project } from '../src/models/Project.js';
import { User } from '../src/models/User.js';
import { ProposalApprovalHistory } from '../src/models/ProposalApprovalHistory.js';
import { reviewProposal, submitProposal, createProposal, getProposals, getProposalStats } from '../src/modules/proposals/proposalController.js';

async function runTests() {
  console.log('Connecting to database...');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB Atlas.');

  let passed = 0;
  let failed = 0;

  function assert(condition, testName) {
    if (condition) {
      console.log(`[PASS] ${testName}`);
      passed++;
    } else {
      console.error(`[FAIL] ${testName}`);
      failed++;
    }
  }

  try {
    // 1. Fetch existing users: Admin, PM, Dev
    const admin = await User.findOne({ role: { $in: ['admin', 'super_admin'] } });
    const pm = await User.findOne({ role: 'project_manager' });
    const dev = await User.findOne({ role: { $in: ['developer', 'employee', 'member'] } });

    assert(admin && pm && dev, 'Test prerequisites: Found admin, pm, dev users');

    const orgId = admin.organizationId;

    // 2. Find an existing project and configure PM and dev
    let testProject = await Project.findOne({ organizationId: orgId });
    assert(testProject, 'Found existing project for test');
    testProject.projectManagerId = pm._id;
    if (!testProject.members) testProject.members = [];
    if (!testProject.members.map(String).includes(String(dev._id))) {
      testProject.members.push(dev._id);
    }
    await testProject.save();
    assert(testProject._id, 'Test project verified');

    // 3. Test Create Proposal with submitImmediately: true
    const mockReqCreate = {
      organizationId: orgId,
      user: dev,
      body: {
        projectId: testProject._id,
        title: 'Immediate Submit Proposal',
        painPoint: 'Pain point for immediate submission',
        description: 'Detailed pain point description',
        priority: 'High',
        category: 'Automation Opportunity',
        submitImmediately: true,
      },
    };

    let createdProp = null;
    const mockResCreate = {
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(data) {
        createdProp = data.data;
      },
    };

    await createProposal(mockReqCreate, mockResCreate, (err) => {
      if (err) console.error('Create error:', err);
    });

    assert(createdProp && createdProp.status === 'Pending Approval', 'Direct submit on create sets status to Pending Approval');
    assert(createdProp && createdProp.submissionDate, 'Direct submit sets submissionDate');

    // 4. Test Self-Approval Prevention
    let selfApprovalBlocked = false;
    const mockReqSelfApprove = {
      organizationId: orgId,
      user: dev, // dev created it
      params: { id: createdProp._id },
      body: { decision: 'Approved' },
    };
    const mockResSelfApprove = {
      status(code) {
        if (code === 403) selfApprovalBlocked = true;
        return this;
      },
      json(data) {},
    };
    await reviewProposal(mockReqSelfApprove, mockResSelfApprove, () => {});
    assert(selfApprovalBlocked, 'Conflict of interest: Creator cannot approve their own proposal (403)');

    // 5. Test Revision Required enforcement (reason is required)
    let missingReasonBlocked = false;
    const mockReqReviseNoReason = {
      organizationId: orgId,
      user: pm,
      params: { id: createdProp._id },
      body: { decision: 'Revision Required', reason: '' },
    };
    const mockResReviseNoReason = {
      status(code) {
        if (code === 400) missingReasonBlocked = true;
        return this;
      },
      json(data) {},
    };
    await reviewProposal(mockReqReviseNoReason, mockResReviseNoReason, () => {});
    assert(missingReasonBlocked, 'Revision Required requires a non-empty reason (400)');

    // 6. Test Request Revision with valid reason
    let reviseSuccess = false;
    const mockReqRevise = {
      organizationId: orgId,
      user: pm,
      params: { id: createdProp._id },
      body: { decision: 'Revision Required', reason: 'Please elaborate on resource cost in Stage 6.' },
    };
    const mockResRevise = {
      status(code) { return this; },
      json(data) {
        if (data.data?.status === 'Revision Required') reviseSuccess = true;
      },
    };
    await reviewProposal(mockReqRevise, mockResRevise, () => {});
    assert(reviseSuccess, 'Project Manager successfully requested revision');

    // 7. Test Resubmit after revision
    let resubmitSuccess = false;
    const mockReqResubmit = {
      organizationId: orgId,
      user: dev,
      params: { id: createdProp._id },
    };
    const mockResResubmit = {
      status(code) { return this; },
      json(data) {
        if (data.data?.status === 'Pending Approval') resubmitSuccess = true;
      },
    };
    await submitProposal(mockReqResubmit, mockResResubmit, () => {});
    assert(resubmitSuccess, 'Resubmitted proposal returned to Pending Approval status');

    // 8. Test Admin Approval (either PM OR Admin can complete)
    let approveSuccess = false;
    const mockReqAdminApprove = {
      organizationId: orgId,
      user: admin,
      params: { id: createdProp._id },
      body: { decision: 'Approved', comments: 'Architecture looks solid. Approved.' },
    };
    const mockResAdminApprove = {
      status(code) { return this; },
      json(data) {
        if (data.data?.status === 'Approved') approveSuccess = true;
      },
    };
    await reviewProposal(mockReqAdminApprove, mockResAdminApprove, () => {});
    assert(approveSuccess, 'Administrator successfully approved proposal from Pending Approval');

    // Verify final state in DB
    const finalProp = await SolutionProposal.findById(createdProp._id);
    assert(finalProp.status === 'Approved', 'Database record confirmed status is Approved');
    assert(finalProp.approval?.decision === 'Approved', 'Approval metadata recorded in proposal.approval');

    // 9. Test getProposalStats shows Pending Approval and Approved counts
    let statsData = null;
    const mockReqStats = {
      organizationId: orgId,
      user: admin,
    };
    const mockResStats = {
      json(res) {
        statsData = res.data;
      },
    };
    await getProposalStats(mockReqStats, mockResStats, () => {});
    assert(statsData?.byStatus && statsData.byStatus.Approved >= 1, 'Stats aggregation includes Approved proposals');
    assert(statsData?.byStatus && statsData.byStatus['Pending Approval'] !== undefined, 'Stats aggregation includes Pending Approval category');

    // 10. Clean up test proposal
    await SolutionProposal.findByIdAndDelete(createdProp._id);
    await ProposalApprovalHistory.deleteMany({ proposalId: createdProp._id });
    console.log('Cleanup completed.');

  } catch (err) {
    console.error('Test execution error:', err);
    failed++;
  } finally {
    await mongoose.disconnect();
    console.log(`\n================================`);
    console.log(`Total Tests Passed: ${passed}`);
    console.log(`Total Tests Failed: ${failed}`);
    console.log(`================================`);
    process.exit(failed > 0 ? 1 : 0);
  }
}

runTests();
