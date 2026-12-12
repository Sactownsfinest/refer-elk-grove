import { unstable_cache } from 'next/cache'
import type { Event } from '@/lib/types'

// The Elk Grove Chamber calendar (https://www.elkgroveca.com/calendar) is a
// ChamberNation widget that loads its events from this JSON endpoint.
const ENDPOINT = 'https://auth.chamberwidgets.com/cn-api/org/calendar/events'
const ORG_ID = 'ELKG'
const TIME_ZONE = 'America/Los_Angeles'
const CALENDAR_URL = 'https://www.elkgroveca.com/calendar'
const PAST_DAYS = 30
const DESCRIPTION_MAX = 220

interface ChamberApiEvent {
  calendar_date_id?: number | null
  eventid?: number | null
  name?: string | null
  description?: string | null
  startdate?: string | null
  start_time?: string | null
  cd_start_time?: string | null
  cd_cancelled_ind?: string | null
  status?: string | null
  location_name?: string | null
  city?: string | null
  state?: string | null
  cal_submitted_ind?: string | null
  cal_create_date?: string | null
  registrationDateTime?: string | null
  alt_landing_page?: string | null
  more_info_link?: string | null
}

// The feed sometimes returns UTF-8 that was mis-read as Latin-1 ("â€™" for "’").
function fixEncoding(str: string): string {
  if (!/[Â-ô][\u0080-¿]/.test(str)) return str
  try {
    const bytes = Uint8Array.from(str, c => c.charCodeAt(0) & 0xff)
    if ([...str].some(c => c.charCodeAt(0) > 0xff)) return str
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return str
  }
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', ndash: '–', mdash: '—', hellip: '…',
}

function htmlToText(html: string): string {
  const text = html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/\s+/g, ' ')
    .trim()
  if (text.length <= DESCRIPTION_MAX) return text
  return text.slice(0, DESCRIPTION_MAX).replace(/\s+\S*$/, '') + '…'
}

/** Convert a Pacific wall-clock date/time to a UTC ISO string. */
function pacificToIso(date: string, time: string): string {
  const asUtc = new Date(`${date}T${time}Z`)
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: TIME_ZONE, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(asUtc)
  const get = (type: string) => Number(parts.find(p => p.type === type)!.value)
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'))
  return new Date(asUtc.getTime() - (shown - asUtc.getTime())).toISOString()
}

function pacificToday(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000)
  return new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(d) // YYYY-MM-DD
}

async function fetchYear(year: number): Promise<ChamberApiEvent[]> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: `searchValues=${encodeURIComponent(`&org_id=${ORG_ID}&year=${year}&day=`)}`,
    cache: 'no-store',
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`Chamber calendar responded ${res.status}`)
  const json = await res.json()
  return Array.isArray(json) ? json : Object.values(json ?? {})
}

function toEvent(ev: ChamberApiEvent): Event | null {
  const date = ev.startdate
  const title = fixEncoding(ev.name ?? '').trim()
  if (!title || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  if (ev.status && ev.status !== 'A') return null
  if (ev.cd_cancelled_ind) return null
  // The chamber calendar accepts public submissions; skip submitted events
  // that are clearly outside the area (e.g. overseas conference spam).
  if (ev.cal_submitted_ind && ev.state && ev.state.toUpperCase() !== 'CA') return null

  const time = ev.cd_start_time || ev.start_time
  const hasTime = !!time && /^\d{2}:\d{2}(:\d{2})?$/.test(time) && !/^00:00(:00)?$/.test(time)
  const start_time = pacificToIso(date, hasTime ? (time!.length === 5 ? `${time}:00` : time!) : '00:00:00')

  // Some submissions put a meeting link in the location field
  const rawLocation = fixEncoding(ev.location_name ?? '').trim()
  const locationName = /^https?:\/\//i.test(rawLocation) ? 'Virtual' : rawLocation
  const city = (ev.city ?? '').trim()
  const location = locationName && city && !locationName.toLowerCase().includes(city.toLowerCase())
    ? `${locationName}, ${city}`
    : locationName || city

  const created = (ev.cal_create_date && !ev.cal_create_date.startsWith('0000') ? ev.cal_create_date : ev.registrationDateTime) ?? ''
  const createdDate = new Date(created.replace(' ', 'T') + 'Z')

  return {
    id: `chamber-${ev.calendar_date_id ?? `${ev.eventid}-${date}`}`,
    author_id: null,
    title,
    description: htmlToText(fixEncoding(ev.description ?? '')) || null,
    start_time,
    all_day: !hasTime,
    location: location || null,
    url: ev.alt_landing_page?.trim() || ev.more_info_link || CALENDAR_URL,
    source: 'chamber',
    created_at: isNaN(createdDate.getTime()) ? start_time : createdDate.toISOString(),
    synced: true,
  }
}

async function loadChamberEvents(): Promise<Event[]> {
  const year = Number(pacificToday().slice(0, 4))
  const cutoffYear = Number(pacificToday(-PAST_DAYS).slice(0, 4))
  const years = [...new Set([cutoffYear, year, year + 1])]
  const raw = (await Promise.all(years.map(fetchYear))).flat()

  const seen = new Set<string>()
  const events: Event[] = []
  for (const item of raw) {
    const ev = toEvent(item)
    if (!ev) continue
    // The same event is sometimes submitted to the chamber more than once
    const key = `${ev.title.toLowerCase()}|${ev.start_time}`
    if (seen.has(ev.id) || seen.has(key)) continue
    seen.add(ev.id)
    seen.add(key)
    events.push(ev)
  }
  return events.sort((a, b) => a.start_time.localeCompare(b.start_time))
}

const cachedChamberEvents = unstable_cache(loadChamberEvents, ['chamber-events-v1'], { revalidate: 1800 })

/**
 * Events from the Elk Grove Chamber website calendar, refreshed every 30
 * minutes. Returns [] if the chamber site is unreachable so pages still render.
 */
export async function getChamberEvents(): Promise<Event[]> {
  try {
    const events = await cachedChamberEvents()
    const cutoff = pacificToIso(pacificToday(-PAST_DAYS), '00:00:00')
    return events.filter(e => e.start_time >= cutoff)
  } catch (err) {
    console.error('Chamber events sync failed:', err)
    return []
  }
}

/** Merge website chamber events with events stored in the app, sorted by start. */
export function mergeEvents(stored: Event[], chamber: Event[]): Event[] {
  // Drop a synced event if a member already added the same one by hand.
  const key = (e: Event) => `${e.title.trim().toLowerCase()}|${e.start_time.slice(0, 10)}`
  const manual = new Set(stored.filter(e => e.source === 'chamber').map(key))
  return [...stored, ...chamber.filter(e => !manual.has(key(e)))].sort(
    (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
  )
}
