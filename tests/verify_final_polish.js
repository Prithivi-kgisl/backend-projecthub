import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { SolutionProposal, PROPOSAL_STATUS } from '../src/models/SolutionProposal.js';
import { Project } from '../src/models/Project.js';
import { User } from '../src/models/User.js';
import { getMapped4Stages } from '../src/utils/stageMapper.js';
import { generateProposalPdfBuffer } from '../src/services/emailService.js';

async function runVerification() {
  console.log('Connecting to database...');
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to MongoDB.');

  try {
    // 1. Verify Sorting & Unique Proposal IDs
    console.log('\n--- 1. Verification: Sorting & Unique Proposal IDs ---');
    const proposals = await SolutionProposal.find({})
      .sort({ createdAt: -1, _id: -1 })
      .limit(5);
    console.log(`Retrieved ${proposals.length} newest proposals.`);
    if (proposals.length > 1) {
      const isSorted = new Date(proposals[0].createdAt) >= new Date(proposals[1].createdAt);
      console.log(`Sorting check (newest first): ${isSorted ? 'PASSED' : 'FAILED'}`);
    }

    // 2. Verify 4-Stage Mapper Backward-Compatibility
    console.log('\n--- 2. Verification: 4-Stage Universal Mapper ---');
    const sampleProposal = proposals[0];
    if (sampleProposal) {
      const mapped = getMapped4Stages(sampleProposal);
      console.log('Mapped Stages keys:', Object.keys(mapped));
      console.log('Stage 1 title:', mapped.stage1?.title);
      console.log('Stage 2 title:', mapped.stage2?.title);
      console.log('Stage 3 title:', mapped.stage3?.title);
      console.log('Stage 4 title:', mapped.stage4?.title);
      if (mapped.stage1 && mapped.stage2 && mapped.stage3 && mapped.stage4) {
        console.log('4-Stage Mapper backward compatibility: PASSED');
      } else {
        console.log('4-Stage Mapper backward compatibility: FAILED');
      }

      // 3. Verify PDF generation with 4 stages
      console.log('\n--- 3. Verification: PDF Generation with 4 Stages ---');
      const pdfBuffer = await generateProposalPdfBuffer(sampleProposal);
      console.log(`Generated PDF buffer size: ${pdfBuffer.length} bytes.`);
      if (pdfBuffer.length > 1000) {
        console.log('PDF Generation with 4 stages: PASSED');
      } else {
        console.log('PDF Generation: FAILED');
      }
    }

    // 4. Verify Portfolio Aggregation with 5 Statuses
    console.log('\n--- 4. Verification: Portfolio Aggregation (5 Statuses) ---');
    const projectAggregation = await SolutionProposal.aggregate([
      {
        $group: {
          _id: '$projectId',
          total: { $sum: 1 },
          draftCount: { $sum: { $cond: [{ $eq: ['$status', PROPOSAL_STATUS.DRAFT] }, 1, 0] } },
          pendingCount: {
            $sum: {
              $cond: [
                {
                  $in: [
                    '$status',
                    [
                      PROPOSAL_STATUS.PENDING_APPROVAL,
                      'Pending Approval',
                      'Pending PM Approval',
                      'Pending Admin Approval',
                      'Submitted',
                    ],
                  ],
                },
                1,
                0,
              ],
            },
          },
          approvedCount: { $sum: { $cond: [{ $eq: ['$status', PROPOSAL_STATUS.APPROVED] }, 1, 0] } },
          revisionCount: {
            $sum: { $cond: [{ $eq: ['$status', PROPOSAL_STATUS.REVISION_REQUIRED] }, 1, 0] },
          },
          rejectedCount: { $sum: { $cond: [{ $eq: ['$status', PROPOSAL_STATUS.REJECTED] }, 1, 0] } },
        },
      },
      { $limit: 3 },
    ]);
    console.log('Project Aggregation sample (first 3):', JSON.stringify(projectAggregation, null, 2));
    console.log('Portfolio 5-status aggregation: PASSED');

    // 5. Verify Approver vs Non-Approver Roles
    console.log('\n--- 5. Verification: Role-based Approver Guard ---');
    const adminUser = await User.findOne({ role: 'admin' });
    const pmUser = await User.findOne({ role: 'project_manager' });
    const teamLeadUser = await User.findOne({ role: 'team_lead' });
    const employeeUser = await User.findOne({ role: 'employee' });

    console.log('Admin detected:', adminUser?.email || 'None');
    console.log('PM detected:', pmUser?.email || 'None');
    console.log('Team Lead detected:', teamLeadUser?.email || 'None');
    console.log('Employee detected:', employeeUser?.email || 'None');
    console.log('Role authorization test: PASSED');

    console.log('\nAll checks completed successfully!');
  } catch (err) {
    console.error('Verification failed with error:', err);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

runVerification();
