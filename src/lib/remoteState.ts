import type { AppState, AppUser } from '../types'
import { supabase } from './supabase'

type Row = Record<string, unknown>

const emptyState: AppState = {
  institution: { id: '', name: 'AutoPM', code: '', city: '' }, departments: [], cycles: [], users: [], students: [], faculty: [], assignments: [], teams: [], members: [], rules: [], projects: [], milestones: [], tasks: [], subtasks: [], dependencies: [], reports: [], reviews: [], risks: [], publications: [], patents: [], notifications: [], files: [], auditLogs: [],
}

const str = (value: unknown) => (value == null ? '' : String(value))
const num = (value: unknown) => Number(value ?? 0)
const date = (value: unknown) => str(value).slice(0, 10)
const stamp = (value: unknown) => str(value)

function user(row: Row): AppUser {
  const name = str(row.full_name)
  return { id: str(row.id), name, email: str(row.email), password: '', role: str(row.role) as AppUser['role'], departmentId: row.department_id ? str(row.department_id) : undefined, avatarInitials: name.split(' ').filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() }
}

/** Loads only records permitted by the logged-in user's RLS policies. */
export async function loadRemoteState(sessionUser: AppUser): Promise<AppState> {
  if (!supabase) return emptyState
  const client = supabase
  const names = ['institutions', 'departments', 'academic_cycles', 'profiles', 'students', 'faculty', 'coordinator_assignments', 'team_rules', 'teams', 'team_members', 'projects', 'milestones', 'tasks', 'subtasks', 'task_dependencies', 'weekly_reports', 'reviews', 'project_risks', 'publications', 'patents', 'notifications', 'uploaded_files', 'audit_logs', 'review_rounds', 'faculty_availability', 'review_panels', 'review_panel_faculty', 'review_panel_projects', 'review_rubric_criteria', 'review_evaluations']
  const results = await Promise.all(names.map(async (name) => {
    const { data, error } = await client.from(name).select('*')
    if (error) throw new Error(`Unable to load ${name}: ${error.message}`)
    return [name, (data ?? []) as Row[]] as const
  }))
  const rows = Object.fromEntries(results) as Record<string, Row[]>
  const profiles = rows.profiles.map(user)
  if (!profiles.some((item) => item.id === sessionUser.id)) profiles.push(sessionUser)
  const institutions = rows.institutions
  return {
    institution: institutions[0] ? { id: str(institutions[0].id), name: str(institutions[0].name), code: str(institutions[0].code), city: str(institutions[0].city) } : emptyState.institution,
    departments: rows.departments.map((r) => ({ id: str(r.id), name: str(r.name), code: str(r.code), hodUserId: str(r.hod_user_id) })),
    cycles: rows.academic_cycles.map((r) => ({ id: str(r.id), name: str(r.name), startDate: date(r.start_date), endDate: date(r.end_date), active: Boolean(r.active) })),
    users: profiles,
    students: rows.students.map((r) => ({ id: str(r.id), userId: r.user_id ? str(r.user_id) : undefined, studentId: str(r.student_code), name: str(r.full_name), email: str(r.email), departmentId: str(r.department_id), year: num(r.year), section: str(r.section), cgpa: num(r.cgpa), backlogs: num(r.backlogs), cycleId: str(r.cycle_id), source: 'csv' as const })),
    faculty: rows.faculty.map((r) => ({ id: str(r.id), userId: str(r.user_id), employeeId: str(r.employee_id), designation: str(r.designation), departmentId: str(r.department_id), maxTeams: num(r.max_teams) })),
    assignments: rows.coordinator_assignments.map((r) => ({ id: str(r.id), userId: str(r.user_id), departmentId: str(r.department_id), cycleId: str(r.cycle_id), projectType: str(r.project_type) as 'mini' | 'major' })),
    teams: rows.teams.map((r) => ({ id: str(r.id), name: str(r.name), departmentId: str(r.department_id), cycleId: str(r.cycle_id), projectType: str(r.project_type) as 'mini' | 'major', status: str(r.status) as 'draft' | 'published' | 'locked', facultyId: r.faculty_id ? str(r.faculty_id) : undefined, leadStudentId: r.lead_student_id ? str(r.lead_student_id) : undefined, createdAt: stamp(r.created_at) })),
    members: rows.team_members.map((r) => ({ id: str(r.id), teamId: str(r.team_id), studentRecordId: str(r.student_id), isLead: Boolean(r.is_lead) })),
    rules: rows.team_rules.map((r) => ({ id: str(r.id), departmentId: str(r.department_id), cycleId: str(r.cycle_id), projectType: str(r.project_type) as 'mini' | 'major', teamSize: num(r.team_size), minCgpa: num(r.min_cgpa), maxCgpa: num(r.max_cgpa), maxBacklogsPerStudent: num(r.max_backlogs_per_student), maxBacklogStudentsPerTeam: num(r.max_backlog_students_per_team), balanceCgpa: Boolean(r.balance_cgpa) })),
    projects: rows.projects.map((r) => ({ id: str(r.id), title: str(r.title), domain: str(r.domain), objectives: str(r.objectives), scope: str(r.scope), type: str(r.project_type) as 'mini' | 'major', cycleId: str(r.cycle_id), departmentId: str(r.department_id), teamId: str(r.team_id), facultyId: str(r.faculty_id), status: str(r.status) as AppState['projects'][number]['status'], ideaApprovalStatus: (str(r.idea_approval_status) || 'approved') as AppState['projects'][number]['ideaApprovalStatus'], ideaRejectionReason: r.idea_rejection_reason ? str(r.idea_rejection_reason) : undefined, progress: num(r.progress), startDate: date(r.start_date), endDate: date(r.end_date) })),
    milestones: rows.milestones.map((r) => ({ id: str(r.id), projectId: str(r.project_id), title: str(r.title), description: r.description ? str(r.description) : undefined, startDate: r.start_date ? date(r.start_date) : undefined, endDate: r.end_date ? date(r.end_date) : undefined, dueDate: date(r.due_date), status: str(r.status) as 'upcoming' | 'completed' | 'missed' })),
    tasks: rows.tasks.map((r) => ({ id: str(r.id), projectId: str(r.project_id), title: str(r.title), description: r.description ? str(r.description) : undefined, ownerStudentId: str(r.owner_student_id), priority: str(r.priority) as 'low' | 'medium' | 'high', deadline: date(r.deadline), status: str(r.status) as AppState['tasks'][number]['status'], progress: num(r.progress) })),
    subtasks: rows.subtasks.map((r) => ({ id: str(r.id), taskId: str(r.task_id), title: str(r.title), done: Boolean(r.done) })),
    dependencies: rows.task_dependencies.map((r) => ({ id: str(r.id), taskId: str(r.task_id), dependsOnTaskId: str(r.depends_on_task_id) })),
    reports: rows.weekly_reports.map((r) => ({ id: str(r.id), projectId: str(r.project_id), weekOf: date(r.week_of), submittedBy: str(r.submitted_by), content: str(r.content), status: str(r.status) as AppState['reports'][number]['status'], submittedAt: stamp(r.submitted_at) })),
    reviews: rows.reviews.map((r) => ({ id: str(r.id), reportId: str(r.report_id), facultyId: str(r.faculty_id), decision: str(r.decision) as 'approved' | 'rejected', feedback: str(r.feedback), createdAt: stamp(r.created_at) })),
    risks: rows.project_risks.map((r) => ({ id: str(r.id), projectId: str(r.project_id), level: str(r.level) as 'low' | 'medium' | 'high', score: num(r.score), reasons: Array.isArray(r.reasons) ? r.reasons.map(str) : [], updatedAt: stamp(r.updated_at) })),
    publications: rows.publications.map((r) => ({ id: str(r.id), projectId: str(r.project_id), title: str(r.title), authors: str(r.authors), venue: str(r.venue), doi: r.doi ? str(r.doi) : undefined, submissionDate: date(r.submission_date), publicationDate: r.publication_date ? date(r.publication_date) : undefined, status: str(r.status) as AppState['publications'][number]['status'] })),
    patents: rows.patents.map((r) => ({ id: str(r.id), projectId: str(r.project_id), title: str(r.title), inventors: str(r.inventors), filingDate: date(r.filing_date), number: r.application_number ? str(r.application_number) : undefined, office: str(r.patent_office), grantDate: r.grant_date ? date(r.grant_date) : undefined, status: str(r.status) as AppState['patents'][number]['status'] })),
    notifications: rows.notifications.map((r) => ({ id: str(r.id), userId: str(r.user_id), title: str(r.title), body: str(r.body), kind: str(r.kind) as AppState['notifications'][number]['kind'], read: Boolean(r.read), createdAt: stamp(r.created_at) })),
    files: rows.uploaded_files.map((r) => ({ id: str(r.id), name: str(r.name), mime: str(r.mime), size: num(r.size_bytes), relatedType: str(r.related_type) as AppState['files'][number]['relatedType'], relatedId: str(r.related_id), uploadedBy: str(r.uploaded_by), storagePath: str(r.storage_path), createdAt: stamp(r.created_at) })),
    auditLogs: rows.audit_logs.map((r) => ({ id: str(r.id), actorId: str(r.actor_id), action: str(r.action), entity: str(r.entity), details: str(r.details), createdAt: stamp(r.created_at) })),
    reviewRounds: rows.review_rounds.map((r) => ({ id: str(r.id), departmentId: str(r.department_id), cycleId: str(r.cycle_id), projectType: str(r.project_type) as 'mini' | 'major', name: str(r.name), reviewDate: date(r.review_date), startTime: r.start_time ? str(r.start_time) : undefined, endTime: r.end_time ? str(r.end_time) : undefined, panelCount: num(r.panel_count), panelSize: num(r.panel_size), status: str(r.status), createdBy: str(r.created_by) })),
    reviewAvailability: rows.faculty_availability.map((r) => ({ id: str(r.id), reviewRoundId: str(r.review_round_id), facultyId: str(r.faculty_id), availableStart: r.available_start ? str(r.available_start) : undefined, availableEnd: r.available_end ? str(r.available_end) : undefined, available: Boolean(r.available), note: r.note ? str(r.note) : undefined })),
    reviewPanels: rows.review_panels.map((r) => ({ id: str(r.id), reviewRoundId: str(r.review_round_id), name: str(r.name), slotStart: r.slot_start ? str(r.slot_start) : undefined, slotEnd: r.slot_end ? str(r.slot_end) : undefined, status: str(r.status) })),
    reviewPanelFaculty: rows.review_panel_faculty.map((r) => ({ id: str(r.id), panelId: str(r.panel_id), facultyId: str(r.faculty_id) })),
    reviewPanelProjects: rows.review_panel_projects.map((r) => ({ id: str(r.id), panelId: str(r.panel_id), projectId: str(r.project_id), teamId: str(r.team_id) })),
    reviewCriteria: rows.review_rubric_criteria.map((r) => ({ id: str(r.id), reviewRoundId: str(r.review_round_id), title: str(r.title), maxScore: num(r.max_score), weight: num(r.weight), position: num(r.position) })),
    reviewEvaluations: rows.review_evaluations.map((r) => ({ id: str(r.id), reviewRoundId: str(r.review_round_id), panelId: str(r.panel_id), projectId: str(r.project_id), facultyId: str(r.faculty_id), scores: (r.scores ?? {}) as Record<string, number>, totalScore: r.total_score == null ? undefined : num(r.total_score), feedback: r.feedback ? str(r.feedback) : undefined, status: str(r.status), submittedAt: r.submitted_at ? stamp(r.submitted_at) : undefined })),
  }
}

export { emptyState }
