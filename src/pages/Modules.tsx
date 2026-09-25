import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, TextArea, riskTone } from '../components/ui'
import { useToast } from '../components/Toast'
import { AI_KINDS_BY_ROLE, buildAiContext, generateAi, reportFromTasks, type AiRequestKind } from '../lib/ai'
import { uid } from '../lib/ids'
import { computeProjectRisk, refreshRisks } from '../lib/risk'
import { getConferenceRecommendations, type ConferenceRecommendationResult } from '../lib/conferenceRecommendations'
import { currentUtcWeekPeriod, generateWeeklyPerformanceReport, listWeeklyPerformanceReports, type StoredWeeklyPerformanceReport } from '../lib/weeklyPerformanceReport'
import { addAudit, notify, refreshRemoteData, setState, useAppState, useSessionUser } from '../lib/store'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import type { AppState, AppUser, Patent, Priority, ProjectStatus, Publication, TaskStatus, UserRole } from '../types'

/**
 * Client-side mirror of the database's is_project_faculty(): true for a privileged role
 * (admin/principal/hod/mini_coordinator/major_coordinator) or the project's own assigned
 * Faculty Guide, false otherwise (including for a student/team_lead who is merely a member
 * of the project's team). Used to gate the publication/patent verification UI so it matches
 * what save_publication/save_patent/delete_publication/delete_patent now enforce server-side
 * -- this is a UX convenience only, not the security boundary; the RPCs re-check this
 * themselves and are the actual enforcement.
 */
const PRIVILEGED_ROLES: UserRole[] = ['admin', 'principal', 'hod', 'mini_coordinator', 'major_coordinator']
function isProjectFaculty(user: AppUser | null, projectId: string, state: AppState): boolean {
  if (!user) return false
  if (PRIVILEGED_ROLES.includes(user.role)) return true
  const project = state.projects.find((p) => p.id === projectId)
  if (!project) return false
  const myFaculty = state.faculty.find((f) => f.userId === user.id)
  return Boolean(myFaculty && myFaculty.id === project.facultyId)
}

/**
 * Client-side mirror of the database's can_access_project(): true for a privileged role, the
 * project's own assigned Faculty Guide, or a student who is a member of the project's team.
 * BUGFIX: local-demo mode (no Supabase) had no equivalent of this check anywhere -- e.g.
 * TasksPage.add()'s non-Supabase branch let ANY signed-in user create a task against ANY
 * project, since the "Project" <Select> listed every project unfiltered and add() never
 * checked project membership before writing. In Supabase mode this is rejected by the
 * `tasks project write` RLS policy (can_access_project(project_id)); this restores the same
 * boundary for the local demo so the two modes behave consistently.
 */
function canAccessProjectLocally(user: AppUser | null, projectId: string, state: AppState): boolean {
  if (!user) return false
  if (PRIVILEGED_ROLES.includes(user.role)) return true
  if (isProjectFaculty(user, projectId, state)) return true
  const project = state.projects.find((p) => p.id === projectId)
  if (!project) return false
  const myStudent = state.students.find((s) => s.userId === user.id)
  if (!myStudent) return false
  return state.members.some((m) => m.teamId === project.teamId && m.studentRecordId === myStudent.id)
}

