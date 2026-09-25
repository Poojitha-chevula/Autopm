export type UserRole =
  | 'principal'
  | 'hod'
  | 'mini_coordinator'
  | 'major_coordinator'
  | 'faculty'
  | 'team_lead'
  | 'student'
  | 'admin'

export type ProjectType = 'mini' | 'major'
export type ProjectStatus = 'planning' | 'active' | 'review' | 'completed' | 'on_hold'
export type ProjectIdeaApprovalStatus = 'pending' | 'approved' | 'rejected'
export type HealthLevel = 'low' | 'medium' | 'high'
export type TaskStatus = 'todo' | 'in_progress' | 'blocked' | 'done'
export type Priority = 'low' | 'medium' | 'high'
export type TeamStatus = 'draft' | 'published' | 'locked'
export type ReportStatus = 'draft' | 'submitted' | 'approved' | 'rejected'
export type PublicationStatus = 'draft' | 'submitted' | 'under_review' | 'accepted' | 'published'
export type PatentStatus = 'draft' | 'filed' | 'under_examination' | 'granted' | 'rejected'

export interface Institution {
  id: string
  name: string
  code: string
  city: string
}

export interface Department {
  id: string
  name: string
  code: string
  hodUserId: string
}

export interface AcademicCycle {
  id: string
  name: string
  startDate: string
  endDate: string
  active: boolean
}

export interface AppUser {
  id: string
  name: string
  email: string
  password: string
  role: UserRole
  departmentId?: string
  avatarInitials: string
}

export interface StudentRecord {
  id: string
  userId?: string
  studentId: string
  name: string
  email: string
  departmentId: string
  year: number
  section: string
  cgpa: number
  backlogs: number
  cycleId: string
  source: 'seed' | 'csv'
}

export interface FacultyRecord {
  id: string
  userId: string
  employeeId: string
  designation: string
  departmentId: string
  maxTeams: number
}

export interface CoordinatorAssignment {
  id: string
  userId: string
  departmentId: string
  cycleId: string
  projectType: ProjectType
}

export interface Team {
  id: string
  name: string
  departmentId: string
  cycleId: string
  projectType: ProjectType
  status: TeamStatus
  facultyId?: string
  leadStudentId?: string
  createdAt: string
}

export interface TeamMember {
  id: string
  teamId: string
  studentRecordId: string
  isLead: boolean
}

export interface TeamRules {
  id: string
  departmentId: string
  cycleId: string
  projectType: ProjectType
  teamSize: number
  minCgpa: number
  maxCgpa: number
  maxBacklogsPerStudent: number
  maxBacklogStudentsPerTeam: number
  balanceCgpa: boolean
}

export interface TeamRuleChange {
  id: string
  ruleId: string
  departmentId: string
  cycleId: string
  projectType: ProjectType
  actorId: string
  changedAt: string
  oldValue: Partial<TeamRules> | null
  newValue: Partial<TeamRules>
  reason?: string
}

export interface TeamGenerationRun {
  id: string
  departmentId: string
  cycleId: string
  projectType: ProjectType
  ruleSnapshot: Partial<TeamRules>
  studentCount: number
  teamCount: number
  createdBy: string
  createdAt: string
}

export interface Project {
  id: string
  title: string
  domain: string
  objectives: string
  scope: string
  type: ProjectType
  cycleId: string
  departmentId: string
  teamId: string
  facultyId: string
  status: ProjectStatus
  ideaApprovalStatus: ProjectIdeaApprovalStatus
  ideaRejectionReason?: string
  progress: number
  startDate: string
  endDate: string
}

export interface Milestone {
  id: string
  projectId: string
  title: string
  description?: string
  startDate?: string
  endDate?: string
  dueDate: string
  status: 'upcoming' | 'completed' | 'missed'
}

export interface TaskItem {
  id: string
  projectId: string
  title: string
  description?: string
  ownerStudentId: string
  priority: Priority
  deadline: string
  status: TaskStatus
  progress: number
}

export interface Subtask {
  id: string
  taskId: string
  title: string
  done: boolean
}

export interface TaskDependency {
  id: string
  taskId: string
  dependsOnTaskId: string
}

