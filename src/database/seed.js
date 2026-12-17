import mongoose from 'mongoose';
import path from 'path';
import bcrypt from 'bcryptjs';
import dotenv from 'dotenv';
import { connectDB, disconnectDB } from '../config/db.js';
import { Organization } from '../models/Organization.js';
import { User } from '../models/User.js';
import { Department } from '../models/Department.js';
import { Team } from '../models/Team.js';
import { Project } from '../models/Project.js';
import { ProjectMember } from '../models/ProjectMember.js';
import { Milestone } from '../models/Milestone.js';
import { TaskList } from '../models/TaskList.js';
import { Task } from '../models/Task.js';
import { Subtask } from '../models/Subtask.js';
import { TaskComment } from '../models/TaskComment.js';
import { TimeEntry } from '../models/TimeEntry.js';
import { Timesheet } from '../models/Timesheet.js';
import { Issue } from '../models/Issue.js';
import { Document } from '../models/Document.js';
import { Folder } from '../models/Folder.js';
import { Event } from '../models/Event.js';
import { Notification } from '../models/Notification.js';
import { Activity } from '../models/Activity.js';
import {
  ROLES,
  PROJECT_STATUS,
  PROJECT_PRIORITY,
  TASK_STATUS,
  TASK_PRIORITY,
  BUG_STATUS,
  BUG_SEVERITY,
  TIMESHEET_STATUS,
} from '../config/constants.js';

dotenv.config();

