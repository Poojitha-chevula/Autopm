import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL ?? ''
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? import.meta.env.VITE_SUPABASE_ANON_KEY ?? ''

export const isSupabaseConfigured = Boolean(
  url &&
    publishableKey &&
    !url.includes('your-project') &&
    !publishableKey.includes('your-publishable-key') &&
    !publishableKey.includes('your-anon-key'),
)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url, publishableKey)
  : null

/**
 * The browser is intentionally limited to the anon key. Administrative work,
 * role changes, and AI requests belong in database functions or Edge Functions.
 */
export function requireSupabase(): SupabaseClient {
  if (!supabase) throw new Error('Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY.')
  return supabase
}
