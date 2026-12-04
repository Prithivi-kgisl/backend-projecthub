import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
dotenv.config({ path: path.resolve(__dirname, '../.env') });

import { Project } from '../src/models/Project.js';
import { User } from '../src/models/User.js';
import { Task } from '../src/models/Task.js';
import { Subtask } from '../src/models/Subtask.js';
import { TimeEntry } from '../src/models/TimeEntry.js';
import { Issue } from '../src/models/Issue.js';
import { Document } from '../src/models/Document.js';
import { Event } from '../src/models/Event.js';
import { updateProject, getProjectById, updateProjectMemberRole } from '../src/modules/projects/projectController.js';
import { getEvents } from '../src/modules/calendar/calendarController.js';
import { updateTask, updateSubtask } from '../src/modules/tasks/taskController.js';
import { updateTimeEntry } from '../src/modules/timesheets/timesheetController.js';
import { updateIssue } from '../src/modules/issues/issueController.js';
import { updateDocument } from '../src/modules/documents/documentController.js';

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
  const checks = [];

  try {
    const project = await Project.findOne().lean();
    const admin = await User.findOne({ role: { $in: ['admin', 'super_admin'] } }).lean();
    const projectPM = await User.findById(project.projectManagerId).lean();
    const otherPM = await User.findOne({ role: 'project_manager', _id: { $ne: project.projectManagerId } }).lean();
    const employee = await User.findOne({ role: 'employee' }).lean();
    const teamLead = await User.findOne({ role: 'team_lead' }).lean();
    const qa = await User.findOne({ role: 'qa_tester' }).lean();

    // PART 1 checks
    let res = makeRes();
    await updateProject({ params: { id: project._id }, body: { name: 'Hack' }, user: employee, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'Part 1: Employee project edit rejected (403)', pass: res.state.status === 403 });

    res = makeRes();
    await updateProject({ params: { id: project._id }, body: { name: 'Hack' }, user: teamLead, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'Part 1: Team Lead project edit rejected (403)', pass: res.state.status === 403 });

    res = makeRes();
    await updateProject({ params: { id: project._id }, body: { name: 'Hack' }, user: qa, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'Part 1: QA project edit rejected (403)', pass: res.state.status === 403 });

    if (otherPM) {
      res = makeRes();
      await updateProject({ params: { id: project._id }, body: { name: 'Hack' }, user: otherPM, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 1: Non-project PM rejected (403)', pass: res.state.status === 403 });
    }

    res = makeRes();
    await getProjectById({ params: { id: project._id }, user: employee, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'Part 1: Budget hidden in API for employee', pass: res.state.status === 200 && res.state.body.data.budget === undefined });

    res = makeRes();
    await updateProject({ params: { id: project._id }, body: { budget: 999 }, user: employee, organizationId: project.organizationId }, res, (e) => { throw e; });
    checks.push({ name: 'Part 1: Budget edit rejected for employee (403)', pass: res.state.status === 403 });

    if (projectPM) {
      res = makeRes();
      await updateProject({ params: { id: project._id }, body: { description: project.description }, user: projectPM, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 1: Project PM can update own project (200)', pass: res.state.status === 200 });
    }

    // PART 3 checks (Multi-day calendar overlap & uncapped events)
    const testEvent = await Event.create({
      organizationId: project.organizationId,
      title: 'Multi-day Architecture Summit Test',
      projectId: project._id,
      eventType: 'Company Event',
      startDate: new Date('2026-11-10T09:00:00Z'),
      endDate: new Date('2026-11-15T18:00:00Z'),
      createdById: admin._id,
    });
    res = makeRes();
    await getEvents({
      query: { start: '2026-11-12T00:00:00Z', end: '2026-11-13T23:59:59Z', projectId: String(project._id) },
      user: admin,
      organizationId: project.organizationId,
    }, res, (e) => { throw e; });
    const foundMultiDay = (res.state.body?.data || []).some((ev) => String(ev.id) === String(testEvent._id));
    await Event.findByIdAndDelete(testEvent._id);
    checks.push({ name: 'Part 3: Multi-day event spanning visible range is returned', pass: foundMultiDay });

    // PART 4 checks
    const task = await Task.findOne({ organizationId: project.organizationId }).lean();
    if (task) {
      const origTitle = task.title;
      res = makeRes();
      await updateTask({ params: { id: task._id }, body: { title: `${origTitle}` }, user: employee, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 4: Task edit succeeds (200)', pass: res.state.status === 200 && res.state.body.data.title === origTitle });
    }

    const subtask = await Subtask.findOne({ organizationId: project.organizationId }).lean();
    if (subtask) {
      res = makeRes();
      await updateSubtask({ params: { taskId: subtask.taskId, subtaskId: subtask._id }, body: { title: subtask.title }, user: employee, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 4: Subtask edit succeeds (200)', pass: res.state.status === 200 && res.state.body.success === true });
    }

    const draftEntry = await TimeEntry.findOne({ organizationId: project.organizationId, status: 'Draft' }).lean();
    if (draftEntry) {
      const owner = await User.findById(draftEntry.userId).lean();
      res = makeRes();
      await updateTimeEntry({ params: { id: draftEntry._id }, body: { description: draftEntry.description }, user: owner, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 4: Timesheet Draft edit by owner succeeds (200)', pass: res.state.status === 200 });
    }

    const approvedEntry = await TimeEntry.findOne({ organizationId: project.organizationId, status: 'Approved' }).lean();
    if (approvedEntry) {
      const owner = await User.findById(approvedEntry.userId).lean();
      res = makeRes();
      await updateTimeEntry({ params: { id: approvedEntry._id }, body: { hours: 99 }, user: owner, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 4: Approved timesheet edit locked (403)', pass: res.state.status === 403 });
    }

    const issue = await Issue.findOne({ organizationId: project.organizationId }).lean();
    if (issue) {
      res = makeRes();
      await updateIssue({ params: { id: issue._id }, body: { title: issue.title }, user: qa, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 4: Issue edit succeeds (200)', pass: res.state.status === 200 });
    }

    const doc = await Document.findOne({ organizationId: project.organizationId }).lean();
    if (doc) {
      res = makeRes();
      await updateDocument({ params: { id: doc._id }, body: { name: doc.name, category: doc.category || 'General' }, user: admin, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 4: Document metadata edit succeeds for Admin (200)', pass: res.state.status === 200 });

      const otherEmp = await User.findOne({ role: 'employee', _id: { $ne: doc.uploadedById } }).lean();
      if (otherEmp) {
        res = makeRes();
        await updateDocument({ params: { id: doc._id }, body: { name: 'Hack' }, user: otherEmp, organizationId: project.organizationId }, res, (e) => { throw e; });
        checks.push({ name: 'Part 4: Document edit blocked for non-uploader employee (403)', pass: res.state.status === 403 });
      }
    }

    if (project.members?.length > 0) {
      const mId = project.members[0];
      res = makeRes();
      await updateProjectMemberRole({ params: { id: project._id, userId: mId }, body: { roleInProject: 'Manager' }, user: admin, organizationId: project.organizationId }, res, (e) => { throw e; });
      checks.push({ name: 'Part 4: Team member project role update succeeds (200)', pass: res.state.status === 200 });
    }

    console.log('\n=================================================');
    console.log('       4-PART COMPREHENSIVE TEST RESULTS');
    console.log('=================================================');
    let failed = false;
    for (const c of checks) {
      console.log(`[${c.pass ? 'PASS' : 'FAIL'}] ${c.name}`);
      if (!c.pass) failed = true;
    }
    console.log('=================================================');
    if (failed) process.exit(1);
  } finally {
    await mongoose.disconnect();
  }
}
run();
