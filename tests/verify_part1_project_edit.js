import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { Project } from '../src/models/Project.js';
import { User } from '../src/models/User.js';
import { updateProject, getProjectById } from '../src/modules/projects/projectController.js';

function makeRes() {
  const state = { status: 200, body: null };
  return {
    state,
    status(c) { state.status = c; return this; },
    json(d) { state.body = d; return this; },
  };
}

async function run() {
  await mongoose.connect(process.env.MONGODB_URI);
  const project = await Project.findOne().lean();
  const admin = await User.findOne({ role: { $in: ['admin', 'super_admin'] } }).lean();
  const projectPM = await User.findById(project.projectManagerId).lean();
  const otherPM = await User.findOne({ role: 'project_manager', _id: { $ne: project.projectManagerId } }).lean();
  const employee = await User.findOne({ role: 'employee' }).lean();
  const qa = await User.findOne({ role: 'qa_tester' }).lean();

  const origClient = project.clientName;
  const origBudget = project.budget;

  const checks = [];
  try {
    // 1. Employee tries updateProject -> 403
    let res = makeRes();
    await updateProject({ params: { id: project._id }, body: { name: 'Hack' }, user: employee, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'Employee updateProject rejected 403', pass: res.status === 403 || res.state.status === 403 });

    // 2. QA tries updateProject -> 403
    res = makeRes();
    await updateProject({ params: { id: project._id }, body: { name: 'Hack' }, user: qa, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'QA updateProject rejected 403', pass: res.state.status === 403 });

    // 3. Other PM tries updateProject -> 403 (if otherPM exists)
    if (otherPM) {
      res = makeRes();
      await updateProject({ params: { id: project._id }, body: { name: 'Hack' }, user: otherPM, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Non-project PM updateProject rejected 403', pass: res.state.status === 403 });
    }

    // 4. Employee getProjectById hides budget
    res = makeRes();
    await getProjectById({ params: { id: project._id }, user: employee, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'Employee getProjectById omits budget', pass: res.state.status === 200 && res.state.body.data.budget === undefined });

    // 5. Invalid date range (end < start) -> 400
    res = makeRes();
    await updateProject({ params: { id: project._id }, body: { startDate: '2026-12-10', endDate: '2026-12-01' }, user: admin, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'End date before start date rejected 400', pass: res.state.status === 400 });

    // 6. Admin edits clientName and restores original
    res = makeRes();
    await updateProject({ params: { id: project._id }, body: { clientName: 'Verified Client Update' }, user: admin, organizationId: project.organizationId }, res, (e) => { throw e; });
    const updatedOk = res.state.status === 200 && res.state.body.data.clientName === 'Verified Client Update';
    await updateProject({ params: { id: project._id }, body: { clientName: origClient || '' }, user: admin, organizationId: project.organizationId }, makeRes(), (e) => { throw e; });
    checks.push({ name: 'Admin updates clientName and restores cleanly', pass: updatedOk });

    // 7. Project's own PM edits budget/description cleanly
    if (projectPM) {
      res = makeRes();
      await updateProject({ params: { id: project._id }, body: { budget: origBudget }, user: projectPM, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Project PM can update own project', pass: res.state.status === 200 && res.state.body.success === true });
    }

    let failed = false;
    for (const c of checks) {
      console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.name}`);
      if (!c.pass) failed = true;
    }
    if (failed) process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}
run();
