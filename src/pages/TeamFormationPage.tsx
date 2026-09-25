import { useEffect, useMemo, useState } from 'react'
import { Download, RefreshCw, Upload } from 'lucide-react'
import { Badge, Button, Card, Empty, Field, Input, Modal, PageHeader, Select, TextArea } from '../components/ui'
import { useToast } from '../components/Toast'
import { parseCsv, validateStudentRows } from '../lib/csv'
import { addAudit, notify, refreshRemoteData, setState, useAppState, useSessionUser } from '../lib/store'
import { isSupabaseConfigured, supabase } from '../lib/supabase'
import { generateBalancedTeams, rowsToStudents, swapMembers, type FormedGroup, type ParsedStudent } from '../lib/teamFormation'
import { generateAi } from '../lib/ai'
import type { CsvStudentRow, TeamGenerationRun, TeamRuleChange, TeamRules } from '../types'
import { uid } from '../lib/ids'

type RuleRecommendationValues = Pick<TeamRules, 'teamSize' | 'minCgpa' | 'maxCgpa' | 'maxBacklogsPerStudent' | 'maxBacklogStudentsPerTeam' | 'balanceCgpa'>
interface RuleRecommendation {
  values: RuleRecommendationValues
  rationale: string
}

const RULE_HISTORY_FIELDS: Array<{ key: keyof RuleRecommendationValues; label: string }> = [
  { key: 'teamSize', label: 'Team size' },
  { key: 'minCgpa', label: 'Minimum CGPA' },
  { key: 'maxCgpa', label: 'Maximum CGPA' },
  { key: 'maxBacklogsPerStudent', label: 'Backlog limit per student' },
  { key: 'maxBacklogStudentsPerTeam', label: 'Backlog students per team limit' },
  { key: 'balanceCgpa', label: 'Balance by CGPA' },
]

function formatRuleHistoryValue(value: unknown) {
  if (value == null) return '—'
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  return String(value)
}

function parseRuleRecommendation(output: string, studentCount: number): RuleRecommendation {
  const firstBrace = output.indexOf('{')
  const lastBrace = output.lastIndexOf('}')
  if (firstBrace < 0 || lastBrace <= firstBrace) throw new Error('AI returned no JSON rule recommendation.')
  let parsed: unknown
  try { parsed = JSON.parse(output.slice(firstBrace, lastBrace + 1)) } catch { throw new Error('AI returned invalid JSON. Please try again or continue with manual rules.') }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('AI returned an invalid recommendation format.')
  const response = parsed as Record<string, unknown>
  if (Object.keys(response).some((key) => !['rules', 'rationale'].includes(key)) || !response.rules || typeof response.rules !== 'object' || Array.isArray(response.rules)) {
    throw new Error('AI recommendation must contain only rules and a rationale.')
  }
  const raw = response.rules as Record<string, unknown>
  const expectedKeys = ['teamSize', 'minCgpa', 'maxCgpa', 'maxBacklogsPerStudent', 'maxBacklogStudentsPerTeam', 'balanceCgpa']
  if (Object.keys(raw).length !== expectedKeys.length || expectedKeys.some((key) => !(key in raw))) throw new Error('AI recommendation did not include every supported rule.')
  const integer = (key: string, minimum: number, maximum: number) => {
    const value = raw[key]
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < minimum || value > maximum) throw new Error(`AI recommended an invalid ${key} value.`)
    return value
  }
  const decimal = (key: string) => {
    const value = raw[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 10 || Math.abs(value * 10 - Math.round(value * 10)) > 1e-8) throw new Error(`AI recommended an invalid ${key} value.`)
    return value
  }
  const teamSize = integer('teamSize', 2, 8)
  const minCgpa = decimal('minCgpa')
  const maxCgpa = decimal('maxCgpa')
  const maxBacklogsPerStudent = integer('maxBacklogsPerStudent', 0, 2147483647)
  const maxBacklogStudentsPerTeam = integer('maxBacklogStudentsPerTeam', 0, 2147483647)
  if (minCgpa > maxCgpa) throw new Error('AI recommended a minimum CGPA above the maximum.')
  if (studentCount < 1) throw new Error('Upload valid student rows before applying a recommendation.')
  if (typeof raw.balanceCgpa !== 'boolean') throw new Error('AI recommended an invalid balanceCgpa value.')
  const rationale = typeof response.rationale === 'string' ? response.rationale.trim().slice(0, 1200) : ''
  return { values: { teamSize, minCgpa, maxCgpa, maxBacklogsPerStudent, maxBacklogStudentsPerTeam, balanceCgpa: raw.balanceCgpa }, rationale }
}

function summarizeFormationStudents(students: ParsedStudent[]) {
  const cgpa = students.map((student) => student.cgpa).sort((a, b) => a - b)
  const backlogCounts = students.reduce<Record<string, number>>((counts, student) => {
    const key = String(student.backlogs)
    counts[key] = (counts[key] ?? 0) + 1
    return counts
  }, {})
  const countBy = (values: string[]) => values.reduce<Record<string, number>>((counts, value) => {
    counts[value] = (counts[value] ?? 0) + 1
    return counts
  }, {})
  return {
    validStudentCount: students.length,
    cgpaMin: cgpa[0] ?? 0,
    cgpaMedian: cgpa.length ? cgpa[Math.floor((cgpa.length - 1) / 2)] : 0,
    cgpaMax: cgpa[cgpa.length - 1] ?? 0,
    cgpaMean: cgpa.length ? Math.round((cgpa.reduce((sum, value) => sum + value, 0) / cgpa.length) * 100) / 100 : 0,
    studentsWithBacklogs: students.filter((student) => student.backlogs > 0).length,
    backlogCounts,
    yearCounts: countBy(students.map((student) => String(student.year))),
    sectionCounts: countBy(students.map((student) => student.section)),
  }
}

