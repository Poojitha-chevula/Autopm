import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { computeProjectRiskValues } from '../_shared/projectRiskCore.ts'
import { generateWeeklyPerformanceCore, previousUtcWeek } from '../_shared/weeklyPerformanceCore.ts'

type ProjectRow = {
  id: string; title: string; domain: string | null; objectives: string | null; scope: string | null;
  project_type: 'mini' | 'major'; cycle_id: string | null; department_id: string | null; team_id: string | null;
  faculty_id: string | null; status: 'active' | 'review'; idea_approval_status: 'approved';
  progress: number | null; start_date: string | null; end_date: string | null;
}

async function matchesSecret(supplied: string, expected: string): Promise<boolean> {
  const digest = async (value: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))
  const [left, right] = await Promise.all([digest(supplied), digest(expected)])
  let difference = 0
  for (let index = 0; index < left.length; index += 1) difference |= left[index] ^ right[index]
  return difference === 0 && supplied.length > 0
}

async function refreshProjectRisk(client: ReturnType<typeof createClient>, row: ProjectRow): Promise<void> {
  const [{ data: taskRows, error: taskError }, { data: milestoneRows, error: milestoneError }, { data: reportRows, error: reportError }] = await Promise.all([
    client.from('tasks').select('id,project_id,title,owner_student_id,priority,deadline,status,progress').eq('project_id', row.id),
    client.from('milestones').select('id,project_id,title,due_date,status').eq('project_id', row.id),
    client.from('weekly_reports').select('id,project_id,week_of,submitted_by,content,status,submitted_at').eq('project_id', row.id),
  ])
  if (taskError || milestoneError || reportError || !taskRows || !milestoneRows || !reportRows) throw new Error('Unable to load project risk inputs')

  const risk = computeProjectRiskValues({
    project: { id: row.id, progress: Number(row.progress ?? 0), status: row.status, startDate: row.start_date ?? '' },
    tasks: taskRows.map((task) => ({ status: String(task.status), deadline: String(task.deadline ?? '') })),
    milestones: milestoneRows.map((milestone) => ({ status: String(milestone.status) })),
    reports: reportRows.map((report) => ({ status: String(report.status), weekOf: String(report.week_of ?? '') })),
  })
  const { error } = await client.rpc('save_scheduled_project_risk', {
    target_project_id: row.id, risk_level: risk.level, risk_score: risk.score, risk_reasons: risk.reasons,
  })
  if (error?.code === '55000') throw new Error('Project became ineligible')
  if (error) throw new Error('Unable to persist scheduled project risk')
}

serve(async (request) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  try {
    const expectedSecret = Deno.env.get('WEEKLY_AUTOMATION_SECRET')
    const suppliedSecret = request.headers.get('x-weekly-automation-secret') ?? ''
    if (!expectedSecret || expectedSecret.length < 32) return json({ error: 'Scheduler is not configured' }, 503)
    if (!await matchesSecret(suppliedSecret, expectedSecret)) return json({ error: 'Unauthorized' }, 401)
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length !== 0) return json({ error: 'This scheduler accepts no caller-supplied project data' }, 400)

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !serviceKey) return json({ error: 'Scheduler is not configured' }, 503)
    const client = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: projects, error: projectError } = await client.from('projects')
      .select('id,title,domain,objectives,scope,project_type,cycle_id,department_id,team_id,faculty_id,status,idea_approval_status,progress,start_date,end_date')
      .eq('idea_approval_status', 'approved').in('status', ['active', 'review']).order('id')
    if (projectError || !projects) return json({ error: 'Unable to enumerate eligible projects' }, 500)

    const { periodStart, periodEnd } = previousUtcWeek()
    const results: { project_id: string; risk: string; report: string; errors?: string[] }[] = []
    for (const project of projects as ProjectRow[]) {
      const item: { project_id: string; risk: string; report: string; errors?: string[] } = {
        project_id: project.id, risk: 'failed', report: 'failed', errors: [],
      }
      try {
        await refreshProjectRisk(client, project)
        item.risk = 'processed'
      } catch (error) {
        if (error instanceof Error && error.message === 'Project became ineligible') item.risk = 'ineligible'
        else item.errors!.push('risk refresh failed')
      }
      try {
        const reportResult = await generateWeeklyPerformanceCore({
          reader: client, writer: client, project,
          periodStart, periodEnd, generatedBy: null, scheduled: true,
        })
        item.report = reportResult.outcome === 'created' ? 'processed' : reportResult.outcome
      } catch {
        item.errors!.push('report generation failed')
      }
      if (item.errors!.length === 0) delete item.errors
      results.push(item)
    }

    const summary = {
      period_start: periodStart, period_end: periodEnd,
      projects: results.length,
      risk_processed: results.filter((item) => item.risk === 'processed').length,
      risk_skipped_ineligible: results.filter((item) => item.risk === 'ineligible').length,
      reports_processed: results.filter((item) => item.report === 'processed').length,
      reports_existing: results.filter((item) => item.report === 'existing').length,
      reports_skipped_ineligible: results.filter((item) => item.report === 'ineligible').length,
      failed_operations: results.reduce((count, item) => count + (item.errors?.length ?? 0), 0),
      results,
    }
    console.info(JSON.stringify({ event: 'weekly-automation-complete', ...summary }))
    return json(summary, summary.failed_operations ? 207 : 200)
  } catch {
    return json({ error: 'Weekly automation run failed' }, 500)
  }
})
