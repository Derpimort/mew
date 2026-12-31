/* First-run seed — a lived-in week anchored to the real today, plus three
   weeks of memory so MEW has honest numbers (realistic best ≈ 5.5h) from day
   one. Created only when storage is empty. */

import type {
  Block,
  ChatMessage,
  ConnectedCalendar,
  MemoryEvent,
  RoutingMatrix,
  Settings,
} from '../domain/types'
import { DEFAULT_SETTINGS } from '../domain/types'
import { addDaysKey, dayKey, fromDayKey, minOfDay, uid, weekKeys } from '../domain/time'
import { SEED_ROW } from '../domain/seedRow'
/* task 233: the week's plans, and the mark each block carries, are shared
   with the calendar's push, which keeps the sample off a real calendar */
import { H, sampleWeek, samplePrint, slotBlock, tsAt } from '../domain/sampleWeek'

/** DS-1: the seed's demo history is marked as the demo's (domain/seedRow). */
const seedRowId = () => `${SEED_ROW}${uid()}`

export interface SeedResult {
  blocks: Block[]
  memory: MemoryEvent[]
  chat: ChatMessage[]
  settings: Settings
}

export function seed(now: Date): SeedResult {
  const todayKey = dayKey(now)
  const nowMin = minOfDay(now)
  const week = weekKeys(now)
  const blocks: Block[] = []
  const memory: MemoryEvent[] = []

  /* task 233: each block carries its own print as seeded, the sample's
     mark (domain/sampleWeek) */
  const mkBlock = (fields: Omit<Block, 'id'>): Block => ({
    id: uid(),
    ...fields,
    sample: samplePrint(fields),
  })

  /* this week */
  for (const slot of sampleWeek(todayKey, nowMin)) {
    const { key, plan: p, status } = slot
    blocks.push(mkBlock(slotBlock(slot)))
    if (status === 'open') continue
    memory.push({
      id: seedRowId(),
      ts: tsAt(key, p.end),
      kind: status === 'done' ? 'completed' : 'rolled',
      dayKey: key,
      tag: p.tag,
      plannedMin: H(p.end - p.start),
      deep: p.tag === 'work' && p.end - p.start >= 1,
    })
    if (slot.before && (p.tag === 'private' || p.tag === 'rest')) {
      memory.push({ id: seedRowId(), ts: tsAt(key, 21), kind: 'rest_kept', dayKey: key })
    }
  }

  /* three earlier weeks of history → realistic best ≈ 5.5h, light carry-over,
     rest mostly kept — and enough texture for the on-device pattern analyses
     (domain/insights): mornings hold, late afternoons slip, "inbox sweep"
     keeps rolling, blocks finish ~20 min past their end, drift clusters late. */
  const tsAtMin = (key: string, min: number) => {
    const d = fromDayKey(key)
    d.setHours(0, min, 0, 0)
    return d.getTime()
  }
  const deepHours = [5, 5.5, 6, 5.5, 5] // Mon–Fri actually-completed deep work
  for (let w = 1; w <= 3; w++) {
    const mon = addDaysKey(week[0], -7 * w)
    for (let d = 0; d < 5; d++) {
      const key = addDaysKey(mon, d)
      const deepStart = 9 * 60
      const deepEnd = deepStart + H(deepHours[d])
      memory.push({
        id: seedRowId(),
        ts: tsAtMin(key, deepEnd + 20), // honest lateness: ~20 min past the block
        kind: 'completed',
        dayKey: key,
        tag: 'work',
        plannedMin: H(deepHours[d]),
        deep: true,
        title: 'Deep work',
        startMin: deepStart,
        endMin: deepEnd,
      })
      /* the late-afternoon slot: holds early-week, slips late-week */
      const lateHolds = d <= 1
      memory.push({
        id: seedRowId(),
        ts: tsAtMin(key, lateHolds ? 16 * 60 + 15 : 18 * 60),
        kind: lateHolds ? 'completed' : 'rolled',
        dayKey: key,
        tag: 'work',
        plannedMin: 45,
        deep: false,
        title: d === 4 ? 'Q3 deck — polish' : 'Inbox sweep',
        startMin: 15 * 60 + 30,
        endMin: 16 * 60 + 15,
      })
      if (d >= 2) {
        memory.push({ id: seedRowId(), ts: tsAtMin(key, 15 * 60 + 40), kind: 'drift', dayKey: key })
      }
      memory.push({
        id: seedRowId(),
        ts: tsAt(key, 21),
        kind: d === 2 && w === 1 ? 'rest_skipped' : 'rest_kept',
        dayKey: key,
      })
    }
  }

  /* No seeded calendars: a fresh profile starts with an empty, honest list so
     "connect a calendar" is the obvious first step. Placeholder connections
     (they never sync — no `kind: 'live'`) only looked real and made a genuine
     sign-in impossible to tell apart from the mockup. The demo week/memory
     above stays — that's illustrative, not a false external connection. */
  const calendars: ConnectedCalendar[] = []
  const matrix: RoutingMatrix = {}
  const settings: Settings = { ...DEFAULT_SETTINGS, calendars, matrix }

  const chat: ChatMessage[] = [
    {
      id: uid(),
      role: 'mew',
      sample: true,
      ts: now.getTime() - 1000,
      body: `Morning. Focus shows the now; Week shows the shape — talk to me to change either. "block thursday morning for the deck" works; so does just telling me what's on your mind.`,
    },
  ]

  return { blocks, memory, chat, settings }
}