/** team_rule_changes / team_generation_runs are privileged-read-only (RLS), so this
 *  page — which only coordinators/HOD/admin can reach — fetches its own history
 *  slice directly rather than pulling it into the shared app-wide state loader. */
function useFormationHistory(departmentId: string, cycleId: string, projectType: string, refreshToken: number) {
  const [changes, setChanges] = useState<TeamRuleChange[]>([])
  const [runs, setRuns] = useState<TeamGenerationRun[]>([])
  useEffect(() => {
    let cancelled = false
    if (!isSupabaseConfigured || !supabase || !departmentId || !cycleId) { setChanges([]); setRuns([]); return }
    async function load() {
      const [changeRes, runRes] = await Promise.all([
        supabase!.from('team_rule_changes').select('*').eq('department_id', departmentId).eq('cycle_id', cycleId).eq('project_type', projectType).order('changed_at', { ascending: false }).limit(20),
        supabase!.from('team_generation_runs').select('*').eq('department_id', departmentId).eq('cycle_id', cycleId).eq('project_type', projectType).order('created_at', { ascending: false }).limit(20),
      ])
      if (cancelled) return
      setChanges((changeRes.data ?? []).map((r: any) => ({ id: String(r.id), ruleId: String(r.rule_id), departmentId: String(r.department_id), cycleId: String(r.cycle_id), projectType: r.project_type, actorId: String(r.actor_id), changedAt: String(r.changed_at), oldValue: r.old_value, newValue: r.new_value, reason: r.reason ?? undefined })))
      setRuns((runRes.data ?? []).map((r: any) => ({ id: String(r.id), departmentId: String(r.department_id), cycleId: String(r.cycle_id), projectType: r.project_type, ruleSnapshot: r.rule_snapshot, studentCount: Number(r.student_count), teamCount: Number(r.team_count), createdBy: String(r.created_by), createdAt: String(r.created_at) })))
    }
    load()
    return () => { cancelled = true }
  }, [departmentId, cycleId, projectType, refreshToken])
  return { changes, runs }
}

