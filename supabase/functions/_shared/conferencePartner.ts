export type ConferenceField =
  | 'ai' | 'vision' | 'nlp' | 'data' | 'network' | 'security' | 'se' | 'systems'
  | 'theory' | 'hci' | 'graphics' | 'bio' | 'robotics' | 'web' | 'ee' | 'energy'
  | 'materials' | 'civil' | 'education' | 'management' | 'math'

export interface ConferenceCandidate {
  id: number
  name: string
  submissionDeadline: string | null
  notificationDate: string | null
  conferenceDate: string | null
  location: string | null
  sourceUrl: string
  providerUpdatedAt: string | null
}

const FIELD_ALIASES: Record<string, ConferenceField> = {
  ai: 'ai', 'artificial intelligence': 'ai', 'machine learning': 'ai',
  'computer vision': 'vision', vision: 'vision', nlp: 'nlp', 'natural language processing': 'nlp',
  data: 'data', 'data science': 'data', 'data analytics': 'data',
  network: 'network', networking: 'network', security: 'security', cybersecurity: 'security',
  'software engineering': 'se', 'software development': 'se', 'software engineering and development': 'se',
  systems: 'systems', 'computer systems': 'systems', theory: 'theory',
  hci: 'hci', 'human computer interaction': 'hci', graphics: 'graphics', 'computer graphics': 'graphics',
  bio: 'bio', bioinformatics: 'bio', robotics: 'robotics', web: 'web', 'web development': 'web',
  ee: 'ee', electrical: 'ee', electronics: 'ee', energy: 'energy', materials: 'materials',
  'materials science': 'materials', civil: 'civil', 'civil engineering': 'civil',
  education: 'education', management: 'management', math: 'math', mathematics: 'math',
}

function cleanText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function validDate(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const parsed = new Date(`${value}T00:00:00Z`)
  return Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value ? null : value
}

export function mapProjectDomainToConferenceField(domain: string | null | undefined): ConferenceField | null {
  const normalized = (domain ?? '').normalize('NFKC').trim().toLocaleLowerCase().replace(/\s+/g, ' ')
  return normalized ? FIELD_ALIASES[normalized] ?? null : null
}

function validProviderUrl(value: unknown): string | null {
  const url = cleanText(value)
  if (!url) return null
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' && parsed.hostname === 'www.myhuiban.com' ? parsed.toString() : null
  } catch { return null }
}

export function normalizeConferenceRecords(payload: unknown): ConferenceCandidate[] {
  if (!payload || typeof payload !== 'object') return []
  const envelope = payload as { code?: unknown; data?: unknown }
  if (envelope.code !== 200 || !envelope.data || typeof envelope.data !== 'object') return []
  const records = (envelope.data as { conferences?: unknown }).conferences
  if (!Array.isArray(records)) return []
  const results: ConferenceCandidate[] = []
  for (const record of records) {
    if (!record || typeof record !== 'object') continue
    const item = record as Record<string, unknown>
    const id = item.id
    const name = cleanText(item.full_name) ?? cleanText(item.short_name)
    const sourceUrl = validProviderUrl(item.detail_page)
    if (!Number.isSafeInteger(id) || (id as number) <= 0 || !name || !sourceUrl) continue
    results.push({
      id: id as number,
      name,
      submissionDeadline: validDate(item.submission_date),
      notificationDate: validDate(item.notification_date),
      conferenceDate: validDate(item.conference_date),
      location: cleanText(item.location),
      sourceUrl,
      providerUpdatedAt: validDate(item.updated_at),
    })
  }
  return results
}

export async function searchConferences(field: ConferenceField): Promise<ConferenceCandidate[]> {
  const url = new URL('https://www.myhuiban.com/api/conferences')
  url.searchParams.set('field', field)
  url.searchParams.set('page', '1')
  url.searchParams.set('per_page', '20')
  const response = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'AutoPM conference recommendations' }, signal: AbortSignal.timeout(12000) })
  if (!response.ok) throw new Error(`Conference Partner returned HTTP ${response.status}`)
  const payload = await response.json()
  if (!payload || typeof payload !== 'object' || (payload as { code?: unknown }).code !== 200) throw new Error('Conference Partner returned a malformed response')
  const records = (payload as { data?: { conferences?: unknown } }).data?.conferences
  if (!Array.isArray(records)) throw new Error('Conference Partner returned a malformed response')
  const normalized = normalizeConferenceRecords(payload)
  if (records.length > 0 && normalized.length === 0) throw new Error('Conference Partner returned no valid conference records')
  return normalized
}
