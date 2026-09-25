import { requireSupabase } from './supabase'

export interface WeeklyPerformanceAnalysis {
  snapshot_at: string
  summary: string
  task_snapshot: { total: number; todo: number; in_progress: number; blocked: number; done: number; overdue: number; task_progress_average: number | null }
  blocked_items: { task_id: string; title: string; explanation: string }[]
  overdue_items: { task_id: string; title: string; deadline: string; explanation: string }[]
  progress_assessment: string
  risk_summary: { available: true; level: string; score: number; reasons: string[]; updated_at: string | null } | { available: false; message: string }
  ai_analysis: { label: string; next_actions: string[] }
}

export interface StoredWeeklyPerformanceReport {
  id: string
  project_id: string
  period_start: string
  period_end: string
  generated_at: string
  generated_by: string | null
  model: string
  report: WeeklyPerformanceAnalysis
}

export function currentUtcWeekPeriod(now = new Date()): { periodStart: string; periodEnd: string } {
  const day = now.getUTCDay() || 7
  const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - day + 1)
  return {
    periodStart: new Date(monday).toISOString().slice(0, 10),
    periodEnd: new Date(monday + 6 * 86400000).toISOString().slice(0, 10),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function validDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function parseStoredReport(value: unknown): StoredWeeklyPerformanceReport | null {
  if (!isRecord(value)) return null
  const row = value
  const report = row.report
  if (!isRecord(report)) return null
  const snapshot = report.task_snapshot
  const aiAnalysis = report.ai_analysis
  if (typeof row.id !== 'string' || typeof row.project_id !== 'string' || !validDate(row.period_start) || !validDate(row.period_end) ||
      typeof row.generated_at !== 'string' || !Number.isFinite(Date.parse(row.generated_at)) || typeof row.model !== 'string' ||
      typeof report.snapshot_at !== 'string' || !Number.isFinite(Date.parse(report.snapshot_at)) || typeof report.summary !== 'string' ||
      !isRecord(snapshot) || !['total', 'todo', 'in_progress', 'blocked', 'done', 'overdue'].every((key) => Number.isInteger(snapshot[key])) ||
      !(snapshot.task_progress_average === null || Number.isInteger(snapshot.task_progress_average)) ||
      !Array.isArray(report.blocked_items) || !Array.isArray(report.overdue_items) || typeof report.progress_assessment !== 'string' ||
      !isRecord(report.risk_summary) || !isRecord(aiAnalysis) || typeof aiAnalysis.label !== 'string' || !Array.isArray(aiAnalysis.next_actions) ||
      !aiAnalysis.next_actions.every((item) => typeof item === 'string')) return null
  return row as unknown as StoredWeeklyPerformanceReport
}

export async function listWeeklyPerformanceReports(projectId: string): Promise<StoredWeeklyPerformanceReport[]> {
  const { data, error } = await requireSupabase().from('ai_weekly_performance_reports').select('*')
    .eq('project_id', projectId).order('period_start', { ascending: false }).limit(12)
  if (error) throw new Error('Unable to load AI performance reports.')
  return (data ?? []).map(parseStoredReport).filter((item): item is StoredWeeklyPerformanceReport => item !== null)
}

export async function generateWeeklyPerformanceReport(projectId: string, period: { periodStart: string; periodEnd: string }): Promise<StoredWeeklyPerformanceReport> {
  const { data, error } = await requireSupabase().functions.invoke('weekly-performance-report', {
    body: { projectId, periodStart: period.periodStart, periodEnd: period.periodEnd },
  })
  if (error) throw new Error('Unable to generate the AI performance report. No report was saved.')
  if (!isRecord(data) || !parseStoredReport(data.report)) throw new Error('The report service returned an invalid result.')
  return parseStoredReport(data.report)!
}