export function TeamFormationPage() {
  const state = useAppState()
  const user = useSessionUser()
  const toast = useToast()
  // Remote RLS can legitimately return no setup records while an administrator is
  // still configuring the institution.  Keep the page renderable in that state
  // instead of assuming the demo department/cycle exists.
  const dept = state.departments.find((d) => d.id === user?.departmentId) ?? state.departments[0] ?? { id: '', name: '', code: '', hodUserId: '' }
  const cycle = state.cycles.find((c) => c.active) ?? state.cycles[0] ?? { id: '', name: '', startDate: '', endDate: '', active: false }
  const existing = state.rules.find((r) => r.departmentId === dept.id && r.cycleId === cycle.id)
  const [rules, setRules] = useState<TeamRules>(
    existing ?? {
      id: uid('rule'),
      departmentId: dept.id,
      cycleId: cycle.id,
      projectType: 'major',
      teamSize: 4,
      minCgpa: 6,
      maxCgpa: 10,
      maxBacklogsPerStudent: 2,
      maxBacklogStudentsPerTeam: 1,
      balanceCgpa: true,
    },
  )
  const [headers, setHeaders] = useState<string[]>([])
  const [rows, setRows] = useState<CsvStudentRow[]>([])
  const [issues, setIssues] = useState<{ row: number; field: string; message: string; value: string }[]>([])
  const [validCount, setValidCount] = useState(0)
  const [invalidCount, setInvalidCount] = useState(0)
  const [draft, setDraft] = useState<FormedGroup[]>([])
  const [excluded, setExcluded] = useState<{ student: ParsedStudent; reason: string }[]>([])
  const [swap, setSwap] = useState<{ t: number; i: number } | null>(null)
  const [confirm, setConfirm] = useState<null | 'publish' | 'lock' | 'regen'>(null)
  const [busy, setBusy] = useState(false)
  const [historyKey, setHistoryKey] = useState(0)
  const [ruleChangeReason, setRuleChangeReason] = useState('')
  const [aiProjectId, setAiProjectId] = useState('')
  const [aiFormationContext, setAiFormationContext] = useState('')
  const [aiBusy, setAiBusy] = useState(false)
  const [aiError, setAiError] = useState('')
  const [ruleRecommendation, setRuleRecommendation] = useState<RuleRecommendation | null>(null)
  const [recommendationKey, setRecommendationKey] = useState('')
  const { changes: ruleChanges, runs: generationRuns } = useFormationHistory(dept.id, cycle.id, rules.projectType, historyKey)

  if (state.departments.length === 0 || state.cycles.length === 0) {
    return <div><PageHeader title="Team formation" subtitle="Configure the department and academic cycle before forming teams." /><Empty title="No department or academic cycle is available" /></div>
  }

  const invalidRowNums = useMemo(() => new Set(issues.filter((i) => i.row > 0).map((i) => i.row)), [issues])
  const recommendationStudents = rowsToStudents(rows.filter((_, idx) => !invalidRowNums.has(idx + 2)))
  const studentSummary = summarizeFormationStudents(recommendationStudents)
  const recommendationProjects = state.projects.filter((project) => project.departmentId === dept.id && project.cycleId === cycle.id && project.type === rules.projectType)
  const selectedProject = recommendationProjects.find((project) => project.id === aiProjectId)
  const recommendationContextKey = JSON.stringify({
    departmentId: dept.id,
    cycleId: cycle.id,
    projectType: rules.projectType,
    project: selectedProject ? { id: selectedProject.id, title: selectedProject.title, domain: selectedProject.domain, objectives: selectedProject.objectives, scope: selectedProject.scope } : null,
    coordinatorContext: aiFormationContext,
    studentSummary,
    currentRules: { teamSize: rules.teamSize, minCgpa: rules.minCgpa, maxCgpa: rules.maxCgpa, maxBacklogsPerStudent: rules.maxBacklogsPerStudent, maxBacklogStudentsPerTeam: rules.maxBacklogStudentsPerTeam, balanceCgpa: rules.balanceCgpa },
  })
  const recommendationIsStale = Boolean(ruleRecommendation && recommendationKey !== recommendationContextKey)
  const publishedHere = state.teams.filter(
    (t) => t.departmentId === dept.id && t.cycleId === cycle.id && t.projectType === rules.projectType && t.status !== 'draft',
  )
  const locked = publishedHere.some((t) => t.status === 'locked')

  async function onFile(file: File) {
    setBusy(true)
    try {
      const text = await file.text()
      const parsed = parseCsv(text)
      const result = validateStudentRows(parsed.headers, parsed.rows)
      setHeaders(parsed.headers)
      setRows(parsed.rows)
      setIssues(result.issues)
      setValidCount(result.valid.length)
      setInvalidCount(result.invalidCount)
      setDraft([])
      setRuleRecommendation(null)
      setRecommendationKey('')
      setAiError('')
      toast.push(`Validated ${parsed.rows.length} rows · ${result.invalidCount} invalid`)
    } finally {
      setBusy(false)
    }
  }

  async function recommendRules() {
    if (!recommendationStudents.length) {
      const message = 'Upload valid student rows before requesting a rule recommendation.'
      setAiError(message)
      toast.push(message, 'err')
      return
    }
    const requestKey = recommendationContextKey
    const projectContext = selectedProject ? {
      title: selectedProject.title,
      domain: selectedProject.domain,
      objectives: selectedProject.objectives,
      scope: selectedProject.scope,
    } : null
    const currentRuleValues = {
      teamSize: rules.teamSize,
      minCgpa: rules.minCgpa,
      maxCgpa: rules.maxCgpa,
      maxBacklogsPerStudent: rules.maxBacklogsPerStudent,
      maxBacklogStudentsPerTeam: rules.maxBacklogStudentsPerTeam,
      balanceCgpa: rules.balanceCgpa,
    }
    const requestContext = [
      'Recommend formation-rule values for the coordinator to review. Do not form, assign, publish, or lock teams.',
      'Use only the supplied project context and student aggregates. Do not infer skills, interests, experience, roles, or other missing attributes.',
      'Return exactly one JSON object with keys "rules" and "rationale". The rules object must contain exactly these keys: teamSize (integer 2-8), minCgpa (number 0-10 with at most one decimal), maxCgpa (number 0-10 with at most one decimal), maxBacklogsPerStudent (non-negative integer), maxBacklogStudentsPerTeam (non-negative integer), and balanceCgpa (boolean). Ensure minCgpa <= maxCgpa. Do not include projectType, ids, or any other rule keys.',
      'Student identifiers, names, and emails are deliberately omitted. Year and section counts are descriptive context only; do not propose constraints that the available TeamRules model cannot express.',
      JSON.stringify({
        formationScope: { department: dept.name, cycle: cycle.name, projectType: rules.projectType },
        selectedProject: projectContext,
        coordinatorContext: aiFormationContext.trim(),
        currentRuleValues,
        studentSummary,
      }),
    ].join('\n\n')

    setAiBusy(true)
    setAiError('')
    setRuleRecommendation(null)
    setRecommendationKey('')
    try {
      const output = await generateAi('recommend', requestContext)
      const parsed = parseRuleRecommendation(output, recommendationStudents.length)
      setRuleRecommendation(parsed)
      setRecommendationKey(requestKey)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to generate a rule recommendation.'
      setAiError(message)
      toast.push(message, 'err')
    } finally {
      setAiBusy(false)
    }
  }

  function validatedRecommendationValues() {
    if (!ruleRecommendation) return null
    if (recommendationIsStale) {
      const message = 'The formation context changed. Generate a fresh recommendation before applying it.'
      setAiError(message)
      toast.push(message, 'err')
      return null
    }
    try {
      return parseRuleRecommendation(JSON.stringify({ rules: ruleRecommendation.values, rationale: ruleRecommendation.rationale }), recommendationStudents.length).values
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The recommendation is no longer valid.'
      setAiError(message)
      toast.push(message, 'err')
      return null
    }
  }

  function applyRecommendation(choice: 'accept' | 'customize') {
    const values = validatedRecommendationValues()
    if (!values) return
    setRules((current) => ({ ...current, ...values }))
    setRuleRecommendation(null)
    setRecommendationKey('')
    setAiError('')
    toast.push(choice === 'accept'
      ? 'Recommendation accepted into the editable rules. Save draft remains a separate action.'
      : 'Recommendation copied into the editable rules. Customize any values before continuing.')
  }

  function rejectRecommendation() {
    setRuleRecommendation(null)
    setRecommendationKey('')
    setAiError('')
  }

  function generate() {
    if (locked) {
      setConfirm('regen')
      return
    }
    const validRows = rows.filter((_, idx) => !invalidRowNums.has(idx + 2))
    const students = rowsToStudents(validRows)
    // BUGFIX: generateBalancedTeams() now throws a clear Error instead of crashing with a
    // raw RangeError when the rule inputs are invalid (e.g. team size 0). The UI-side clamp
    // on the Team Size field prevents this in normal use, but this catch is the real
    // safety net (state can still be edited directly, e.g. via devtools or a future caller).
    try {
      const result = generateBalancedTeams(students, rules)
      setDraft(result.teams)
      setExcluded(result.excluded)
      toast.push(`Generated ${result.teams.length} teams`)
    } catch (e) {
      toast.push(e instanceof Error ? e.message : 'Could not generate teams with these rules', 'err')
    }
  }

  async function saveDraftTeams() {
    if (locked) {
      toast.push('Published teams are locked and cannot be overwritten', 'err')
      return
    }
    const deptMap = Object.fromEntries(state.departments.map((d) => [d.code, d.id]))
    const newStudents = draft.flatMap((g) =>
      g.members.map((m) => ({
        id: uid('stu'),
        studentId: m.studentId,
        name: m.name,
        email: m.email,
        departmentId: deptMap[m.department] ?? dept.id,
        year: m.year,
        section: m.section,
        cgpa: m.cgpa,
        backlogs: m.backlogs,
        cycleId: cycle.id,
        source: 'csv' as const,
      })),
    )
    const newTeams = draft.map((g) => ({
      id: uid('team'),
      name: `${g.name} (${cycle.name} ${rules.projectType})`,
      departmentId: dept.id,
      cycleId: cycle.id,
      projectType: rules.projectType,
      status: 'draft' as const,
      createdAt: new Date().toISOString().slice(0, 10),
    }))
    const members = draft.flatMap((g, gi) =>
      g.members.map((m, mi) => ({
        id: uid('tm'),
        teamId: newTeams[gi]!.id,
        studentRecordId: newStudents.find((s) => s.studentId === m.studentId)!.id,
        isLead: mi === 0,
      })),
    )
    if (isSupabaseConfigured) {
      if (!supabase) { toast.push('Supabase is not available.', 'err'); return }
      setBusy(true)
      try {
        const { data, error } = await supabase.rpc('replace_draft_team_formation', { payload: { rule: rules, students: newStudents, teams: newTeams, members, reason: ruleChangeReason || undefined } })
        if (error) throw error
        if (!data?.ok) throw new Error('Supabase did not confirm the draft formation')
        await refreshRemoteData()
        setHistoryKey((k) => k + 1)
        toast.push(`Saved ${data.teamsCreated} draft teams`)
      } catch (error) {
        toast.push(error instanceof Error ? error.message : 'Unable to save draft teams', 'err')
      } finally {
        setBusy(false)
      }
      return
    }
    setState((prev) => {
      // BUGFIX: the previous member filter kept a member only when their team
      // wasn't draft-status, with no scoping to this department/cycle/project
      // type. That meant saving new draft teams here could silently drop team
      // members belonging to *any other* draft team in the system (e.g. an
      // in-progress draft for a different department or project type), since it
      // never checked that the draft team was actually one of the ones being
      // replaced. Compute the exact set of team ids being replaced -- the same
      // set the `teams:` filter below removes -- and only drop members that
      // belong to those specific teams.
      const replacedTeamIds = new Set(
        prev.teams
          .filter(
            (t) =>
              t.cycleId === cycle.id &&
              t.departmentId === dept.id &&
              t.projectType === rules.projectType &&
              t.status === 'draft',
          )
          .map((t) => t.id),
      )
      return {
        ...prev,
        rules: [...prev.rules.filter((r) => r.id !== rules.id), rules],
        students: [
          ...prev.students.filter((s) => !(s.source === 'csv' && s.cycleId === cycle.id && s.departmentId === dept.id)),
          ...newStudents,
        ],
        teams: [...prev.teams.filter((t) => !replacedTeamIds.has(t.id)), ...newTeams],
        members: [...prev.members.filter((m) => !replacedTeamIds.has(m.teamId)), ...members],
      }
    })
    addAudit(user!.id, 'save_draft_teams', 'teams', `Saved ${newTeams.length} draft teams for ${cycle.name}`)
    toast.push('Draft teams saved')
  }

  async function publish() {
    const targets = state.teams.filter(
      (t) => t.departmentId === dept.id && t.cycleId === cycle.id && t.projectType === rules.projectType && t.status === 'draft',
    )
    if (!targets.length) {
      toast.push('Save draft teams before publishing', 'err')
      return
    }
    if (isSupabaseConfigured) {
      if (!supabase) { toast.push('Supabase is not available.', 'err'); return }
      setBusy(true)
      try {
        const { error } = await supabase.rpc('transition_formation', { dept_id: dept.id, cycle_id: cycle.id, type_value: rules.projectType, next_status: 'published' })
        if (error) throw error
        await refreshRemoteData()
        toast.push('Teams published')
        setConfirm(null)
      } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to publish teams', 'err') }
      finally { setBusy(false) }
      return
    }
    setState((prev) => ({
      ...prev,
      teams: prev.teams.map((t) => (targets.some((x) => x.id === t.id) ? { ...t, status: 'published' } : t)),
    }))
    addAudit(user!.id, 'publish_teams', 'teams', `Published ${targets.length} teams`)
    notify(user!.id, 'Teams published', `${targets.length} teams are now visible to faculty and students.`, 'project')
    toast.push('Teams published')
    setConfirm(null)
  }

  async function lockTeams() {
    if (isSupabaseConfigured) {
      if (!supabase) { toast.push('Supabase is not available.', 'err'); return }
      setBusy(true)
      try {
        const { error } = await supabase.rpc('transition_formation', { dept_id: dept.id, cycle_id: cycle.id, type_value: rules.projectType, next_status: 'locked' })
        if (error) throw error
        await refreshRemoteData()
        toast.push('Published teams are now locked')
        setConfirm(null)
      } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to lock teams', 'err') }
      finally { setBusy(false) }
      return
    }
    setState((prev) => ({
      ...prev,
      teams: prev.teams.map((t) =>
        t.departmentId === dept.id && t.cycleId === cycle.id && t.projectType === rules.projectType && t.status === 'published'
          ? { ...t, status: 'locked' }
          : t,
      ),
    }))
    addAudit(user!.id, 'lock_teams', 'teams', 'Locked published teams for this cycle')
    toast.push('Published teams are now locked')
    setConfirm(null)
  }

  async function assignFaculty(teamId: string, facultyId: string) {
    const team = state.teams.find((t) => t.id === teamId)
    if (team?.status === 'locked') {
      toast.push('Locked teams cannot be changed', 'err')
      return
    }
    if (isSupabaseConfigured) {
      if (!supabase) { toast.push('Supabase is not available.', 'err'); return }
      setBusy(true)
      try {
        const { error } = await supabase.rpc('assign_team_faculty', { target_team_id: teamId, target_faculty_id: facultyId })
        if (error) throw error
        await refreshRemoteData()
        toast.push('Faculty assigned')
      } catch (error) { toast.push(error instanceof Error ? error.message : 'Unable to assign faculty', 'err') }
      finally { setBusy(false) }
      return
    }
    // BUGFIX: local-demo mode used to set facultyId directly with no checks at all,
    // unlike the real assign_team_faculty() RPC (which requires the faculty to be in
    // the team's own department and under their max_teams capacity). The faculty
    // dropdown itself is now filtered to this department (see the <Select> below), but
    // this guards the state update too in case a stale/removed option is submitted.
    if (!team) { toast.push('Team not found', 'err'); return }
    if (facultyId) {
      // Only validate when actually assigning someone -- picking "Unassigned" (facultyId ===
      // '') always clears the field and needs none of these checks.
      const faculty = state.faculty.find((f) => f.id === facultyId)
      if (!faculty || faculty.departmentId !== team.departmentId) {
        toast.push('Faculty member is not in this department', 'err')
        return
      }
      const currentLoad = state.teams.filter((t) => t.facultyId === facultyId && t.id !== teamId && (t.status === 'draft' || t.status === 'published')).length
      if (currentLoad >= faculty.maxTeams) {
        toast.push('Faculty member has reached maximum team capacity', 'err')
        return
      }
    }
    setState((prev) => ({
      ...prev,
      teams: prev.teams.map((t) => (t.id === teamId ? { ...t, facultyId } : t)),
    }))
    toast.push('Faculty assigned')
  }

  return (
    <div>
      <PageHeader
        title="Team formation"
        subtitle={`${dept.code} · ${cycle.name} · Historical cycles stay untouched.`}
        actions={
          <a href="/sample_students.csv" download="sample_students.csv">
            <Button variant="outline">
              <Download size={16} /> Sample CSV
            </Button>
          </a>
        }
      />

      {locked ? (
        <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          Published teams for this cycle are locked. Regenerating or silent edits are blocked.
        </div>
      ) : null}

      <Card className="mb-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold">Optional AI rule recommendation</h3>
            <p className="mt-1 max-w-3xl text-sm text-ink-600">AI suggests values for the existing rules only. Your current rules stay unchanged until you accept or customize a reviewed suggestion; manual formation remains available at all times.</p>
          </div>
          <Button variant="outline" disabled={!recommendationStudents.length || aiBusy} onClick={() => void recommendRules()}>
            {aiBusy ? 'Generating suggestion…' : 'Generate rule suggestion'}
          </Button>
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <Field label="Project context (optional)">
            <Select value={aiProjectId} onChange={(event) => setAiProjectId(event.target.value)}>
              <option value="">No existing project selected</option>
              {recommendationProjects.map((project) => <option key={project.id} value={project.id}>{project.title}</option>)}
            </Select>
          </Field>
          <Field label="Formation requirements (optional)">
            <TextArea rows={2} maxLength={1200} placeholder="Coordinator-provided constraints or goals" value={aiFormationContext} onChange={(event) => setAiFormationContext(event.target.value)} />
          </Field>
        </div>
        {!recommendationStudents.length && <p className="mt-2 text-xs text-ink-400">Upload and validate student rows to request a recommendation. You can still configure rules and use manual team formation.</p>}
        {aiError && <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">{aiError} Manual rule configuration and team formation are still available.</p>}
        {ruleRecommendation && <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="font-semibold">Review suggested rules</h4>
            <Badge tone={recommendationIsStale ? 'amber' : 'teal'}>{recommendationIsStale ? 'Context changed' : 'Awaiting coordinator decision'}</Badge>
          </div>
          {recommendationIsStale && <p className="mt-2 text-sm text-amber-800">The project, student data, or current rules changed after this suggestion. Generate a fresh suggestion before applying it.</p>}
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div><dt className="text-ink-400">Team size</dt><dd className="font-medium">{ruleRecommendation.values.teamSize}</dd></div>
            <div><dt className="text-ink-400">CGPA range</dt><dd className="font-medium">{ruleRecommendation.values.minCgpa}–{ruleRecommendation.values.maxCgpa}</dd></div>
            <div><dt className="text-ink-400">Maximum backlogs / student</dt><dd className="font-medium">{ruleRecommendation.values.maxBacklogsPerStudent}</dd></div>
            <div><dt className="text-ink-400">Maximum backlog students / team</dt><dd className="font-medium">{ruleRecommendation.values.maxBacklogStudentsPerTeam}</dd></div>
            <div><dt className="text-ink-400">Balance by CGPA</dt><dd className="font-medium">{ruleRecommendation.values.balanceCgpa ? 'Yes' : 'No'}</dd></div>
          </dl>
          {ruleRecommendation.rationale && <p className="mt-3 whitespace-pre-wrap text-sm text-ink-600">{ruleRecommendation.rationale}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button disabled={recommendationIsStale} onClick={() => applyRecommendation('accept')}>Accept</Button>
            <Button variant="outline" disabled={recommendationIsStale} onClick={() => applyRecommendation('customize')}>Customize in rules form</Button>
            <Button variant="danger" onClick={rejectRecommendation}>Reject</Button>
          </div>
        </div>}
      </Card>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card>
          <h3 className="font-semibold">1. Upload student data</h3>
          <p className="mt-1 text-sm text-ink-600">CSV with student_id, name, email, department, year, section, cgpa, backlogs.</p>
          <label className="mt-4 flex cursor-pointer flex-col items-center rounded-xl border border-dashed border-line px-4 py-8 text-sm hover:bg-slate-50">
            <Upload size={18} className="text-teal-700" />
            <span className="mt-2">{busy ? 'Reading…' : 'Drop CSV or click to browse'}</span>
            <input
              type="file"
              accept=".csv,.txt,application/vnd.ms-excel"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void onFile(f)
              }}
            />
          </label>
        </Card>
        <Card className="xl:col-span-2">
          <h3 className="font-semibold">2. Formation rules</h3>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label="Project type">
              <Select
                value={rules.projectType}
                onChange={(e) => setRules({ ...rules, projectType: e.target.value as TeamRules['projectType'] })}
              >
                <option value="major">Major</option>
                <option value="mini">Mini</option>
              </Select>
            </Field>
            <Field label="Team size">
              <Input
                type="number"
                min={2}
                max={8}
                value={rules.teamSize}
                onChange={(e) => {
                  // BUGFIX: min/max on a number input are cosmetic only — typing "0", a
                  // negative number, or clearing the field entirely all used to pass
                  // straight through as the raw value, and a team size of 0 crashed team
                  // generation (RangeError: Invalid array length). Clamp to a sane whole
                  // number here so an invalid value can never reach generateBalancedTeams().
                  const raw = Math.floor(Number(e.target.value))
                  const clamped = Number.isFinite(raw) ? Math.min(8, Math.max(2, raw)) : rules.teamSize
                  setRules({ ...rules, teamSize: clamped })
                }}
              />
            </Field>
            <Field label="Min CGPA">
              <Input
                type="number"
                step="0.1"
                value={rules.minCgpa}
                onChange={(e) => setRules({ ...rules, minCgpa: Number(e.target.value) })}
              />
            </Field>
            <Field label="Max CGPA">
              <Input
                type="number"
                step="0.1"
                value={rules.maxCgpa}
                onChange={(e) => setRules({ ...rules, maxCgpa: Number(e.target.value) })}
              />
            </Field>
            <Field label="Max backlogs / student">
              <Input
                type="number"
                min={0}
                value={rules.maxBacklogsPerStudent}
                onChange={(e) => setRules({ ...rules, maxBacklogsPerStudent: Number(e.target.value) })}
              />
            </Field>
            <Field label="Max backlog students / team">
              <Input
                type="number"
                min={0}
                value={rules.maxBacklogStudentsPerTeam}
                onChange={(e) => setRules({ ...rules, maxBacklogStudentsPerTeam: Number(e.target.value) })}
              />
            </Field>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={rules.balanceCgpa}
              onChange={(e) => setRules({ ...rules, balanceCgpa: e.target.checked })}
            />
            Balance teams by CGPA (snake draft)
          </label>
          {isSupabaseConfigured ? (
            <div className="mt-3">
              <Field label="Reason for rule change (optional)">
                <Input
                  placeholder="e.g. widened CGPA band after department feedback"
                  value={ruleChangeReason}
                  onChange={(e) => setRuleChangeReason(e.target.value)}
                />
              </Field>
            </div>
          ) : null}
        </Card>
      </div>

      <Card className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Validation</h3>
            <p className="text-sm text-ink-600">
              {rows.length} rows · {validCount} valid · {invalidCount} invalid · {issues.length} issues
            </p>
          </div>
          <div className="flex gap-2">
            <Button onClick={generate} disabled={!validCount}>
              <RefreshCw size={16} /> Generate teams
            </Button>
            <Button variant="outline" onClick={() => void saveDraftTeams()} disabled={!draft.length || busy}>
              Save draft
            </Button>
            <Button variant="secondary" onClick={() => setConfirm('publish')} disabled={locked}>
              Publish
            </Button>
            <Button variant="danger" onClick={() => setConfirm('lock')}>
              Lock published
            </Button>
          </div>
        </div>
        {issues.length ? (
          <div className="mt-4 max-h-40 overflow-auto rounded-lg border border-rose-100 bg-rose-50 p-3 text-sm">
            {issues.slice(0, 12).map((i, idx) => (
              <div key={idx}>
                {i.row === 0 ? 'Header' : `Row ${i.row}`}: {i.field} — {i.message}
                {i.value ? ` (${i.value})` : ''}
              </div>
            ))}
            {issues.length > 12 ? <div>…and {issues.length - 12} more</div> : null}
          </div>
        ) : rows.length ? (
          <p className="mt-3 text-sm text-emerald-700">All parsed rows passed validation.</p>
        ) : (
          <p className="mt-3 text-sm text-ink-400">Upload the sample CSV to see valid and invalid rows.</p>
        )}
        {rows.length ? (
          <div className="mt-4 overflow-auto">
            <table className="min-w-full text-left text-sm">
              <thead>
                <tr className="border-b border-line text-ink-400">
                  {headers.map((h) => (
                    <th key={h} className="px-2 py-2 font-medium">
                      {h}
                    </th>
                  ))}
                  <th className="px-2 py-2">status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => {
                  const bad = invalidRowNums.has(idx + 2)
                  return (
                    <tr key={idx} className={bad ? 'bg-rose-50' : ''}>
                      {headers.map((h) => (
                        <td key={h} className="px-2 py-1.5">
                          {(r as unknown as Record<string, string>)[h]}
                        </td>
                      ))}
                      <td className="px-2 py-1.5">
                        <Badge tone={bad ? 'rose' : 'green'}>{bad ? 'invalid' : 'valid'}</Badge>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {draft.length ? (
          draft.map((g, ti) => (
            <Card key={g.name}>
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">{g.name}</h3>
                <Badge tone="teal">avg CGPA {g.avgCgpa}</Badge>
              </div>
              <p className="text-xs text-ink-400">{g.backlogCount} member(s) with backlogs</p>
              <ul className="mt-3 space-y-2">
                {g.members.map((m, mi) => (
                  <li key={m.studentId} className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                    <div>
                      <div className="font-medium">{m.name}</div>
                      <div className="text-xs text-ink-400">
                        {m.studentId} · sec {m.section} · {m.cgpa} CGPA · {m.backlogs} backlog
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        if (!swap) setSwap({ t: ti, i: mi })
                        else {
                          setDraft(swapMembers(draft, swap.t, swap.i, ti, mi))
                          setSwap(null)
                          toast.push('Students swapped')
                        }
                      }}
                    >
                      {swap ? 'Drop' : 'Swap'}
                    </Button>
                  </li>
                ))}
              </ul>
            </Card>
          ))
        ) : (
          <Card className="lg:col-span-2">
            <Empty title="No generated teams yet" hint="Validate the sample CSV, set rules, then generate." />
          </Card>
        )}
      </div>

      {excluded.length ? (
        <Card className="mt-4">
          <h3 className="font-semibold">Excluded by constraints</h3>
          <ul className="mt-2 text-sm">
            {excluded.map((e) => (
              <li key={e.student.studentId}>
                {e.student.name} ({e.student.studentId}): {e.reason}
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card className="mt-4">
        <h3 className="font-semibold">Saved teams & faculty allocation</h3>
        <div className="mt-3 overflow-auto">
          <table className="min-w-full text-left text-sm">
            <thead>
              <tr className="border-b border-line text-ink-400">
                <th className="py-2">Team</th>
                <th>Status</th>
                <th>Members</th>
                <th>Faculty guide</th>
              </tr>
            </thead>
            <tbody>
              {state.teams
                .filter((t) => t.cycleId === cycle.id && t.departmentId === dept.id)
                .map((t) => (
                  <tr key={t.id} className="border-b border-line">
                    <td className="py-2">{t.name}</td>
                    <td>
                      <Badge tone={t.status === 'locked' ? 'rose' : t.status === 'published' ? 'teal' : 'slate'}>
                        {t.status}
                      </Badge>
                    </td>
                    <td>{state.members.filter((m) => m.teamId === t.id).length}</td>
                    <td className="py-2">
                      {/* BUGFIX: this used to list state.faculty with no departmentId filter, so a
                          coordinator could pick — and the local-demo branch would silently accept —
                          a faculty member from a completely different department. Guides must be
                          faculty of the team's own department (PRD §6). Also surface current
                          load/capacity so a coordinator isn't surprised by a capacity rejection. */}
                      <Select
                        value={t.facultyId ?? ''}
                        disabled={t.status === 'locked'}
                        onChange={(e) => void assignFaculty(t.id, e.target.value)}
                      >
                        <option value="">Unassigned</option>
                        {state.faculty
                          .filter((f) => f.departmentId === t.departmentId)
                          .map((f) => {
                            const load = state.teams.filter(
                              (team) => team.facultyId === f.id && team.id !== t.id && (team.status === 'draft' || team.status === 'published'),
                            ).length
                            return (
                              <option key={f.id} value={f.id} disabled={load >= f.maxTeams && f.id !== t.facultyId}>
                                {state.users.find((u) => u.id === f.userId)?.name} ({load}/{f.maxTeams} teams)
                              </option>
                            )
                          })}
                      </Select>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Card>

      {isSupabaseConfigured ? (
        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          <Card>
            <h3 className="font-semibold">Generation history</h3>
            <p className="text-xs text-ink-400">One row per formation run, with the rule snapshot used and how many students/teams it produced.</p>
            {generationRuns.length ? (
              <ul className="mt-3 space-y-2 text-sm">
                {generationRuns.map((run) => (
                  <li key={run.id} className="rounded-lg bg-slate-50 px-3 py-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{new Date(run.createdAt).toLocaleString()}</span>
                      <Badge tone="slate">{run.teamCount} teams · {run.studentCount} students</Badge>
                    </div>
                    <dl className="mt-2 grid gap-x-4 gap-y-1 text-xs sm:grid-cols-2">
                      {RULE_HISTORY_FIELDS.map(({ key, label }) => (
                        <div key={key} className="flex justify-between gap-2">
                          <dt className="text-ink-400">{label}</dt>
                          <dd className="font-medium text-ink-600">{formatRuleHistoryValue(run.ruleSnapshot[key])}</dd>
                        </div>
                      ))}
                    </dl>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-ink-400">No formation runs recorded yet for this department, cycle and project type.</p>
            )}
          </Card>
          <Card>
            <h3 className="font-semibold">Rule change log</h3>
            <p className="text-xs text-ink-400">Actor, timestamp, old vs. new rule, and reason for each change to the formation rule.</p>
            {ruleChanges.length ? (
              <ul className="mt-3 space-y-2 text-sm">
                {ruleChanges.map((c) => (
                  <li key={c.id} className="rounded-lg bg-slate-50 px-3 py-2">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{new Date(c.changedAt).toLocaleString()}</span>
                      <span className="text-xs text-ink-400">{state.users.find((u) => u.id === c.actorId)?.name ?? c.actorId}</span>
                    </div>
                    <div className="mt-2 space-y-2">
                      {RULE_HISTORY_FIELDS.map(({ key, label }) => (
                        <div key={key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 text-xs">
                          <span className="text-ink-400">{label}</span>
                          <span className="text-ink-600">
                            {c.oldValue
                              ? <>{formatRuleHistoryValue(c.oldValue[key])} <span aria-label="changed to">→</span> {formatRuleHistoryValue(c.newValue[key])}</>
                              : <>Initial rule: {formatRuleHistoryValue(c.newValue[key])}</>}
                          </span>
                        </div>
                      ))}
                    </div>
                    {c.reason ? <div className="mt-1 text-xs italic text-ink-400">"{c.reason}"</div> : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-ink-400">No rule changes recorded yet.</p>
            )}
          </Card>
        </div>
      ) : null}

      <Modal open={confirm === 'publish'} title="Publish teams?" onClose={() => setConfirm(null)}>
        <p className="text-sm text-ink-600">
          Published teams become visible to faculty and students. You can still assign faculty until they are locked.
        </p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button disabled={busy} onClick={() => void publish()}>Publish</Button>
        </div>
      </Modal>
      <Modal open={confirm === 'lock'} title="Lock published teams?" onClose={() => setConfirm(null)}>
        <p className="text-sm text-ink-600">Locked teams cannot be regenerated or silently edited for this academic cycle.</p>
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button variant="danger" disabled={busy} onClick={() => void lockTeams()}>
            Lock teams
          </Button>
        </div>
      </Modal>
      <Modal open={confirm === 'regen'} title="Teams are locked" onClose={() => setConfirm(null)}>
        <p className="text-sm text-ink-600">
          Regenerating would change published teams. Create a new academic cycle if policy must change.
        </p>
        <div className="mt-4 flex justify-end">
          <Button onClick={() => setConfirm(null)}>Understood</Button>
        </div>
      </Modal>
    </div>
  )
}