export function StudentsPage() {
  const state = useAppState()
  const user = useSessionUser()
  const [q, setQ] = useState('')
  const [section, setSection] = useState('all')
  const [sort, setSort] = useState<'name' | 'cgpa'>('name')
  const [page, setPage] = useState(0)
  // BUGFIX (critical, department scoping): this page is reachable by
  // mini_coordinator/major_coordinator/hod/admin. Supabase RLS ("students scoped read")
  // now correctly returns only the signed-in HOD/coordinator's own department in
  // production, but local-demo mode has no RLS at all, and this filter was missing
  // client-side too -- so a coordinator/HOD could browse every department's student
  // roster. Only admin gets the institution-wide view (matches is_privileged_for()).
  const rows = state.students
    .filter((s) => user?.role === 'admin' || s.departmentId === user?.departmentId)
    .filter((s) => (section === 'all' ? true : s.section === section) && `${s.name} ${s.studentId}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => (sort === 'cgpa' ? b.cgpa - a.cgpa : a.name.localeCompare(b.name)))
  const pageSize = 8
  const slice = rows.slice(page * pageSize, page * pageSize + pageSize)
  return (
    <div>
      <PageHeader title="Students" subtitle="Records are stored per academic cycle." />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input placeholder="Search" value={q} onChange={(e) => { setQ(e.target.value); setPage(0) }} className="max-w-xs" />
        <Select value={section} onChange={(e) => setSection(e.target.value)}>
          <option value="all">All sections</option>
          {['A', 'B', 'C'].map((s) => (
            <option key={s}>{s}</option>
          ))}
        </Select>
        <Select value={sort} onChange={(e) => setSort(e.target.value as 'name' | 'cgpa')}>
          <option value="name">Sort by name</option>
          <option value="cgpa">Sort by CGPA</option>
        </Select>
      </div>
      <Card>
        <table className="min-w-full text-left text-sm">
          <thead>
            <tr className="border-b border-line text-ink-400">
              <th className="py-2">ID</th><th>Name</th><th>Section</th><th>CGPA</th><th>Backlogs</th><th>Cycle</th>
            </tr>
          </thead>
          <tbody>
            {slice.map((s) => (
              <tr key={s.id} className="border-b border-line">
                <td className="py-2">{s.studentId}</td>
                <td>{s.name}</td>
                <td>{s.section}</td>
                <td>{s.cgpa}</td>
                <td>{s.backlogs}</td>
                <td>{state.cycles.find((c) => c.id === s.cycleId)?.name}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-3 flex justify-end gap-2">
          <Button variant="outline" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Prev</Button>
          <Button variant="outline" disabled={(page + 1) * pageSize >= rows.length} onClick={() => setPage((p) => p + 1)}>Next</Button>
        </div>
      </Card>
    </div>
  )
}

export function TeamsPage() {
  const state = useAppState()
  const user = useSessionUser()
  const [cycle, setCycle] = useState(state.cycles.find((c) => c.active)?.id ?? '')
  // BUGFIX (critical, department scoping): filtered only by cycle before, so an HOD or
  // coordinator (reachable roles for this page) saw every department's teams for the
  // selected cycle, not just their own. Faculty/team_lead already only see teams they
  // actually belong to via RLS ("teams scoped read"); admin keeps the institution-wide
  // view (matches is_privileged_for()).
  const teams = state.teams.filter(
    (t) => t.cycleId === cycle && (user?.role === 'admin' || user?.role === 'faculty' || user?.role === 'team_lead' || t.departmentId === user?.departmentId),
  )
  return (
    <div>
      <PageHeader title="Teams" subtitle="Switch cycles to inspect historical formations." />
      <Select className="mb-4 max-w-xs" value={cycle} onChange={(e) => setCycle(e.target.value)}>
        {state.cycles.map((c) => (
          <option key={c.id} value={c.id}>{c.name}{c.active ? ' (active)' : ''}</option>
        ))}
      </Select>
      <div className="grid gap-4 md:grid-cols-2">
        {teams.map((t) => (
          <Card key={t.id}>
            <div className="flex items-start justify-between">
              <div>
                <div className="font-semibold">{t.name}</div>
                <div className="text-sm text-ink-600">{t.projectType} · {state.users.find((u) => u.id === state.faculty.find((f) => f.id === t.facultyId)?.userId)?.name ?? 'No faculty'}</div>
              </div>
              <Badge tone={t.status === 'locked' ? 'rose' : t.status === 'published' ? 'teal' : 'slate'}>{t.status}</Badge>
            </div>
            <ul className="mt-3 text-sm">
              {state.members.filter((m) => m.teamId === t.id).map((m) => {
                const s = state.students.find((x) => x.id === m.studentRecordId)
                return <li key={m.id}>{s?.name} {m.isLead ? '(lead)' : ''} · CGPA {s?.cgpa}</li>
              })}
            </ul>
          </Card>
        ))}
      </div>
    </div>
  )
}

export function ProjectsPage() {
  const state = useAppState()
  const user = useSessionUser()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [domain, setDomain] = useState('AI')
  const [teamId, setTeamId] = useState('')
  const [objectives, setObjectives] = useState('')
  const [scope, setScope] = useState('')
  const [endDate, setEndDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [ideaTeamId, setIdeaTeamId] = useState('')
  const [ideaTitle, setIdeaTitle] = useState('')
  const [ideaDescription, setIdeaDescription] = useState('')
  const [rejectionReasons, setRejectionReasons] = useState<Record<string, string>>({})
  const toast = useToast()
  const eligibleTeams = state.teams.filter((team) => team.status !== 'draft' && Boolean(team.facultyId))
  const studentRecord = state.students.find((student) => student.userId === user?.id)
  const myTeams = state.members.filter((member) => member.studentRecordId === studentRecord?.id).map((member) => state.teams.find((team) => team.id === member.teamId)).filter((team): team is NonNullable<typeof team> => Boolean(team))
  const myTeamProjects = myTeams.map((team) => ({ team, project: state.projects.find((project) => project.teamId === team.id) }))
  const pendingIdeas = state.projects.filter((project) => project.ideaApprovalStatus === 'pending' && state.faculty.some((faculty) => faculty.id === project.facultyId && faculty.userId === user?.id))

  async function submitIdea(teamIdValue: string) {
    const team = myTeams.find((item) => item.id === teamIdValue)
    const existingIdea = state.projects.find((project) => project.teamId === teamIdValue)
    const submissionTitle = ideaTeamId === teamIdValue ? ideaTitle : existingIdea?.title ?? ''
    const submissionDescription = ideaTeamId === teamIdValue ? ideaDescription : existingIdea?.objectives ?? ''
    if (!team || !submissionTitle.trim() || !submissionDescription.trim()) return toast.push('Select your team and enter a title and idea description.', 'err')
    setBusy(true)
    try {
      if (isSupabaseConfigured) {
        if (!supabase) throw new Error('Supabase is not available.')
        const { error } = await supabase.rpc('submit_project_idea', { target_team_id: team.id, idea_title: submissionTitle.trim(), idea_description: submissionDescription.trim() })
        if (error) throw error
        await refreshRemoteData()
      } else {
        const existing = existingIdea
        if (existing?.ideaApprovalStatus === 'approved') throw new Error('This project idea has already been approved.')
        const project = existing
          ? { ...existing, title: submissionTitle.trim(), objectives: submissionDescription.trim(), ideaApprovalStatus: 'pending' as const, ideaRejectionReason: undefined }
          : { id: uid('proj'), title: submissionTitle.trim(), domain: '', objectives: submissionDescription.trim(), scope: '', type: team.projectType, cycleId: team.cycleId, departmentId: team.departmentId, teamId: team.id, facultyId: team.facultyId ?? '', status: 'planning' as const, ideaApprovalStatus: 'pending' as const, progress: 0, startDate: new Date().toISOString().slice(0, 10), endDate: '' }
        setState((previous) => ({ ...previous, projects: existing ? previous.projects.map((item) => item.id === existing.id ? project : item) : [...previous.projects, project] }))
      }
      setIdeaTitle(''); setIdeaDescription('')
      toast.push('Project idea submitted to your Faculty Guide.')
    } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to submit project idea.', 'err') }
    finally { setBusy(false) }
  }

  async function decideIdea(projectId: string, decision: 'approved' | 'rejected') {
    const reason = rejectionReasons[projectId]?.trim() ?? ''
    if (decision === 'rejected' && !reason) return toast.push('Enter a rejection reason for the team.', 'err')
    setBusy(true)
    try {
      if (isSupabaseConfigured) {
        if (!supabase) throw new Error('Supabase is not available.')
        const { error } = await supabase.rpc('review_project_idea', { target_project_id: projectId, decision, rejection_reason: decision === 'rejected' ? reason : '' })
        if (error) throw error
        await refreshRemoteData()
      } else {
        const project = state.projects.find((item) => item.id === projectId)
        const assignedFaculty = state.faculty.find((item) => item.id === project?.facultyId)
        if (!project || assignedFaculty?.userId !== user?.id || project.ideaApprovalStatus !== 'pending') throw new Error('Only the assigned Faculty Guide can review a pending idea.')
        setState((previous) => ({ ...previous, projects: previous.projects.map((item) => item.id === projectId ? { ...item, ideaApprovalStatus: decision, ideaRejectionReason: decision === 'rejected' ? reason : undefined } : item) }))
      }
      toast.push(`Project idea ${decision}.`)
    } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to review project idea.', 'err') }
    finally { setBusy(false) }
  }

  async function create() {
    const team = state.teams.find((t) => t.id === teamId)
    const facultyId = team?.facultyId
    if (!team || !facultyId || !user) {
      toast.push('Select a team with an assigned faculty guide.', 'err')
      return
    }
    const id = uid('proj')
    const projectPayload = { id: '', title: title.trim(), domain: domain.trim(), objectives: objectives.trim(), scope: scope.trim(), type: team.projectType, cycleId: team.cycleId, departmentId: team.departmentId, teamId: team.id, facultyId, status: 'planning', startDate: new Date().toISOString().slice(0, 10), endDate }
    if (isSupabaseConfigured) {
      if (!supabase) { toast.push('Supabase is not available.', 'err'); return }
      setBusy(true)
      try {
        const { data, error } = await supabase.rpc('save_project', { payload: projectPayload })
        if (error) throw error
        if (!data?.ok || !data.id) throw new Error('Supabase did not confirm project creation')
        await refreshRemoteData()
        toast.push('Project created')
        setOpen(false)
        nav(`/app/projects/${data.id}`)
      } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to create project', 'err') }
      finally { setBusy(false) }
      return
    }
    setState((prev) => ({
      ...prev,
      projects: [
        ...prev.projects,
        {
          id,
          title: title.trim(),
          domain: domain.trim(),
          // BUGFIX: this branch used to discard whatever the user typed into the
          // Objectives/Scope/End date fields and hardcode placeholder text and a
          // one-year-out end date instead. Use the same user-entered values the
          // Supabase branch above already sends via projectPayload.
          objectives: objectives.trim() || 'To be refined with faculty.',
          scope: scope.trim() || 'Academic demonstration scope.',
          type: team.projectType,
          cycleId: team.cycleId,
          departmentId: team.departmentId,
          teamId: team.id,
          facultyId,
          status: 'planning',
          ideaApprovalStatus: 'pending',
          progress: 0,
          startDate: new Date().toISOString().slice(0, 10),
          endDate,
        },
      ],
    }))
    addAudit(user.id, 'create_project', 'projects', title)
    notify(user.id, 'Project created', title, 'project')
    toast.push('Project created')
    setOpen(false)
    nav(`/app/projects/${id}`)
  }

  return (
    <div>
      <PageHeader title="Projects" actions={<Button onClick={() => setOpen(true)}>New project</Button>} />
      <div className="grid gap-4 md:grid-cols-2">
        {state.projects.map((p) => {
          const risk = computeProjectRisk(p, state)
          return (
            <Link key={p.id} to={`/app/projects/${p.id}`}>
              <Card className="h-full hover:border-teal-600/40">
                <div className="flex justify-between gap-2">
                  <h3 className="font-semibold">{p.title}</h3>
                  <Badge tone={riskTone(risk.level)}>{risk.level}</Badge>
                </div>
                <p className="mt-2 text-sm text-ink-600">{p.domain} · {p.type} · {state.cycles.find((c) => c.id === p.cycleId)?.name}</p>
                <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
                  <div className="h-full bg-teal-600" style={{ width: `${p.progress}%` }} />
                </div>
                <p className="mt-2 text-xs text-ink-400">{p.status} · {p.progress}%</p>
              </Card>
            </Link>
          )
        })}
      </div>
      {(user?.role === 'student' || user?.role === 'team_lead') && myTeams.length > 0 && <section className="mt-6">
        <h2 className="mb-3 text-lg font-semibold">Project idea submission</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {myTeamProjects.map(({ team, project }) => <Card key={team.id}>
            <div className="flex items-center justify-between gap-2"><h3 className="font-semibold">{team.name}</h3><Badge tone={project?.ideaApprovalStatus === 'approved' ? 'green' : project?.ideaApprovalStatus === 'rejected' ? 'rose' : 'blue'}>{project?.ideaApprovalStatus ?? 'not submitted'}</Badge></div>
            {project?.ideaApprovalStatus === 'rejected' && <p className="mt-2 text-sm text-rose-700">Reason: {project.ideaRejectionReason || 'Please revise and resubmit your idea.'}</p>}
            {project?.ideaApprovalStatus !== 'approved' && <div className="mt-3 space-y-2">
              <Field label="Project title"><Input value={ideaTeamId === team.id ? ideaTitle : project?.title ?? ''} onFocus={() => { if (ideaTeamId !== team.id) { setIdeaTeamId(team.id); setIdeaTitle(project?.title ?? ''); setIdeaDescription(project?.objectives ?? '') } }} onChange={(event) => { setIdeaTeamId(team.id); setIdeaTitle(event.target.value) }} /></Field>
              <Field label="Project idea / description"><TextArea rows={3} value={ideaTeamId === team.id ? ideaDescription : project?.objectives ?? ''} onFocus={() => { if (ideaTeamId !== team.id) { setIdeaTeamId(team.id); setIdeaTitle(project?.title ?? ''); setIdeaDescription(project?.objectives ?? '') } }} onChange={(event) => { setIdeaTeamId(team.id); setIdeaDescription(event.target.value) }} /></Field>
              <Button disabled={busy || !(ideaTeamId === team.id ? ideaTitle : project?.title ?? '').trim() || !(ideaTeamId === team.id ? ideaDescription : project?.objectives ?? '').trim()} onClick={() => void submitIdea(team.id)}>{busy ? 'Submitting…' : project ? 'Resubmit idea' : 'Submit idea'}</Button>
            </div>}
          </Card>)}
        </div>
      </section>}
      {pendingIdeas.length > 0 && <section className="mt-6">
        <h2 className="mb-3 text-lg font-semibold">Project ideas awaiting your approval</h2>
        <div className="grid gap-3 md:grid-cols-2">{pendingIdeas.map((project) => <Card key={project.id}>
          <h3 className="font-semibold">{project.title}</h3><p className="mt-2 whitespace-pre-wrap text-sm text-ink-600">{project.objectives}</p><p className="mt-1 text-xs text-ink-400">{state.teams.find((team) => team.id === project.teamId)?.name}</p>
          <Field label="Reason for rejection"><TextArea rows={2} value={rejectionReasons[project.id] ?? ''} onChange={(event) => setRejectionReasons((previous) => ({ ...previous, [project.id]: event.target.value }))} /></Field>
          <div className="mt-3 flex gap-2"><Button disabled={busy} onClick={() => void decideIdea(project.id, 'approved')}>Approve</Button><Button variant="danger" disabled={busy || !rejectionReasons[project.id]?.trim()} onClick={() => void decideIdea(project.id, 'rejected')}>Reject</Button></div>
        </Card>)}</div>
      </section>}
      <Modal open={open} title="Create project" onClose={() => setOpen(false)}>
        <div className="space-y-3">
          <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Domain"><Input value={domain} onChange={(e) => setDomain(e.target.value)} /></Field>
          <Field label="Objectives"><TextArea rows={2} value={objectives} onChange={(e) => setObjectives(e.target.value)} /></Field>
          <Field label="Scope"><TextArea rows={2} value={scope} onChange={(e) => setScope(e.target.value)} /></Field>
          <Field label="End date"><Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} /></Field>
          <Field label="Team">
            <Select value={teamId} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">Select a published team</option>{eligibleTeams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          </Field>
          <Button className="w-full" onClick={() => void create()} disabled={!title.trim() || !teamId || !endDate || busy}>{busy ? 'Creating…' : 'Create'}</Button>
        </div>
      </Modal>
    </div>
  )
}

export function ProjectDetailPage() {
  const { id } = useParams()
  const state = useAppState()
  const project = state.projects.find((p) => p.id === id)
  const toast = useToast()
  const nav = useNavigate()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [domain, setDomain] = useState('')
  const [objectives, setObjectives] = useState('')
  const [scope, setScope] = useState('')
  const [teamId, setTeamId] = useState('')
  const [status, setStatus] = useState<ProjectStatus>('planning')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [busy, setBusy] = useState(false)
  const [conferenceRecommendations, setConferenceRecommendations] = useState<ConferenceRecommendationResult | null>(null)
  const [conferenceError, setConferenceError] = useState('')
  const [conferenceLoading, setConferenceLoading] = useState(false)
  const [milestoneOpen, setMilestoneOpen] = useState(false); const [milestoneId, setMilestoneId] = useState(''); const [milestoneTitle, setMilestoneTitle] = useState(''); const [milestoneDescription, setMilestoneDescription] = useState(''); const [milestoneStart, setMilestoneStart] = useState(''); const [milestoneEnd, setMilestoneEnd] = useState(''); const [milestoneStatus, setMilestoneStatus] = useState<'upcoming' | 'completed' | 'missed'>('upcoming'); const [progressValue, setProgressValue] = useState('')
  useEffect(() => { setConferenceRecommendations(null); setConferenceError('') }, [id])
  if (!project) return <Empty title="Project not found" />
  const currentProject = project
  const risk = computeProjectRisk(project, state)
  const tasks = state.tasks.filter((t) => t.projectId === project.id)
  const ms = state.milestones.filter((m) => m.projectId === project.id)
  const selectedTeam = state.teams.find((team) => team.id === teamId)
  const eligibleTeams = state.teams.filter((team) => team.status !== 'draft')
  const facultyName = state.users.find((item) => item.id === state.faculty.find((faculty) => faculty.id === selectedTeam?.facultyId)?.userId)?.name ?? 'No assigned guide'
  async function loadConferenceRecommendations() {
    if (!isSupabaseConfigured) { setConferenceError('Conference recommendations require a connected AutoPM account.'); return }
    setConferenceLoading(true)
    setConferenceError('')
    try { setConferenceRecommendations(await getConferenceRecommendations(currentProject.id)) }
    catch (error) { setConferenceRecommendations(null); setConferenceError(error instanceof Error ? error.message : 'Conference recommendations are currently unavailable.') }
    finally { setConferenceLoading(false) }
  }
  function beginEdit() {
    setTitle(currentProject.title); setDomain(currentProject.domain); setObjectives(currentProject.objectives); setScope(currentProject.scope); setTeamId(currentProject.teamId); setStatus(currentProject.status); setStartDate(currentProject.startDate); setEndDate(currentProject.endDate); setOpen(true)
  }
  async function save() {
    if (!selectedTeam?.facultyId || !title.trim()) return toast.push('Select a published team with an assigned guide and enter a title.', 'err')
    const payload = { id: currentProject.id, title: title.trim(), domain: domain.trim(), objectives: objectives.trim(), scope: scope.trim(), type: selectedTeam.projectType, cycleId: selectedTeam.cycleId, departmentId: selectedTeam.departmentId, teamId: selectedTeam.id, facultyId: selectedTeam.facultyId, status, startDate, endDate }
    setBusy(true)
    try {
      if (isSupabaseConfigured) {
        if (!supabase) throw new Error('Supabase is not available.')
        const { data, error } = await supabase.rpc('save_project', { payload })
        if (error) throw error
        if (!data?.ok) throw new Error('Supabase did not confirm the project update.')
        await refreshRemoteData()
      } else {
        setState((previous) => ({ ...previous, projects: previous.projects.map((item) => item.id === currentProject.id ? { ...item, ...payload, facultyId: payload.facultyId } : item) }))
      }
      setOpen(false)
      toast.push('Project updated.')
    } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to update project.', 'err') }
    finally { setBusy(false) }
  }
  async function deleteProject() {
    if (!window.confirm('Delete this planning project? This is only available while it has no linked work.')) return
    setBusy(true)
    try {
      if (isSupabaseConfigured) {
        if (!supabase) throw new Error('Supabase is not available.')
        const { error } = await supabase.rpc('delete_planning_project', { project_id: currentProject.id })
        if (error) throw error
        await refreshRemoteData()
      } else {
        setState((previous) => ({ ...previous, projects: previous.projects.filter((item) => item.id !== currentProject.id) }))
      }
      toast.push('Planning project deleted.')
      nav('/app/projects')
    } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to delete project.', 'err') }
    finally { setBusy(false) }
  }
  function editMilestone(milestone?: typeof ms[number]) { setMilestoneId(milestone?.id ?? ''); setMilestoneTitle(milestone?.title ?? ''); setMilestoneDescription(milestone?.description ?? ''); setMilestoneStart(milestone?.startDate ?? ''); setMilestoneEnd(milestone?.endDate ?? milestone?.dueDate ?? ''); setMilestoneStatus(milestone?.status ?? 'upcoming'); setMilestoneOpen(true) }
  async function saveMilestone() { if (!milestoneTitle.trim() || !milestoneEnd) return toast.push('Milestone title and end date are required.', 'err'); setBusy(true); try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('save_milestone', { payload: { id: milestoneId, projectId: currentProject.id, title: milestoneTitle, description: milestoneDescription, startDate: milestoneStart, endDate: milestoneEnd, dueDate: milestoneEnd, status: milestoneStatus } }); if (error) throw error; await refreshRemoteData() } else setState((previous) => ({ ...previous, milestones: milestoneId ? previous.milestones.map((item) => item.id === milestoneId ? { ...item, title: milestoneTitle, description: milestoneDescription, startDate: milestoneStart || undefined, endDate: milestoneEnd, dueDate: milestoneEnd, status: milestoneStatus } : item) : [...previous.milestones, { id: uid('ms'), projectId: currentProject.id, title: milestoneTitle, description: milestoneDescription, startDate: milestoneStart || undefined, endDate: milestoneEnd, dueDate: milestoneEnd, status: milestoneStatus }] })); setMilestoneOpen(false); toast.push('Milestone saved.') } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to save milestone.', 'err') } finally { setBusy(false) } }
  async function deleteMilestone(milestoneIdValue: string) { if (!window.confirm('Delete this milestone?')) return; setBusy(true); try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('delete_milestone', { milestone_id: milestoneIdValue }); if (error) throw error; await refreshRemoteData() } else setState((previous) => ({ ...previous, milestones: previous.milestones.filter((item) => item.id !== milestoneIdValue) })); toast.push('Milestone deleted.') } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to delete milestone.', 'err') } finally { setBusy(false) } }
  async function saveProgress() { const value = Number(progressValue); if (!Number.isInteger(value) || value < 0 || value > 100) return toast.push('Progress must be a whole number from 0 to 100.', 'err'); setBusy(true); try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('update_project_progress', { project_id: currentProject.id, progress_value: value }); if (error) throw error; await refreshRemoteData() } else setState((previous) => ({ ...previous, projects: previous.projects.map((item) => item.id === currentProject.id ? { ...item, progress: value } : item) })); toast.push('Project progress updated.'); setProgressValue('') } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to update progress.', 'err') } finally { setBusy(false) } }
  return (
    <div>
      <PageHeader title={project.title} subtitle={`${project.domain} · ${project.objectives}`} actions={<div className="flex gap-2"><Button variant="outline" onClick={beginEdit}>Edit project</Button>{project.status === 'planning' && <Button variant="danger" disabled={busy} onClick={() => void deleteProject()}>Delete</Button>}</div>} />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card>
          <div className="text-sm text-ink-400">Health</div>
          <div className="mt-1 text-2xl font-semibold capitalize">{risk.level} · {risk.score}</div>
          <ul className="mt-3 list-disc pl-4 text-sm text-ink-600">
            {risk.reasons.map((r) => <li key={r}>{r}</li>)}
          </ul>
        </Card>
        <Card><div className="text-sm text-ink-400">Progress</div><div className="mt-1 text-2xl font-semibold">{project.progress}%</div><div className="mt-2 flex gap-2"><Input type="number" min="0" max="100" placeholder="0–100" value={progressValue} disabled={project.ideaApprovalStatus !== 'approved'} onChange={(event) => setProgressValue(event.target.value)} /><Button disabled={busy || progressValue === '' || project.ideaApprovalStatus !== 'approved'} onClick={() => void saveProgress()}>Update</Button></div></Card>
        <Card>
          <div className="text-sm text-ink-400">Status</div>
          <p className="mt-1 capitalize">{project.status}</p>
          <div className="mt-2"><Badge tone={project.ideaApprovalStatus === 'approved' ? 'green' : project.ideaApprovalStatus === 'rejected' ? 'rose' : 'blue'}>Idea {project.ideaApprovalStatus}</Badge></div>
          {project.ideaApprovalStatus === 'rejected' && <p className="mt-2 text-sm text-rose-700">Guide feedback: {project.ideaRejectionReason}</p>}
          <p className="mt-2 text-sm">Team {state.teams.find((t) => t.id === project.teamId)?.name}</p>
          <p className="text-sm">Cycle {state.cycles.find((c) => c.id === project.cycleId)?.name}</p>
        </Card>
        <Card>
          <div className="text-sm text-ink-400">Scope</div>
          <p className="mt-1 text-sm">{project.scope}</p>
        </Card>
      </div>
      <section className="mt-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold">Conference recommendations</h3><p className="text-xs text-ink-400">Provider-reported information from Conference Partner, a third-party aggregator.</p></div><Button variant="outline" disabled={conferenceLoading} onClick={() => void loadConferenceRecommendations()}>{conferenceLoading ? 'Searching…' : conferenceRecommendations ? 'Refresh recommendations' : 'Find conferences'}</Button></div>
        {conferenceError && <Card><p className="text-sm text-rose-700">{conferenceError}</p><Button className="mt-2" variant="outline" disabled={conferenceLoading} onClick={() => void loadConferenceRecommendations()}>Retry</Button></Card>}
        {conferenceRecommendations?.status === 'no_domain_match' && <Card><p className="text-sm">No Conference Partner research field could be confidently matched to this project’s domain. No domain-specific candidates were returned.</p></Card>}
        {conferenceRecommendations?.status === 'no_candidates' && <Card><p className="text-sm">Conference Partner returned no candidates for the matched research field.</p></Card>}
        {conferenceRecommendations && conferenceRecommendations.candidates.length > 0 && <>
          <p className="mb-2 text-xs text-ink-400">Fetched by AutoPM: {new Date(conferenceRecommendations.fetchedAt).toLocaleString()} · Dates and details below are provider-reported.</p>
          <div className="grid gap-3 md:grid-cols-2">{conferenceRecommendations.candidates.map((candidate) => <Card key={candidate.id}>
            <h4 className="font-semibold">{candidate.name}</h4>
            <dl className="mt-2 space-y-1 text-sm text-ink-600">
              <div><dt className="inline font-medium">Conference date: </dt><dd className="inline">{candidate.conferenceDate ?? 'Not provided'}</dd></div>
              <div><dt className="inline font-medium">Submission deadline: </dt><dd className="inline">{candidate.submissionDeadline ?? 'Not provided'}</dd></div>
              <div><dt className="inline font-medium">Notification date: </dt><dd className="inline">{candidate.notificationDate ?? 'Not provided'}</dd></div>
              <div><dt className="inline font-medium">Location: </dt><dd className="inline">{candidate.location ?? 'Not provided'}</dd></div>
            </dl>
            <p className="mt-2 text-xs text-ink-400">Provider record last updated: {candidate.providerUpdatedAt ?? 'Unknown'}.</p>
            {candidate.relevanceExplanation && <div className="mt-3 rounded-lg bg-slate-50 p-3 text-sm"><div className="text-xs font-medium text-ink-400">AI relevance note</div><p className="mt-1">{candidate.relevanceExplanation}</p></div>}
            <a className="mt-3 inline-block text-sm text-teal-700 underline" href={candidate.sourceUrl} target="_blank" rel="noreferrer">View Conference Partner source</a>
          </Card>)}</div>
        </>}
      </section>
      <div className="mt-6 flex items-center justify-between"><h3 className="font-semibold">Milestones</h3><Button variant="outline" onClick={() => editMilestone()}>Add milestone</Button></div>
      <div className="mt-2 grid gap-2 md:grid-cols-3">
        {ms.map((m) => (
          <Card key={m.id}><div className="font-medium">{m.title}</div>{m.description && <div className="text-sm text-ink-600">{m.description}</div>}<div className="text-sm text-ink-600">{m.startDate ?? '—'} – {m.endDate ?? m.dueDate}</div><Badge tone={m.status === 'missed' ? 'rose' : m.status === 'completed' ? 'green' : 'slate'}>{m.status}</Badge><div className="mt-2 flex gap-2"><Button variant="outline" onClick={() => editMilestone(m)}>Edit</Button><Button variant="danger" disabled={busy} onClick={() => void deleteMilestone(m.id)}>Delete</Button></div></Card>
        ))}
      </div>
      <h3 className="mt-6 font-semibold">Tasks</h3>
      <ul className="mt-2 space-y-2">
        {tasks.map((t) => (
          <li key={t.id} className="flex justify-between rounded-xl border border-line bg-white px-4 py-3 text-sm">
            <span>{t.title}</span>
            <Badge>{t.status.replace('_', ' ')}</Badge>
          </li>
        ))}
      </ul>
      <Modal open={open} title="Edit project" onClose={() => setOpen(false)}>
        <div className="space-y-3"><Field label="Title"><Input value={title} onChange={(event) => setTitle(event.target.value)} /></Field><Field label="Domain"><Input value={domain} onChange={(event) => setDomain(event.target.value)} /></Field><Field label="Objectives"><TextArea rows={3} value={objectives} onChange={(event) => setObjectives(event.target.value)} /></Field><Field label="Scope"><TextArea rows={3} value={scope} onChange={(event) => setScope(event.target.value)} /></Field><Field label="Project status"><Select value={status} onChange={(event) => setStatus(event.target.value as ProjectStatus)}><option value="planning">Planning</option><option value="active" disabled={currentProject.ideaApprovalStatus !== 'approved'}>Active</option><option value="review" disabled={currentProject.ideaApprovalStatus !== 'approved'}>Review</option><option value="completed" disabled={currentProject.ideaApprovalStatus !== 'approved'}>Completed</option><option value="on_hold">On hold</option></Select></Field><Field label="Team"><Select value={teamId} onChange={(event) => setTeamId(event.target.value)}>{eligibleTeams.map((team) => <option key={team.id} value={team.id}>{team.name} · {team.projectType}</option>)}</Select></Field><Field label="Faculty guide"><Input value={facultyName} disabled /></Field><Field label="Start date"><Input type="date" value={startDate} onChange={(event) => setStartDate(event.target.value)} /></Field><Field label="End date"><Input type="date" value={endDate} onChange={(event) => setEndDate(event.target.value)} /></Field><p className="text-xs text-ink-400">Progress is read from the persisted project progress field. Completed and on-hold projects are retained; only unused planning projects can be deleted.</p><Button className="w-full" disabled={busy || !title.trim() || !selectedTeam?.facultyId} onClick={() => void save()}>{busy ? 'Saving…' : 'Save project'}</Button></div>
      </Modal>
      <Modal open={milestoneOpen} title={milestoneId ? 'Edit milestone' : 'New milestone'} onClose={() => setMilestoneOpen(false)}><div className="space-y-3"><Field label="Title"><Input value={milestoneTitle} onChange={(event) => setMilestoneTitle(event.target.value)} /></Field><Field label="Description"><TextArea rows={2} value={milestoneDescription} onChange={(event) => setMilestoneDescription(event.target.value)} /></Field><Field label="Start date"><Input type="date" value={milestoneStart} onChange={(event) => setMilestoneStart(event.target.value)} /></Field><Field label="End date"><Input type="date" value={milestoneEnd} onChange={(event) => setMilestoneEnd(event.target.value)} /></Field><Field label="Status"><Select value={milestoneStatus} onChange={(event) => setMilestoneStatus(event.target.value as typeof milestoneStatus)}><option value="upcoming">Upcoming</option><option value="completed">Completed</option><option value="missed">Missed</option></Select></Field><Button className="w-full" disabled={busy} onClick={() => void saveMilestone()}>Save milestone</Button></div></Modal>
    </div>
  )
}

export function TasksPage() {
  const state = useAppState()
  const user = useSessionUser()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [projectId, setProjectId] = useState('')
  const [ownerStudentId, setOwnerStudentId] = useState('')
  const [priority, setPriority] = useState<Priority>('medium')
  const [deadline, setDeadline] = useState('')
  const [editingId, setEditingId] = useState('')
  const [busy, setBusy] = useState(false)
  const [subtaskTitle, setSubtaskTitle] = useState<Record<string, string>>({})
  const [dependencyTarget, setDependencyTarget] = useState<Record<string, string>>({})

  const eligibleOwners = state.members.filter((member) => state.teams.find((team) => team.id === member.teamId)?.id === state.projects.find((project) => project.id === projectId)?.teamId).map((member) => state.students.find((student) => student.id === member.studentRecordId)).filter((student): student is NonNullable<typeof student> => Boolean(student))
  // BUGFIX: the "Project" picker used to list every project in the system, including ones
  // the signed-in user has no relationship to at all. Scope it the same way Supabase RLS
  // scopes `tasks project write` in production.
  const selectableProjects = state.projects.filter((p) => canAccessProjectLocally(user, p.id, state))

  async function add() {
    if (!projectId || !ownerStudentId || !user) return
    if (state.projects.find((project) => project.id === projectId)?.ideaApprovalStatus !== 'approved') {
      toast.push('The Faculty Guide must approve this project idea before task work can proceed.', 'err')
      return
    }
    // BUGFIX: local-demo mode previously wrote the task with no authorization check at all.
    // Mirror what `save_task`'s RLS enforces in Supabase mode: the actor must actually have
    // access to this project, and the chosen owner must actually be a member of its team.
    if (!isSupabaseConfigured) {
      if (!canAccessProjectLocally(user, projectId, state)) {
        toast.push('You do not have access to this project', 'err')
        return
      }
      if (!eligibleOwners.some((owner) => owner.id === ownerStudentId)) {
        toast.push('Task owner must be a member of this project\u2019s team', 'err')
        return
      }
    }
    const existing = state.tasks.find((task) => task.id === editingId)
    const payload = { id: editingId, projectId, title, description, ownerStudentId, priority, deadline, status: existing?.status ?? 'todo', progress: existing?.progress ?? 0 }
    if (isSupabaseConfigured) { setBusy(true); try { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('save_task', { payload }); if (error) throw error; await refreshRemoteData(); toast.push(editingId ? 'Task updated' : 'Task created'); setOpen(false); setEditingId('') } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to save task', 'err') } finally { setBusy(false) }; return }
    setState((prev) => ({
      ...prev,
      tasks: editingId ? prev.tasks.map((task) => task.id === editingId ? { ...task, ...payload, id: editingId } : task) : [...prev.tasks, {
        id: uid('task'),
        projectId,
        title,
        description,
        ownerStudentId,
        priority,
        deadline,
        status: 'todo',
        progress: 0,
      }],
    }))
    const recipient = state.students.find((student) => student.id === ownerStudentId)?.userId
    if (recipient) notify(recipient, 'Task assigned', title, 'task')
    toast.push('Task created')
    setOpen(false)
  }

  async function setStatus(id: string, status: TaskStatus) {
    const task = state.tasks.find((item) => item.id === id); if (!task) return
    if (state.projects.find((project) => project.id === task.projectId)?.ideaApprovalStatus !== 'approved') {
      toast.push('The Faculty Guide must approve this project idea before task work can proceed.', 'err')
      return
    }
    if (isSupabaseConfigured) { try { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('save_task', { payload: { ...task, description: task.description ?? '', status, progress: status === 'done' ? 100 : task.progress } }); if (error) throw error; await refreshRemoteData() } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to update task', 'err') }; return }
    setState((prev) => ({
      ...prev,
      tasks: prev.tasks.map((t) => t.id === id ? { ...t, status, progress: status === 'done' ? 100 : t.progress } : t),
    }))
  }
  async function saveSubtask(taskId: string, subtask?: { id: string; title: string; done: boolean }, done = false) {
    const titleValue = subtask?.title ?? subtaskTitle[taskId]?.trim(); if (!titleValue) return
    const payload = { id: subtask?.id ?? '', taskId, title: titleValue, done }
    try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('save_subtask', { payload }); if (error) throw error; await refreshRemoteData() } else { setState((previous) => ({ ...previous, subtasks: subtask ? previous.subtasks.map((item) => item.id === subtask.id ? { ...item, done } : item) : [...previous.subtasks, { id: uid('sub'), taskId, title: titleValue, done: false }] })) }; setSubtaskTitle((previous) => ({ ...previous, [taskId]: '' })) } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to save subtask', 'err') }
  }
  async function removeSubtask(subtaskId: string) { try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('delete_subtask', { subtask_id: subtaskId }); if (error) throw error; await refreshRemoteData() } else setState((previous) => ({ ...previous, subtasks: previous.subtasks.filter((item) => item.id !== subtaskId) })) } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to delete subtask', 'err') } }
  async function removeTask(taskId: string) { if (!window.confirm('Delete this task and its subtasks?')) return; try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('delete_task', { task_id: taskId }); if (error) throw error; await refreshRemoteData() } else setState((previous) => ({ ...previous, tasks: previous.tasks.filter((item) => item.id !== taskId), subtasks: previous.subtasks.filter((item) => item.taskId !== taskId) })) } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to delete task', 'err') } }
  async function saveDependency(taskId: string) { const prerequisiteId=dependencyTarget[taskId]; if (!prerequisiteId) return; try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); const { error }=await supabase.rpc('save_task_dependency',{target_task_id:taskId,prerequisite_task_id:prerequisiteId}); if(error)throw error; await refreshRemoteData() } else setState((previous)=>({...previous,dependencies:[...previous.dependencies,{id:uid('dep'),taskId,dependsOnTaskId:prerequisiteId}]})); setDependencyTarget((previous)=>({...previous,[taskId]:''})) } catch(error){toast.push(error instanceof Error?error.message:'Unable to add dependency','err')} }
  async function removeDependency(dependencyId:string){try{if(isSupabaseConfigured){if(!supabase)throw new Error('Supabase is not available.');const {error}=await supabase.rpc('delete_task_dependency',{dependency_id:dependencyId});if(error)throw error;await refreshRemoteData()}else setState((previous)=>({...previous,dependencies:previous.dependencies.filter((item)=>item.id!==dependencyId)}))}catch(error){toast.push(error instanceof Error?error.message:'Unable to remove dependency','err')}}

  return (
    <div>
      <PageHeader title="Tasks" actions={<Button onClick={() => { setEditingId(''); setTitle(''); setDescription(''); setProjectId(''); setOwnerStudentId(''); setPriority('medium'); setDeadline(''); setOpen(true) }}>Add task</Button>} />
      <div className="grid gap-3">
        {state.tasks.map((t) => (
          <Card key={t.id} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="font-medium">{t.title}</div>
              {t.description && <div className="text-sm text-ink-600">{t.description}</div>}
              <div className="text-xs text-ink-400">{t.priority} · due {t.deadline} · {t.progress}%</div>
              {state.dependencies.some((d) => d.taskId === t.id) ? <Badge tone="amber">has dependency</Badge> : null}
            </div>
            <Select className="max-w-40" value={t.status} disabled={state.projects.find((project) => project.id === t.projectId)?.ideaApprovalStatus !== 'approved'} onChange={(e) => setStatus(t.id, e.target.value as TaskStatus)}>
              <option value="todo">To do</option>
              <option value="in_progress">In progress</option>
              <option value="blocked">Blocked</option>
              <option value="done">Done</option>
            </Select>
            <Button variant="outline" onClick={() => { setEditingId(t.id); setTitle(t.title); setDescription(t.description ?? ''); setProjectId(t.projectId); setOwnerStudentId(t.ownerStudentId); setPriority(t.priority); setDeadline(t.deadline); setOpen(true) }}>Edit</Button>
            <Button variant="danger" onClick={() => void removeTask(t.id)}>Delete</Button>
            <div className="w-full space-y-1 border-t border-line pt-2">{state.subtasks.filter((subtask) => subtask.taskId === t.id).map((subtask) => <div key={subtask.id} className="flex gap-2 text-sm"><input type="checkbox" checked={subtask.done} onChange={(event) => void saveSubtask(t.id, subtask, event.target.checked)} /><span className={subtask.done ? 'line-through text-ink-400' : ''}>{subtask.title}</span><button className="text-teal-700" onClick={()=>{const value=window.prompt('Rename subtask',subtask.title);if(value?.trim())void saveSubtask(t.id,{...subtask,title:value.trim()},subtask.done)}}>Edit</button><button className="text-rose-600" onClick={() => void removeSubtask(subtask.id)}>Delete</button></div>)}<div className="flex gap-2"><Input value={subtaskTitle[t.id] ?? ''} placeholder="Add subtask" onChange={(event) => setSubtaskTitle((previous) => ({ ...previous, [t.id]: event.target.value }))} /><Button variant="outline" onClick={() => void saveSubtask(t.id)}>Add</Button></div></div>
            <div className="w-full space-y-1 border-t border-line pt-2 text-sm"><b>Dependencies</b>{state.dependencies.filter((dependency)=>dependency.taskId===t.id).map((dependency)=><div key={dependency.id} className="flex gap-2">{state.tasks.find((task)=>task.id===dependency.dependsOnTaskId)?.title}<button className="text-rose-600" onClick={()=>void removeDependency(dependency.id)}>Remove</button></div>)}<div className="flex gap-2"><Select value={dependencyTarget[t.id]??''} onChange={(event)=>setDependencyTarget((previous)=>({...previous,[t.id]:event.target.value}))}><option value="">Add prerequisite</option>{state.tasks.filter((task)=>task.projectId===t.projectId&&task.id!==t.id&&!state.dependencies.some((dependency)=>dependency.taskId===t.id&&dependency.dependsOnTaskId===task.id)).map((task)=><option key={task.id} value={task.id}>{task.title}</option>)}</Select><Button variant="outline" disabled={!dependencyTarget[t.id]} onClick={()=>void saveDependency(t.id)}>Add</Button></div></div>
          </Card>
        ))}
      </div>
      <Modal open={open} title={editingId ? 'Edit task' : 'New task'} onClose={() => setOpen(false)}>
        <div className="space-y-3">
          <Field label="Title"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
          <Field label="Details"><TextArea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
          <Field label="Project">
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              {selectableProjects.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              <option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option>
            </Select>
          </Field>
          <Field label="Due date"><Input type="date" value={deadline} onChange={(e) => setDeadline(e.target.value)} /></Field>
          <Field label="Owner"><Select value={ownerStudentId} onChange={(e) => setOwnerStudentId(e.target.value)}><option value="">Select a team member</option>{eligibleOwners.map((student) => <option key={student.id} value={student.id}>{student.name}</option>)}</Select></Field>
          <Button onClick={() => void add()} disabled={!title || !projectId || !ownerStudentId || !deadline || busy}>{busy ? 'Saving…' : 'Save'}</Button>
        </div>
      </Modal>
    </div>
  )
}

export function ReportsPage() {
  const state = useAppState()
  const user = useSessionUser()
  const toast = useToast()
  const [projectId, setProjectId] = useState('')
  const project = state.projects.find((item) => item.id === projectId)
  const [content, setContent] = useState('')
  const [drafting, setDrafting] = useState(false)
  const [aiReports, setAiReports] = useState<StoredWeeklyPerformanceReport[]>([])
  const [aiReportsLoading, setAiReportsLoading] = useState(false)
  const [aiReportBusy, setAiReportBusy] = useState(false)
  const [aiReportError, setAiReportError] = useState('')
  const currentPeriod = currentUtcWeekPeriod()
  const reportStudent = state.students.find((student) => student.userId === user?.id)
  const isProjectMember = Boolean((user?.role === 'student' || user?.role === 'team_lead') && project && reportStudent && state.members.some((member) => member.teamId === project.teamId && member.studentRecordId === reportStudent.id))
  const isAssignedGuide = Boolean(project && user?.role === 'faculty' && state.faculty.some((faculty) => faculty.id === project.facultyId && faculty.userId === user.id))
  const mayGenerateAiReport = isProjectMember || isAssignedGuide
  const currentPeriodReportExists = aiReports.some((report) => report.period_start === currentPeriod.periodStart && report.period_end === currentPeriod.periodEnd)

  useEffect(() => {
    let active = true
    setAiReports([])
    setAiReportError('')
    if (!projectId || !isSupabaseConfigured) return () => { active = false }
    setAiReportsLoading(true)
    void listWeeklyPerformanceReports(projectId).then((reports) => {
      if (active) setAiReports(reports)
    }).catch((error) => {
      if (active) setAiReportError(error instanceof Error ? error.message : 'Unable to load AI performance reports.')
    }).finally(() => {
      if (active) setAiReportsLoading(false)
    })
    return () => { active = false }
  }, [projectId])

  async function generateAiPerformanceReport() {
    if (!project || !mayGenerateAiReport) return
    setAiReportBusy(true)
    setAiReportError('')
    try {
      await generateWeeklyPerformanceReport(project.id, currentPeriod)
      setAiReports(await listWeeklyPerformanceReports(project.id))
    } catch (error) {
      setAiReportError(error instanceof Error ? error.message : 'Unable to generate the AI performance report.')
    } finally { setAiReportBusy(false) }
  }

  async function draftWithAi() {
    if (!project) return
    setDrafting(true)
    try {
      const previousReport = state.reports
        .filter((report) => report.projectId === project.id)
        .sort((a, b) => b.submittedAt.localeCompare(a.submittedAt))[0]
      setContent(await reportFromTasks(project, state.tasks.filter((task) => task.projectId === project.id), previousReport))
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Unable to draft report', 'err')
    } finally {
      setDrafting(false)
    }
  }

  function submit() {
    if (!project || !user) return
    if (isSupabaseConfigured) { void (async () => { try { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('save_weekly_report', { payload: { id: '', projectId: project.id, weekOf: new Date().toISOString().slice(0, 10), content, status: 'submitted' } }); if (error) throw error; await refreshRemoteData(); toast.push('Report submitted'); setContent('') } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to submit report', 'err') } })(); return }
    const id = uid('rep')
    setState((prev) => ({
      ...prev,
      reports: [{
        id,
        projectId: project.id,
        weekOf: new Date().toISOString().slice(0, 10),
        submittedBy: user!.id,
        content,
        status: 'submitted',
        submittedAt: new Date().toISOString(),
      }, ...prev.reports],
    }))
    const facultyUserId = state.faculty.find((faculty) => faculty.id === project.facultyId)?.userId
    if (facultyUserId) notify(facultyUserId, 'Weekly report submitted', `${user.name} submitted a report.`, 'report')
    toast.push('Report submitted')
    setContent('')
  }

  return (
    <div>
      <PageHeader title="Weekly reports" subtitle="Submit work logs for faculty review." />
      <Card>
        <Field label="Project"><Select value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">Select a project</option>{state.projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</Select></Field>
        <Field label="This week's narrative">
          <TextArea rows={5} value={content} onChange={(e) => setContent(e.target.value)} />
        </Field>
        <div className="mt-3 flex gap-2">
          <Button variant="outline" disabled={drafting || !project} onClick={() => void draftWithAi()}>{drafting ? 'Drafting…' : 'Draft with AI'}</Button>
          <Button onClick={submit} disabled={!content.trim() || !project}>Submit</Button>
        </div>
      </Card>
      <div className="mt-4 space-y-3">
        {state.reports.map((r) => (
          <Card key={r.id}>
            <div className="flex justify-between">
              <div className="text-sm text-ink-400">Week of {r.weekOf}</div>
              <Badge tone={r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'rose' : 'blue'}>{r.status}</Badge>
            </div>
            <p className="mt-2 text-sm">{r.content}</p>
          </Card>
        ))}
      </div>
      <section className="mt-7 border-t border-line pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="font-semibold">AI Weekly Performance Analysis</h2><p className="text-xs text-ink-400">Separate from the student-submitted weekly report. Period: {currentPeriod.periodStart} through {currentPeriod.periodEnd} UTC (Monday–Sunday).</p></div>
          {mayGenerateAiReport && <Button variant="outline" disabled={!project || aiReportBusy || aiReportsLoading || currentPeriodReportExists || !isSupabaseConfigured} onClick={() => void generateAiPerformanceReport()}>{aiReportBusy ? 'Generating…' : currentPeriodReportExists ? 'This week’s analysis is saved' : 'Generate this week’s analysis'}</Button>}
        </div>
        {!project && <p className="mt-3 text-sm text-ink-500">Select a project to view its saved AI performance analyses.</p>}
        {!isSupabaseConfigured && project && <p className="mt-3 text-sm text-ink-500">Persisted AI performance reports require a Supabase connection.</p>}
        {aiReportError && <p className="mt-3 text-sm text-rose-700">{aiReportError}</p>}
        {aiReportsLoading && <p className="mt-3 text-sm text-ink-500">Loading saved AI analyses…</p>}
        {project && isSupabaseConfigured && !aiReportsLoading && aiReports.length === 0 && !aiReportError && <p className="mt-3 text-sm text-ink-500">No AI performance analysis has been saved for this project yet.</p>}
        <div className="mt-3 space-y-3">{aiReports.map((record) => {
          const analysis = record.report
          return <Card key={record.id}>
            <div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-medium">AI weekly snapshot</h3><p className="text-xs text-ink-400">Reporting period: {record.period_start} – {record.period_end} UTC · Data snapshot: {new Date(analysis.snapshot_at).toLocaleString()} · Generated: {new Date(record.generated_at).toLocaleString()}</p></div><Badge>AI analysis</Badge></div>
            <p className="mt-3 text-sm">{analysis.summary}</p>
            <div className="mt-3 grid gap-2 text-sm sm:grid-cols-3"><div>Tasks: {analysis.task_snapshot.total}</div><div>Todo: {analysis.task_snapshot.todo}</div><div>In progress: {analysis.task_snapshot.in_progress}</div><div>Blocked: {analysis.task_snapshot.blocked}</div><div>Done: {analysis.task_snapshot.done}</div><div>Currently overdue: {analysis.task_snapshot.overdue}</div><div>Average task progress: {analysis.task_snapshot.task_progress_average === null ? 'Unavailable' : `${analysis.task_snapshot.task_progress_average}%`}</div></div>
            <p className="mt-3 text-sm"><span className="font-medium">Progress assessment: </span>{analysis.progress_assessment}</p>
            <p className="mt-2 text-sm"><span className="font-medium">Risk snapshot: </span>{analysis.risk_summary.available ? `${analysis.risk_summary.level} · score ${analysis.risk_summary.score}${analysis.risk_summary.updated_at ? ` · updated ${new Date(analysis.risk_summary.updated_at).toLocaleString()}` : ''}${analysis.risk_summary.reasons.length ? ` · ${analysis.risk_summary.reasons.join('; ')}` : ''}` : analysis.risk_summary.message}</p>
            {analysis.blocked_items.length > 0 && <div className="mt-3"><h4 className="text-sm font-medium">Currently blocked</h4><ul className="list-disc pl-5 text-sm">{analysis.blocked_items.map((item) => <li key={item.task_id}>{item.title}: {item.explanation}</li>)}</ul></div>}
            {analysis.overdue_items.length > 0 && <div className="mt-3"><h4 className="text-sm font-medium">Currently overdue at snapshot</h4><ul className="list-disc pl-5 text-sm">{analysis.overdue_items.map((item) => <li key={item.task_id}>{item.title} (deadline {item.deadline}): {item.explanation}</li>)}</ul></div>}
            <div className="mt-3 rounded-lg bg-slate-50 p-3"><h4 className="text-sm font-medium">{analysis.ai_analysis.label}</h4>{analysis.ai_analysis.next_actions.length ? <ul className="mt-1 list-disc pl-5 text-sm">{analysis.ai_analysis.next_actions.map((action) => <li key={action}>{action}</li>)}</ul> : <p className="mt-1 text-sm">No additional action was selected from the supplied snapshot.</p>}</div>
          </Card>
        })}</div>
      </section>
    </div>
  )
}

export function ReviewsPage() {
  const state = useAppState()
  const user = useSessionUser()
  const toast = useToast()
  const [scores, setScores] = useState<Record<string, Record<string, string>>>({})
  const [feedback, setFeedback] = useState<Record<string, string>>({})
  const [submitting, setSubmitting] = useState('')
  const faculty = state.faculty.find((item) => item.userId === user?.id)
  const pending = state.reports.filter((report) => report.status === 'submitted' && state.projects.some((project) => project.id === report.projectId && project.facultyId === faculty?.id))
  const evaluationAssignments = (state.reviewPanelFaculty ?? []).filter((assignment) => assignment.facultyId === faculty?.id).flatMap((assignment) => {
    const panel = state.reviewPanels?.find((item) => item.id === assignment.panelId)
    const round = state.reviewRounds?.find((item) => item.id === panel?.reviewRoundId)
    if (!panel || !round || !['locked', 'in_progress'].includes(round.status)) return []
    return (state.reviewPanelProjects ?? []).filter((item) => item.panelId === panel.id).map((item) => ({ panel, round, project: state.projects.find((project) => project.id === item.projectId) })).filter((item): item is { panel: NonNullable<typeof panel>; round: NonNullable<typeof round>; project: NonNullable<typeof item.project> } => Boolean(item.project))
  })
  async function submitEvaluation(roundId: string, panelId: string, projectId: string) {
    const key = `${panelId}:${projectId}`
    const criteria = (state.reviewCriteria ?? []).filter((item) => item.reviewRoundId === roundId)
    const values = scores[key] ?? {}
    if (criteria.length === 0) return toast.push('This review has no configured rubric criteria.', 'err')
    if (criteria.some((criterion) => values[criterion.id] === '' || values[criterion.id] == null || Number(values[criterion.id]) < 0 || Number(values[criterion.id]) > criterion.maxScore)) return toast.push('Enter a valid score for every criterion.', 'err')
    if (!supabase) return toast.push('Configure Supabase to submit evaluations.', 'err')
    setSubmitting(key)
    try {
      const payload = Object.fromEntries(criteria.map((criterion) => [criterion.id, Number(values[criterion.id])]))
      const { error } = await supabase.rpc('submit_review_evaluation', { round_id: roundId, panel_id: panelId, project_id: projectId, scores: payload, feedback: feedback[key] ?? '', submit: true })
      if (error) throw error
      await refreshRemoteData()
      toast.push('Evaluation submitted.')
    } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to submit evaluation.', 'err') }
    finally { setSubmitting('') }
  }
  function decide(id: string, decision: 'approved' | 'rejected') {
    const faculty = state.faculty.find((item) => item.userId === user?.id)
    const report = state.reports.find((item) => item.id === id)
    if (!faculty || !report) return
    if (isSupabaseConfigured) { void (async () => { try { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('review_weekly_report', { report_id: id, decision, feedback: decision === 'approved' ? 'On track. Continue the current plan.' : 'Please quantify blockers and attach evidence.' }); if (error) throw error; await refreshRemoteData(); toast.push(`Report ${decision}`) } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to review report', 'err') } })(); return }
    setState((prev) => ({
      ...prev,
      reports: prev.reports.map((r) => r.id === id ? { ...r, status: decision } : r),
      reviews: [{
        id: uid('rev'),
        reportId: id,
        facultyId: faculty.id,
        decision,
        feedback: decision === 'approved' ? 'On track. Continue the current plan.' : 'Please quantify blockers and attach evidence.',
        createdAt: new Date().toISOString(),
      }, ...prev.reviews],
    }))
    notify(report.submittedBy, 'Faculty feedback', `Report ${decision}.`, 'feedback')
    toast.push(`Report ${decision}`)
  }
  return (
    <div>
      <PageHeader title="Faculty reviews" />
      <h3 className="mb-2 font-semibold">Review evaluations</h3>
      {evaluationAssignments.length === 0 ? <Card className="mb-5 text-sm text-ink-500">No locked review-panel assignments are awaiting your evaluation.</Card> : evaluationAssignments.map(({ panel, round, project }) => {
        const key = `${panel.id}:${project.id}`
        const criteria = (state.reviewCriteria ?? []).filter((item) => item.reviewRoundId === round.id)
        const submitted = (state.reviewEvaluations ?? []).find((item) => item.panelId === panel.id && item.projectId === project.id && item.facultyId === faculty?.id && item.status === 'submitted')
        return <Card key={key} className="mb-3"><div className="flex justify-between"><div><h4 className="font-medium">{project.title}</h4><p className="text-xs text-ink-400">{round.name} · {panel.name}</p></div><Badge tone={submitted ? 'green' : 'amber'}>{submitted ? 'submitted' : 'pending'}</Badge></div>{criteria.map((criterion) => <Field key={criterion.id} label={`${criterion.title} (max ${criterion.maxScore})`}><Input type="number" min="0" max={criterion.maxScore} disabled={Boolean(submitted)} value={scores[key]?.[criterion.id] ?? submitted?.scores[criterion.id] ?? ''} onChange={(event) => setScores((previous) => ({ ...previous, [key]: { ...previous[key], [criterion.id]: event.target.value } }))} /></Field>)}<Field label="Feedback"><TextArea rows={3} disabled={Boolean(submitted)} value={feedback[key] ?? submitted?.feedback ?? ''} onChange={(event) => setFeedback((previous) => ({ ...previous, [key]: event.target.value }))} /></Field><Button disabled={Boolean(submitted) || submitting === key || criteria.length === 0} onClick={() => void submitEvaluation(round.id, panel.id, project.id)}>{submitting === key ? 'Submitting…' : submitted ? 'Submitted' : 'Submit evaluation'}</Button></Card>
      })}
      <h3 className="mb-2 mt-6 font-semibold">Weekly report reviews</h3>
      {pending.length === 0 ? <Empty title="No pending reviews" /> : pending.map((r) => (
        <Card key={r.id} className="mb-3">
          <p className="text-sm">{r.content}</p>
          <div className="mt-3 flex gap-2">
            <Button onClick={() => decide(r.id, 'approved')}>Approve</Button>
            <Button variant="danger" onClick={() => decide(r.id, 'rejected')}>Reject</Button>
          </div>
        </Card>
      ))}
    </div>
  )
}

export function RiskPage() {
  const state = useAppState()
  const user = useSessionUser()
  const toast = useToast()
  const risks = useMemo(() => refreshRisks(state), [state])
  // BUGFIX: 'team_lead' was in this page's nav roles, but save_project_risk() only ever
  // authorizes admin, the project's active coordinator, or the project's assigned faculty --
  // a team lead has neither, so clicking "Recalculate" always failed with a 42501 error.
  // Rather than show an action that can never succeed for this role, keep the page
  // (risk visibility is still useful to a team lead) but hide the button for them.
  const canRecalculate = Boolean(user && user.role !== 'team_lead')
  return (
    <div>
      <PageHeader title="Project risk" subtitle="Explainable scores from overdue work, milestones, progress, blockers, and reports." actions={
        canRecalculate ? <Button onClick={() => { void (async () => { const next=refreshRisks(state); try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); for (const risk of next) { const { error }=await supabase.rpc('save_project_risk',{payload:{projectId:risk.projectId,level:risk.level,score:risk.score,reasons:risk.reasons}}); if(error) throw error } await refreshRemoteData() } else setState((prev) => ({ ...prev, risks: refreshRisks(prev) })); toast.push('Risks refreshed') } catch(error){toast.push(error instanceof Error?error.message:'Unable to refresh risks','err')} })() }}>Recalculate</Button> : undefined
      } />
      <div className="grid gap-4 md:grid-cols-2">
        {risks.map((r) => {
          const p = state.projects.find((x) => x.id === r.projectId)!
          return (
            <Card key={r.projectId}>
              <div className="flex justify-between">
                <h3 className="font-semibold">{p.title}</h3>
                <Badge tone={riskTone(r.level)}>{r.level} · {r.score}</Badge>
              </div>
              <ul className="mt-3 list-disc pl-4 text-sm text-ink-600">
                {r.reasons.map((x) => <li key={x}>{x}</li>)}
              </ul>
            </Card>
          )
        })}
      </div>
    </div>
  )
}

const AI_KIND_LABELS: Record<AiRequestKind, string> = {
  plan: 'Project plan',
  tasks: 'Task suggestions',
  report: 'Weekly report',
  summary: 'Summary',
  minutes: 'Minutes',
  docs: 'Documentation',
  abstract: 'Abstract',
  progress: 'Progress',
  recommend: 'Recommendations',
}

export function AiPage() {
  const user = useSessionUser()
  const state = useAppState()
  const [kind, setKind] = useState<AiRequestKind>('plan')
  const [out, setOut] = useState('Choose a request type to generate a response.')
  const [loading, setLoading] = useState(false)
  const toast = useToast()
  // Only the request types this role is allowed to ask for (PRD §9: Student AI, Faculty AI,
  // Coordinator AI, etc. are distinct tools, not one generic assistant).
  const allowedKinds = user ? AI_KINDS_BY_ROLE[user.role] : []
  async function run(nextKind: AiRequestKind) {
    if (!user) return
    setKind(nextKind)
    setLoading(true)
    try {
      // Context is built from THIS user's own project/team/department data only — never a
      // fixed string — so the response can't reflect information outside their scope.
      setOut(await generateAi(nextKind, buildAiContext(user, state, nextKind)))
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'AI request failed', 'err')
    } finally {
      setLoading(false)
    }
  }
  return (
    <div>
      <PageHeader title="AI assistant" subtitle="Responses are generated by the secured server-side provider, scoped to your own role and project." />
      <div className="mb-4 flex flex-wrap gap-2">
        {allowedKinds.map((k) => (
          <Button key={k} disabled={loading} variant={kind === k ? 'primary' : 'outline'} onClick={() => void run(k)}>{AI_KIND_LABELS[k]}</Button>
        ))}
      </div>
      <Card>
        <pre className="whitespace-pre-wrap font-sans text-sm leading-6">{loading ? 'Generating…' : out}</pre>
      </Card>
    </div>
  )
}

export function PublicationsPage() {
  const state = useAppState()
  const user = useSessionUser()
  const toast = useToast(); const [open,setOpen]=useState(false); const [editing,setEditing]=useState(''); const [form,setForm]=useState<Record<string,string>>({projectId:'',title:'',authors:'',venue:'',doi:'',submissionDate:'',publicationDate:'',abstractDeadline:'',submissionDeadline:'',status:'draft'})
  const [uploadingId,setUploadingId]=useState('')
  const edit=(p?:typeof state.publications[number])=>{setEditing(p?.id??'');setForm(p?{projectId:p.projectId,title:p.title,authors:p.authors,venue:p.venue,doi:p.doi??'',submissionDate:p.submissionDate,publicationDate:p.publicationDate??'',abstractDeadline:p.abstractDeadline??'',submissionDeadline:p.submissionDeadline??'',status:p.status}:{projectId:'',title:'',authors:'',venue:'',doi:'',submissionDate:'',publicationDate:'',abstractDeadline:'',submissionDeadline:'',status:'draft'});setOpen(true)}
  // BUGFIX: status transitions used to be unrestricted for any team member in both the
  // Supabase RPC and this local-demo branch. Team members (non-Faculty-Guide) can't move a
  // record's status into accepted/published -- only the assigned Faculty Guide (or a
  // privileged role) can, matching the fixed save_publication RPC. Re-saving a record whose
  // status isn't changing (e.g. attaching the acceptance mail after faculty already verified
  // it) is still allowed, so that workflow doesn't break.
  const EARLY_PUBLICATION_STATUSES = ['draft','submitted','under_review']
  const canVerify = form.projectId ? isProjectFaculty(user, form.projectId, state) : false
  const currentStatus = editing ? (state.publications.find(p=>p.id===editing)?.status ?? 'draft') : 'draft'
  const statusLocked = Boolean(editing) && !canVerify && !EARLY_PUBLICATION_STATUSES.includes(currentStatus)
  const statusOptions = canVerify ? ['draft','submitted','under_review','accepted','published'] : (statusLocked ? [currentStatus] : EARLY_PUBLICATION_STATUSES)
  const save=async()=>{
    const statusChanging = form.status !== currentStatus
    if(!canVerify && statusChanging && !EARLY_PUBLICATION_STATUSES.includes(form.status)){toast.push('Only the assigned Faculty Guide may verify or publish this record.','err');return}
    try{if(isSupabaseConfigured){if(!supabase)throw new Error('Supabase is not available.');const {error}=await supabase.rpc('save_publication',{payload:{id:editing,...form}});if(error)throw error;await refreshRemoteData()}else setState(prev=>({...prev,publications:editing?prev.publications.map(p=>p.id===editing?{...p,...form,status:form.status as typeof p.status}:p):[...prev.publications,{id:uid('pub'),...form,status:form.status as 'draft'} as unknown as Publication]}));setOpen(false);toast.push('Publication saved.')}catch(error){toast.push(error instanceof Error?error.message:'Unable to save publication.','err')}
  }
  const remove=async(id:string)=>{
    const record=state.publications.find(p=>p.id===id)
    if(record && !isProjectFaculty(user,record.projectId,state)){toast.push('Only the assigned Faculty Guide may delete this publication.','err');return}
    if(!window.confirm('Delete this publication?'))return
    try{if(isSupabaseConfigured){if(!supabase)throw new Error('Supabase is not available.');const {error}=await supabase.rpc('delete_publication',{record_id:id});if(error)throw error;await refreshRemoteData()}else setState(prev=>({...prev,publications:prev.publications.filter(p=>p.id!==id)}));toast.push('Publication deleted.')}catch(error){toast.push(error instanceof Error?error.message:'Unable to delete publication.','err')}
  }

  // Ties an upload specifically to "acceptance mail" for one publication, rather than
  // the generic project-scoped upload on the Files page (PRD §15).
  async function attachAcceptanceMail(pub: typeof state.publications[number], file: File) {
    if (!user) return
    setUploadingId(pub.id)
    try {
      const storagePath = `${user.id}/${crypto.randomUUID()}-${file.name}`
      if (isSupabaseConfigured) {
        if (!supabase) throw new Error('Supabase is not available.')
        const { error: uploadError } = await supabase.storage.from('project-files').upload(storagePath, file, { upsert: false })
        if (uploadError) throw uploadError
        const { data: fileData, error: metadataError } = await supabase.rpc('save_uploaded_file', { payload: { name: file.name, mime: file.type, size: file.size, relatedType: 'publication', relatedId: pub.id, storagePath } })
        if (metadataError) { await supabase.storage.from('project-files').remove([storagePath]); throw metadataError }
        const { error: linkError } = await supabase.rpc('save_publication', { payload: { id: pub.id, projectId: pub.projectId, title: pub.title, authors: pub.authors, venue: pub.venue, doi: pub.doi, submissionDate: pub.submissionDate, publicationDate: pub.publicationDate, abstractDeadline: pub.abstractDeadline, submissionDeadline: pub.submissionDeadline, status: pub.status, acceptanceMailFileId: fileData.id } })
        if (linkError) throw linkError
        await refreshRemoteData()
      } else {
        const fileId = uid('file')
        setState((prev) => ({
          ...prev,
          files: [{ id: fileId, name: file.name, mime: file.type, size: file.size, relatedType: 'publication', relatedId: pub.id, uploadedBy: user.id, storagePath, createdAt: new Date().toISOString() }, ...prev.files],
          publications: prev.publications.map((p) => (p.id === pub.id ? { ...p, acceptanceMailFileId: fileId } : p)),
        }))
      }
      toast.push('Acceptance mail attached.')
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Unable to attach acceptance mail.', 'err')
    } finally {
      setUploadingId('')
    }
  }

  return (
    <div>
      <PageHeader title="Publications" actions={<Button onClick={()=>edit()}>Add publication</Button>} />
      <div className="grid gap-3">
        {state.publications.map((p) => (
          <Card key={p.id}>
            <div className="flex justify-between gap-2">
              <h3 className="font-semibold">{p.title}</h3>
              <Badge tone="blue">{p.status.replace('_', ' ')}</Badge>
            </div>
            <p className="mt-1 text-sm text-ink-600">{p.authors}</p>
            <p className="text-sm">{p.venue} {p.doi ? `· ${p.doi}` : ''}</p>
            {(p.abstractDeadline || p.submissionDeadline) && (
              <p className="mt-1 text-xs text-ink-400">
                {p.abstractDeadline ? `Abstract due ${p.abstractDeadline}` : ''}{p.abstractDeadline && p.submissionDeadline ? ' · ' : ''}{p.submissionDeadline ? `Paper due ${p.submissionDeadline}` : ''}
              </p>
            )}
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Button variant="outline" onClick={()=>edit(p)}>Edit</Button>
              {isProjectFaculty(user,p.projectId,state) && <Button variant="danger" onClick={()=>void remove(p.id)}>Delete</Button>}
              {p.acceptanceMailFileId ? (
                <Badge tone="green">Acceptance mail attached</Badge>
              ) : (
                <label className="cursor-pointer text-sm font-medium text-brand-600 underline">
                  {uploadingId === p.id ? 'Uploading…' : 'Attach acceptance mail'}
                  <input
                    type="file"
                    className="hidden"
                    disabled={uploadingId === p.id}
                    onChange={(e) => { const file = e.target.files?.[0]; if (file) void attachAcceptanceMail(p, file); e.target.value = '' }}
                  />
                </label>
              )}
            </div>
          </Card>
        ))}
      </div>
      <Modal open={open} title={editing?'Edit publication':'New publication'} onClose={()=>setOpen(false)}>
        <div className="space-y-2">
          <Field label="Project"><Select value={form.projectId} onChange={e=>setForm({...form,projectId:e.target.value})}><option value="">Select</option>{state.projects.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field>
          {[['Title','title'],['Authors','authors'],['Venue','venue'],['DOI','doi']].map(([label,key])=><Field key={key} label={label}><Input value={form[key]} onChange={e=>setForm({...form,[key]:e.target.value})}/></Field>)}
          <Field label="Abstract submission deadline"><Input type="date" value={form.abstractDeadline} onChange={e=>setForm({...form,abstractDeadline:e.target.value})}/></Field>
          <Field label="Paper submission deadline"><Input type="date" value={form.submissionDeadline} onChange={e=>setForm({...form,submissionDeadline:e.target.value})}/></Field>
          <Field label="Submission date"><Input type="date" value={form.submissionDate} onChange={e=>setForm({...form,submissionDate:e.target.value})}/></Field>
          <Field label="Publication date"><Input type="date" value={form.publicationDate} onChange={e=>setForm({...form,publicationDate:e.target.value})}/></Field>
          <Field label="Status"><Select disabled={statusLocked} value={form.status} onChange={e=>setForm({...form,status:e.target.value})}>{statusOptions.map(s=><option key={s} value={s}>{s}</option>)}</Select></Field>
          {!canVerify && <p className="text-xs text-ink-400">{statusLocked ? 'This publication has already been verified; only the assigned Faculty Guide may change its status further.' : 'Only the assigned Faculty Guide can mark a publication accepted or published.'}</p>}
          <Button disabled={!form.projectId||!form.title||!form.authors} onClick={()=>void save()}>Save</Button>
        </div>
      </Modal>
    </div>
  )
}

export function PatentsPage() {
  const state = useAppState()
  const user = useSessionUser()
  const toast=useToast();const [open,setOpen]=useState(false);const [editing,setEditing]=useState('');const [form,setForm]=useState<Record<string,string>>({projectId:'',title:'',inventors:'',filingDate:'',number:'',office:'',grantDate:'',status:'draft'});const edit=(p?:typeof state.patents[number])=>{setEditing(p?.id??'');setForm(p?{projectId:p.projectId,title:p.title,inventors:p.inventors,filingDate:p.filingDate,number:p.number??'',office:p.office,grantDate:p.grantDate??'',status:p.status}:{projectId:'',title:'',inventors:'',filingDate:'',number:'',office:'',grantDate:'',status:'draft'});setOpen(true)}
  // BUGFIX: see PublicationsPage above -- mirrors the same faculty-only gate for patent
  // status transitions past 'filed' and for deletion, matching the fixed save_patent /
  // delete_patent RPCs. A non-faculty re-save that doesn't move the status is still allowed.
  const EARLY_PATENT_STATUSES = ['draft','filed']
  const canVerify = form.projectId ? isProjectFaculty(user, form.projectId, state) : false
  const currentStatus = editing ? (state.patents.find(p=>p.id===editing)?.status ?? 'draft') : 'draft'
  const statusLocked = Boolean(editing) && !canVerify && !EARLY_PATENT_STATUSES.includes(currentStatus)
  const statusOptions = canVerify ? ['draft','filed','under_examination','granted','rejected'] : (statusLocked ? [currentStatus] : EARLY_PATENT_STATUSES)
  const save=async()=>{
    const statusChanging = form.status !== currentStatus
    if(!canVerify && statusChanging && !EARLY_PATENT_STATUSES.includes(form.status)){toast.push('Only the assigned Faculty Guide may move this patent past filing.','err');return}
    try{if(isSupabaseConfigured){if(!supabase)throw new Error('Supabase is not available.');const {error}=await supabase.rpc('save_patent',{payload:{id:editing,...form}});if(error)throw error;await refreshRemoteData()}else setState(prev=>({...prev,patents:editing?prev.patents.map(p=>p.id===editing?{...p,...form,status:form.status as typeof p.status}:p):[...prev.patents,{id:uid('pat'),...form,status:form.status as 'draft'} as unknown as Patent]}));setOpen(false);toast.push('Patent saved.')}catch(error){toast.push(error instanceof Error?error.message:'Unable to save patent.','err')}
  }
  const remove=async(id:string)=>{
    const record=state.patents.find(p=>p.id===id)
    if(record && !isProjectFaculty(user,record.projectId,state)){toast.push('Only the assigned Faculty Guide may delete this patent.','err');return}
    if(!window.confirm('Delete this patent?'))return
    try{if(isSupabaseConfigured){if(!supabase)throw new Error('Supabase is not available.');const {error}=await supabase.rpc('delete_patent',{record_id:id});if(error)throw error;await refreshRemoteData()}else setState(prev=>({...prev,patents:prev.patents.filter(p=>p.id!==id)}));toast.push('Patent deleted.')}catch(error){toast.push(error instanceof Error?error.message:'Unable to delete patent.','err')}
  }
  return (
    <div>
      <PageHeader title="Patents" actions={<Button onClick={()=>edit()}>Add patent</Button>} />
      {state.patents.map((p) => (
        <Card key={p.id} className="mb-3">
          <div className="flex justify-between">
            <h3 className="font-semibold">{p.title}</h3>
            <Badge>{p.status}</Badge>
          </div>
          <p className="text-sm text-ink-600">{p.inventors} · {p.office} · {p.number}</p>
          <div className="mt-2 flex gap-2"><Button variant="outline" onClick={()=>edit(p)}>Edit</Button>{isProjectFaculty(user,p.projectId,state) && <Button variant="danger" onClick={()=>void remove(p.id)}>Delete</Button>}</div>
        </Card>
      ))}
      <Modal open={open} title={editing?'Edit patent':'New patent'} onClose={()=>setOpen(false)}><div className="space-y-2"><Field label="Project"><Select value={form.projectId} onChange={e=>setForm({...form,projectId:e.target.value})}><option value="">Select</option>{state.projects.map(p=><option key={p.id} value={p.id}>{p.title}</option>)}</Select></Field>{[['Title','title'],['Inventors','inventors'],['Application number','number'],['Patent office','office']].map(([label,key])=><Field key={key} label={label}><Input value={form[key]} onChange={e=>setForm({...form,[key]:e.target.value})}/></Field>)}<Field label="Filing date"><Input type="date" value={form.filingDate} onChange={e=>setForm({...form,filingDate:e.target.value})}/></Field><Field label="Grant date"><Input type="date" value={form.grantDate} onChange={e=>setForm({...form,grantDate:e.target.value})}/></Field><Field label="Status"><Select disabled={statusLocked} value={form.status} onChange={e=>setForm({...form,status:e.target.value})}>{statusOptions.map(s=><option key={s} value={s}>{s}</option>)}</Select></Field>{!canVerify && <p className="text-xs text-ink-400">{statusLocked ? 'This patent has already moved past filing; only the assigned Faculty Guide may change its status further.' : 'Only the assigned Faculty Guide can move a patent past filing.'}</p>}<Button disabled={!form.projectId||!form.title||!form.inventors} onClick={()=>void save()}>Save</Button></div></Modal>
    </div>
  )
}

export function FilesPage() {
  const state = useAppState()
  const user = useSessionUser()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [projectId, setProjectId] = useState('')

  async function onFile(file: File) {
    setBusy(true)
    try {
      if (!user || !projectId) throw new Error('Select a project before uploading.')
      const storagePath = `${user.id}/${crypto.randomUUID()}-${file.name}`
      if (isSupabaseConfigured) {
        if (!supabase) throw new Error('Supabase is not available.')
        const { error: uploadError } = await supabase.storage.from('project-files').upload(storagePath, file, { upsert: false })
        if (uploadError) throw uploadError
        const { error: metadataError } = await supabase.rpc('save_uploaded_file', { payload: { name: file.name, mime: file.type, size: file.size, relatedId: projectId, storagePath } })
        if (metadataError) { await supabase.storage.from('project-files').remove([storagePath]); throw metadataError }
        await refreshRemoteData(); toast.push('File uploaded.'); return
      }
      setState((prev) => ({
        ...prev,
        files: [{
          id: uid('file'),
          name: file.name,
          mime: file.type,
          size: file.size,
          relatedType: 'project',
          relatedId: projectId,
          uploadedBy: user.id,
          storagePath,
          createdAt: new Date().toISOString(),
        }, ...prev.files],
      }))
      toast.push('File saved locally.')
    } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to upload file.', 'err')
    } finally {
      setBusy(false)
    }
  }
  async function openFile(file: typeof state.files[number]) { try { if (!isSupabaseConfigured) return toast.push('Local demo files cannot be downloaded.'); if (!supabase) throw new Error('Supabase is not available.'); const { data, error } = await supabase.storage.from('project-files').createSignedUrl(file.storagePath, 60); if (error || !data?.signedUrl) throw error ?? new Error('Unable to create download link.'); window.open(data.signedUrl, '_blank', 'noopener,noreferrer') } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to open file.', 'err') } }
  async function deleteFile(file: typeof state.files[number]) { if (!window.confirm(`Delete ${file.name}?`)) return; try { if (isSupabaseConfigured) { if (!supabase) throw new Error('Supabase is not available.'); const { data, error } = await supabase.rpc('delete_uploaded_file', { file_id: file.id }); if (error) throw error; const { error: storageError } = await supabase.storage.from('project-files').remove([data.storagePath]); if (storageError) throw storageError; await refreshRemoteData() } else setState((previous) => ({ ...previous, files: previous.files.filter((item) => item.id !== file.id) })); toast.push('File deleted.') } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to delete file.', 'err') } }

  return (
    <div>
      <PageHeader title="Files" subtitle="PDF, DOCX, PPTX, images, and ZIP. Metadata is stored with each record." />
      <Field label="Project"><Select value={projectId} onChange={(event) => setProjectId(event.target.value)}><option value="">Select a project</option>{state.projects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}</Select></Field>
      <label className="mb-4 block cursor-pointer rounded-xl border border-dashed border-line p-6 text-center text-sm">
        {busy ? 'Uploading…' : 'Upload a document'}
        <input type="file" disabled={busy || !projectId} className="hidden" accept=".pdf,.docx,.pptx,.png,.jpg,.jpeg,.zip" onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f) }} />
      </label>
      {state.files.map((f) => (
        <Card key={f.id} className="mb-2 flex justify-between text-sm">
          <span>{f.name}</span>
          <span className="flex gap-2"><span className="text-ink-400">{Math.round(f.size / 1024)} KB</span><Button variant="outline" onClick={() => void openFile(f)}>Open</Button><Button variant="danger" onClick={() => void deleteFile(f)}>Delete</Button></span>
        </Card>
      ))}
    </div>
  )
}

export function AnalyticsPage() {
  const state = useAppState()
  const user = useSessionUser()
  // BUGFIX (critical, department scoping): every count below used to be computed over
  // the ENTIRE institution regardless of role. This page is reachable by
  // hod/mini_coordinator/major_coordinator/principal/admin, but per PRD §19/§20 only
  // Principal and Admin are meant to see institution-wide numbers -- an HOD or
  // Coordinator's dashboard is department-scoped. Scope projects (and everything
  // derived from them) to the signed-in user's own department for those three roles.
  const isDeptScoped = user?.role === 'hod' || user?.role === 'mini_coordinator' || user?.role === 'major_coordinator'
  const scopedProjectIds = new Set(
    state.projects.filter((p) => !isDeptScoped || p.departmentId === user?.departmentId).map((p) => p.id),
  )
  const scopedTasks = state.tasks.filter((t) => scopedProjectIds.has(t.projectId))
  const scopedPublications = state.publications.filter((p) => scopedProjectIds.has(p.projectId))
  const scopedPatents = state.patents.filter((p) => scopedProjectIds.has(p.projectId))
  const completion = Math.round(
    (scopedTasks.filter((t) => t.status === 'done').length / Math.max(1, scopedTasks.length)) * 100,
  )
  return (
    <div>
      <PageHeader title="Analytics" subtitle={isDeptScoped ? 'Scoped to your own department.' : 'Institution-wide.'} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card><div className="text-sm text-ink-400">Task completion</div><div className="text-2xl font-semibold">{completion}%</div></Card>
        <Card><div className="text-sm text-ink-400">Publications</div><div className="text-2xl font-semibold">{scopedPublications.length}</div></Card>
        <Card><div className="text-sm text-ink-400">Patents</div><div className="text-2xl font-semibold">{scopedPatents.length}</div></Card>
        <Card><div className="text-sm text-ink-400">Assigned teams</div><div className="text-2xl font-semibold">{state.teams.filter((team) => state.faculty.find((faculty) => faculty.id === team.facultyId)?.userId === user?.id).length} teams</div></Card>
      </div>
    </div>
  )
}

export function AcademicPage() {
  const state = useAppState()
  const toast = useToast()
  const [name, setName] = useState('2025-26')
  const [startDate, setStartDate] = useState('')
  const [endDate, setEndDate] = useState('')
  const [busy, setBusy] = useState(false)
  async function addCycle() {
    if (!name.trim() || !startDate || !endDate) {
      toast.push('Cycle name, start date, and end date are required.', 'err')
      return
    }
    if (endDate <= startDate) {
      toast.push('The end date must be after the start date.', 'err')
      return
    }
    if (isSupabaseConfigured) {
      if (!supabase) {
        toast.push('Supabase is not available.', 'err')
        return
      }
      if (!state.institution.id) {
        toast.push('The institution must be configured before creating an academic cycle.', 'err')
        return
      }
      setBusy(true)
      try {
        const { data, error } = await supabase.rpc('create_academic_cycle', { payload: { institutionId: state.institution.id, name: name.trim(), startDate, endDate } })
        if (error) throw error
        if (!data?.ok) throw new Error('Supabase did not confirm academic-cycle creation.')
        await refreshRemoteData()
        toast.push('New academic cycle created. Previous cycles remain archived.')
        setName('')
        setStartDate('')
        setEndDate('')
      } catch (error) {
        toast.push(error instanceof Error ? error.message : 'Unable to create academic cycle.', 'err')
      } finally {
        setBusy(false)
      }
      return
    }
    setState((prev) => ({
      ...prev,
      cycles: prev.cycles.map((c) => ({ ...c, active: false })).concat({
        id: uid('cycle'),
        name: name.trim(),
        startDate,
        endDate,
        active: true,
      }),
    }))
    toast.push('New academic cycle created. Previous cycles remain archived.')
  }
  return (
    <div>
      <PageHeader title="Academic management" subtitle="Departments, cycles, and coordinator assignments. New cycles do not overwrite history." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h3 className="font-semibold">Departments</h3>
          {state.departments.map((d) => (
            <div key={d.id} className="mt-2 flex justify-between text-sm"><span>{d.name}</span><span>{d.code}</span></div>
          ))}
        </Card>
        <Card>
          <h3 className="font-semibold">Academic cycles</h3>
          {state.cycles.map((c) => (
            <div key={c.id} className="mt-2 flex justify-between text-sm">
              <span>{c.name}</span>
              <Badge tone={c.active ? 'teal' : 'slate'}>{c.active ? 'active' : 'archived'}</Badge>
            </div>
          ))}
          <div className="mt-4 flex gap-2">
            <Input placeholder="Cycle name" value={name} onChange={(e) => setName(e.target.value)} />
            <Input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <Input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
            <Button disabled={busy} onClick={() => void addCycle()}>{busy ? 'Creating…' : 'Add cycle'}</Button>
          </div>
        </Card>
        <Card className="lg:col-span-2">
          <h3 className="font-semibold">Coordinator assignments</h3>
          {state.assignments.map((a) => (
            <div key={a.id} className="mt-2 text-sm">
              {state.users.find((u) => u.id === a.userId)?.name} · {a.projectType} · {state.cycles.find((c) => c.id === a.cycleId)?.name}
            </div>
          ))}
        </Card>
      </div>
    </div>
  )
}

const ASSIGNABLE_ROLES: UserRole[] = ['principal', 'hod', 'mini_coordinator', 'major_coordinator', 'faculty', 'team_lead', 'student', 'admin']

export function UsersPage() {
  const state = useAppState()
  const me = useSessionUser()
  const toast = useToast()
  const [pending, setPending] = useState<Record<string, UserRole>>({})
  const [busyId, setBusyId] = useState('')

  const changeRole = async (userId: string, newRole: UserRole) => {
    if (!isSupabaseConfigured) return toast.push('Configure Supabase to change roles.', 'err')
    if (!supabase) return
    setBusyId(userId)
    try {
      const { error } = await supabase.rpc('set_profile_role', { target_user_id: userId, new_role: newRole })
      if (error) throw error
      await refreshRemoteData()
      toast.push('Role updated.')
      setPending((prev) => { const next = { ...prev }; delete next[userId]; return next })
    } catch (error) {
      toast.push(error instanceof Error ? error.message : 'Unable to update role.', 'err')
    } finally {
      setBusyId('')
    }
  }

  return (
    <div>
      <PageHeader title="Users & roles" subtitle="System Administrator only — changes are logged to the audit trail." />
      <Card>
        <table className="min-w-full text-left text-sm">
          <thead><tr className="border-b border-line text-ink-400"><th className="py-2">Name</th><th>Email</th><th>Role</th><th></th></tr></thead>
          <tbody>
            {state.users.map((u) => {
              const draft = pending[u.id] ?? u.role
              const changed = draft !== u.role
              return (
                <tr key={u.id} className="border-b border-line">
                  <td className="py-2">{u.name}</td>
                  <td>{u.email}</td>
                  <td>
                    <Select
                      value={draft}
                      disabled={busyId === u.id || u.id === me?.id}
                      onChange={(e) => setPending((prev) => ({ ...prev, [u.id]: e.target.value as UserRole }))}
                    >
                      {ASSIGNABLE_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
                    </Select>
                  </td>
                  <td>
                    {changed && (
                      <Button disabled={busyId === u.id} onClick={() => void changeRole(u.id, draft)}>Save</Button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Card>
    </div>
  )
}

export function AuditPage() {
  const state = useAppState()
  return (
    <div>
      <PageHeader title="Audit logs" />
      {state.auditLogs.map((l) => (
        <Card key={l.id} className="mb-2 text-sm">
          <div className="font-medium">{l.action} · {l.entity}</div>
          <div className="text-ink-600">{l.details}</div>
          <div className="text-xs text-ink-400">{l.createdAt} · {state.users.find((u) => u.id === l.actorId)?.name}</div>
        </Card>
      ))}
    </div>
  )
}

export function SettingsPage() {
  const toast = useToast()
  return (
    <div>
      <PageHeader title="Settings" subtitle="Supabase URL and anon key are read from environment variables. Never put the service role key in the frontend." />
      <Card>
        <p className="text-sm">Supabase configured: {import.meta.env.VITE_SUPABASE_URL && !String(import.meta.env.VITE_SUPABASE_URL).includes('your-project') ? 'yes' : 'no (demo store active)'}</p>
        <Button className="mt-4" variant="outline" onClick={() => { localStorage.removeItem('autopm-state-v1'); toast.push('Reload to restore seed data') }}>Reset local demo data</Button>
      </Card>
    </div>
  )
}

export function NotificationsPage() {
  const state = useAppState()
  const user = useSessionUser()
  const mine = state.notifications.filter((n) => n.userId === user?.id)
  function mark(id: string) {
    if (isSupabaseConfigured) { void (async () => { try { if (!supabase) throw new Error('Supabase is not available.'); const { error } = await supabase.rpc('set_notification_read', { notification_id: id, read_value: true }); if (error) throw error; await refreshRemoteData() } catch { /* notification remains unread on persistence failure */ } })(); return }
    setState((prev) => ({ ...prev, notifications: prev.notifications.map((n) => n.id === id ? { ...n, read: true } : n) }))
  }
  return (
    <div>
      <PageHeader title="Notifications" />
      {mine.length === 0 ? <Empty title="No notifications" /> : mine.map((n) => (
        <button key={n.id} className="mb-2 block w-full text-left" onClick={() => mark(n.id)}>
          <Card className={n.read ? 'opacity-70' : ''}>
            <div className="flex justify-between text-sm">
              <span className="font-medium">{n.title}</span>
              <Badge>{n.kind}</Badge>
            </div>
            <p className="mt-1 text-sm text-ink-600">{n.body}</p>
          </Card>
        </button>
      ))}
    </div>
  )
}

export function ProfilePage() {
  const user = useSessionUser()
  const [status] = useState<ProjectStatus>('active')
  return (
    <div>
      <PageHeader title="Profile" />
      <Card>
        <p className="font-medium">{user?.name}</p>
        <p className="text-sm text-ink-600">{user?.email}</p>
        <p className="mt-2 text-sm">Role: {user?.role}</p>
        <p className="text-xs text-ink-400">Workspace status {status}</p>
      </Card>
    </div>
  )
}