export interface WeeklyReport {
  id: string
  projectId: string
  weekOf: string
  submittedBy: string
  content: string
  status: ReportStatus
  submittedAt: string
}

export interface Review {
  id: string
  reportId: string
  facultyId: string
  decision: 'approved' | 'rejected'
  feedback: string
  createdAt: string
}

export interface ReviewRound { id: string; departmentId: string; cycleId: string; projectType: ProjectType; name: string; reviewDate: string; startTime?: string; endTime?: string; panelCount: number; panelSize: number; status: string; createdBy: string }
export interface ReviewPanel { id: string; reviewRoundId: string; name: string; slotStart?: string; slotEnd?: string; status: string }
export interface ReviewPanelFaculty { id: string; panelId: string; facultyId: string }
export interface ReviewPanelProject { id: string; panelId: string; projectId: string; teamId: string }
export interface ReviewAvailability { id: string; reviewRoundId: string; facultyId: string; availableStart?: string; availableEnd?: string; available: boolean; note?: string }
export interface ReviewCriterion { id: string; reviewRoundId: string; title: string; maxScore: number; weight: number; position: number }
export interface ReviewEvaluation { id: string; reviewRoundId: string; panelId: string; projectId: string; facultyId: string; scores: Record<string, number>; totalScore?: number; feedback?: string; status: string; submittedAt?: string }

export interface ProjectRisk {
  id: string
  projectId: string
  level: HealthLevel
  score: number
  reasons: string[]
  updatedAt: string
}

export interface Publication {
  id: string
  projectId: string
  title: string
  authors: string
  venue: string
  doi?: string
  submissionDate: string
  publicationDate?: string
  // PRD §15: abstract/paper submission deadlines, and a link to the uploaded
  // acceptance-mail file (an UploadedFile with relatedType 'publication').
  abstractDeadline?: string
  submissionDeadline?: string
  acceptanceMailFileId?: string
  status: PublicationStatus
}

export interface Patent {
  id: string
  projectId: string
  title: string
  inventors: string
  filingDate: string
  number?: string
  office: string
  grantDate?: string
  status: PatentStatus
}

export interface AppNotification {
  id: string
  userId: string
  title: string
  body: string
  kind:
    | 'task'
    | 'deadline'
    | 'report'
    | 'feedback'
    | 'milestone'
    | 'project'
    | 'risk'
    | 'publication'
    | 'patent'
  read: boolean
  createdAt: string
}

export interface UploadedFile {
  id: string
  name: string
  mime: string
  size: number
  relatedType: 'project' | 'publication' | 'patent' | 'report'
  relatedId: string
  uploadedBy: string
  storagePath: string
  createdAt: string
}

export interface AuditLog {
  id: string
  actorId: string
  action: string
  entity: string
  details: string
  createdAt: string
}

export interface CsvStudentRow {
  student_id: string
  name: string
  email: string
  department: string
  year: string
  section: string
  cgpa: string
  backlogs: string
}

export interface ValidationIssue {
  row: number
  field: string
  message: string
  value: string
}

export interface AppState {
  institution: Institution
  departments: Department[]
  cycles: AcademicCycle[]
  users: AppUser[]
  students: StudentRecord[]
  faculty: FacultyRecord[]
  assignments: CoordinatorAssignment[]
  teams: Team[]
  members: TeamMember[]
  rules: TeamRules[]
  projects: Project[]
  milestones: Milestone[]
  tasks: TaskItem[]
  subtasks: Subtask[]
  dependencies: TaskDependency[]
  reports: WeeklyReport[]
  reviews: Review[]
  risks: ProjectRisk[]
  publications: Publication[]
  patents: Patent[]
  notifications: AppNotification[]
  files: UploadedFile[]
  auditLogs: AuditLog[]
  reviewRounds?: ReviewRound[]
  reviewPanels?: ReviewPanel[]
  reviewPanelFaculty?: ReviewPanelFaculty[]
  reviewPanelProjects?: ReviewPanelProject[]
  reviewAvailability?: ReviewAvailability[]
  reviewCriteria?: ReviewCriterion[]
  reviewEvaluations?: ReviewEvaluation[]
}
