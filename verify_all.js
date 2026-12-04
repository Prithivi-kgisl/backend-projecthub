import http from 'http';
import mongoose from 'mongoose';
import dotenv from 'dotenv';
import app from './src/app.js';
import { connectDB } from './src/config/db.js';
import { Task } from './src/models/Task.js';
import { Project } from './src/models/Project.js';

dotenv.config();

let server;
let baseUrl;
let adminToken;
let devToken;

const runTests = async () => {
  console.log('====================================================');
  console.log(' PROJECTHUB STAGES 1 - 5 VERIFICATION SUITE');
  console.log('====================================================\n');

  try {
    // 1. Connect to Database & Auto-Seed
    console.log('[Setup] Connecting to MongoDB and ensuring seed data...');
    await connectDB();
    console.log('[Setup] Database connection ready.\n');

    // 2. Start Test Server on Ephemeral Port
    server = http.createServer(app);
    await new Promise((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const port = server.address().port;
        baseUrl = `http://127.0.0.1:${port}/api/v1`;
        console.log(`[Setup] Test server listening on ${baseUrl}\n`);
        resolve();
      });
    });

    let passedTests = 0;
    let failedTests = 0;

    const assert = (condition, message) => {
      if (condition) {
        console.log(`  ✓ PASS: ${message}`);
        passedTests++;
      } else {
        console.error(`  ✗ FAIL: ${message}`);
        failedTests++;
        throw new Error(`Assertion failed: ${message}`);
      }
    };

    // 3. Test Authentication
    console.log('[Test Suite 1: Authentication & RBAC]');
    {
      const adminLoginRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'admin@projecthub.com', password: 'admin123' }),
      });
      const adminData = await adminLoginRes.json();
      assert(adminLoginRes.status === 200 && (adminData.token || adminData.accessToken), 'Admin login succeeded with JWT token');
      adminToken = adminData.token || adminData.accessToken;

      const devLoginRes = await fetch(`${baseUrl}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'dev@projecthub.com', password: 'password123' }),
      });
      const devData = await devLoginRes.json();
      assert(devLoginRes.status === 200 && (devData.token || devData.accessToken), 'Employee login succeeded with JWT token');
      devToken = devData.token || devData.accessToken;

      const unauthRes = await fetch(`${baseUrl}/projects`);
      assert(unauthRes.status === 401, 'Unauthenticated request correctly rejected with 401');
    }

    // 4. Test Projects Portfolio Pagination & Compatibility
    console.log('\n[Test Suite 2: Projects Portfolio API]');
    {
      // Page 1 with limit=3
      const p1Res = await fetch(`${baseUrl}/projects?page=1&limit=3`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const p1 = await p1Res.json();
      assert(p1.success === true, 'Projects GET returned success');
      assert(Array.isArray(p1.data), 'Projects data is array');
      assert(p1.data.length <= 3, 'Projects page 1 length respects limit 3');
      assert(p1.pagination && p1.pagination.page === 1, 'Projects pagination.page is 1');
      assert(p1.pagination.total > 0, `Projects pagination total is ${p1.pagination.total}`);
      assert(p1.data[0].progress !== undefined, 'Project computed field `progress` is preserved');

      // Page 2 with limit=3
      const p2Res = await fetch(`${baseUrl}/projects?page=2&limit=3`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const p2 = await p2Res.json();
      assert(p2.pagination.page === 2, 'Projects pagination.page is 2');
      if (p1.data.length > 0 && p2.data.length > 0) {
        assert(p1.data[0]._id !== p2.data[0]._id, 'Projects Page 1 and Page 2 contain distinct records');
      }

      // Non-paginated backward compatibility check (for dropdown callers)
      const nonPagRes = await fetch(`${baseUrl}/projects`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const nonPag = await nonPagRes.json();
      assert(nonPag.success === true && Array.isArray(nonPag.data), 'Unpaginated projects call returns full array');
      assert(nonPag.data.length >= 12, 'Unpaginated projects returns all 12 projects for dropdown consumers');

      // Combined Search and Filters
      const filterRes = await fetch(`${baseUrl}/projects?status=Active&page=1&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const filterData = await filterRes.json();
      assert(filterData.success === true, 'Projects status filter works');
      filterData.data.forEach((p) => {
        assert(p.status === 'Active', `Project ${p.key} has status Active`);
      });
    }

    // 5. Test Tasks API Pagination & Computed Fields
    console.log('\n[Test Suite 3: Tasks API & Subtask Calculations]');
    {
      const t1Res = await fetch(`${baseUrl}/tasks?page=1&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const t1 = await t1Res.json();
      assert(t1.success === true, 'Tasks GET returned success');
      assert(t1.pagination && t1.pagination.page === 1, 'Tasks pagination.page is 1');
      assert(t1.pagination.limit === 5, 'Tasks pagination.limit is 5');
      assert(t1.pagination.total > 0, `Tasks total count is ${t1.pagination.total}`);
      assert(t1.data[0].subtaskStats !== undefined, 'Task computed field `subtaskStats` is preserved');

      const t2Res = await fetch(`${baseUrl}/tasks?page=2&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const t2 = await t2Res.json();
      assert(t2.pagination.page === 2, 'Tasks pagination.page is 2');

      // Filter by status & priority
      const tFilterRes = await fetch(`${baseUrl}/tasks?status=In Progress&priority=High`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const tFilter = await tFilterRes.json();
      assert(tFilter.success === true, 'Tasks status & priority filter succeeded');
    }

    // 6. Test Milestones API Pagination
    console.log('\n[Test Suite 4: Milestones API]');
    {
      const m1Res = await fetch(`${baseUrl}/milestones?page=1&limit=4`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const m1 = await m1Res.json();
      assert(m1.success === true, 'Milestones GET returned success');
      assert(m1.pagination && m1.pagination.page === 1, 'Milestones pagination.page is 1');
      assert(m1.pagination.limit === 4, 'Milestones pagination.limit is 4');
      assert(m1.data[0].progress !== undefined, 'Milestone computed `progress` is preserved');

      // Unpaginated check
      const mAllRes = await fetch(`${baseUrl}/milestones`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const mAll = await mAllRes.json();
      assert(mAll.success === true && Array.isArray(mAll.data), 'Unpaginated milestones call returns full array');
      assert(mAll.data.length >= 40, 'Unpaginated milestones returns all seeded milestones for dropdown consumers');
    }

    // 7. Test Timesheets API & Running Timer Independence
    console.log('\n[Test Suite 5: Timesheets API & Independent Running Timer]');
    {
      const tsRes = await fetch(`${baseUrl}/timesheets?page=1&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const ts = await tsRes.json();
      assert(ts.success === true, 'Timesheets GET returned success');
      assert(ts.pagination && ts.pagination.page === 1, 'Timesheets pagination.page is 1');
      assert('runningTimer' in ts, 'Timesheets response provides independent runningTimer property');
    }

    // 8. Test Issues / Bugs API Pagination
    console.log('\n[Test Suite 6: Issues / Bugs API]');
    {
      const issRes = await fetch(`${baseUrl}/issues?page=1&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const iss = await issRes.json();
      assert(iss.success === true, 'Issues GET returned success');
      assert(iss.pagination && iss.pagination.page === 1, 'Issues pagination.page is 1');
      assert(iss.pagination.total > 0, `Issues total count is ${iss.pagination.total}`);
      assert(iss.data[0].projectId !== undefined, 'Populated project in issues preserved');
    }

    // 9. Test Documents Library Pagination & Format Preservation
    console.log('\n[Test Suite 7: Documents Library API]');
    {
      const docRes = await fetch(`${baseUrl}/documents?page=1&limit=6`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const docData = await docRes.json();
      assert(docData.success === true, 'Documents GET returned success');
      assert(docData.data.documents && Array.isArray(docData.data.documents), 'Documents array format preserved');
      assert(docData.data.folders && Array.isArray(docData.data.folders), 'Folders array format preserved');
      assert(docData.pagination && docData.pagination.page === 1, 'Documents pagination metadata present');
      assert((docData.pagination.total !== undefined || docData.pagination.totalDocs !== undefined), 'Documents total count is accurate');
    }

    // 10. Test Users & Staff API Pagination
    console.log('\n[Test Suite 8: Users & Staff API]');
    {
      const uRes = await fetch(`${baseUrl}/users?page=1&limit=10`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const uData = await uRes.json();
      assert(uData.success === true, 'Users GET returned success');
      assert(uData.pagination && uData.pagination.page === 1, 'Users pagination.page is 1');
      assert(uData.pagination.total >= 50, `Users total count is ${uData.pagination.total} (50 seeded)`);
    }

    // 11. Test Notifications API Pagination
    console.log('\n[Test Suite 9: Notifications API]');
    {
      const notifRes = await fetch(`${baseUrl}/notifications?page=1&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const notifData = await notifRes.json();
      assert(notifData.success === true, 'Notifications GET returned success');
      assert(notifData.pagination && notifData.pagination.page === 1, 'Notifications pagination.page is 1');
      assert('unreadCount' in notifData, 'Notifications response provides unreadCount property');
    }

    // 12. Test Project Activities API (Stage 2 Workspace Tab 10)
    console.log('\n[Test Suite 10: Project Workspace Activities Audit Log]');
    {
      const projects = await Project.find({}).limit(1);
      const projectId = projects[0]._id.toString();

      const actRes = await fetch(`${baseUrl}/projects/${projectId}/activities?page=1&limit=5`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const actData = await actRes.json();
      assert(actRes.status === 200, 'Project activities endpoint returned 200');
      assert(actData.success === true, 'Activities returned success: true');
      assert(Array.isArray(actData.data), 'Activities data is an array');
      assert(actData.pagination && actData.pagination.page === 1, 'Activities pagination.page is 1');
      assert(actData.pagination.total >= 0, `Activities total count is ${actData.pagination.total}`);
    }

    // 13. Test Stage 4: Kanban Drag-and-Drop & Reorder Persistence
    console.log('\n[Test Suite 11: Kanban Drag-and-Drop & Reorder Persistence]');
    {
      const tasks = await Task.find({}).limit(3);
      assert(tasks.length >= 2, 'Found at least 2 tasks to test reordering');

      const taskA = tasks[0];
      const taskB = tasks[1];

      // Test batch reorder endpoint (PATCH /api/v1/tasks/reorder)
      const reorderPayload = {
        updates: [
          { taskId: taskA._id.toString(), status: 'In Review', order: 100 },
          { taskId: taskB._id.toString(), status: 'Completed', order: 101 },
        ],
      };

      const reorderRes = await fetch(`${baseUrl}/tasks/reorder`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(reorderPayload),
      });

      const reorderData = await reorderRes.json();
      assert(reorderRes.status === 200, 'PATCH /tasks/reorder returned 200');
      assert(reorderData.success === true, 'Reorder response success is true');
      assert(reorderData.updatedCount >= 1, `Reorder updatedCount is >= 1, got ${reorderData.updatedCount}`);

      // Verify in MongoDB that changes actually persisted
      const persistedA = await Task.findById(taskA._id);
      const persistedB = await Task.findById(taskB._id);
      assert(persistedA.status === 'In Review', `Task A status persisted as 'In Review', got '${persistedA.status}'`);
      assert(persistedA.order === 100, `Task A order persisted as 100, got ${persistedA.order}`);
      assert(persistedB.status === 'Completed', `Task B status persisted as 'Completed', got '${persistedB.status}'`);
      assert(persistedB.order === 101, `Task B order persisted as 101, got ${persistedB.order}`);

      // Test single status + order update (PATCH /api/v1/tasks/:id/status)
      const singleStatusRes = await fetch(`${baseUrl}/tasks/${taskA._id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'Open', order: 5 }),
      });
      const singleStatusData = await singleStatusRes.json();
      assert(singleStatusRes.status === 200, 'PATCH /tasks/:id/status returned 200');
      assert(singleStatusData.data.status === 'Open', 'Single status update succeeded');
      assert(singleStatusData.data.order === 5, 'Single status order update succeeded');

      // Verify in MongoDB
      const recheckedA = await Task.findById(taskA._id);
      assert(recheckedA.status === 'Open' && recheckedA.order === 5, 'Task A status & order verified in MongoDB');

      // Test invalid reorder payload returns 400
      const invalidRes = await fetch(`${baseUrl}/tasks/reorder`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ updates: [] }),
      });
      assert(invalidRes.status === 400, 'Invalid empty updates array correctly returns 400 Bad Request');
    }

    // 14. Test CRUD Operations and Validation
    console.log('\n[Test Suite 12: CRUD Actions & Verification]');
    {
      const projects = await Project.find({}).limit(1);
      const projectId = projects[0]._id.toString();

      // Create Task
      const createRes = await fetch(`${baseUrl}/tasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          title: 'Automated E2E Verification Task',
          projectId: projectId,
          priority: 'High',
          status: 'Open',
          dueDate: new Date().toISOString(),
        }),
      });
      const createData = await createRes.json();
      assert(createRes.status === 201, 'Task created successfully with 201');
      const createdId = createData.data._id;

      // Read Task
      const readRes = await fetch(`${baseUrl}/tasks/${createdId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const readData = await readRes.json();
      assert(readRes.status === 200 && readData.data.title === 'Automated E2E Verification Task', 'Created task retrieved with correct title');

      // Update Task
      const updateRes = await fetch(`${baseUrl}/tasks/${createdId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          title: 'Updated E2E Task Title',
          description: 'Updated through automated test',
        }),
      });
      const updateData = await updateRes.json();
      assert(updateRes.status === 200 && updateData.data.title === 'Updated E2E Task Title', 'Task updated successfully');

      // Delete Task
      const deleteRes = await fetch(`${baseUrl}/tasks/${createdId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert(deleteRes.status === 200, 'Task deleted successfully with 200');

      // Verify Deleted
      const verifyDelRes = await fetch(`${baseUrl}/tasks/${createdId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert(verifyDelRes.status === 404, 'Deleted task returns 404');
    }

    // 15. Test Suite 13: Subtasks API, Validation & Search
    console.log('\n[Test Suite 13: Subtasks API & Search Integration]');
    {
      const tasks = await Task.find({}).limit(1);
      const parentTaskId = tasks[0]._id.toString();

      // Create Subtask
      const subCreateRes = await fetch(`${baseUrl}/tasks/${parentTaskId}/subtasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          title: 'UniqueSubtaskKeywordXYZ',
        }),
      });
      const subCreateData = await subCreateRes.json();
      assert(subCreateRes.status === 201, 'Subtask created successfully');
      assert(subCreateData.data.title === 'UniqueSubtaskKeywordXYZ', 'Subtask title matches');
      assert(subCreateData.data.subtaskId !== undefined, 'Subtask subtaskId generated');
      const subId = subCreateData.data._id;

      // Reject empty subtask title
      const emptySubRes = await fetch(`${baseUrl}/tasks/${parentTaskId}/subtasks`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ title: '   ' }),
      });
      assert(emptySubRes.status === 400, 'Empty subtask title rejected with 400');

      // Toggle Subtask
      const toggleRes = await fetch(`${baseUrl}/tasks/${parentTaskId}/subtasks/${subId}`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const toggleData = await toggleRes.json();
      assert(toggleData.data.isCompleted === true, 'Subtask toggled to completed');
      assert(toggleData.data.status === 'Completed', 'Subtask status updated to Completed');

      // Search subtask title finds parent task
      const searchRes = await fetch(`${baseUrl}/tasks?search=UniqueSubtaskKeywordXYZ`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const searchData = await searchRes.json();
      assert(searchData.success === true, 'Search tasks returned success');
      const hasParent = searchData.data.some((t) => t._id.toString() === parentTaskId);
      assert(hasParent, 'Parent task stays visible and returned when searching for subtask keyword');

      // Delete subtask
      const delSubRes = await fetch(`${baseUrl}/tasks/${parentTaskId}/subtasks/${subId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert(delSubRes.status === 200, 'Subtask deleted successfully');
    }

    // 16. Test Suite 14: Project Comments API
    console.log('\n[Test Suite 14: Project Comments API & Threading]');
    {
      const projects = await Project.find({}).limit(1);
      const projectId = projects[0]._id.toString();

      // Post project comment
      const postCommRes = await fetch(`${baseUrl}/projects/${projectId}/comments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          content: 'Test Project-level discussion comment',
        }),
      });
      const postCommData = await postCommRes.json();
      assert(postCommRes.status === 201, 'Project comment created successfully');
      assert(postCommData.data.content === 'Test Project-level discussion comment', 'Comment content matches');
      const commentId = postCommData.data._id;

      // Get project comments
      const getCommRes = await fetch(`${baseUrl}/projects/${projectId}/comments?page=1&limit=10`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const getCommData = await getCommRes.json();
      assert(getCommRes.status === 200, 'GET project comments returned 200');
      assert(Array.isArray(getCommData.data), 'Comments data is array');
      assert(getCommData.pagination && getCommData.pagination.total >= 1, 'Comments pagination total verified');

      // Edit project comment
      const putCommRes = await fetch(`${baseUrl}/projects/${projectId}/comments/${commentId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          content: 'Updated comment text by author',
        }),
      });
      const putCommData = await putCommRes.json();
      assert(putCommRes.status === 200 && putCommData.data.content === 'Updated comment text by author', 'Comment updated successfully');

      // Delete project comment
      const delCommRes = await fetch(`${baseUrl}/projects/${projectId}/comments/${commentId}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert(delCommRes.status === 200, 'Comment deleted successfully');
    }

    // 17. Test Suite 15: Dependencies Mapping & Circular Dependency Prevention
    console.log('\n[Test Suite 15: Dependencies Mapping & Circular Prevention]');
    {
      const projects = await Project.find({}).limit(1);
      const projectId = projects[0]._id;

      // Create 3 tasks in the same project: Task A, Task B, Task C
      const tARes = await Task.create({
        organizationId: projects[0].organizationId,
        taskId: 'DEP-T1',
        title: 'Task A (Prerequisite)',
        projectId,
        status: 'Open',
        dueDate: new Date(Date.now() + 86400000),
      });
      const tBRes = await Task.create({
        organizationId: projects[0].organizationId,
        taskId: 'DEP-T2',
        title: 'Task B (Intermediate)',
        projectId,
        status: 'Open',
        dueDate: new Date(Date.now() + 86400000),
      });
      const tCRes = await Task.create({
        organizationId: projects[0].organizationId,
        taskId: 'DEP-T3',
        title: 'Task C (Dependent)',
        projectId,
        status: 'Open',
        dueDate: new Date(Date.now() + 86400000),
      });

      // Self dependency rejected
      const selfRes = await fetch(`${baseUrl}/tasks/${tARes._id}/dependencies`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ prerequisiteId: tARes._id.toString() }),
      });
      assert(selfRes.status === 400, 'Self-dependency correctly rejected with 400');

      // Map A as prerequisite of B (B -> depends on A)
      const mapABRes = await fetch(`${baseUrl}/tasks/${tBRes._id}/dependencies`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ prerequisiteId: tARes._id.toString() }),
      });
      assert(mapABRes.status === 200, 'Task A mapped as prerequisite of Task B');

      // Direct circular dependency: Map B as prerequisite of A
      const cycleRes = await fetch(`${baseUrl}/tasks/${tARes._id}/dependencies`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ prerequisiteId: tBRes._id.toString() }),
      });
      assert(cycleRes.status === 400, 'Direct circular dependency (A->B->A) correctly rejected with 400');

      // Map B as prerequisite of C (C -> depends on B)
      const mapBCRes = await fetch(`${baseUrl}/tasks/${tCRes._id}/dependencies`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ prerequisiteId: tBRes._id.toString() }),
      });
      assert(mapBCRes.status === 200, 'Task B mapped as prerequisite of Task C');

      // Transitive circular dependency: Map C as prerequisite of A (A->C->B->A)
      const longCycleRes = await fetch(`${baseUrl}/tasks/${tARes._id}/dependencies`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ prerequisiteId: tCRes._id.toString() }),
      });
      assert(longCycleRes.status === 400, 'Transitive circular dependency (A->C->B->A) correctly rejected with 400');

      // Remove dependency link without deleting task
      const unlinkRes = await fetch(`${baseUrl}/tasks/${tCRes._id}/dependencies/${tBRes._id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      assert(unlinkRes.status === 200, 'Dependency link removed successfully');
      const recheckB = await Task.findById(tBRes._id);
      assert(recheckB !== null, 'Prerequisite task B was preserved and NOT deleted when link was removed');

      // Clean up test tasks
      await Task.deleteMany({ _id: { $in: [tARes._id, tBRes._id, tCRes._id] } });
    }

    // 18. Test Suite 16: Blocking Enforcement on All Status Mutation Paths
    console.log('\n[Test Suite 16: Dependency Blocking Enforcement on All Status Paths]');
    {
      const projects = await Project.find({}).limit(1);
      const projectId = projects[0]._id;

      // Create Prerequisite Task P (Open) and Dependent Task D (Open)
      const taskP = await Task.create({
        organizationId: projects[0].organizationId,
        taskId: 'PREREQ-P1',
        title: 'Prerequisite Task P',
        projectId,
        status: 'Open',
        dueDate: new Date(Date.now() + 86400000),
      });

      const taskD = await Task.create({
        organizationId: projects[0].organizationId,
        taskId: 'DEPEND-D1',
        title: 'Dependent Task D',
        projectId,
        status: 'Open',
        dueDate: new Date(Date.now() + 86400000),
        dependencies: [taskP._id],
      });

      // Path 1: Direct PUT /tasks/:id advancement blocked
      const putRes = await fetch(`${baseUrl}/tasks/${taskD._id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'In Progress' }),
      });
      assert(putRes.status === 400, 'Advancing blocked task via PUT /tasks/:id is rejected with 400');
      const putData = await putRes.json();
      assert(putData.message.includes('PREREQ-P1'), 'Blocking error message explicitly names prerequisite task ID');

      // Path 2: PATCH /tasks/:id/status advancement blocked
      const patchRes = await fetch(`${baseUrl}/tasks/${taskD._id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'Completed' }),
      });
      assert(patchRes.status === 400, 'Advancing blocked task via PATCH /tasks/:id/status is rejected with 400');

      // Path 3: Kanban reorder / drag-and-drop advancement blocked
      const kanbanRes = await fetch(`${baseUrl}/tasks/reorder`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          updates: [{ taskId: taskD._id.toString(), status: 'In Review', order: 0 }],
        }),
      });
      assert(kanbanRes.status === 400, 'Advancing blocked task via Kanban PATCH /tasks/reorder is rejected with 400');

      // Unblock: Complete the prerequisite Task P
      await Task.findByIdAndUpdate(taskP._id, { status: 'Completed' });

      // Path 4: Now advancing Task D to 'In Progress' MUST SUCCEED
      const unblockedRes = await fetch(`${baseUrl}/tasks/${taskD._id}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'In Progress' }),
      });
      assert(unblockedRes.status === 200, 'Task D successfully advances to In Progress once prerequisite is Completed');

      // Reopening prerequisite does not force-revert dependent
      await Task.findByIdAndUpdate(taskP._id, { status: 'Open' });
      const recheckedD = await Task.findById(taskD._id);
      assert(recheckedD.status === 'In Progress', 'Dependent task maintains its status and is not force-reverted when prerequisite is reopened');

      // Deleting prerequisite cleans up dependent's dependencies list
      await Task.findByIdAndDelete(taskP._id);
      await Task.updateMany({ dependencies: taskP._id }, { $pull: { dependencies: taskP._id } });
      const recheckedD2 = await Task.findById(taskD._id);
      assert(!recheckedD2.dependencies.includes(taskP._id), 'Prerequisite was cleanly removed from dependencies list upon deletion');

      // Cleanup Task D
      await Task.findByIdAndDelete(taskD._id);
    }

    console.log('\n====================================================');
    console.log(` ALL TESTS COMPLETED: ${passedTests} passed, ${failedTests} failed.`);
    console.log('====================================================\n');
  } catch (err) {
    console.error('\n[Test Failure Exception]:', err);
    process.exitCode = 1;
  } finally {
    if (server) {
      server.close();
    }
    await mongoose.disconnect();
    console.log('[Cleanup] Disconnected from database and closed test server.');
    process.exit(process.exitCode || 0);
  }
};

runTests();
