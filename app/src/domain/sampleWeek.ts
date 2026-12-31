/* Task 233 (DATA SAFETY): the sample week a first run seeds, and how MEW
   tells its blocks, so none of them reaches a real calendar.

   The seed (state/seed.ts) writes each block with `sample`: the block's own
   print as seeded. A block whose print is still that one is the sample's;
   anything the owner changes on it (its day, times, title, tag, protection,
   or marking it done) makes it theirs. Task 87 shares this mark.

   2026.9.0 and 2026.12.0 seeded with plain ids and no mark. Their seed's
   blocks are the same code as this one's (the plans below, moved here
   whole), so a week they seeded is told apart per block: a block with no
   mark is the sample's when it is exactly what the seed wrote for the
   first-run day of that week which explains the most such blocks (each such
   day, on a tie), and only when that day explains at least three. A block
   or two that look like the sample's by chance stay the owner's; a block
   the owner keeps exactly as the sample's stays with it until they change
   anything on it, which the line at a calendar's add says.

   This module loads with the seed's chunk and the calendar's (the lazy
   guard in state/__tests__/lazy-first-use-guard.test.ts), so main carries
   none of it. */

import { addDaysKey, fromDayKey, weekKeys } from './time'
import type { Block, Tag } from './types'

export interface DayPlan {
  title: string
  tag: Tag
  start: number // hours
  end: number
  protected?: boolean
}

export const H = (h: number) => Math.round(h * 60)

/** the time `hour` on day `key`, as the seed stamps it (setHours drops a
    fractional hour: 11.5 is 11:00) */
export const tsAt = (key: string, hour: number) => {
  const d = fromDayKey(key)
  d.setHours(hour, 0, 0, 0)
  return d.getTime()
}

export function planFor(offsetFromToday: number): DayPlan[] {
  switch (offsetFromToday) {
    case 0:
      return [
        { title: 'Q3 deck — deep work', tag: 'work', start: 9, end: 11.5, protected: true },
        { title: 'Team standup', tag: 'work', start: 11.5, end: 12 },
        { title: 'Lunch, away from screen', tag: 'private', start: 13, end: 13.75 },
        { title: 'Reply to Sam', tag: 'work', start: 14.5, end: 15 },
        { title: 'Walk', tag: 'private', start: 16, end: 17, protected: true },
        { title: 'Rest — earned', tag: 'rest', start: 18, end: 19, protected: true },
      ]
    case 1: // tomorrow looks heavy on purpose — the right-size teaser has something true to say
      return [
        { title: 'Spec review — deep work', tag: 'work', start: 8, end: 12, protected: true },
        { title: 'Q3 deck v2 — deep work', tag: 'work', start: 13, end: 17, protected: true },
        { title: 'Stretch', tag: 'private', start: 17.5, end: 18 },
      ]
    case 2:
      return [
        { title: 'Roadmap draft — deep work', tag: 'work', start: 9, end: 12, protected: true },
        { title: '1:1 with Dana', tag: 'work', start: 13, end: 13.5 },
        { title: 'Gym', tag: 'private', start: 17, end: 18.5, protected: true },
      ]
    case 3:
      return [
        { title: 'Inbox sweep', tag: 'work', start: 9, end: 10 },
        { title: 'Q3 deck — polish', tag: 'work', start: 10, end: 12, protected: true },
        { title: 'Walk', tag: 'private', start: 16, end: 17.5, protected: true },
      ]
    case 4:
      return [
        { title: 'Groceries', tag: 'private', start: 10, end: 11.5 },
        { title: 'Reading', tag: 'private', start: 15, end: 16 },
      ]
    case 5:
      return [{ title: 'Rest — a whole one', tag: 'rest', start: 10, end: 12, protected: true }]
    default:
      // past days this week — a believable mix, mostly finished
      return [
        { title: 'Sprint planning', tag: 'work', start: 9, end: 10 },
        { title: 'Feature work — deep work', tag: 'work', start: 10, end: 13, protected: true },
        { title: 'Code review', tag: 'work', start: 14, end: 16 },
        { title: 'Run', tag: 'private', start: 17, end: 18, protected: true },
      ]
  }
}

/** One block of the sample week, as the seed writes it */
export interface SeedSlot {
  key: string
  plan: DayPlan
  status: 'open' | 'done' | 'rolled'
  /** a day before the first run's */
  before: boolean
}

