/* PERF 10 (task 123): one synthetic year, as the runtime read built it: about
   5,000 owned blocks over 365 days and 1,460 from two calendars, 20,075
   memory events (55 a day), 40 rules, 3,000 chat messages and 12 waiting
   inbox items. RAW keeps every event; FOLDED is the year after the overnight
   fold (consolidate). A fixed seed, neutral titles, one made-up device. */

import { consolidate } from '../memory'
import { addDaysKey, dayKey } from '../time'
import type {
  Block,
  Capture,
  ChatMessage,
  ConnectedCalendar,
  MemoryEvent,
  MemoryKind,
  PrefPayload,
  Tag,
} from '../types'

/** A Tuesday morning, out of quiet hours; the year ends today. */
export const YEAR_NOW = new Date(2026, 11, 29, 10, 0)
export const YEAR_DEVICE = 'device-a'

function seeded(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/* each title keeps its own length and tag, so the learn pass finds habits */
const WORK: { title: string; tag: Tag; min: number; deep?: true }[] = [
  { title: 'Draft notes', tag: 'work', min: 90, deep: true },
  { title: 'Review a deck', tag: 'work', min: 60, deep: true },
  { title: 'Inbox pass', tag: 'work', min: 30 },
  { title: 'Walk', tag: 'health', min: 30 },
  { title: 'Reading', tag: 'private', min: 45 },
]

/* about 55 a day: nudge outcomes most, then completions */
const KINDS: [MemoryKind, number][] = [
  ['nudge_outcome', 36],
  ['completed', 11],
  ['drift', 3],
  ['interruption', 2],
  ['rolled', 2],
  ['rest_kept', 1],
]

const INBOX = [
  'Sort photos',
  'Book a check-up',
  'Plan the trip',
  'Return the parcel',
  'Fix the shelf',
  'Read the report',
  'Water plants',
  'Update notes',
  'Clean the desk',
  'Pay a bill',
  'Order supplies',
  'Back up files',
]

export const YEAR_CALENDARS: ConnectedCalendar[] = [
  { id: 'cal-a', name: 'Calendar A', who: 'me', provider: 'ics', kind: 'import' },
  { id: 'cal-b', name: 'Calendar B', who: 'me', provider: 'ics', kind: 'import' },
]

export interface PerfYear {
  blocks: Block[]
  memory: MemoryEvent[]
  chat: ChatMessage[]
  captures: Capture[]
  days: string[]
}

const rule = (k: number, day: string, pref: PrefPayload): MemoryEvent => ({
  id: `rule-${k}`,
  ts: YEAR_NOW.getTime() - 86_400_000 - k * 1000,
  kind: 'preference',
  dayKey: day,
  by: YEAR_DEVICE,
  pref: { ...pref, source: 'stated' },
})

export function perfYear(shape: 'raw' | 'folded'): PerfYear {
  const rand = seeded(123)
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]
  const today = dayKey(YEAR_NOW)
  const days = Array.from({ length: 365 }, (_, i) => addDaysKey(today, i - 364))

  /* ── memory: the year's events, logged as each day went ── */
  let memory: MemoryEvent[] = []
  let n = 0
  days.forEach((day, d) => {
    if (day === today) return // today has nothing logged yet at 10:00
    const [y, m, dd] = day.split('-').map(Number)
    const midnight = new Date(y, m - 1, dd).getTime()
    const rows: MemoryEvent[] = []
    for (const [kind, count] of KINDS)
      for (let k = 0; k < count; k++) {
        const work = pick(WORK)
        const startMin = 420 + Math.floor(rand() * 780)
        const base = { id: `ev-${(n++).toString(36)}`, kind, dayKey: day, by: YEAR_DEVICE }
        const at = midnight + (startMin + work.min) * 60_000
        if (kind === 'completed' || kind === 'rolled')
          rows.push({
            ...base,
            ts: at,
            title: work.title,
            tag: work.tag,
            plannedMin: work.min,
            ...(work.deep ? { deep: true } : {}),
            startMin,
            endMin: startMin + work.min,
          })
        else if (kind === 'rest_kept')
          rows.push({ ...base, kind: d % 5 === 0 ? 'rest_skipped' : 'rest_kept', ts: at })
        else if (kind === 'nudge_outcome')
          rows.push({
            ...base,
            ts: at,
            nudgeType: pick(['next-up', 'drift', 'micro-break', 'close-loop'] as const),
            outcome: pick(['accepted', 'declined', 'ignored'] as const),
          })
        else rows.push({ ...base, ts: at })
      }
    memory.push(...rows.sort((p, q) => p.ts - q.ts || p.id.localeCompare(q.id)))
  })
  /* the rulebook: 40 rules the owner stated, two of them about inbox items */
  for (let k = 0; k < 40; k++) {
    const day = days[k]
    if (k === 0)
      memory.push(
        rule(k, day, {
          kind: 'duration-default',
          match: 'read the report',
          value: '45m',
          stated: '45m',
        })
      )
    else if (k === 1)
      memory.push(
        rule(k, day, {
          kind: 'time-default',
          match: 'water plants',
          value: 'starts 17:00',
          stated: 'starts 17:00',
        })
      )
    else if (k % 2)
      memory.push(
        rule(k, day, {
          kind: 'duration-default',
          match: `topic ${k}`,
          value: `${30 + (k % 4) * 15}m`,
          stated: `${30 + (k % 4) * 15}m`,
        })
      )
    else {
      const hh = String(7 + (k % 12)).padStart(2, '0')
      memory.push(
        rule(k, day, {
          kind: 'time-default',
          match: `errand ${k}`,
          value: `starts ${hh}:00`,
          stated: `starts ${hh}:00`,
        })
      )
    }
  }
  if (shape === 'folded') {
    const folded = consolidate(memory, YEAR_NOW, () => `sum-${(n++).toString(36)}`, YEAR_DEVICE)
    memory = [...folded.kept, ...folded.summaries]
  }

  /* ── blocks: the owner's day, 8:00 on, and two calendars around it ── */
  const blocks: Block[] = []
  days.forEach((day, d) => {
    const owned = d < 250 ? 14 : 13
    for (let j = 0; j < owned; j++) {
      const work = pick(WORK)
      const startMin = 480 + j * 50
      blocks.push({
        id: `b-${d}-${j}`,
        title: work.title,
        tag: work.tag,
        dayKey: day,
        startMin,
        endMin: startMin + Math.min(work.min, 45),
        protected: false,
        status: day === today ? 'open' : rand() < 0.85 ? 'done' : 'rolled',
        calendarRefs: [],
        estimateSource: 'user',
      })
    }
    ;[420, 450, 1185, 1215].forEach((startMin, j) => {
      const calId = j % 2 ? 'cal-b' : 'cal-a'
      blocks.push({
        id: `c-${d}-${j}`,
        title: pick(['Sync', 'Planning', 'Check-in', 'Review']),
        tag: 'work',
        dayKey: day,
        startMin,
        endMin: startMin + 30,
        protected: true,
        status: day === today ? 'open' : 'done',
        calendarRefs: [],
        estimateSource: 'user',
        external: { calId, eventId: `ev-${d}-${j}` },
      })
    })
  })

  /* ── chat: 3,000 messages over the year, oldest first ── */
  const first = YEAR_NOW.getTime() - 364 * 86_400_000
  const chat = Array.from({ length: 3000 }, (_, i): ChatMessage => ({
    id: `m-${i}`,
    role: i % 2 ? 'mew' : 'user',
    body: i % 2 ? 'Done. Reading moves to 15:00.' : 'move reading to 3',
    ts: first + Math.floor((i * 364 * 86_400_000) / 3000),
  }))

  /* ── the inbox: 12 waiting items, the newest first ── */
  const captures: Capture[] = INBOX.map((title, i) => ({
    id: `cap-${i}`,
    title,
    createdAt: YEAR_NOW.getTime() - (i + 1) * 3_600_000,
    status: 'open',
    ...(i % 3 === 0 ? { tag: 'work' as const, durationMin: 60 } : {}),
    ...(i % 4 === 1 ? { durationMin: 30 } : {}),
  }))

  return { blocks, memory, chat, captures, days }
}
