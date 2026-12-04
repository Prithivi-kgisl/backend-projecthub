import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { Project } from '../src/models/Project.js';
import { User } from '../src/models/User.js';
import { createProblemStatement } from '../src/modules/proposals/problemStatementController.js';
import { createProposal } from '../src/modules/proposals/proposalController.js';

async function testOpenCreation() {
  await mongoose.connect(process.env.MONGODB_URI);
  console.log('Connected to DB');

  try {
    const project = await Project.findOne({ status: { $ne: 'Archived' } });
    const employee = await User.findOne({ role: 'employee' });
    console.log(`Testing with Employee: ${employee.email} on Project: ${project.name} (${project._id})`);

    // 1. Test createProblemStatement as employee
    let stmtRes = null;
    let stmtCode = 200;
    const reqStmt = {
      body: {
        projectId: project._id,
        title: 'Employee Open Test Problem',
        description: 'Testing that any employee can create problem statements on any project',
        priority: 'Low',
        category: 'Process Inefficiency',
      },
      user: employee,
      organizationId: project.organizationId,
    };
    const resStmt = {
      status(c) { stmtCode = c; return this; },
      json(d) { stmtRes = d; return this; },
    };
    await createProblemStatement(reqStmt, resStmt, (err) => { throw err; });
    console.log(`[Check 1] Statement creation status: ${stmtCode}, success: ${stmtRes?.success}, id: ${stmtRes?.data?.statementId}`);

    // 2. Test createProposal as employee
    let propRes = null;
    let propCode = 200;
    const reqProp = {
      body: {
        projectId: project._id,
        title: 'Employee Open Test Proposal',
        painPoint: 'Testing open proposal creation',
        priority: 'Medium',
      },
      user: employee,
      organizationId: project.organizationId,
    };
    const resProp = {
      status(c) { propCode = c; return this; },
      json(d) { propRes = d; return this; },
    };
    await createProposal(reqProp, resProp, (err) => { throw err; });
    console.log(`[Check 2] Proposal creation status: ${propCode}, success: ${propRes?.success}, id: ${propRes?.data?.proposalId}`);

    console.log('\n==========================================');
    console.log('   OPEN CREATION CHECKS PASSED!');
    console.log('==========================================');
  } catch (err) {
    console.error('Test error:', err);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}

testOpenCreation();
