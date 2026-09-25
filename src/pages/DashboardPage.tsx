import { Link } from 'react-router-dom'
import { Badge, Card, PageHeader, riskTone } from '../components/ui'
import { ROLE_LABEL } from '../layouts/AppLayout'
import { useAppState, useSessionUser } from '../lib/store'
import { computeProjectRisk } from '../lib/risk'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'

const COLORS = ['#0d9488', '#f59e0b', '#e11d48', '#1b4268']

export function DashboardPage() {
  const user = useSessionUser()
  const state = useAppState()
  if (!user) return null

  const myFaculty = state.faculty.find((f) => f.userId === user.id)
  const myStudent = state.students.find((s) => s.userId === user.id)
  const myMember = state.members.find((m) => m.studentRecordId === myStudent?.id)
  const myTeam = state.teams.find((t) => t.id === myMember?.teamId)
  const myProject = state.projects.find((p) => p.teamId === myTeam?.id)
  const myTasks = state.tasks.filter((t) => (myProject ? t.projectId === myProject.id : false))
  const facultyTeams = state.teams.filter((t) => t.facultyId === myFaculty?.id)
  const facultyProjects = state.projects.filter((p) => facultyTeams.some((t) => t.id === p.teamId))
  const facultyProjectIds = new Set(facultyProjects.map((project) => project.id))
  const myReportIds = new Set(state.reports.filter((report) => report.projectId === myProject?.id).map((report) => report.id))
  const latestMyFeedback = state.reviews.filter((review) => myReportIds.has(review.reportId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0]?.feedback

  const kpis = kpisForRole()

  function kpisForRole() {
    if (user!.role === 'student' || user!.role === 'team_lead') {
      const risk = myProject ? computeProjectRisk(myProject, state) : null
      return [
        { l: 'Progress', v: `${myProject?.progress ?? 0}%` },
        { l: 'Open tasks', v: String(myTasks.filter((t) => t.status !== 'done').length) },
        { l: 'Risk', v: risk?.level ?? '—' },
        { l: 'Reports', v: String(state.reports.filter((r) => r.projectId === myProject?.id).length) },
      ]
    }
    if (user!.role === 'faculty') {
      return [
        { l: 'Assigned teams', v: String(facultyTeams.length) },
        { l: 'Pending reviews', v: String(state.reports.filter((r) => r.status === 'submitted' && facultyProjectIds.has(r.projectId)).length) },
        { l: 'Active projects', v: String(facultyProjects.length) },
        { l: 'High risk', v: String(state.risks.filter((r) => r.level === 'high' && facultyProjectIds.has(r.projectId)).length) },
      ]
    }
    if (user!.role === 'hod') {
      const dept = user!.departmentId
      return [
        { l: 'Dept projects', v: String(state.projects.filter((p) => p.departmentId === dept).length) },
        { l: 'Faculty', v: String(state.faculty.filter((f) => f.departmentId === dept).length) },
        { l: 'Publications', v: String(state.publications.filter((publication) => state.projects.find((project) => project.id === publication.projectId)?.departmentId === dept).length) },
        { l: 'Patents', v: String(state.patents.filter((patent) => state.projects.find((project) => project.id === patent.projectId)?.departmentId === dept).length) },
      ]
    }
    if (user!.role === 'principal') {
      return [
        { l: 'Departments', v: String(state.departments.length) },
        { l: 'Projects', v: String(state.projects.length) },
        { l: 'Publications', v: String(state.publications.length) },
        { l: 'Patents', v: String(state.patents.length) },
      ]
    }
    if (user!.role === 'admin') {
      return [
        { l: 'Users', v: String(state.users.length) },
        { l: 'Cycles', v: String(state.cycles.length) },
        { l: 'Audit events', v: String(state.auditLogs.length) },
        { l: 'Files', v: String(state.files.length) },
      ]
    }
    return [
      { l: 'Students', v: String(state.students.length) },
      { l: 'Teams', v: String(state.teams.length) },
      { l: 'Draft teams', v: String(state.teams.filter((t) => t.status === 'draft').length) },
      { l: 'High risk', v: String(state.risks.filter((r) => r.level === 'high').length) },
    ]
  }

  const riskData = [
    { name: 'Low', value: state.risks.filter((r) => r.level === 'low').length },
    { name: 'Medium', value: state.risks.filter((r) => r.level === 'medium').length },
    { name: 'High', value: state.risks.filter((r) => r.level === 'high').length },
  ]
  const deptBars = state.departments.map((d) => ({
    name: d.code,
    projects: state.projects.filter((p) => p.departmentId === d.id).length,
  }))

  return (
    <div>
      <PageHeader title={`${ROLE_LABEL[user.role]} dashboard`} subtitle={`Welcome back, ${user.name}.`} />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <Card key={k.l}>
            <div className="text-sm text-ink-400">{k.l}</div>
            <div className="mt-1 text-2xl font-semibold capitalize">{k.v}</div>
          </Card>
        ))}
      </div>

      {(user.role === 'student' || user.role === 'team_lead') && myProject ? (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <Card>
            <h3 className="font-semibold">Project</h3>
            <p className="mt-1 text-sm text-ink-600">{myProject.title}</p>
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full bg-teal-600" style={{ width: `${myProject.progress}%` }} />
            </div>
            <div className="mt-4 space-y-2">
              {myTasks.slice(0, 5).map((t) => (
                <div key={t.id} className="flex items-center justify-between text-sm">
                  <span>{t.title}</span>
                  <Badge tone={t.status === 'blocked' ? 'rose' : t.status === 'done' ? 'green' : 'blue'}>
                    {t.status.replace('_', ' ')}
                  </Badge>
                </div>
              ))}
            </div>
          </Card>
          <Card>
            <h3 className="font-semibold">This week</h3>
            <ul className="mt-3 space-y-2 text-sm text-ink-600">
              <li>Deadlines: {myTasks.filter((t) => t.status !== 'done').map((t) => t.deadline).join(', ') || 'None open'}</li>
              <li>
                Faculty feedback:{' '}
                {latestMyFeedback ?? 'No new comments'}
              </li>
              <li>Team: {myTeam?.name} · {myTeam?.status}</li>
              <li>
                Publications: {state.publications.filter((p) => p.projectId === myProject.id).length} · Patents:{' '}
                {state.patents.filter((p) => p.projectId === myProject.id).length}
              </li>
            </ul>
            {user.role === 'team_lead' ? (
              <Link to="/app/ai" className="mt-4 inline-block text-sm text-teal-700">
                Open AI recommendations
              </Link>
            ) : null}
          </Card>
        </div>
      ) : null}

      {user.role === 'faculty' ? (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          {facultyProjects.map((p) => {
            const risk = computeProjectRisk(p, state)
            return (
              <Card key={p.id}>
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-semibold">{p.title}</div>
                    <div className="text-sm text-ink-600">{state.teams.find((t) => t.id === p.teamId)?.name}</div>
                  </div>
                  <Badge tone={riskTone(risk.level)}>{risk.level} risk</Badge>
                </div>
                <p className="mt-3 text-sm text-ink-600">{risk.reasons[0]}</p>
              </Card>
            )
          })}
        </div>
      ) : null}

      {['hod', 'principal', 'admin', 'major_coordinator', 'mini_coordinator'].includes(user.role) ? (
        <div className="mt-6 grid gap-4 lg:grid-cols-2">
          <Card className="h-72">
            <h3 className="mb-3 font-semibold">Projects by department</h3>
            <ResponsiveContainer width="100%" height="90%">
              <BarChart data={deptBars}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Bar dataKey="projects" fill="#0d9488" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </Card>
          <Card className="h-72">
            <h3 className="mb-3 font-semibold">Risk distribution</h3>
            <ResponsiveContainer width="100%" height="90%">
              <PieChart>
                <Pie data={riskData} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80}>
                  {riskData.map((_, i) => (
                    <Cell key={i} fill={COLORS[i]} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </Card>
        </div>
      ) : null}
    </div>
  )
}