/** The sample week's blocks for a first run on `todayKey` at `nowMin`, in
    the seed's order: the days before it a believable mix, mostly finished
    (late-afternoon work slipped); its own blocks done once their end has
    passed; the days after it open. */
export function sampleWeek(todayKey: string, nowMin: number): SeedSlot[] {
  const out: SeedSlot[] = []
  for (const key of weekKeys(fromDayKey(todayKey))) {
    const offset = Math.round(
      (fromDayKey(key).getTime() - fromDayKey(todayKey).getTime()) / 86400000
    )
    if (offset < 0) {
      for (const plan of planFor(99)) {
        const done = !(plan.tag === 'work' && plan.start >= 14) // afternoons sometimes slipped
        out.push({ key, plan, status: done ? 'done' : 'rolled', before: true })
      }
    } else {
      for (const plan of planFor(offset)) {
        const past = offset === 0 && H(plan.end) <= nowMin
        out.push({ key, plan, status: past ? 'done' : 'open', before: false })
      }
    }
  }
  return out
}

/** A slot's block, all but its id and mark */
export function slotBlock(s: SeedSlot): Omit<Block, 'id'> {
  return {
    title: s.plan.title,
    tag: s.plan.tag,
    dayKey: s.key,
    startMin: H(s.plan.start),
    endMin: H(s.plan.end),
    protected: s.plan.protected ?? false,
    status: s.status,
    calendarRefs: [],
    estimateSource: 'user',
    ...(s.status === 'done' ? { completedAt: tsAt(s.key, s.plan.end) } : {}),
  }
}

/** What a block says that the owner can change: where and when it is, what
    it is called and tagged, whether it is held, and whether and when it was
    done. A field MEW writes by itself (its calendar refs, its estimate's
    source) is not in it, so no change of MEW's makes a sample block the
    owner's. */
export function samplePrint(
  b: Pick<
    Block,
    'title' | 'tag' | 'dayKey' | 'startMin' | 'endMin' | 'status' | 'protected' | 'completedAt'
  >
): string {
  return JSON.stringify([
    b.title,
    b.tag,
    b.dayKey,
    b.startMin,
    b.endMin,
    b.status,
    b.protected,
    b.completedAt ?? null,
  ])
}

/** A seeded week explains at least this many unmarked blocks before any of
    them counts as the sample's. One or two blocks exactly like the sample's
    can be the owner's own routine (a walk at 16:00, the gym at 17:00); three
    that are exactly what one first-run day's seed wrote are the sample. An
    untouched sample week holds more than twenty, and a seeded week the
    owner has reworked keeps its untouched rest held down to three. */
const SEEDED_AT_LEAST = 3

/** The prints of the blocks a first run on `first` writes, at any hour of
    that day: each of its own blocks done if the run came after its end,
    open if before */
function seededPrints(first: string): Set<string> {
  const out = new Set<string>()
  for (const nowMin of [0, 24 * 60])
    for (const s of sampleWeek(first, nowMin)) out.add(samplePrint(slotBlock(s)))
  return out
}

/** The ids of the blocks that are the sample's: each marked one that still
    reads as it was seeded, and, in the week from `weekStart` (a Monday),
    each unmarked one an earlier MEW's seed wrote as it is: those of the
    first-run day that explains the most of them, at least three. Days tied
    there each could be the seed, so the blocks of every one of them stay. */
export function sampleIds(blocks: readonly Block[], weekStart: string): Set<string> {
  const ids = new Set<string>()
  const weekEnd = addDaysKey(weekStart, 7)
  const bare: Block[] = []
  for (const b of blocks) {
    if (b.sample !== undefined) {
      if (b.sample === samplePrint(b)) ids.add(b.id)
    } else if (!b.external && !b.placedBy && b.dayKey >= weekStart && b.dayKey < weekEnd)
      bare.push(b)
  }
  if (bare.length < SEEDED_AT_LEAST) return ids
  const hits: string[][] = []
  for (let i = 0; i < 7; i++) {
    const prints = seededPrints(addDaysKey(weekStart, i))
    hits.push(bare.filter((b) => prints.has(samplePrint(b))).map((b) => b.id))
  }
  const most = Math.max(...hits.map((h) => h.length))
  if (most >= SEEDED_AT_LEAST)
    for (const h of hits) if (h.length === most) for (const id of h) ids.add(id)
  return ids
}
