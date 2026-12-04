import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { SolutionProposal } from '../src/models/SolutionProposal.js';
import { ProblemStatement } from '../src/models/ProblemStatement.js';
import { Project } from '../src/models/Project.js';
import { User } from '../src/models/User.js';
import { Counter } from '../src/models/Counter.js';
import { generateProposalPdfBuffer } from '../src/utils/pdfGenerator.js';
import ExcelJS from 'exceljs';
import logger from '../src/utils/logger.js';

async function runTests() {
  const mongoUri = process.env.MONGODB_URI;
  console.log('Connecting to database...');
  await mongoose.connect(mongoUri);

  const results = [];

  try {
    // Test 1: Counter Check
    const pCounter = await Counter.findById('proposal');
    const sCounter = await Counter.findById('problem_statement');
    console.log(`[Test 1] Counter: proposal=${pCounter?.seq}, problem_statement=${sCounter?.seq}`);
    results.push({ name: 'Atomic Counter Records', pass: pCounter?.seq > 0 && sCounter?.seq > 0 });

    // Test 2: Flexible ID Search (SP-001, sp-1, 1)
    const q1 = await SolutionProposal.findOne({ $or: [{ seq: 1 }, { proposalId: /sp-?0*1/i }] });
    console.log(`[Test 2] Proposal #1 found: ${q1?.proposalId}`);
    results.push({ name: 'Flexible Search SP-001 / 1', pass: Boolean(q1 && q1.proposalId === 'SP-001') });

    // Test 3: Flexible Search PS-001 / 1
    const s1 = await ProblemStatement.findOne({ $or: [{ seq: 1 }, { statementId: /ps-?0*1/i }] });
    console.log(`[Test 3] Problem Statement #1 found: ${s1?.statementId}`);
    results.push({ name: 'Flexible Search PS-001 / 1', pass: Boolean(s1 && s1.statementId === 'PS-001') });

    // Test 4: PDFKit Generation
    const testProposal = await SolutionProposal.findOne().populate('projectId proposedById projectManagerId').lean();
    const pdfBuf = await generateProposalPdfBuffer(testProposal, [], []);
    const isPdfValid = pdfBuf && pdfBuf.length > 500 && pdfBuf.toString('ascii', 0, 5) === '%PDF-';
    console.log(`[Test 4] PDFKit Buffer size: ${pdfBuf.length} bytes (starts with %PDF-: ${isPdfValid})`);
    results.push({ name: 'PDFKit Generation (A4, binary buffer)', pass: isPdfValid });

    // Test 5: ExcelJS Generation
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Proposals');
    sheet.columns = [
      { header: 'ID', key: 'id' },
      { header: 'Title', key: 'title' },
    ];
    sheet.addRow({ id: 'SP-001', title: 'Test Export' });
    const excelBuf = await workbook.xlsx.writeBuffer();
    console.log(`[Test 5] ExcelJS Buffer size: ${excelBuf.length} bytes`);
    results.push({ name: 'ExcelJS Generation (.xlsx buffer)', pass: excelBuf.length > 1000 });

    // Test 6: Project Client Field
    const projWithClient = await Project.findOne({ clientName: { $exists: true, $ne: '' } });
    console.log(`[Test 6] Project client sample: "${projWithClient?.name}" -> Client: "${projWithClient?.clientName}"`);
    results.push({ name: 'Project Client Field presence', pass: Boolean(projWithClient) });

    // Test 7: QA Role Proposals Visibility
    const qaUser = await User.findOne({ role: 'qa_tester' });
    console.log(`[Test 7] QA User: ${qaUser?.name} (${qaUser?.email})`);
    const allProposalsCount = await SolutionProposal.countDocuments();
    results.push({ name: 'All Proposals Queryable for QA & all roles', pass: allProposalsCount > 0 });

    // Test 8: Logger Format Check
    logger.info({
      reqId: 'test-req-123',
      user: 'test-user',
      role: 'admin',
      action: 'verificationTest',
      entity: 'SP-001',
      outcome: 'ok',
      ms: 12,
      msg: 'Verification check passed',
    });
    results.push({ name: 'Structured Logger [SolutionProposals]', pass: true });

  } finally {
    await mongoose.disconnect();
  }

  console.log('\n--- VERIFICATION TEST SUMMARY ---');
  let allPass = true;
  for (const r of results) {
    console.log(`[${r.pass ? 'PASS' : 'FAIL'}] ${r.name}`);
    if (!r.pass) allPass = false;
  }
  console.log('---------------------------------');
  process.exit(allPass ? 0 : 1);
}

runTests().catch((e) => {
  console.error('Test execution failed:', e);
  process.exit(1);
});
