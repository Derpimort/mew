/* Task 169, through the REAL store: "plan paperwork this week" is the
   budget's own ask. A floor still short gets its missing time placed across
   the days left in the week, the receipt names each block, one block now is
   the other option one tap away, and "undo that" takes all of it back. A cap,
   or a floor already met, is said as its ledger line, and the week stays as
   it is. A name with no budget keeps today's path, and no title carries
   "this week". The keyed plan_budget tool reads it the same. Keyless;
   storeHarness fakes the adapters. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload, PrefSpec } from '../../domain/types'
import { parseCommand } from '../../domain/parse'
import { budgetFor, countsFor } from '../../domain/ledger'
import { dayInWords, fmtTime } from '../../domain/time'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { makeExecutor, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const NOW = new Date(2026, 5, 9, 8, 0) // Tuesday, June 9, 08:00
const TODAY = '2026-06-09'
const [MON, WED, THU, FRI, SUN] = [
  '2026-06-08',
  '2026-06-10',
  '2026-06-11',
  '2026-06-12',
  '2026-06-14',
]
const HOURS = { startMin: 9 * 60, endMin: 18 * 60 }
/** positive-voice.test.ts's regex (design section 1.9) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

let n = 0
const rule = (match: string, spec: PrefSpec): MemoryEvent => ({
  id: `pref-${n}`,
  ts: NOW.getTime() - 86_400_000 + n++,
  kind: 'preference',
  dayKey: MON,
  pref: {
    kind: 'budget' as PrefPayload['kind'],
    match,
    value: match,
    stated: match,
    spec,
    source: 'stated',
  },
})
/* "at least 3h of paperwork a week", "at most 20h of work a week", "at least
   3 gym sessions a week" */
const RULES = (): MemoryEvent[] => [
  rule('paperwork', { t: 'budget', unit: 'min', floor: 180 }),
  rule('work', { t: 'budget', unit: 'min', cap: 20 * 60 }),
  rule('gym', { t: 'budget', unit: 'count', floor: 3 }),
]

