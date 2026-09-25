import { serve } from 'https://deno.land/std@0.224.0/http/server.ts'
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2'

const corsHeaders = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' }

type Role = 'principal' | 'hod' | 'mini_coordinator' | 'major_coordinator' | 'faculty' | 'team_lead' | 'student' | 'admin'
type Kind = 'plan' | 'tasks' | 'report' | 'summary' | 'minutes' | 'docs' | 'abstract' | 'progress' | 'recommend'

/**
 * BUGFIX: this used to be the ONLY server-side check —
 *   if (!request.headers.get('Authorization')) return 401
 * — which just checks that *some* string was sent in the header. It never verified the
 * token was a real, unexpired Supabase JWT, and it never looked at who the caller actually
 * is, so it could not enforce which `kind` of AI request a given role is allowed to make.
 * The only role restriction (AI_KINDS_BY_ROLE in src/lib/ai.ts) lived entirely in the
 * browser, so anyone with any bearer-shaped string could call this function directly
 * (bypassing the app) and ask for any `kind`, spending the shared OPENAI_API_KEY on
 * requests their role should never be able to make. PRD §23/§27: "AI requests must not
 * bypass authorization."
 *
 * This mirrors src/lib/ai.ts's AI_KINDS_BY_ROLE so client and server agree on the rules.
 */
const ALLOWED_KINDS_BY_ROLE: Record<Role, Set<Kind>> = {
  student: new Set(['plan', 'tasks', 'report', 'docs', 'abstract', 'progress']),
  team_lead: new Set(['plan', 'tasks', 'report', 'summary', 'progress', 'recommend']),
  faculty: new Set(['summary', 'progress', 'minutes', 'recommend']),
  mini_coordinator: new Set(['summary', 'progress', 'minutes', 'recommend']),
  major_coordinator: new Set(['summary', 'progress', 'minutes', 'recommend']),
  hod: new Set(['summary', 'recommend']),
  principal: new Set(['summary', 'recommend']),
  admin: new Set(['recommend']),
}

serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders })
  if (request.method !== 'POST') return new Response(JSON.stringify({ error: 'Method not allowed' }), { status: 405, headers: corsHeaders })

  const authHeader = request.headers.get('Authorization')
  if (!authHeader) return new Response(JSON.stringify({ error: 'Authentication required' }), { status: 401, headers: corsHeaders })

  try {
    // Real verification: SUPABASE_URL / SUPABASE_ANON_KEY are auto-injected into every Edge
    // Function by the platform. Creating the client with the caller's own Authorization
    // header (rather than a service-role key) means every downstream query runs as that
    // user, under the same RLS policies the rest of the app is bound by -- so this cannot
    // read anything the caller couldn't already read themselves.
    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const supabaseAnonKey = Deno.env.get('SUPABASE_ANON_KEY')
    if (!supabaseUrl || !supabaseAnonKey) {
      return new Response(JSON.stringify({ error: 'AI service is not configured' }), { status: 503, headers: corsHeaders })
    }
    const supabase = createClient(supabaseUrl, supabaseAnonKey, {
      global: { headers: { Authorization: authHeader } },
    })

    // getUser() round-trips to Supabase Auth and validates the JWT's signature and
    // expiry -- this is the check that was missing entirely before. A garbage, forged, or
    // expired token is rejected here, not just "present" as before.
    const { data: userData, error: userError } = await supabase.auth.getUser()
    if (userError || !userData?.user) {
      return new Response(JSON.stringify({ error: 'Invalid or expired session' }), { status: 401, headers: corsHeaders })
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', userData.user.id)
      .single()
    if (profileError || !profile?.role || !(profile.role in ALLOWED_KINDS_BY_ROLE)) {
      return new Response(JSON.stringify({ error: 'Unable to verify caller role' }), { status: 403, headers: corsHeaders })
    }
    const role = profile.role as Role

    const { kind, context } = await request.json()
    if (typeof context !== 'string' || context.length > 12000) {
      return new Response(JSON.stringify({ error: 'Invalid AI request' }), { status: 400, headers: corsHeaders })
    }
    // The actual authorization decision: is this role even allowed to ask for this kind
    // of AI response at all? Previously any authenticated-looking request could ask for
    // any kind; now it's checked against the same table the UI uses, but enforced here
    // where a client can't skip it.
    if (!ALLOWED_KINDS_BY_ROLE[role].has(kind)) {
      return new Response(JSON.stringify({ error: `Role '${role}' is not permitted to request '${kind}'` }), { status: 403, headers: corsHeaders })
    }

    const apiKey = Deno.env.get('OPENAI_API_KEY')
    if (!apiKey) return new Response(JSON.stringify({ error: 'AI service is not configured' }), { status: 503, headers: corsHeaders })
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: Deno.env.get('OPENAI_MODEL') ?? 'gpt-4.1-mini', input: `You are AutoPM's academic project-management assistant. Produce a concise, actionable ${kind} response. Do not invent facts; state assumptions explicitly. Context:\n${context}` }),
    })
    if (!response.ok) return new Response(JSON.stringify({ error: 'AI provider request failed' }), { status: 502, headers: corsHeaders })
    const payload = await response.json()
    if (typeof payload.output_text !== 'string' || !payload.output_text.trim()) throw new Error('Empty AI response')
    return new Response(JSON.stringify({ output: payload.output_text }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } })
  } catch {
    return new Response(JSON.stringify({ error: 'Unable to process AI request' }), { status: 500, headers: corsHeaders })
  }
})
