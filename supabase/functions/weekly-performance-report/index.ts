import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'
import { generateWeeklyPerformanceCore, validUtcWeek } from '../_shared/weeklyPerformanceCore.ts'

const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }
type ProjectRow = { id: string; team_id: string; faculty_id: string | null; project_type: string; status: string; progress: number | null }
function isUuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
}

serve(async (request) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const authorization = request.headers.get('Authorization')
  if (!authorization) return json({ error: 'Authentication required' }, 401)

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')
    if (!supabaseUrl || !anonKey || !serviceKey) return json({ error: 'Report service is not configured' }, 503)

    const callerClient = createClient(supabaseUrl, anonKey, { global: { headers: { Authorization: authorization } } })
    const { data: authData, error: authError } = await callerClient.auth.getUser()
    if (authError || !authData.user) return json({ error: 'Invalid or expired session' }, 401)

    const requestBody = await request.json()
    if (!requestBody || !isUuid(requestBody.projectId) || !validUtcWeek(requestBody.periodStart, requestBody.periodEnd)) {
      return json({ error: 'Provide a project ID and a Monday-through-Sunday UTC reporting period' }, 400)
    }

    // Manual generation retains the existing caller-RLS reads and team/guide authorization.
    const { data: project, error: projectError } = await callerClient.from('projects')
      .select('id,team_id,faculty_id,project_type,status,progress').eq('id', requestBody.projectId).maybeSingle()
    if (projectError || !project) return json({ error: 'Project not found or access denied' }, 404)
    const { data: profile, error: profileError } = await callerClient.from('profiles').select('role').eq('id', authData.user.id).maybeSingle()
    if (profileError || !profile?.role) return json({ error: 'Unable to verify caller role' }, 403)
    const role = String(profile.role)
    const projectRow = project as ProjectRow
    let allowed = false
    if (role === 'student' || role === 'team_lead') {
      const { data: student } = await callerClient.from('students').select('id').eq('user_id', authData.user.id).maybeSingle()
      if (student) {
        const { data: membership } = await callerClient.from('team_members').select('id')
          .eq('team_id', projectRow.team_id).eq('student_id', student.id).maybeSingle()
        allowed = Boolean(membership)
      }
    } else if (role === 'faculty' && projectRow.faculty_id) {
      const { data: faculty } = await callerClient.from('faculty').select('id')
        .eq('id', projectRow.faculty_id).eq('user_id', authData.user.id).maybeSingle()
      allowed = Boolean(faculty)
    }
    if (!allowed) return json({ error: 'Only a project team member or its assigned Faculty Guide may generate this report' }, 403)

    const writer = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const result = await generateWeeklyPerformanceCore({
      reader: callerClient, writer, project: projectRow,
      periodStart: requestBody.periodStart, periodEnd: requestBody.periodEnd,
      generatedBy: authData.user.id, scheduled: false,
    })
    if (!result.report) return json({ error: 'Unable to generate the report' }, 500)
    return json({ report: result.report })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unable to generate weekly performance report'
    if (message === 'AI report generation failed') {
      return json({ error: 'AI report generation failed; no report was saved' }, 502)
    }
    return json({ error: 'Unable to generate weekly performance report' }, 500)
  }
})
