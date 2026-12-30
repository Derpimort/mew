/* MEW picks the day (PLANNER slice 5, design 1.2). Pure.

   Several items to place across the coming week: "three or four personal
   time sessions, an hour of paperwork, the partner time". planAcross places
   them greedily, the item the owner ranks first choosing first, and among
   equal ranks the item with the fewest free slots, so a scarce item takes
   its few slots before a roomy one spreads over them. Each placement goes
   onto phantom blocks the next one sees (the technique scenarios.buildDraft
   uses), and each item's sessions take a day of their own while the week has
   one, so three sessions land on three days; a day that already holds a
   session of the item counts as taken.

   The scorer weighs every planner rule (anchor, flex window, weekly budget,
   the work stop), so each placement carries the notes those rules wrote. A
   session past an item's `count` is an extra the owner allowed ("3-4"): it
   lands only inside the item's weekly cap and on a day of its own. Nothing is
   refused: a session with no room at all is listed in `waits`, and the
   caller names it. */

import type { Block, Tag, TimeWindow } from './types'
import { scoreSlots, type SlotCandidate, type SlotQuery } from './scheduler'
import type { Placement, PlanCtx } from './placement'
import { rankFor } from './plannerTerms'

/** One item to place: `count` sessions (default 1), and extras up to `upTo`
    while the week stays inside the item's weekly cap. */
export interface PlanItem {
  title: string
  tag: Tag
  durationMin: number
  count?: number
  upTo?: number
  window?: TimeWindow
  /** the window is the owner's firm one (a confirmed rule) */
  windowFirm?: boolean
}

export interface PlannedPlacement extends Placement {
  title: string
  tag: Tag
}

export interface PlanAcross {
  /** every session placed, in the order MEW chose them */
  placed: PlannedPlacement[]
  /** one title per session that waits for room */
  waits: string[]
}

/** the seven days from today: the day plus six more */
export const ACROSS_DAYS = 6

const query = (it: PlanItem): SlotQuery => ({
  title: it.title,
  tag: it.tag,
  durationMin: it.durationMin,
  ...(it.window ? { window: it.window, windowFirm: it.windowFirm } : {}),
})

/** the same item by its base title ("Personal time — reading" is personal time) */
const sameItem = (title: string, item: string) =>
  baseTitle(title).toLowerCase() === baseTitle(item).toLowerCase()
const baseTitle = (t: string) => t.split('—')[0].trim()

/** smaller rank first; an unranked item after every ranked one */
const byRank = (a: number | null, b: number | null) =>
  a == null ? (b == null ? 0 : 1) : b == null ? -1 : a - b

export function planAcross(
  blocks: readonly Block[],
  items: readonly PlanItem[],
  ctx: PlanCtx,
  horizonDays = ACROSS_DAYS
): PlanAcross {
  const prefs = ctx.prefs ?? []
  const ranked = (pool: Block[], it: PlanItem): SlotCandidate[] =>
    scoreSlots(
      pool,
      query(it),
      ctx.todayKey,
      ctx.nowMin,
      prefs,
      undefined,
      horizonDays,
      undefined,
      ctx.bufferMin ?? 0,
      ctx.hours
    )
  /* scarcity on the live week: how many free slots hold the item */
  const order = items
    .map((it, i) => ({ it, i, rank: rankFor(it, prefs), room: ranked([...blocks], it).length }))
    .sort((a, b) => byRank(a.rank, b.rank) || a.room - b.room || a.i - b.i)

  const phantoms: Block[] = []
  const placed: PlannedPlacement[] = []
  const waits: string[] = []
  for (const { it } of order) {
    const want = Math.max(1, it.count ?? 1)
    const most = Math.max(want, it.upTo ?? want)
    /* a day already holding a session of the item counts as taken: new
       sessions go to days of their own */
    const days = new Set(
      blocks
        .filter((b) => b.status !== 'rolled' && sameItem(b.title, it.title))
        .map((b) => b.dayKey)
    )
    for (let n = 0; n < most; n++) {
      const all = ranked([...blocks, ...phantoms], it)
      const fresh = all.filter((c) => !days.has(c.dayKey))
      const extra = n >= want
      const pick = extra
        ? fresh.find((c) => !c.notes?.some((x) => x.kind === 'budget'))
        : (fresh[0] ?? all[0])
      if (!pick) {
        if (!extra) waits.push(...Array.from({ length: want - n }, () => it.title))
        break
      }
      days.add(pick.dayKey)
      placed.push({
        ...pick,
        tier: 'fits',
        notes: pick.notes ?? [],
        title: it.title,
        tag: it.tag,
      })
      phantoms.push({
        id: `across-${phantoms.length}`,
        title: it.title,
        tag: it.tag,
        dayKey: pick.dayKey,
        startMin: pick.startMin,
        endMin: pick.endMin,
        protected: true,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'mew',
      })
    }
  }
  return { placed, waits }
}