export const seedDatabase = async (options = {}) => {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('[seed:demo] Refusing to run demo seed when NODE_ENV=production.');
  }
  const { disconnectOnFinish = true } = options;
  console.log('[Seed] Starting database seed process...');
  if (mongoose.connection.readyState !== 1) {
    await connectDB();
  }

  // Clean collections
  console.log('[Seed] Cleaning old records...');
  await Promise.all([
    Organization.deleteMany({}),
    User.deleteMany({}),
    Department.deleteMany({}),
    Team.deleteMany({}),
    Project.deleteMany({}),
    ProjectMember.deleteMany({}),
    Milestone.deleteMany({}),
    TaskList.deleteMany({}),
    Task.deleteMany({}),
    Subtask.deleteMany({}),
    TaskComment.deleteMany({}),
    TimeEntry.deleteMany({}),
    Timesheet.deleteMany({}),
    Issue.deleteMany({}),
    Document.deleteMany({}),
    Folder.deleteMany({}),
    Event.deleteMany({}),
    Notification.deleteMany({}),
    Activity.deleteMany({}),
  ]);

  // 1. Organization
  console.log('[Seed] Creating Organization...');
  const org = await Organization.create({
    name: 'TechCorp Global Solutions',
    domain: 'techcorp.com',
    settings: {
      workDays: ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'],
      workHoursPerDay: 8,
      fiscalYearStart: 'April',
      timeZone: 'Asia/Kolkata',
    },
  });

  // 2. Departments (7 departments)
  console.log('[Seed] Creating 7 Departments...');
  const departmentData = [
    { name: 'Engineering', code: 'ENG', description: 'Core software development & architecture' },
    { name: 'Product Management', code: 'PROD', description: 'Product strategy, roadmaps & specifications' },
    { name: 'Quality Assurance', code: 'QA', description: 'Testing, verification & release quality' },
    { name: 'UI/UX Design', code: 'DES', description: 'Interface design, UX research & design systems' },
    { name: 'DevOps & Cloud', code: 'OPS', description: 'Cloud infrastructure, CI/CD pipelines & reliability' },
    { name: 'Marketing & Sales', code: 'MKT', description: 'Product marketing, client outreach & growth' },
    { name: 'Human Resources', code: 'HR', description: 'People operations, recruiting & culture' },
  ];

  const createdDepartments = await Department.insertMany(
    departmentData.map((d) => ({ ...d, organizationId: org._id }))
  );
  const deptMap = {};
  createdDepartments.forEach((d) => {
    deptMap[d.code] = d._id;
  });

  // 3. 50 Employees distributed across 7 departments
  console.log('[Seed] Creating 50 Employees...');
  const hashedPassword = await bcrypt.hash('password123', 10);
  const adminHashedPassword = await bcrypt.hash('admin123', 10);

  const employeeNames = [
    ['Rajesh Sharma', 'Engineering', 'VP of Engineering', ROLES.SUPER_ADMIN, 'admin@projecthub.com'],
    ['Priya Nair', 'Product Management', 'Lead Product Manager', ROLES.PROJECT_MANAGER, 'pm@projecthub.com'],
    ['Arun Verma', 'Engineering', 'Senior Tech Lead', ROLES.TEAM_LEAD, 'lead@projecthub.com'],
    ['Ananya Iyer', 'Engineering', 'Full Stack Developer', ROLES.EMPLOYEE, 'dev@projecthub.com'],
    ['Vikram Patel', 'Quality Assurance', 'Lead QA Automation Engineer', ROLES.QA_TESTER, 'qa@projecthub.com'],
    ['Sarah Jenkins', 'Product Management', 'Enterprise Client Partner', ROLES.CLIENT, 'client@projecthub.com'],
    // 44 more realistic employees across departments
    ['Amitabh Sen', 'Engineering', 'Principal Architect', ROLES.ADMIN],
    ['Kavita Krishnan', 'Engineering', 'Senior Backend Engineer', ROLES.EMPLOYEE],
    ['Deepak Reddy', 'Engineering', 'Frontend Engineer', ROLES.EMPLOYEE],
    ['Sneha Joshi', 'Engineering', 'Mobile App Developer', ROLES.EMPLOYEE],
    ['Rohan Kulkarni', 'Engineering', 'Full Stack Developer', ROLES.EMPLOYEE],
    ['Meera Chawla', 'Engineering', 'Backend Engineer', ROLES.EMPLOYEE],
    ['Siddharth Rao', 'Engineering', 'DevOps Specialist', ROLES.EMPLOYEE],
    ['Nisha Agarwal', 'Engineering', 'Software Engineer', ROLES.EMPLOYEE],
    ['Gaurav Mishra', 'Engineering', 'Junior Developer', ROLES.EMPLOYEE],
    ['Harish Pillai', 'Engineering', 'Software Engineer', ROLES.EMPLOYEE],
    ['Pooja Hegde', 'Engineering', 'Frontend Developer', ROLES.EMPLOYEE],
    ['Naveen Kumar', 'Engineering', 'Backend Developer', ROLES.EMPLOYEE],
    ['Divya Menon', 'Product Management', 'Product Owner', ROLES.PROJECT_MANAGER],
    ['Karthik Sundaram', 'Product Management', 'Associate Product Manager', ROLES.EMPLOYEE],
    ['Tanvi Shah', 'Product Management', 'Business Analyst', ROLES.EMPLOYEE],
    ['Farhan Akhtar', 'Quality Assurance', 'Senior QA Engineer', ROLES.QA_TESTER],
    ['Swati Saxena', 'Quality Assurance', 'Performance QA Analyst', ROLES.QA_TESTER],
    ['Nitin Bhatia', 'Quality Assurance', 'Automation QA Engineer', ROLES.QA_TESTER],
    ['Archana Deshmukh', 'Quality Assurance', 'Security & QA Tester', ROLES.QA_TESTER],
    ['Alok Nath', 'Quality Assurance', 'Manual QA Tester', ROLES.QA_TESTER],
    ['Maya Kapoor', 'UI/UX Design', 'Lead Product Designer', ROLES.TEAM_LEAD],
    ['Rahul Roy', 'UI/UX Design', 'Senior UI Designer', ROLES.EMPLOYEE],
    ['Ishita Bose', 'UI/UX Design', 'UX Researcher', ROLES.EMPLOYEE],
    ['Aditya Das', 'UI/UX Design', 'Design Systems Engineer', ROLES.EMPLOYEE],
    ['Samir Guha', 'DevOps & Cloud', 'Cloud Infrastructure Lead', ROLES.TEAM_LEAD],
    ['Prashant Soni', 'DevOps & Cloud', 'Site Reliability Engineer', ROLES.EMPLOYEE],
    ['Tanya Bansal', 'DevOps & Cloud', 'Kubernetes Platform Engineer', ROLES.EMPLOYEE],
    ['Vikas Chauhan', 'DevOps & Cloud', 'DevSecOps Specialist', ROLES.EMPLOYEE],
    ['Sunita Rao', 'Marketing & Sales', 'Head of Digital Marketing', ROLES.TEAM_LEAD],
    ['Manish Tiwari', 'Marketing & Sales', 'Account Executive', ROLES.EMPLOYEE],
    ['Ritu Sinha', 'Marketing & Sales', 'Content Strategist', ROLES.EMPLOYEE],
    ['Kunal Varma', 'Marketing & Sales', 'Growth Specialist', ROLES.EMPLOYEE],
    ['Preeti Jain', 'Marketing & Sales', 'Customer Success Manager', ROLES.EMPLOYEE],
    ['Sanjay Dutt', 'Human Resources', 'HR Director', ROLES.ADMIN],
    ['Pallavi Joshi', 'Human Resources', 'Technical Recruiter', ROLES.EMPLOYEE],
    ['Ajay Bhatt', 'Human Resources', 'HR Operations Specialist', ROLES.EMPLOYEE],
    ['Neha Rawat', 'Human Resources', 'People & Culture Manager', ROLES.EMPLOYEE],
    ['Gautam Gambhir', 'Engineering', 'Senior Full Stack Engineer', ROLES.EMPLOYEE],
    ['Bhavna Roy', 'Engineering', 'Database Administrator', ROLES.EMPLOYEE],
    ['Kishore Kumar', 'Engineering', 'Systems Architect', ROLES.TEAM_LEAD],
    ['Lata Mangesh', 'UI/UX Design', 'Visual Designer', ROLES.EMPLOYEE],
    ['Manoj Bajpayee', 'Engineering', 'Staff Engineer', ROLES.TEAM_LEAD],
    ['Shreya Ghoshal', 'Product Management', 'Senior Product Designer', ROLES.EMPLOYEE],
    ['Arijit Singh', 'Engineering', 'Frontend Engineer', ROLES.EMPLOYEE],
    ['Sonu Nigam', 'DevOps & Cloud', 'Cloud Architect', ROLES.TEAM_LEAD],
  ];

  const deptCodeMap = {
    'Engineering': 'ENG',
    'Product Management': 'PROD',
    'Quality Assurance': 'QA',
    'UI/UX Design': 'DES',
    'DevOps & Cloud': 'OPS',
    'Marketing & Sales': 'MKT',
    'Human Resources': 'HR',
  };

  const usersToInsert = employeeNames.map((emp, i) => {
    const [name, deptName, designation, role, customEmail] = emp;
    const email = customEmail || `${name.toLowerCase().replace(/\s+/g, '.')}@projecthub.com`;
    const pwd = email === 'admin@projecthub.com' ? adminHashedPassword : hashedPassword;
    const empId = `EMP-${String(i + 101).padStart(3, '0')}`;

    return {
      organizationId: org._id,
      employeeId: empId,
      name,
      email,
      password: pwd,
      phone: `+91 98${String(10000000 + i * 183921).slice(0, 8)}`,
      designation,
      departmentId: deptMap[deptCodeMap[deptName]],
      role: role || ROLES.EMPLOYEE,
      accountStatus: 'active',
      joiningDate: new Date(Date.now() - (365 - i * 6) * 24 * 60 * 60 * 1000),
    };
  });

  const createdUsers = await User.insertMany(usersToInsert);
  console.log(`[Seed] Successfully inserted ${createdUsers.length} users.`);

  const adminUser = createdUsers.find((u) => u.email === 'admin@projecthub.com');
  const pmUser = createdUsers.find((u) => u.email === 'pm@projecthub.com');
  const leadUser = createdUsers.find((u) => u.email === 'lead@projecthub.com');
  const devUser = createdUsers.find((u) => u.email === 'dev@projecthub.com');
  const qaUser = createdUsers.find((u) => u.email === 'qa@projecthub.com');

  // 4. 10 Teams
  console.log('[Seed] Creating 10 Teams...');
  const teamDefs = [
    { name: 'Core Web Platform', code: 'ENG', lead: leadUser._id },
    { name: 'Mobile App Squad', code: 'ENG', lead: adminUser._id },
    { name: 'API & Microservices', code: 'ENG', lead: leadUser._id },
    { name: 'Enterprise Strategy', code: 'PROD', lead: pmUser._id },
    { name: 'Growth Product Team', code: 'PROD', lead: pmUser._id },
    { name: 'Automation Testing', code: 'QA', lead: qaUser._id },
    { name: 'Security & Compliance QA', code: 'QA', lead: qaUser._id },
    { name: 'Design Systems Team', code: 'DES', lead: createdUsers[26]._id },
    { name: 'Cloud Infrastructure', code: 'OPS', lead: createdUsers[30]._id },
    { name: 'Global Brand Marketing', code: 'MKT', lead: createdUsers[34]._id },
  ];

  const createdTeams = await Team.insertMany(
    teamDefs.map((t) => ({
      organizationId: org._id,
      name: t.name,
      departmentId: deptMap[t.code],
      teamLeadId: t.lead,
      members: createdUsers.slice(0, 15).map((u) => u._id),
      description: `Dedicated cross-functional team for ${t.name}`,
    }))
  );

  // 5. 12 Projects
  console.log('[Seed] Creating 12 Projects...');
  const projectDefs = [
    { name: 'Customer Experience Portal v2', key: 'CXP', pm: pmUser._id, client: 'Acme Corp', status: PROJECT_STATUS.ACTIVE, priority: PROJECT_PRIORITY.HIGH, budget: 140000, hours: 1200 },
    { name: 'Supply Chain Tracker Mobile', key: 'SCT', pm: pmUser._id, client: 'Nexus Logistics', status: PROJECT_STATUS.ACTIVE, priority: PROJECT_PRIORITY.CRITICAL, budget: 185000, hours: 1600 },
    { name: 'Fintech Payment Gateway 3.0', key: 'FPG', pm: adminUser._id, client: 'PayGlobal Financial', status: PROJECT_STATUS.ACTIVE, priority: PROJECT_PRIORITY.CRITICAL, budget: 220000, hours: 1800 },
    { name: 'Enterprise Analytics Dashboard', key: 'EAD', pm: pmUser._id, client: 'Omni Retail Group', status: PROJECT_STATUS.ACTIVE, priority: PROJECT_PRIORITY.MEDIUM, budget: 95000, hours: 850 },
    { name: 'HealthCare Patient Management', key: 'HPM', pm: adminUser._id, client: 'BioCare Hospitals', status: PROJECT_STATUS.ACTIVE, priority: PROJECT_PRIORITY.HIGH, budget: 250000, hours: 2100 },
    { name: 'Automated Billing & Invoicing Engine', key: 'ABI', pm: pmUser._id, client: 'SaaS Matrix', status: PROJECT_STATUS.PLANNING, priority: PROJECT_PRIORITY.HIGH, budget: 110000, hours: 900 },
    { name: 'Internal HR Self-Service Hub', key: 'HRH', pm: adminUser._id, client: 'TechCorp Internal', status: PROJECT_STATUS.PLANNING, priority: PROJECT_PRIORITY.LOW, budget: 45000, hours: 400 },
    { name: 'IoT Fleet Telematics Integration', key: 'IOT', pm: pmUser._id, client: 'TransFleet', status: PROJECT_STATUS.ON_HOLD, priority: PROJECT_PRIORITY.MEDIUM, budget: 130000, hours: 1100 },
    { name: 'AI Smart Document Classifier', key: 'SDC', pm: adminUser._id, client: 'LegalTech Partners', status: PROJECT_STATUS.COMPLETED, priority: PROJECT_PRIORITY.HIGH, budget: 175000, hours: 1400 },
    { name: 'Legacy ERP Cloud Migration', key: 'ERP', pm: pmUser._id, client: 'Starlight Manufacturing', status: PROJECT_STATUS.COMPLETED, priority: PROJECT_PRIORITY.CRITICAL, budget: 320000, hours: 2600 },
    { name: 'Corporate Single Sign-On Portal', key: 'SSO', pm: adminUser._id, client: 'TechCorp Internal', status: PROJECT_STATUS.COMPLETED, priority: PROJECT_PRIORITY.MEDIUM, budget: 60000, hours: 500 },
    { name: 'Multi-Tenant Microservices Gateway', key: 'MMG', pm: pmUser._id, client: 'CloudTech Systems', status: PROJECT_STATUS.ACTIVE, priority: PROJECT_PRIORITY.HIGH, budget: 210000, hours: 1750 },
  ];

  const now = new Date();
  const createdProjects = [];

  for (let i = 0; i < projectDefs.length; i++) {
    const p = projectDefs[i];
    const project = await Project.create({
      organizationId: org._id,
      name: p.name,
      key: p.key,
      description: `Enterprise-grade initiative for ${p.name}. Delivering scalable architecture, resilient backend APIs, and modern intuitive frontend experiences.`,
      projectManagerId: p.pm,
      clientName: p.client,
      startDate: new Date(now.getTime() - (60 - i * 4) * 24 * 60 * 60 * 1000),
      endDate: new Date(now.getTime() + (90 - i * 5) * 24 * 60 * 60 * 1000),
      priority: p.priority,
      status: p.status,
      budget: p.budget,
      plannedHours: p.hours,
      visibility: 'public',
      members: [adminUser._id, pmUser._id, leadUser._id, devUser._id, qaUser._id, createdUsers[6]._id, createdUsers[7]._id],
    });
    createdProjects.push(project);

    // Create Project Member entries
    const memberRoles = [
      { id: adminUser._id, role: 'Manager' },
      { id: pmUser._id, role: 'Manager' },
      { id: leadUser._id, role: 'Lead' },
      { id: devUser._id, role: 'Member' },
      { id: qaUser._id, role: 'Member' },
    ];
    await ProjectMember.insertMany(
      memberRoles.map((m) => ({
        organizationId: org._id,
        projectId: project._id,
        userId: m.id,
        roleInProject: m.role,
      }))
    );
  }

  // 6. 48 Milestones (4 per project)
  console.log('[Seed] Creating 48 Milestones...');
  const milestoneList = [];
  for (const proj of createdProjects) {
    const mTitles = [
      ['Architecture & Inception', -30, -10, 'Completed'],
      ['Core Alpha Prototype', -10, 15, 'In Progress'],
      ['Security Hardening & QA Audit', 15, 45, 'Upcoming'],
      ['Production Deployment & Handover', 45, 75, 'Upcoming'],
    ];

    for (let m = 0; m < mTitles.length; m++) {
      const [mName, startOff, dueOff, mStatus] = mTitles[m];
      const milestone = await Milestone.create({
        organizationId: org._id,
        projectId: proj._id,
        name: `${mName} - ${proj.key}`,
        description: `Deliverables and quality gates for ${mName}`,
        startDate: new Date(now.getTime() + startOff * 24 * 60 * 60 * 1000),
        dueDate: new Date(now.getTime() + dueOff * 24 * 60 * 60 * 1000),
        ownerId: proj.projectManagerId,
        status: mStatus,
      });
      milestoneList.push(milestone);

      // Task List for milestone
      await TaskList.create({
        organizationId: org._id,
        projectId: proj._id,
        milestoneId: milestone._id,
        name: `${mName} Task Group`,
        description: `Tasks scheduled for milestone ${mName}`,
        order: m,
      });
    }
  }

  // 7. 300 Tasks (distributed with varied statuses, priorities, overdue dates)
  console.log('[Seed] Creating 300 Tasks...');
  const taskStatuses = [
    TASK_STATUS.OPEN,
    TASK_STATUS.IN_PROGRESS,
    TASK_STATUS.IN_PROGRESS,
    TASK_STATUS.IN_REVIEW,
    TASK_STATUS.COMPLETED,
    TASK_STATUS.COMPLETED,
    TASK_STATUS.ON_HOLD,
  ];
  const taskPriorities = [
    TASK_PRIORITY.LOW,
    TASK_PRIORITY.MEDIUM,
    TASK_PRIORITY.HIGH,
    TASK_PRIORITY.CRITICAL,
  ];

  const taskTitles = [
    'Design database schema and normalization diagrams',
    'Build JWT authentication and refresh token rotation middleware',
    'Set up automated test coverage pipeline in GitHub Actions',
    'Create responsive enterprise navigation layout',
    'Integrate TanStack Table with server-side pagination and filters',
    'Build Socket.IO real-time event dispatcher',
    'Develop Kanban drag-and-drop board with state persistence',
    'Configure Cloudinary secure file upload microservice',
    'Implement audit logging middleware for high-risk actions',
    'Optimize MongoDB indexing on compound search keys',
    'Construct reusable time tracking widget with live timer',
    'Design PDF export report generator with Recharts',
    'Refactor role-based authorization guards on protected routes',
    'Build milestone progress calculation pipeline',
    'Develop bug tracking severity matrix and status transitions',
    'Integrate email notifications for deadline reminders',
    'Create responsive mobile drawer for task detail views',
    'Implement bulk status updates across selected tasks',
    'Configure SSL and rate limiting on API endpoints',
    'Conduct load testing with simulated concurrent requests',
  ];

  const tasksToInsert = [];
  let taskIdCounter = 101;

  for (let i = 0; i < 300; i++) {
    const proj = createdProjects[i % createdProjects.length];
    const assignee = createdUsers[i % 25]; // distribute among first 25 employees
    const status = taskStatuses[i % taskStatuses.length];
    const priority = taskPriorities[i % taskPriorities.length];
    const titleTemplate = taskTitles[i % taskTitles.length];
    const milestone = milestoneList.find((m) => m.projectId.equals(proj._id));

    // Calculate dates: 30 overdue tasks, some future, some current
    let dueOffset = (i % 20) - 5; // negative values create overdue tasks
    if (i < 30 && status !== TASK_STATUS.COMPLETED) {
      dueOffset = -1 * ((i % 15) + 2); // Guaranteed overdue
    }

    const dueDate = new Date(now.getTime() + dueOffset * 24 * 60 * 60 * 1000);
    const startDate = new Date(dueDate.getTime() - 10 * 24 * 60 * 60 * 1000);
    const progress = status === TASK_STATUS.COMPLETED ? 100 : status === TASK_STATUS.IN_PROGRESS ? (i * 17) % 80 + 10 : 0;

    tasksToInsert.push({
      organizationId: org._id,
      taskId: `${proj.key}-T${taskIdCounter++}`,
      title: `${titleTemplate} (${proj.key} #${i + 1})`,
      description: `Detailed technical execution requirements for ${titleTemplate}. Must adhere to enterprise performance standards and design guidelines.`,
      projectId: proj._id,
      milestoneId: milestone?._id,
      assigneeId: assignee._id,
      collaborators: [leadUser._id, pmUser._id],
      priority,
      status,
      startDate,
      dueDate,
      estimatedHours: (i % 12) + 4,
      progress,
      order: i,
    });
  }

  const createdTasks = await Task.insertMany(tasksToInsert);
  console.log(`[Seed] Successfully inserted ${createdTasks.length} tasks.`);

  // 8. 100 Subtasks
  console.log('[Seed] Creating 100 Subtasks...');
  const subtasksToInsert = [];
  for (let i = 0; i < 100; i++) {
    const parentTask = createdTasks[i * 2];
    subtasksToInsert.push({
      organizationId: org._id,
      taskId: parentTask._id,
      title: `Subtask checkpoint ${i + 1}: Unit verification & documentation`,
      isCompleted: i % 2 === 0,
      assigneeId: parentTask.assigneeId,
      dueDate: parentTask.dueDate,
    });
  }
  await Subtask.insertMany(subtasksToInsert);

  // 9. 40 Bugs / Issues
  console.log('[Seed] Creating 40 Issues / Bugs...');
  const bugSeverities = Object.values(BUG_SEVERITY);
  const bugStatuses = Object.values(BUG_STATUS);
  const bugTitles = [
    'Memory leak during frequent WebSocket reconnections',
    'Session cookie fails to persist on Safari iOS',
    'Kanban card drag position misaligned on high-DPI displays',
    'Task export to CSV omits collaborator column',
    'Time entry timer counter jumps by 2 seconds in background tab',
    'Milestone deadline calculation fails when start date equals due date',
    'Profile avatar upload rejects image with uppercase extension',
    'Search filter dropdown closes unexpectedly on multiselect click',
    'Report chart axis labels overlap on tablet screen width',
    'Missing validation error message when submitting empty comment',
  ];

  const bugsToInsert = [];
  for (let i = 0; i < 40; i++) {
    const proj = createdProjects[i % createdProjects.length];
    const reporter = qaUser._id;
    const dev = createdUsers[(i + 3) % 20]._id;
    const severity = bugSeverities[i % bugSeverities.length];
    const bStatus = bugStatuses[i % bugStatuses.length];

    bugsToInsert.push({
      organizationId: org._id,
      issueId: `BUG-${String(i + 101).padStart(3, '0')}`,
      title: `${bugTitles[i % bugTitles.length]} in ${proj.key}`,
      description: `Identified an edge case flaw: ${bugTitles[i % bugTitles.length]}. Steps to reproduce and trace logs attached.`,
      projectId: proj._id,
      relatedTaskId: createdTasks[i]._id,
      reportedById: reporter,
      assignedDeveloperId: dev,
      priority: severity === 'Blocker' || severity === 'Critical' ? 'Critical' : 'Medium',
      severity,
      status: bStatus,
      reproductionSteps: '1. Navigate to target screen.\n2. Trigger action with test parameters.\n3. Observe abnormal state.',
    });
  }
  await Issue.insertMany(bugsToInsert);

  // 10. 100 Timesheets & 300 Time Entries
  console.log('[Seed] Creating Timesheets and 300 Time Entries...');
  const timeEntriesToInsert = [];
  for (let i = 0; i < 300; i++) {
    const proj = createdProjects[i % createdProjects.length];
    const emp = createdUsers[i % 25];
    const task = createdTasks[i];
    const entryDate = new Date(now.getTime() - (i % 30) * 24 * 60 * 60 * 1000);
    const hours = (i % 6) + 2.5;

    timeEntriesToInsert.push({
      organizationId: org._id,
      userId: emp._id,
      projectId: proj._id,
      taskId: task._id,
      date: entryDate,
      hours,
      description: `Worked on ${task.title}. Code implementation, debugging and integration testing.`,
      isBillable: i % 4 !== 0,
      status: i % 3 === 0 ? TIMESHEET_STATUS.APPROVED : i % 3 === 1 ? TIMESHEET_STATUS.SUBMITTED : TIMESHEET_STATUS.DRAFT,
      approvedById: i % 3 === 0 ? leadUser._id : undefined,
    });
  }
  await TimeEntry.insertMany(timeEntriesToInsert);

  // Timesheets summary records
  const timesheetsToInsert = [];
  for (let i = 0; i < 100; i++) {
    const emp = createdUsers[i % 25];
    const startDate = new Date(now.getTime() - (i % 12) * 7 * 24 * 60 * 60 * 1000);
    const endDate = new Date(startDate.getTime() + 6 * 24 * 60 * 60 * 1000);

    timesheetsToInsert.push({
      organizationId: org._id,
      userId: emp._id,
      startDate,
      endDate,
      totalHours: 40,
      status: i % 3 === 0 ? TIMESHEET_STATUS.APPROVED : i % 3 === 1 ? TIMESHEET_STATUS.SUBMITTED : TIMESHEET_STATUS.DRAFT,
      approvedById: i % 3 === 0 ? leadUser._id : undefined,
      remarks: 'Weekly standard logged hours',
    });
  }
  await Timesheet.insertMany(timesheetsToInsert);

  // 11. 100 Documents metadata records
  console.log('[Seed] Creating 100 Document records...');
  const docNames = [
    'System Architecture Specification v2.pdf',
    'Security & Pen-testing Audit Report.pdf',
    'Database Entity Relationship Diagram.png',
    'API Swagger Documentation.json',
    'UI Design Tokens & Color Matrix.fig',
    'Client Acceptance Signoff Document.docx',
    'Sprint 14 Retrospective Notes.md',
    'Performance Benchmarks and Profiling.xlsx',
  ];

  const docsToInsert = [];
  for (let i = 0; i < 100; i++) {
    const proj = createdProjects[i % createdProjects.length];
    const uploader = createdUsers[i % 15];
    const docName = docNames[i % docNames.length];

    docsToInsert.push({
      organizationId: org._id,
      projectId: proj._id,
      name: `${proj.key} - ${docName}`,
      originalName: docName,
      fileUrl: `https://res.cloudinary.com/demo/image/upload/sample.jpg`,
      fileType: docName.endsWith('.pdf') ? 'application/pdf' : docName.endsWith('.png') ? 'image/png' : 'application/octet-stream',
      fileSize: 1024 * (150 + (i * 37)),
      uploadedById: uploader._id,
      description: `Project asset: ${docName}`,
    });
  }
  await Document.insertMany(docsToInsert);

  // 12. 200 Notifications
  console.log('[Seed] Creating 200 Notifications...');
  const notifTypes = [
    { type: 'task_assigned', title: 'New Task Assignment', msg: 'You have been assigned to task' },
    { type: 'task_updated', title: 'Task Status Updated', msg: 'Status was updated on task' },
    { type: 'bug_assigned', title: 'Bug Assigned to You', msg: 'A critical defect was assigned to your queue' },
    { type: 'timesheet_approved', title: 'Timesheet Approved', msg: 'Your weekly timesheet submission was approved' },
    { type: 'milestone_due', title: 'Milestone Deadline Alert', msg: 'Approaching milestone deadline in 3 days' },
  ];

  const notifsToInsert = [];
  for (let i = 0; i < 200; i++) {
    const recipient = createdUsers[i % 25];
    const nMeta = notifTypes[i % notifTypes.length];
    const proj = createdProjects[i % createdProjects.length];

    notifsToInsert.push({
      organizationId: org._id,
      recipientId: recipient._id,
      senderId: adminUser._id,
      title: nMeta.title,
      message: `${nMeta.msg} in project ${proj.name}.`,
      type: nMeta.type,
      link: '/tasks',
      isRead: i % 3 === 0,
      createdAt: new Date(now.getTime() - (i * 3) * 60 * 60 * 1000),
    });
  }
  await Notification.insertMany(notifsToInsert);

  // 12b. 100 Project Activities
  console.log('[Seed] Creating 100 Activity records...');
  const activityActions = [
    { action: 'created_task', entityType: 'Task', details: 'Created a new core task' },
    { action: 'updated_status', entityType: 'Task', details: 'Advanced task status to In Progress' },
    { action: 'logged_time', entityType: 'Timesheet', details: 'Logged 4.5 development hours' },
    { action: 'reported_bug', entityType: 'Issue', details: 'Reported defect ticket' },
    { action: 'added_member', entityType: 'Project', details: 'Joined project team roster' },
    { action: 'uploaded_document', entityType: 'Document', details: 'Uploaded architectural documentation' },
  ];

  const activitiesToInsert = [];
  for (let i = 0; i < 100; i++) {
    const proj = createdProjects[i % createdProjects.length];
    const user = createdUsers[i % 20];
    const act = activityActions[i % activityActions.length];

    activitiesToInsert.push({
      organizationId: org._id,
      projectId: proj._id,
      userId: user._id,
      action: act.action,
      entityType: act.entityType,
      details: `${act.details} in project ${proj.name}`,
      createdAt: new Date(now.getTime() - (i * 2) * 60 * 60 * 1000),
    });
  }
  await Activity.insertMany(activitiesToInsert);

  // 13. Events for Calendar
  console.log('[Seed] Creating Calendar Events...');
  const eventDefs = [
    { title: 'Sprint Planning & Backlog Grooming', type: 'Meeting', offDays: 1, durationHours: 2 },
    { title: 'Architecture Review with Tech Lead', type: 'Meeting', offDays: 3, durationHours: 1.5 },
    { title: 'Project Steering Committee Demo', type: 'Meeting', offDays: 5, durationHours: 1 },
    { title: 'Monthly All-Hands & Progress Townhall', type: 'Company Event', offDays: 7, durationHours: 2 },
    { title: 'Security Incident Response Drill', type: 'Other', offDays: -2, durationHours: 3 },
  ];
  const eventsToInsert = eventDefs.map((ed) => ({
    organizationId: org._id,
    title: ed.title,
    description: `Scheduled team event: ${ed.title}`,
    projectId: createdProjects[0]._id,
    eventType: ed.type,
    startDate: new Date(now.getTime() + ed.offDays * 24 * 60 * 60 * 1000),
    endDate: new Date(now.getTime() + (ed.offDays * 24 + ed.durationHours) * 60 * 60 * 1000),
    createdById: adminUser._id,
    attendees: [adminUser._id, pmUser._id, leadUser._id, devUser._id],
  }));
  await Event.insertMany(eventsToInsert);

  console.log('----------------------------------------------------');
  console.log('[Seed] Database seeding completed successfully!');
  console.log('Demo Credentials for Instant Testing:');
  console.log('1. Admin:           admin@projecthub.com / admin123');
  console.log('2. Project Manager: pm@projecthub.com    / password123');
  console.log('3. Tech Lead:       lead@projecthub.com  / password123');
  console.log('4. Developer:       dev@projecthub.com   / password123');
  console.log('5. QA Tester:       qa@projecthub.com    / password123');
  console.log('6. Client:          client@projecthub.com / password123');
  console.log('----------------------------------------------------');

  if (disconnectOnFinish) {
    await disconnectDB();
    process.exit(0);
  }
};

// If run directly via node src/database/seed.js
if (process.argv[1] && import.meta.url === `file:///${path.resolve(process.argv[1]).replace(/\\/g, '/')}`) {
  if (process.env.NODE_ENV === 'production') {
    console.error('[seed:demo] Refusing to run demo seed in production (NODE_ENV=production).');
    process.exit(1);
  }
  if (!process.argv.includes('--confirm')) {
    console.error('[seed:demo] Refusing to wipe and seed demo data without --confirm.');
    console.error('[seed:demo] Usage: npm run seed:demo -- --confirm');
    process.exit(1);
  }

  seedDatabase().catch((err) => {
    console.error('[Seed] Error during database seeding:', err.message);
    disconnectDB().catch(() => {}).finally(() => process.exit(1));
  });
}
