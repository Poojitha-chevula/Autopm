import type { AppState } from '../types'
import { hashLocalPassword } from './localPassword'

const DEMO_PASSWORD = 'Demo@123'

export const DEMO_ACCOUNTS = [
  { email: 'admin@autopm.edu', role: 'System Administrator' },
  { email: 'principal@autopm.edu', role: 'Principal' },
  { email: 'hod.cse@autopm.edu', role: 'HOD' },
  { email: 'major@autopm.edu', role: 'Major Project Coordinator' },
  { email: 'mini@autopm.edu', role: 'Mini Project Coordinator' },
  { email: 'faculty@autopm.edu', role: 'Faculty Guide' },
  { email: 'lead@autopm.edu', role: 'Team Lead' },
  { email: 'student@autopm.edu', role: 'Student' },
] as const

export function createSeed(): AppState {
  const inst = { id: 'inst_1', name: 'Nexus Institute of Technology', code: 'NIT-HYD', city: 'Hyderabad' }
  const cse = { id: 'dept_cse', name: 'Computer Science and Engineering', code: 'CSE', hodUserId: 'user_hod' }
  const ece = { id: 'dept_ece', name: 'Electronics and Communication', code: 'ECE', hodUserId: 'user_hod' }
  const mech = { id: 'dept_mech', name: 'Mechanical Engineering', code: 'MECH', hodUserId: 'user_hod' }

  const cyclePrev = {
    id: 'cycle_2324',
    name: '2023-24',
    startDate: '2023-08-01',
    endDate: '2024-05-31',
    active: false,
  }
  const cycleNow = {
    id: 'cycle_2425',
    name: '2024-25',
    startDate: '2024-08-01',
    endDate: '2025-05-31',
    active: true,
  }

  const users = [
    u('user_admin', 'Ravi Menon', 'admin@autopm.edu', 'admin'),
    u('user_principal', 'Dr. Lakshmi Narayan', 'principal@autopm.edu', 'principal'),
    u('user_hod', 'Dr. Anita Deshmukh', 'hod.cse@autopm.edu', 'hod', cse.id),
    u('user_major', 'Prof. Arvind Kulkarni', 'major@autopm.edu', 'major_coordinator', cse.id),
    u('user_mini', 'Prof. Snehal Patil', 'mini@autopm.edu', 'mini_coordinator', cse.id),
    u('user_faculty', 'Dr. Kavitha Rao', 'faculty@autopm.edu', 'faculty', cse.id),
    u('user_faculty2', 'Dr. Suresh Bhat', 'suresh.bhat@autopm.edu', 'faculty', cse.id),
    u('user_lead', 'Aarav Sharma', 'lead@autopm.edu', 'team_lead', cse.id),
    u('user_student', 'Ananya Reddy', 'student@autopm.edu', 'student', cse.id),
  ]

  const students = [
    s('stu_aarav', 'user_lead', 'CSE001', 'Aarav Sharma', 'lead@autopm.edu', 8.7, 0, 'A'),
    s('stu_ananya', 'user_student', 'CSE002', 'Ananya Reddy', 'student@autopm.edu', 9.1, 0, 'A'),
    s('stu_rahul', undefined, 'CSE003', 'Rahul Kumar', 'rahul@example.com', 7.8, 1, 'A'),
    s('stu_diya', undefined, 'CSE004', 'Diya Patel', 'diya@example.com', 8.4, 0, 'A'),
    s('stu_vikram', undefined, 'CSE005', 'Vikram Singh', 'vikram@example.com', 6.9, 2, 'B'),
    s('stu_meera', undefined, 'CSE006', 'Meera Iyer', 'meera@example.com', 9.4, 0, 'B'),
    s('stu_ece1', undefined, 'ECE001', 'Kiran Reddy', 'kiran@example.com', 8.2, 0, 'A', ece.id),
  ]

  const faculty = [
    {
      id: 'fac_1',
      userId: 'user_faculty',
      employeeId: 'FAC201',
      designation: 'Associate Professor',
      departmentId: cse.id,
      maxTeams: 4,
    },
    {
      id: 'fac_2',
      userId: 'user_faculty2',
      employeeId: 'FAC214',
      designation: 'Assistant Professor',
      departmentId: cse.id,
      maxTeams: 3,
    },
    // PRD: guides "may include the HOD, project coordinators, or other faculty" — these
    // roles need a faculty row too, or assign_team_faculty()/its local-demo equivalent has
    // nothing to attach them to. Mirrors the auto-provisioning set_profile_role() now does
    // server-side (see supabase/schema.sql) for the local-demo seed data.
    {
      id: 'fac_hod',
      userId: 'user_hod',
      employeeId: 'AUTO-HOD01',
      designation: 'Head of Department',
      departmentId: cse.id,
      maxTeams: 4,
    },
    {
      id: 'fac_major',
      userId: 'user_major',
      employeeId: 'AUTO-MAJ01',
      designation: 'Major Project Coordinator',
      departmentId: cse.id,
      maxTeams: 4,
    },
    {
      id: 'fac_mini',
      userId: 'user_mini',
      employeeId: 'AUTO-MIN01',
      designation: 'Mini Project Coordinator',
      departmentId: cse.id,
      maxTeams: 4,
    },
  ]

  const teams = [
    {
      id: 'team_alpha',
      name: 'Team Alpha',
      departmentId: cse.id,
      cycleId: cycleNow.id,
      projectType: 'major' as const,
      status: 'locked' as const,
      facultyId: 'fac_1',
      leadStudentId: 'stu_aarav',
      createdAt: '2024-08-20',
    },
    {
      id: 'team_beta',
      name: 'Team Beta',
      departmentId: cse.id,
      cycleId: cycleNow.id,
      projectType: 'major' as const,
      status: 'published' as const,
      facultyId: 'fac_2',
      leadStudentId: 'stu_meera',
      createdAt: '2024-08-21',
    },
    {
      id: 'team_hist',
      name: 'Team Orion (2023-24)',
      departmentId: cse.id,
      cycleId: cyclePrev.id,
      projectType: 'major' as const,
      status: 'locked' as const,
      facultyId: 'fac_1',
      createdAt: '2023-09-01',
    },
  ]

  const members = [
    m('team_alpha', 'stu_aarav', true),
    m('team_alpha', 'stu_ananya', false),
    m('team_alpha', 'stu_rahul', false),
    m('team_alpha', 'stu_diya', false),
    m('team_beta', 'stu_meera', true),
    m('team_beta', 'stu_vikram', false),
  ]

  const projects = [
    {
      id: 'proj_1',
      title: 'Explainable Risk Engine for Academic Projects',
      domain: 'AI / Software Engineering',
      objectives: 'Detect at-risk student projects early and recommend interventions.',
      scope: 'Dashboard, risk scoring, weekly reports, and faculty review workflow.',
      type: 'major' as const,
      cycleId: cycleNow.id,
      departmentId: cse.id,
      teamId: 'team_alpha',
      facultyId: 'fac_1',
      status: 'active' as const,
      ideaApprovalStatus: 'approved' as const,
      progress: 62,
      startDate: '2024-09-01',
      endDate: '2025-04-15',
    },
    {
      id: 'proj_2',
      title: 'Campus Resource Allocation Portal',
      domain: 'Web Systems',
      objectives: 'Balance lab and faculty allocation across departments.',
      scope: 'Scheduling, workload views, and exportable reports.',
      type: 'major' as const,
      cycleId: cycleNow.id,
      departmentId: cse.id,
      teamId: 'team_beta',
      facultyId: 'fac_2',
      status: 'review' as const,
      ideaApprovalStatus: 'approved' as const,
      progress: 41,
      startDate: '2024-09-01',
      endDate: '2025-04-15',
    },
    {
      id: 'proj_hist',
      title: 'Smart Attendance using Edge Vision',
      domain: 'Computer Vision',
      objectives: 'Prototype attendance with on-device inference.',
      scope: 'Historical cycle record preserved for research metrics.',
      type: 'major' as const,
      cycleId: cyclePrev.id,
      departmentId: cse.id,
      teamId: 'team_hist',
      facultyId: 'fac_1',
      status: 'completed' as const,
      ideaApprovalStatus: 'approved' as const,
      progress: 100,
      startDate: '2023-09-10',
      endDate: '2024-04-20',
    },
  ]

  const milestones = [
    { id: 'ms_1', projectId: 'proj_1', title: 'SRS freeze', dueDate: '2024-10-15', status: 'completed' as const },
    { id: 'ms_2', projectId: 'proj_1', title: 'Prototype demo', dueDate: '2025-01-20', status: 'completed' as const },
    { id: 'ms_3', projectId: 'proj_1', title: 'Final report', dueDate: '2025-04-01', status: 'upcoming' as const },
    { id: 'ms_4', projectId: 'proj_2', title: 'Mid review', dueDate: '2025-02-10', status: 'missed' as const },
  ]

  const tasks = [
    t('task_1', 'proj_1', 'Build CSV validator', 'stu_ananya', 'high', '2026-09-18', 'done', 100),
    t('task_2', 'proj_1', 'Team balancing algorithm', 'stu_aarav', 'high', '2026-09-20', 'in_progress', 70),
    t('task_3', 'proj_1', 'Faculty review UI', 'stu_diya', 'medium', '2026-09-12', 'blocked', 40),
    t('task_4', 'proj_1', 'Risk reason cards', 'stu_rahul', 'medium', '2026-09-25', 'todo', 10),
    t('task_5', 'proj_2', 'Workload heatmap', 'stu_meera', 'high', '2026-09-10', 'todo', 15),
  ]

  return {
    institution: inst,
    departments: [cse, ece, mech],
    cycles: [cyclePrev, cycleNow],
    users,
    students,
    faculty,
    assignments: [
      {
        id: 'as_1',
        userId: 'user_major',
        departmentId: cse.id,
        cycleId: cycleNow.id,
        projectType: 'major',
      },
      {
        id: 'as_2',
        userId: 'user_mini',
        departmentId: cse.id,
        cycleId: cycleNow.id,
        projectType: 'mini',
      },
    ],
    teams,
    members,
    rules: [
      {
        id: 'rule_major',
        departmentId: cse.id,
        cycleId: cycleNow.id,
        projectType: 'major',
        teamSize: 4,
        minCgpa: 6,
        maxCgpa: 10,
        maxBacklogsPerStudent: 2,
        maxBacklogStudentsPerTeam: 1,
        balanceCgpa: true,
      },
    ],
    projects,
    milestones,
    tasks,
    subtasks: [
      { id: 'sub_1', taskId: 'task_2', title: 'Snake draft grouping', done: true },
      { id: 'sub_2', taskId: 'task_2', title: 'CGPA swap pass', done: false },
      { id: 'sub_3', taskId: 'task_3', title: 'Blocked on design review', done: false },
    ],
    dependencies: [{ id: 'dep_1', taskId: 'task_3', dependsOnTaskId: 'task_2' }],
    reports: [
      {
        id: 'rep_1',
        projectId: 'proj_1',
        weekOf: '2026-09-01',
        submittedBy: 'user_lead',
        content:
          'Completed CSV schema checks and started team balancing. Faculty UI is waiting on design tokens.',
        status: 'submitted',
        submittedAt: '2026-09-07T10:00:00.000Z',
      },
      {
        id: 'rep_2',
        projectId: 'proj_1',
        weekOf: '2026-08-25',
        submittedBy: 'user_lead',
        content: 'Literature review closed. Dataset of 32 fictional students prepared.',
        status: 'approved',
        submittedAt: '2026-08-30T09:00:00.000Z',
      },
    ],
    reviews: [
      {
        id: 'rev_1',
        reportId: 'rep_2',
        facultyId: 'fac_1',
        decision: 'approved',
        feedback: 'Good pace. Quantify CGPA variance after team generation next week.',
        createdAt: '2026-08-31T11:00:00.000Z',
      },
    ],
    risks: [
      {
        id: 'risk_1',
        projectId: 'proj_1',
        level: 'medium',
        score: 48,
        reasons: ['1 blocked task with an unmet dependency', '1 overdue faculty UI task'],
        updatedAt: todayIso(),
      },
      {
        id: 'risk_2',
        projectId: 'proj_2',
        level: 'high',
        score: 76,
        reasons: ['Missed mid-review milestone', 'Low task completion', 'Overdue workload heatmap'],
        updatedAt: todayIso(),
      },
    ],
    publications: [
      {
        id: 'pub_1',
        projectId: 'proj_1',
        title: 'Balanced Team Formation using Constrained CGPA Drafting',
        authors: 'Aarav Sharma, Ananya Reddy, Dr. Kavitha Rao',
        venue: 'ICSE Companion (workshop draft)',
        doi: '',
        submissionDate: '2026-08-12',
        status: 'under_review',
      },
      {
        id: 'pub_2',
        projectId: 'proj_hist',
        title: 'Edge Vision Attendance in Resource-Constrained Labs',
        authors: 'Historical Team Orion',
        venue: 'IEEE ACCESS',
        doi: '10.1109/ACCESS.demo.0001',
        submissionDate: '2024-01-10',
        publicationDate: '2024-04-02',
        status: 'published',
      },
    ],
    patents: [
      {
        id: 'pat_1',
        projectId: 'proj_1',
        title: 'Method for Explainable Academic Project Risk Scoring',
        inventors: 'Aarav Sharma, Dr. Kavitha Rao',
        filingDate: '2026-07-01',
        number: 'IN-TEMP-2026-441',
        office: 'Indian Patent Office',
        status: 'filed',
      },
    ],
    notifications: [
      n('user_lead', 'Task assigned', 'Faculty review UI is assigned to Diya and currently blocked.', 'task'),
      n('user_faculty', 'Weekly report pending', 'Team Alpha submitted a report awaiting review.', 'report'),
      n('user_major', 'Risk alert', 'Team Beta is High risk due to a missed milestone.', 'risk'),
      n('user_student', 'Faculty feedback', 'Your previous weekly report was approved.', 'feedback'),
    ],
    files: [
      {
        id: 'file_1',
        name: 'alpha-srs.pdf',
        mime: 'application/pdf',
        size: 240011,
        relatedType: 'project',
        relatedId: 'proj_1',
        uploadedBy: 'user_lead',
        storagePath: 'demo/alpha-srs.pdf',
        createdAt: '2026-08-15T08:00:00.000Z',
      },
    ],
    auditLogs: [
      {
        id: 'log_1',
        actorId: 'user_major',
        action: 'publish_teams',
        entity: 'teams',
        details: 'Published Team Alpha for 2024-25 major projects',
        createdAt: '2024-08-22T09:00:00.000Z',
      },
      {
        id: 'log_2',
        actorId: 'user_major',
        action: 'lock_teams',
        entity: 'teams',
        details: 'Locked Team Alpha after faculty allocation',
        createdAt: '2024-08-25T09:00:00.000Z',
      },
    ],
  }

  function u(
    id: string,
    name: string,
    email: string,
    role: AppState['users'][number]['role'],
    departmentId?: string,
  ) {
    return {
      id,
      name,
      email,
      // BUGFIX: loginLocal() (store.ts) hashes the typed password with
      // hashLocalPassword() before comparing it to the stored value, but this
      // previously stored the raw DEMO_PASSWORD string — so no seeded demo
      // account could ever log in locally. Store the hash instead, matching
      // what loginLocal() actually compares against.
      password: hashLocalPassword(DEMO_PASSWORD),
      role,
      departmentId,
      avatarInitials: name
        .split(' ')
        .slice(-2)
        .map((p) => p[0])
        .join('')
        .slice(0, 2)
        .toUpperCase(),
    }
  }

  function s(
    id: string,
    userId: string | undefined,
    studentId: string,
    name: string,
    email: string,
    cgpa: number,
    backlogs: number,
    section: string,
    departmentId = cse.id,
  ) {
    return {
      id,
      userId,
      studentId,
      name,
      email,
      departmentId,
      year: 3,
      section,
      cgpa,
      backlogs,
      cycleId: cycleNow.id,
      source: 'seed' as const,
    }
  }

  function m(teamId: string, studentRecordId: string, isLead: boolean) {
    return { id: `${teamId}_${studentRecordId}`, teamId, studentRecordId, isLead }
  }

  function t(
    id: string,
    projectId: string,
    title: string,
    ownerStudentId: string,
    priority: 'low' | 'medium' | 'high',
    deadline: string,
    status: 'todo' | 'in_progress' | 'blocked' | 'done',
    progress: number,
  ) {
    return { id, projectId, title, ownerStudentId, priority, deadline, status, progress }
  }

  function n(
    userId: string,
    title: string,
    body: string,
    kind: AppState['notifications'][number]['kind'],
  ) {
    return {
      id: `nt_${userId}_${title.length}`,
      userId,
      title,
      body,
      kind,
      read: false,
      createdAt: new Date().toISOString(),
    }
  }
}

function todayIso() {
  return new Date().toISOString()
}
