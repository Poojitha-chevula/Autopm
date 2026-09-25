export type RiskInput = {
  project: { id: string; progress: number; status: string; startDate: string }
  tasks: { status: string; deadline: string }[]
  milestones: { status: string }[]
  reports: { status: string; weekOf: string }[]
}

export type RiskResult = { level: 'low' | 'medium' | 'high'; score: number; reasons: string[] }

// Shared by manual and scheduled paths so the scheduled refresh uses the existing formula.
export function computeProjectRiskValues(input: RiskInput): RiskResult {
  const { project, tasks, milestones, reports } = input
  const today = new Date().toISOString().slice(0, 10)

  const overdue = tasks.filter((t) => t.status !== 'done' && t.deadline < today)
  const blocked = tasks.filter((t) => t.status === 'blocked')
  const missed = milestones.filter((m) => m.status === 'missed')
  const pending = tasks.filter((t) => t.status !== 'done')
  const rejected = reports.filter((r) => r.status === 'rejected')
  // Real lateness check: no report has been submitted for this project within the last 7
  // days while the project is active.
  const mostRecentReport = reports.slice().sort((a, b) => b.weekOf.localeCompare(a.weekOf))[0]
  const baseline = mostRecentReport?.weekOf ?? project.startDate
  const daysSinceLastReport = baseline ? Math.floor((Date.parse(today) - Date.parse(baseline)) / 86400000) : null
  const isReportOverdue = project.status === 'active' && daysSinceLastReport !== null && daysSinceLastReport > 7

  const reasons: string[] = []
  let score = 0
  if (overdue.length) {
    score += overdue.length * 12
    reasons.push(`${overdue.length} overdue task${overdue.length > 1 ? 's' : ''}`)
  }
  if (missed.length) {
    score += missed.length * 18
    reasons.push(`${missed.length} missed milestone${missed.length > 1 ? 's' : ''}`)
  }
  if (project.progress < 45 && project.status === 'active') {
    score += 15
    reasons.push(`Low overall progress (${project.progress}%)`)
  }
  if (pending.length >= 3) {
    score += 8
    reasons.push(`${pending.length} tasks still pending`)
  }
  if (blocked.length) {
    score += blocked.length * 14
    reasons.push(`${blocked.length} blocked task${blocked.length > 1 ? 's' : ''} with unmet work`)
  }
  if (rejected.length) {
    score += 10
    reasons.push(`${rejected.length} rejected weekly report${rejected.length > 1 ? 's' : ''}`)
  }
  if (isReportOverdue) {
    score += 10
    reasons.push(
      mostRecentReport
        ? `Weekly report overdue (${daysSinceLastReport} days since last submission)`
        : `No weekly report submitted yet (${daysSinceLastReport} days since project start)`,
    )
  }
  if (!reasons.length) reasons.push('No significant risk factors detected')

  score = Math.min(100, score)
  const level: RiskResult['level'] = score >= 60 ? 'high' : score >= 30 ? 'medium' : 'low'
  return { level, score, reasons }
}
