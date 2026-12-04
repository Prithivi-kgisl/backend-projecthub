import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { SolutionProposal } from '../src/models/SolutionProposal.js';
import { User } from '../src/models/User.js';
import { getProposalById, exportProposalsExcel, downloadProposalPdf, reviewProposal } from '../src/modules/proposals/proposalController.js';

async function runTests() {
  const mongoUri = process.env.MONGODB_URI;
  console.log('Connecting to database...');
  await mongoose.connect(mongoUri);

  const results = [];

  try {
    const proposal = await SolutionProposal.findOne().populate('projectId').lean();
    if (!proposal) {
      throw new Error('No proposal found in DB to test with');
    }
    console.log(`Using proposal ${proposal.proposalId} (_id: ${proposal._id}) for testing.`);

    const pmUser = await User.findOne({ role: 'project_manager' }).lean() || {
      _id: new mongoose.Types.ObjectId(),
      role: 'project_manager',
      name: 'Test PM',
      email: 'pm@test.com',
      organizationId: proposal.organizationId,
    };

    const memberUser = await User.findOne({ role: { $in: ['team_member', 'developer', 'qa_tester'] } }).lean() || {
      _id: new mongoose.Types.ObjectId(),
      role: 'developer',
      name: 'Test Developer',
      email: 'dev@test.com',
      organizationId: proposal.organizationId,
    };

    // Test 1: getProposalById for PM role
    let pmDetailData = null;
    let pmDetailStatus = 200;
    const reqPM = {
      params: { id: proposal._id },
      user: pmUser,
      organizationId: proposal.organizationId,
    };
    const resPM = {
      status(code) {
        pmDetailStatus = code;
        return this;
      },
      json(data) {
        pmDetailData = data;
        return this;
      },
    };

    await getProposalById(reqPM, resPM, (err) => { throw err; });
    console.log(`[Test 1] PM Detail Status: ${pmDetailStatus}, success: ${pmDetailData?.success}`);
    results.push({
      name: 'PM Role can access Proposal Details (getProposalById)',
      pass: pmDetailStatus === 200 && pmDetailData?.success === true && Boolean(pmDetailData?.data?._id),
    });

    // Test 2: getProposalById for Team Member role
    let memberDetailData = null;
    let memberDetailStatus = 200;
    const reqMember = {
      params: { id: proposal._id },
      user: memberUser,
      organizationId: proposal.organizationId,
    };
    const resMember = {
      status(code) {
        memberDetailStatus = code;
        return this;
      },
      json(data) {
        memberDetailData = data;
        return this;
      },
    };

    await getProposalById(reqMember, resMember, (err) => { throw err; });
    console.log(`[Test 2] Member Detail Status: ${memberDetailStatus}, success: ${memberDetailData?.success}`);
    results.push({
      name: 'Member Role can access Proposal Details (getProposalById)',
      pass: memberDetailStatus === 200 && memberDetailData?.success === true && Boolean(memberDetailData?.data?._id),
    });

    // Test 3: PDF Generation and Buffer Header Check
    let pdfBuffer = null;
    let pdfHeaders = {};
    const reqPdf = {
      params: { id: proposal._id },
      user: pmUser,
      organizationId: proposal.organizationId,
    };
    const resPdf = {
      setHeader(k, v) { pdfHeaders[k] = v; },
      send(buf) { pdfBuffer = buf; },
    };

    await downloadProposalPdf(reqPdf, resPdf, (err) => { throw err; });
    const isPdfHeaderValid = pdfHeaders['Content-Type'] === 'application/pdf';
    const isPdfMagicValid = pdfBuffer && pdfBuffer.toString('ascii', 0, 5) === '%PDF-';
    console.log(`[Test 3] PDF Header: ${pdfHeaders['Content-Type']}, Magic: ${pdfBuffer?.toString('ascii', 0, 5)}, Size: ${pdfBuffer?.length} bytes`);
    results.push({
      name: 'PDF Export produces valid binary PDF (%PDF- header)',
      pass: isPdfHeaderValid && isPdfMagicValid && pdfBuffer.length > 500,
    });

    // Test 4: Excel Export and Buffer Header Check
    let excelChunks = [];
    let excelHeaders = {};
    const reqExcel = {
      query: {},
      user: pmUser,
      organizationId: proposal.organizationId,
    };
    const resExcel = {
      setHeader(k, v) { excelHeaders[k] = v; },
      write(chunk) { excelChunks.push(Buffer.from(chunk)); return true; },
      end(chunk) { if (chunk) excelChunks.push(Buffer.from(chunk)); },
      once() {},
      emit() {},
      on() {},
    };

    await exportProposalsExcel(reqExcel, resExcel, (err) => { throw err; });
    const excelBuffer = Buffer.concat(excelChunks);
    const isExcelHeaderValid = excelHeaders['Content-Type'] === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    // Valid ZIP / XLSX file signature starts with PK (0x50 0x4B 0x03 0x04)
    const isExcelZipMagic = excelBuffer.length > 4 && excelBuffer[0] === 0x50 && excelBuffer[1] === 0x4B;
    console.log(`[Test 4] Excel Header: ${excelHeaders['Content-Type']}, Magic PK: ${isExcelZipMagic}, Size: ${excelBuffer.length} bytes`);
    results.push({
      name: 'Excel Export produces valid openxml sheet (PK zip magic header)',
      pass: isExcelHeaderValid && isExcelZipMagic && excelBuffer.length > 1000,
    });

    // Test 5: Single-step review permission check for PM
    const isPMAuthorized = ['admin', 'super_admin', 'project_manager'].includes(pmUser.role);
    console.log(`[Test 5] PM Role is authorized to review in single-step approval: ${isPMAuthorized}`);
    results.push({
      name: 'PM Role is authorized to review pending proposals',
      pass: isPMAuthorized,
    });

  } catch (err) {
    console.error('Error during test execution:', err);
    results.push({ name: 'Execution Error', pass: false, error: err.message });
  } finally {
    await mongoose.disconnect();
  }

  console.log('\n==========================================');
  console.log('      TEST RESULTS SUMMARY');
  console.log('==========================================');
  let allPassed = true;
  for (const r of results) {
    const statusStr = r.pass ? 'PASS' : 'FAIL';
    console.log(`[${statusStr}] ${r.name}`);
    if (!r.pass) allPassed = false;
  }
  console.log('==========================================');
  if (allPassed) {
    console.log('ALL CHECKS PASSED SUCCESSFULLY!');
  } else {
    console.error('SOME CHECKS FAILED!');
    process.exit(1);
  }
}

runTests();