const block = (
  title: string,
  dayKey: string,
  h: number,
  hours: number,
  over: Partial<Block> = {}
): Block => ({
  id: `b-${title.replace(/\s+/g, '-').toLowerCase()}-${dayKey}-${h}`,
  title,
  tag: 'private',
  dayKey,
  startMin: h * 60,
  endMin: (h + hours) * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
/* 1h of paperwork done; the gym's three sessions are on the week; 12h of work */
const WEEK = (): Block[] => [
  block('paperwork', MON, 10, 1, { status: 'done' }),
  block('Gym', MON, 7, 1, { tag: 'health', status: 'done' }),
  block('Gym', WED, 7, 1, { tag: 'health' }),
  block('Gym', FRI, 7, 1, { tag: 'health' }),
  ...[TODAY, WED, THU].map((d) => block('Feature build', d, 13, 4, { tag: 'work' })),
]

const boot = async (at = NOW, blocks = WEEK(), memory = RULES()) => {
  vi.setSystemTime(at)
  await freshStore(useMew, {
    at,
    blocks,
    memory,
    settings: { sustenance: 'off', plannableHours: HOURS },
    pristine,
  })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const mew = () => useMew.getState().chat.filter((m) => m.role === 'mew')
const open = (title: string) =>
  useMew
    .getState()
    .blocks.filter((b) => b.title === title && b.status === 'open')
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey) || a.startMin - b.startMin)
const span = (b: Block) =>
  `${dayInWords(b.dayKey, TODAY)} ${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`
const week = () =>
  useMew
    .getState()
    .blocks.map((b) => `${b.title}|${b.dayKey}|${b.startMin}-${b.endMin}|${b.status}`)
    .sort()
const oneNow = () => mew().find((m) => m.choices?.some((c) => c.label === 'one block now'))

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('task 169: "plan <a budget> this week" is the budget\'s own ask', () => {
  it('a floor still short: the missing 2h lands across the week, and the receipt names each block', async () => {
    await boot()
    await say('plan paperwork this week')
    const pieces = open('paperwork')
    expect(pieces).toHaveLength(2)
    /* across the week: a day each, all inside this week, inside the hours */
    expect(new Set(pieces.map((b) => b.dayKey)).size).toBe(2)
    expect(pieces.every((b) => b.dayKey >= TODAY && b.dayKey <= SUN)).toBe(true)
    expect(pieces.every((b) => b.startMin >= HOURS.startMin && b.endMin <= HOURS.endMin)).toBe(true)
    expect(pieces.reduce((s, b) => s + b.endMin - b.startMin, 0)).toBe(120)
    expect(useMew.getState().blocks.some((b) => /this week/i.test(b.title))).toBe(false)
    const receipt = mew().find((m) => m.body.startsWith('Done — '))?.body
    expect(receipt).toBe(
      `Done — ${pieces.map((b) => `${span(b)} is held for paperwork`).join(', ')}. With these two, paperwork reaches your 3h floor this week. "undo that" takes all of it back.`
    )
    expect(receipt).not.toMatch(NEGATION)
  })

  it('the other option, one block now, is one tap away and draws what it would do', async () => {
    await boot()
    await say('plan paperwork this week')
    const pieces = open('paperwork')
    const offer = oneNow()
    expect(offer).toBeDefined()
    const chip = offer!.choices!.find((c) => c.label === 'one block now')!
    const add = chip.preview!.ghosts.find((g) => g.kind === 'add')!
    expect(add).toMatchObject({ title: 'paperwork', dayKey: TODAY })
    expect(add.endMin - add.startMin).toBe(60)
    expect(
      chip
        .preview!.ghosts.filter((g) => g.kind === 'remove')
        .map((g) => g.blockId)
        .sort()
    ).toEqual(pieces.map((b) => b.id).sort())
    expect(offer!.body).toBe(
      `One block now is the other option: paperwork today ${fmtTime(add.startMin)}–${fmtTime(add.endMin)}, in place of these two.`
    )
    expect(offer!.body).not.toMatch(NEGATION)
  })

  it('"undo that" takes all of it back', async () => {
    await boot()
    const before = week()
    await say('plan paperwork this week')
    expect(open('paperwork')).toHaveLength(2)
    await say('undo that')
    expect(week()).toEqual(before)
  })

  it("the tap: one block now in place of the week's two, one undo step", async () => {
    await boot()
    await say('plan paperwork this week')
    const pieces = week()
    const offer = oneNow()!
    const chip = offer.choices!.find((c) => c.label === 'one block now')!
    const add = chip.preview!.ghosts.find((g) => g.kind === 'add')!
    await useMew.getState().pickChoice(offer.id, chip.id)
    await flush()
    const now = open('paperwork')
    expect(now).toHaveLength(1)
    expect(now[0]).toMatchObject({ dayKey: TODAY, startMin: add.startMin, endMin: add.endMin })
    const line = mew().at(-1)!.body
    expect(line).toBe(
      `Paperwork is one block now, today ${fmtTime(add.startMin)}–${fmtTime(add.endMin)}; the two blocks placed for the week are taken back, and "undo that" returns them. Paperwork: 2h planned this week, 1h done — 1h more reaches your 3h floor, about 10 min a day over the six days left.`
    )
    expect(line).not.toMatch(NEGATION)
    await say('undo that')
    expect(week()).toEqual(pieces)
  })

  it('a tap after the week changed keeps the week as it is', async () => {
    await boot()
    await say('plan paperwork this week')
    const offer = oneNow()!
    const chip = offer.choices!.find((c) => c.label === 'one block now')!
    /* the owner checks one of the pieces off */
    const first = open('paperwork')[0]
    useMew.getState().toggleComplete(first.id)
    const changed = week()
    await useMew.getState().pickChoice(offer.id, chip.id)
    await flush()
    expect(week()).toEqual(changed)
    expect(mew().at(-1)!.body).toBe(
      'The week has changed since that offer, so everything stays as it is; "plan paperwork this week" reads it again.'
    )
  })

  it('a count floor still short places the sessions it wants, a day each', async () => {
    await boot(NOW, [
      block('Gym', MON, 7, 1, { tag: 'health', status: 'done' }),
      ...[TODAY, WED, THU].map((d) => block('Feature build', d, 13, 4, { tag: 'work' })),
    ])
    await say('plan gym this week')
    const gym = open('Gym').concat(open('gym'))
    expect(gym).toHaveLength(2)
    expect(new Set(gym.map((b) => b.dayKey)).size).toBe(2)
    expect(gym.every((b) => b.dayKey > MON && b.dayKey <= SUN)).toBe(true)
    expect(mew().find((m) => m.body.startsWith('Done — '))?.body).toMatch(
      / With these two, gym reaches your 3 sessions floor this week\. "undo that" takes all of it back\.$/
    )
  })

  it('a cap: the ledger line, the week stays as it is, and one block now is one tap away', async () => {
    await boot()
    const before = week()
    await say('plan work this week')
    expect(mew().find((m) => m.body.startsWith('Work: '))?.body).toBe(
      'Work: 12h planned this week — within your cap of 20h.'
    )
    expect(week()).toEqual(before)
    /* round 2 (the manager's ruling (b)): the owner asked to plan it, so one
       block is always one tap away */
    const offer = oneNow()!
    const add = offer.choices![0].preview!.ghosts.find((g) => g.kind === 'add')!
    const at = `today ${fmtTime(add.startMin)}–${fmtTime(add.endMin)}`
    expect(offer.body).toBe(`One block now is one tap away: work ${at}.`)
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await flush()
    expect(open('work')).toEqual([
      expect.objectContaining({ dayKey: TODAY, startMin: add.startMin }),
    ])
    expect(mew().at(-1)!.body).toBe(`Work is held ${at}; "undo that" takes it back.`)
    await say('undo that')
    expect(week()).toEqual(before)
  })

  it('past a cap: the ledger line, and one block now says it takes the budget past the cap, in its offer and its receipt', async () => {
    await boot(NOW, WEEK(), [rule('work', { t: 'budget', unit: 'min', cap: 4 * 60 })])
    await say('plan work this week')
    expect(mew().find((m) => m.body.startsWith('Work: '))?.body).toBe(
      'Work: 12h planned this week — 8h past your cap of 4h; moving some to next week brings it back within.'
    )
    const offer = oneNow()!
    const add = offer.choices![0].preview!.ghosts.find((g) => g.kind === 'add')!
    const at = `today ${fmtTime(add.startMin)}–${fmtTime(add.endMin)}`
    expect(offer.body).toBe(
      `One block now is one tap away: work ${at} (takes work past your 4h a week).`
    )
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await flush()
    expect(mew().at(-1)!.body).toBe(
      `Work is held ${at} (takes work past your 4h a week); "undo that" takes it back.`
    )
  })

  it('a floor already met: the ledger line, the week stays as it is, and one block now is one tap away', async () => {
    await boot()
    const before = week()
    await say('plan gym this week')
    expect(mew().find((m) => m.body.startsWith('Gym: '))?.body).toBe(
      'Gym: 3 sessions planned this week, 1 session done — your 3 sessions floor is covered.'
    )
    expect(week()).toEqual(before)
    const offer = oneNow()!
    const add = offer.choices![0].preview!.ghosts.find((g) => g.kind === 'add')!
    const at = `today ${fmtTime(add.startMin)}–${fmtTime(add.endMin)}`
    expect(offer.body).toBe(`One block now is one tap away: gym ${at}.`)
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await flush()
    expect(mew().at(-1)!.body).toBe(
      `Gym is held ${at}; "undo that" takes it back. Gym: 4 sessions planned this week, 1 session done — your 3 sessions floor is covered.`
    )
  })

  it('a name that is no budget keeps today\'s path, and its title leaves "this week" out', async () => {
    await boot()
    await say('plan reading this week')
    expect(open('reading')).toHaveLength(1)
    expect(open('reading')[0]).toMatchObject({ dayKey: TODAY, startMin: 9 * 60, endMin: 10 * 60 })
    expect(useMew.getState().blocks.some((b) => /this week/i.test(b.title))).toBe(false)
    expect(mew().at(-1)!.body).toBe('Done — today 9:00–10:00 is held for reading.')
  })

  it('nothing lands past Sunday: on Saturday the missing 3h takes the two days left', async () => {
    const SAT = new Date(2026, 5, 13, 8, 0)
    await boot(SAT, [])
    await say('plan paperwork this week')
    const pieces = open('paperwork')
    expect(pieces).toHaveLength(2)
    expect(pieces.map((b) => b.dayKey)).toEqual(['2026-06-13', SUN])
    expect(pieces.reduce((s, b) => s + b.endMin - b.startMin, 0)).toBe(180)
  })

  it("a full weekend: what fits is placed and the line says what is still to go; Monday is next week's", async () => {
    const SAT = new Date(2026, 5, 13, 8, 0)
    const SATK = '2026-06-13'
    /* Saturday has 16:30–18:00 free; Sunday is full */
    const full = [block('Garden day', SATK, 9, 7.5), block('Family visit', SUN, 9, 9)]
    await boot(SAT, full)
    await say('plan paperwork this week')
    expect(open('paperwork').map((b) => [b.dayKey, b.startMin, b.endMin])).toEqual([
      [SATK, 16 * 60 + 30, 18 * 60],
    ])
    expect(mew().find((m) => m.body.startsWith('Done — '))?.body).toBe(
      'Done — today 16:30–18:00 is held for paperwork. With this one, paperwork is 1h 30m from your 3h floor this week, and the rest of the week is full. "undo that" takes all of it back.'
    )
    /* with the weekend full, the week stays as it is and the line says so */
    await boot(SAT, [block('Garden day', SATK, 9, 9), block('Family visit', SUN, 9, 9)])
    await say('plan paperwork this week')
    expect(open('paperwork')).toEqual([])
    expect(mew().at(-1)!.body).toBe(
      'The rest of this week is full: paperwork is 3h from your 3h floor, and the week stays as it is.'
    )
    expect(oneNow()).toBeUndefined()
  })

  /* round 2 (reviewer-gate's B2): at the end of the week the time left goes
     into the free spans left, more than one a day if need be */
  it('Sunday with 7h free in three spans places the 5h floor', async () => {
    const SUNDAY = new Date(2026, 5, 14, 8, 0)
    await boot(
      SUNDAY,
      [block('Planning call', SUN, 11, 1), block('Review call', SUN, 15, 1)],
      [rule('paperwork', { t: 'budget', unit: 'min', floor: 300 })]
    )
    await say('plan paperwork this week')
    const pieces = open('paperwork')
    expect(pieces.every((b) => b.dayKey === SUN)).toBe(true)
    expect(pieces.reduce((sum, b) => sum + b.endMin - b.startMin, 0)).toBe(300)
    expect(mew().find((m) => m.body.startsWith('Done — '))?.body).toMatch(
      /paperwork reaches your 5h floor this week\. "undo that" takes all of it back\.$/
    )
    /* two sessions on one day are siblings of one reply: neither is a twin */
    expect(mew().some((m) => /already sits|The new paperwork/.test(m.body))).toBe(false)
  })

  it('Sunday 16:00 with 2h free places 2h and says 1h is still to go', async () => {
    const LATE = new Date(2026, 5, 14, 16, 0)
    await boot(LATE, [], [rule('paperwork', { t: 'budget', unit: 'min', floor: 180 })])
    await say('plan paperwork this week')
    expect(open('paperwork').reduce((sum, b) => sum + b.endMin - b.startMin, 0)).toBe(120)
    expect(mew().find((m) => m.body.startsWith('Done — '))?.body).toMatch(
      /paperwork is 1h from your 3h floor this week, and the rest of the week is full\./
    )
  })

  it('a free span the week has left is filled whole: Sunday with 16:10–18:00 free takes 1h 50m', async () => {
    const SUNDAY = new Date(2026, 5, 14, 8, 0)
    await boot(
      SUNDAY,
      [block('Garden day', SUN, 9, 7, { endMin: 16 * 60 + 10 })],
      [rule('paperwork', { t: 'budget', unit: 'min', floor: 180 })]
    )
    await say('plan paperwork this week')
    expect(open('paperwork').map((b) => [b.startMin, b.endMin])).toEqual([[16 * 60 + 10, 18 * 60]])
    expect(mew().find((m) => m.body.startsWith('Done — '))?.body).toMatch(
      /paperwork is 1h 10m from your 3h floor this week, and the rest of the week is full\./
    )
  })

  it('a target with no floor is planned to the target', async () => {
    await boot(NOW, WEEK(), [rule('reading', { t: 'budget', unit: 'min', target: 120 })])
    await say('plan reading this week')
    expect(open('reading')).toHaveLength(2)
    expect(mew().find((m) => m.body.startsWith('Done — '))?.body).toMatch(
      / With these two, reading reaches your 2h target this week\. "undo that" takes all of it back\.$/
    )
  })

  it("a tap once today's span is taken, or once the clock is past it, keeps the week as it is", async () => {
    const stale =
      'The week has changed since that offer, so everything stays as it is; "plan paperwork this week" reads it again.'
    for (const change of ['a block lands', 'the clock moves'] as const) {
      await boot()
      await say('plan paperwork this week')
      const offer = oneNow()!
      const chip = offer.choices!.find((c) => c.label === 'one block now')!
      const add = chip.preview!.ghosts.find((g) => g.kind === 'add')!
      if (change === 'a block lands')
        /* a calendar event arrives on the span, as a sync brings it */
        useMew.setState((st) => ({
          blocks: [
            ...st.blocks,
            block('Dentist', TODAY, add.startMin / 60, 1, { calendarRefs: ['c'] }),
          ],
        }))
      else vi.setSystemTime(new Date(2026, 5, 9, 9, 30))
      const before = week()
      await useMew.getState().pickChoice(offer.id, chip.id)
      await flush()
      expect(week(), change).toEqual(before)
      expect(mew().at(-1)!.body, change).toBe(stale)
    }
  })
})

/* round 3 (B1, Y2): a line that names two budgets plans each under its own
   name, in one reply and one undo step; a budget whose own name has "&"
   stays whole; "another" names the budget, never its title */
describe('task 169 (round 3): two budgets in one line, a name with "&", and "another"', () => {
  /* 1h of paperwork done and one gym session done: both floors still short */
  const SHORT = (): Block[] => [
    block('paperwork', MON, 10, 1, { status: 'done' }),
    block('Gym', MON, 7, 1, { tag: 'health', status: 'done' }),
    ...[TODAY, WED, THU].map((d) => block('Feature build', d, 13, 4, { tag: 'work' })),
  ]
  const gym = () => open('Gym').concat(open('gym'))
  const minutes = (bs: Block[]) => bs.reduce((s, b) => s + b.endMin - b.startMin, 0)

  it('"plan paperwork and gym this week" plans each budget under its own name, and "undo that" takes all of it back', async () => {
    await boot(NOW, SHORT())
    const before = week()
    await say('plan paperwork and gym this week')
    expect(useMew.getState().blocks.filter((b) => /\band\b/i.test(b.title))).toEqual([])
    expect(minutes(open('paperwork'))).toBe(120)
    expect(gym()).toHaveLength(2)
    expect(gym().every((b) => b.dayKey > MON && b.dayKey <= SUN)).toBe(true)
    /* the second budget sees what the first placed: the two share no time */
    const mine = [...open('paperwork'), ...gym()]
    for (const a of mine)
      for (const b of mine)
        if (a !== b && a.dayKey === b.dayKey)
          expect(a.endMin <= b.startMin || b.endMin <= a.startMin).toBe(true)
    await say('undo that')
    expect(week()).toEqual(before)
  })

  it('"plan R&D this week" plans the R&D budget whole', async () => {
    await boot(NOW, SHORT(), [...RULES(), rule('R&D', { t: 'budget', unit: 'min', floor: 120 })])
    await say('plan R&D this week')
    const rd = useMew
      .getState()
      .blocks.filter((b) => b.title.toLowerCase() === 'r&d' && b.status === 'open')
    expect(minutes(rd)).toBe(120)
    expect(useMew.getState().blocks.some((b) => /^[rd]$/i.test(b.title))).toBe(false)
  })

  it('"plan another gym this week" plans gym, titled gym', async () => {
    await boot(NOW, SHORT())
    await say('plan another gym this week')
    expect(useMew.getState().blocks.some((b) => /another/i.test(b.title))).toBe(false)
    expect(gym()).toHaveLength(2)
  })
})

describe('task 169 (round 4): a budget asked by a looser name, or one with "and" in its own name', () => {
  /* 1h of paperwork done and one gym session done: both floors still short */
  const SHORT = (): Block[] => [
    block('paperwork', MON, 10, 1, { status: 'done' }),
    block('Gym', MON, 7, 1, { tag: 'health', status: 'done' }),
    ...[TODAY, WED, THU].map((d) => block('Feature build', d, 13, 4, { tag: 'work' })),
  ]
  const MORE = (): MemoryEvent[] => [
    ...RULES(),
    rule('research & development', { t: 'budget', unit: 'min', floor: 180 }),
    rule('personal time', { t: 'budget', unit: 'min', floor: 120 }),
    rule('deep work', { t: 'budget', unit: 'min', floor: 120 }),
    rule('R&D', { t: 'budget', unit: 'min', floor: 120 }),
    rule('reading', { t: 'budget', unit: 'min', target: 90 }),
  ]
  const gym = () => open('Gym').concat(open('gym'))
  const minutes = (bs: Block[]) => bs.reduce((s, b) => s + b.endMin - b.startMin, 0)
  const said = () =>
    mew()
      .map((m) => m.body)
      .join('\n')

  it('"plan research & development and gym this week" plans research & development once, whole, and gym', async () => {
    await boot(NOW, SHORT(), MORE())
    await say('plan research & development and gym this week')
    expect(minutes(open('research & development'))).toBe(180)
    expect(useMew.getState().blocks.some((b) => /^(research|development)$/i.test(b.title))).toBe(
      false
    )
    expect(gym()).toHaveLength(2)
    expect(said().match(/research & development reaches/g)).toHaveLength(1)
  })

  it('"plan personal and personal time this week" plans personal time once', async () => {
    await boot(NOW, SHORT(), MORE())
    await say('plan personal and personal time this week')
    expect(minutes(open('personal time'))).toBe(120)
    expect(open('personal')).toEqual([])
    expect(said().match(/personal time reaches/g)).toHaveLength(1)
  })

  it('"plan personal this week" places what personal time counts, and asked again places nothing', async () => {
    await boot(NOW, SHORT(), MORE())
    await say('plan personal this week')
    expect(minutes(open('personal time'))).toBe(120)
    const after = week()
    await say('plan personal this week')
    expect(week()).toEqual(after)
  })

  /* the class, not the lines: every name the planner's own budgetFor resolves to a
     budget, as the parser reads it, places only what that budget's ledger counts, and
     the same ask again finds the week as it wants it */
  it('every name a budget is asked by: each block placed counts toward it, and the same ask again places nothing', async () => {
    const prefs = MORE().map((e) => e.pref!)
    const asks = prefs.flatMap((budget) =>
      [
        ...new Set([
          budget.match,
          budget.match.toUpperCase(),
          ...budget.match.split(/\s+/).filter((w) => w.length > 2),
        ]),
      ]
        .filter((name) => budgetFor(prefs, name)?.match === budget.match)
        .filter((name) => {
          const read = parseCommand(`plan ${name} this week`, NOW)
          return read.kind === 'planBudget' && read.planBudget?.title === name
        })
        .map((name) => ({ name, match: budget.match }))
    )
    expect(asks.map((a) => a.name)).toEqual(
      expect.arrayContaining(['personal', 'development', 'deep', 'research & development'])
    )
    for (const { name, match } of asks) {
      await boot(NOW, SHORT(), MORE())
      const before = new Set(useMew.getState().blocks.map((b) => b.id))
      await say(`plan ${name} this week`)
      /* the budget's own blocks: MEW's pacing breather, which a long work run
         earns on its own (paceRest), counts toward no budget */
      const placed = useMew
        .getState()
        .blocks.filter((b) => !before.has(b.id) && b.placedBy !== 'pacing')
      for (const b of placed) expect(countsFor(match)(b), `${name}: ${b.title}`).toBe(true)
      const after = week()
      await say(`plan ${name} this week`)
      expect(week(), `${name}, asked again`).toEqual(after)
    }
  }, 60_000)
})

describe('task 169: the keyed route reads it the same', () => {
  const keyed = async (title: string) => {
    const out = await runTool('plan_budget', { title }, makeExecutor())
    await flush()
    return out
  }

  it('plan_budget places the same blocks with the same receipt, and offers one block now', async () => {
    await boot()
    await say('plan paperwork this week')
    const floor = { week: week(), receipt: mew().find((m) => m.body.startsWith('Done — '))?.body }
    await boot()
    const out = await keyed('paperwork')
    expect(week()).toEqual(floor.week)
    expect(out).toBe(floor.receipt)
    expect(oneNow()).toBeDefined()
  })

  it("plan_budget says a cap's ledger line and keeps no-budget names on today's path", async () => {
    await boot()
    expect(await keyed('work')).toBe('Work: 12h planned this week — within your cap of 20h.')
    expect(await keyed('reading')).toBe('Done — today 9:00–10:00 is held for reading.')
  })
})

describe('task 169: the parser reads "plan <a name> this week"', () => {
  const read = (t: string) => parseCommand(t, NOW)
  it.each([
    ['plan paperwork this week', 'paperwork'],
    ['plan my paperwork this week', 'paperwork'],
    ['plan work for this week', 'work'],
    ['schedule gym this week', 'gym'],
    ['plan time for reading this week', 'reading'],
    ['Plan paperwork this week.', 'paperwork'],
    /* round 2 (Y2): an article leaves the name, as it did before */
    ['plan a break this week', 'break'],
    ['plan an errand run this week', 'errand run'],
    /* round 3 (Y2): "another" names the budget, never its title */
    ['plan another gym this week', 'gym'],
  ])('%s → the budget ask for %s', (t, title) => {
    expect(read(t)).toEqual({ kind: 'planBudget', planBudget: { title } })
  })

  it.each(['plan my week', 'plan the week', 'plan this week', 'plan 2h of paperwork this week'])(
    '%s keeps its own reading',
    (t) => {
      expect(read(t).kind).not.toBe('planBudget')
    }
  )

  it('"how is paperwork this week?" stays the ledger question', () => {
    expect(read('how is paperwork this week?')).toEqual({
      kind: 'budgets',
      budgets: { about: 'paperwork' },
    })
  })
})
