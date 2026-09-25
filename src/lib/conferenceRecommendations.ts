import { requireSupabase } from './supabase'

export interface ConferenceRecommendation {
  id: number
  name: string
  submissionDeadline: string | null
  notificationDate: string | null
  conferenceDate: string | null
  location: string | null
  sourceUrl: string
  providerUpdatedAt: string | null
  relevanceExplanation: string | null
}

export type ConferenceRecommendationResult = {
  status: 'ok' | 'no_candidates' | 'no_domain_match'
  fetchedAt: string
  provider: 'Conference Partner'
  aiAvailable?: boolean
  candidates: ConferenceRecommendation[]
}

function optionalText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isoDate(value: unknown): string | null {
  if (value === null) return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const date = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value ? null : value
}

function providerUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'www.myhuiban.com' ? url.toString() : null
  } catch { return null }
}

function parseResult(value: unknown): ConferenceRecommendationResult | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  if (!['ok', 'no_candidates', 'no_domain_match'].includes(String(row.status))) return null
  if (row.provider !== 'Conference Partner' || typeof row.fetchedAt !== 'string' || !Number.isFinite(Date.parse(row.fetchedAt)) || !Array.isArray(row.candidates)) return null
  const candidates: ConferenceRecommendation[] = []
  for (const entry of row.candidates) {
    if (!entry || typeof entry !== 'object') continue
    const item = entry as Record<string, unknown>
    const sourceUrl = providerUrl(item.sourceUrl)
    if (!Number.isSafeInteger(item.id) || (item.id as number) <= 0 || typeof item.name !== 'string' || !item.name.trim() || !sourceUrl) continue
    candidates.push({
      id: item.id as number,
      name: item.name.trim(),
      submissionDeadline: isoDate(item.submissionDeadline),
      notificationDate: isoDate(item.notificationDate),
      conferenceDate: isoDate(item.conferenceDate),
      location: optionalText(item.location),
      sourceUrl,
      providerUpdatedAt: isoDate(item.providerUpdatedAt),
      relevanceExplanation: optionalText(item.relevanceExplanation)?.slice(0, 320) ?? null,
    })
  }
  return { status: row.status as ConferenceRecommendationResult['status'], fetchedAt: row.fetchedAt, provider: 'Conference Partner', aiAvailable: row.aiAvailable === true, candidates }
}

export async function getConferenceRecommendations(projectId: string): Promise<ConferenceRecommendationResult> {
  const { data, error } = await requireSupabase().functions.invoke('conference-recommendations', { body: { projectId } })
  if (error) throw new Error('Conference recommendations are currently unavailable.')
  const result = parseResult(data)
  if (!result) throw new Error('Conference provider returned an invalid response.')
  return result
}
