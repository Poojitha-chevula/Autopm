import type { AppState, AppUser, Project, TaskItem, WeeklyReport } from '../types'
import { isSupabaseConfigured, requireSupabase } from './supabase'

export type AiRequestKind = 'plan' | 'tasks' | 'report' | 'summary' | 'minutes' | 'docs' | 'abstract' | 'progress' | 'recommend'

/**
 * Which AI request types each role is allowed to ask for, per PRD §9 (Role-Specific AI):
 * each role gets a different assistant, not one generic tool. Student/Team Lead get
 * execution-facing requests (their own tasks/reports); Faculty/Coordinators/HOD/Principal
 * get supervisory ones (summaries, progress, recommendations) — never task-authoring tools
 * for teams that aren't theirs.
 */
export const AI_KINDS_BY_ROLE: Record<AppUser['role'], AiRequestKind[]> = {
  student: ['plan', 'tasks', 'report', 'docs', 'abstract', 'progress'],
  team_lead: ['plan', 'tasks', 'report', 'summary', 'progress', 'recommend'],
  faculty: ['summary', 'progress', 'minutes', 'recommend'],
  mini_coordinator: ['summary', 'progress', 'minutes', 'recommend'],
  major_coordinator: ['summary', 'progress', 'minutes', 'recommend'],
  hod: ['summary', 'recommend'],
  principal: ['summary', 'recommend'],
  admin: ['recommend'],
}

const AI_KIND_DESCRIPTIONS: Record<AiRequestKind, string> = {
  plan: 'a suggested execution plan broken into concrete next steps',
  tasks: 'a suggested breakdown of tasks with owners and deadlines',
  report: 'a draft weekly status report',
  summary: 'a concise supervisory summary',
  minutes: 'a set of structured meeting minutes',
  docs: 'a documentation outline',
  abstract: 'a draft abstract',
  progress: 'a progress snapshot with highlighted risks',
  recommend: 'a set of recommendations',
}

/**
 * Deterministic, offline stand-in used when Supabase isn't configured. The README
 * documents the MVP as runnable without cloud credentials, but generateAi previously
 * called requireSupabase() unconditionally and threw in that mode. This mirrors the
 * shape of a real response (grounded in the caller's own context string) without
 * making a network call, so the AI Assistant page stays usable in local-demo mode.
 */
function localDemoAi(kind: AiRequestKind, context: string): string {
  return [
    `[Local demo mode — no AI provider is configured]`,
    ``,
    `Here is ${AI_KIND_DESCRIPTIONS[kind]}, based only on your own data:`,
    ``,
    context,
    ``,
    `To get real AI-generated responses, configure VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY and deploy the ai-assistant Edge Function.`,
  ].join('\n')
}

/** Calls a server-side provider through Supabase; no AI secret reaches the browser.
 *  Falls back to a local, offline stand-in when Supabase isn't configured, so the
 *  AI Assistant page still works in the no-cloud-credentials demo mode. */
export async function generateAi(kind: AiRequestKind, context: string): Promise<string> {
  if (!isSupabaseConfigured) return localDemoAi(kind, context)
  const { data, error } = await requireSupabase().functions.invoke('ai-assistant', { body: { kind, context } })
  if (error) throw new Error(error.message || 'AI request failed')
  if (!data || typeof data.output !== 'string') throw new Error('AI service returned an invalid response')
  return data.output
}

export function reportFromTasks(project: Project, tasks: TaskItem[], previous?: WeeklyReport) {
  const done = tasks.filter((task) => task.status === 'done').length
  const blocked = tasks.filter((task) => task.status === 'blocked').length
  return generateAi('report', `${project.title} (${done}/${tasks.length} done, ${blocked} blocked). Previous report: ${previous?.content ?? 'none'}`)
}

/**
 * Builds the context string sent to the AI from the SIGNED-IN USER'S OWN authorized data
 * only — never a fixed/global string. This is what makes the AI role-scoped (PRD §9, §27:
 * "AI must not expose information outside the user's authorized scope"):
 *  - Student/Team Lead: only their own project + their own tasks.
 *  - Faculty: only the teams/projects they actually guide.
 *  - Mini/Major Coordinator: only projects in their own department + project type.
 *  - HOD/Principal: department- or institution-wide aggregates, not per-task detail.
 * The Edge Function still can't verify this server-side (see ai-assistant/index.ts), so this
 * is a client-side scoping guarantee, not a substitute for that — but it replaces the old
 * hardcoded string with something that actually reflects who is asking.
 */
export function buildAiContext(user: AppUser, state: AppState, kind: AiRequestKind): string {
  const myFaculty = state.faculty.find((f) => f.userId === user.id)
  const myStudent = state.students.find((s) => s.userId === user.id)
  const myMember = state.members.find((m) => m.studentRecordId === myStudent?.id)
  const myTeam = state.teams.find((t) => t.id === myMember?.teamId)
  const myProject = state.projects.find((p) => p.teamId === myTeam?.id)
  const myTasks = state.tasks.filter((t) => (myProject ? t.projectId === myProject.id : false))

  if (user.role === 'student' || user.role === 'team_lead') {
    if (!myProject) return `${user.role === 'team_lead' ? 'Team lead' : 'Student'} with no assigned project yet. Request: ${kind}.`
    const open = myTasks.filter((t) => t.status !== 'done')
    const blocked = myTasks.filter((t) => t.status === 'blocked')
    return `Project "${myProject.title}" (${myProject.domain}). Progress ${myProject.progress}%. ` +
      `${myTasks.length} tasks total, ${open.length} open, ${blocked.length} blocked. ` +
      `Open tasks: ${open.slice(0, 8).map((t) => t.title).join('; ') || 'none'}. Request: ${kind}.`
  }

  if (user.role === 'faculty') {
    const teams = state.teams.filter((t) => t.facultyId === myFaculty?.id)
    const projects = state.projects.filter((p) => teams.some((t) => t.id === p.teamId))
    const risky = projects.filter((p) => state.risks.find((r) => r.projectId === p.id)?.level === 'high')
    return `Faculty guide for ${teams.length} team(s), ${projects.length} project(s). ` +
      `${risky.length} at high risk: ${risky.map((p) => p.title).join('; ') || 'none'}. Request: ${kind}.`
  }

  if (user.role === 'mini_coordinator' || user.role === 'major_coordinator') {
    const type = user.role === 'mini_coordinator' ? 'mini' : 'major'
    const projects = state.projects.filter((p) => p.departmentId === user.departmentId && p.type === type)
    const risky = projects.filter((p) => state.risks.find((r) => r.projectId === p.id)?.level === 'high')
    return `${type === 'mini' ? 'Mini' : 'Major'} Project Coordinator for department ${user.departmentId}. ` +
      `${projects.length} project(s) in scope, ${risky.length} at high risk. Request: ${kind}.`
  }

  if (user.role === 'hod') {
    const projects = state.projects.filter((p) => p.departmentId === user.departmentId)
    const risky = projects.filter((p) => state.risks.find((r) => r.projectId === p.id)?.level === 'high')
    return `HOD for department ${user.departmentId}: ${projects.length} project(s), ${risky.length} at high risk, ` +
      `${state.faculty.filter((f) => f.departmentId === user.departmentId).length} faculty. Request: ${kind}.`
  }

  if (user.role === 'principal') {
    const risky = state.projects.filter((p) => state.risks.find((r) => r.projectId === p.id)?.level === 'high')
    return `Institution-wide: ${state.departments.length} department(s), ${state.projects.length} project(s), ` +
      `${risky.length} at high risk. Request: ${kind}.`
  }

  return `Platform administrator. Request: ${kind}.`
}
