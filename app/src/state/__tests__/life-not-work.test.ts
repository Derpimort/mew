/* Task 103, through the REAL store: what the owner keeps apart from work is
   not counted as work. With the scenario's rules taught, a day of team sync
   3 h, paperwork 1 h, gaming 45 min, partner time 1 h and an evening float
   counts 3 h of work in the brief, the deep-work total, the "usual" line and
   the receipt; the right-size nudge names work only; a braindump and a day
   proposal give the tags; a block the owner tagged by hand keeps its tag.
   storeHarness fakes the adapters; the keyless floor unless a test runs a
   tool. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent, PrefPayload, PrefSpec } from '../../domain/types'
import { aggregates } from '../../domain/memory'
import { dayLoadAssessment, dayThroughputMin } from '../../domain/insights'
import { plannedDeepMin } from '../../domain/week'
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
/* the brain's list of rules, as the brain-on undo case sets it */
const brainSide = vi.hoisted(() => ({ prefs: [] as unknown[] }))
vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: () => ({
    ...brainMock().createGbrainHttp(),
    listPrefs: async () => brainSide.prefs,
  }),
}))
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { livedMemory, makeExecutor, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'

let n = 0
const rule = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): MemoryEvent => ({
  id: `pref-${n}`,
  ts: TUE(7).getTime() - 86_400_000 + n++,
  kind: 'preference',
  dayKey: '2026-06-08',
  pref: { kind, match, value: match, stated: match, spec, source: 'stated' },
})
/** the neutral scenario's rules, taught */
const RULES = (): MemoryEvent[] => [
  rule('priority', 'fitness', { t: 'priority', rank: 1 }),
  rule('priority', 'paperwork', { t: 'priority', rank: 2 }),
  rule('priority', 'work', { t: 'priority', rank: 3 }),
  rule('priority', 'personal time', { t: 'priority', rank: 4 }),
  rule('budget', 'paperwork', { t: 'budget', unit: 'min', floor: 210 }),
  rule('budget', 'partner time', { t: 'budget', unit: 'min', floor: 420 }),
  rule('budget', 'gaming', { t: 'budget', unit: 'count', floor: 3, cap: 4 }),
  rule('float', 'evening float', {
    t: 'float',
    startMin: 20 * 60 + 30,
    endMin: 21 * 60 + 15,
    uses: ['reading', 'gaming'],
  }),
]
/** two weeks of an hour-plus work block twice a day, and an evening hour of
    partner time recorded as work, the way the walk recorded it: read through
    the rules, a usual of 2 h and a realistic best of 2 h (3 h as recorded) */
const HISTORY = (): MemoryEvent[] =>
  [1, 2, 3, 6, 7, 8].flatMap((d) =>
    (
      [
        ['Feature work', 9 * 60],
        ['Feature work', 14 * 60],
        ['partner time', 19 * 60],
      ] as const
    ).map(([title, startMin]): MemoryEvent => ({
      id: `done-${d}-${startMin}`,
      ts: TUE(18).getTime() - d * 86_400_000,
      kind: 'completed',
      dayKey: `2026-06-0${9 - d}`,
      title,
      tag: 'work',
      deep: true,
      plannedMin: 60,
      startMin,
      endMin: startMin + 60,
    }))
  )
const block = (title: string, startMin: number, endMin: number, over: Partial<Block> = {}) =>
  ({
    id: `b-${title.replace(/\s+/g, '-').toLowerCase()}`,
    title,
    tag: 'work',
    dayKey: TODAY,
    startMin,
    endMin,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }) satisfies Block
/** the scenario's day as the walk saved it: every block tagged work */
const DAY = (): Block[] => [
  block('team sync', 10 * 60, 13 * 60),
  block('paperwork', 14 * 60, 15 * 60),
  block('Gaming', 17 * 60, 17 * 60 + 45),
  block('partner time', 19 * 60, 20 * 60),
  block('Evening float', 20 * 60 + 30, 21 * 60 + 15),
]

const boot = async (at: Date, memory: MemoryEvent[], blocks: Block[] = []) => {
  vi.setSystemTime(at)
  await freshStore(useMew, { at, memory, blocks, pristine })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const tick = (d: Date) => {
  vi.setSystemTime(d)
  useMew.getState().tick()
}
const chat = () => useMew.getState().chat
const nudges = (type: string) =>
  chat().filter((m: ChatMessage) => m.role === 'nudge' && m.nudgeType === type)
const tagOf = (title: string) => useMew.getState().blocks.find((b) => b.title === title)?.tag
const tagsToday = () =>
  Object.fromEntries(
    useMew
      .getState()
      .blocks.filter((b) => b.dayKey === TODAY)
      .map((b) => [b.title, b.tag])
  )

beforeEach(() => {
  vi.useFakeTimers()
  brainSide.prefs = []
})
afterEach(() => {
  vi.useRealTimers()
})

describe('with the scenario rules taught, the day counts 3 h of work', () => {
  it('the stored blocks are corrected at the start: the life blocks leave work, team sync stays', async () => {
    await boot(TUE(9, 40), [...RULES(), ...HISTORY()], DAY())
    expect(tagsToday()).toMatchObject({
      'team sync': 'work',
      paperwork: 'private',
      Gaming: 'private',
      'partner time': 'private',
      'Evening float': 'private',
    })
  })

  it('the brief, the deep-work total and the usual line count 3 h', async () => {
    await boot(TUE(9, 40), [...RULES(), ...HISTORY()], DAY())
    const brief = nudges('morning-brief').at(-1)!.body
    expect(brief).toMatch(/· 3h deep work/)
    const s = useMew.getState()
    expect(plannedDeepMin(s.blocks, TODAY)).toBe(3 * 60)
    /* the history as recorded counts partner time: a usual of 3 h */
    expect(dayThroughputMin(s.memory, aggregates(s.memory, TUE(9, 40)), TODAY)).toBe(180)
    const lived = livedMemory(s)
    expect(aggregates(lived, TUE(9, 40)).realisticBestH).toBe(2)
    const usual = dayThroughputMin(lived, aggregates(lived, TUE(9, 40)), TODAY)
    expect(usual).toBe(120)
    /* the events themselves stay as recorded */
    expect(s.memory.filter((e) => e.title === 'partner time').every((e) => e.tag === 'work')).toBe(
      true
    )
    expect(dayLoadAssessment(s.blocks, TODAY, usual)!.line).toBe(
      "that's 3h of work against your usual 2 — want me to keep it kind?"
    )
  })

  it("the receipt counts this week's hour-plus work blocks without the life blocks", async () => {
    await boot(TUE(9, 40), [...RULES(), ...HISTORY()], DAY())
    await say('block 15:00 to 16:00 for code review')
    const receipt = chat().find((m) => m.role === 'mew' && m.body.startsWith('Done — '))!.body
    /* team sync and code review: the life blocks are not hour-plus work */
    expect(receipt).toContain("That's your 2nd hour-plus work block this week.")
    /* the usual line: team sync's 3 h and code review's hour, against a usual
       read through the rules */
    expect(chat().at(-1)!.body).toBe(
      "that's 4h of work against your usual 2 — want me to keep it kind?"
    )
  })

  it('the receipt of an hour of gaming counts no work block (the walk: "your 8th hour-plus work block")', async () => {
    await boot(
      TUE(9, 40),
      [...RULES(), ...HISTORY()],
      DAY().filter((b) => b.title !== 'Gaming')
    )
    await say('block 15:00 to 16:00 for gaming')
    const receipt = chat().find((m) => m.role === 'mew' && m.body.startsWith('Done — '))!.body
    expect(receipt).toMatch(/^Done — today 15:00–16:00 is held for gaming\./)
    expect(receipt).not.toMatch(/work block|deep work/)
    expect(tagOf('gaming')).toBe('private')
    /* no usual line: the day still holds 3 h of work */
    expect(chat().some((m) => /against your usual/.test(m.body))).toBe(false)
  })

  it('no right-size nudge names a non-work block', async () => {
    await boot(TUE(9, 40), [...RULES(), ...HISTORY()], DAY())
    for (let m = 41; m <= 50 && !nudges('right-size').length; m++) tick(TUE(9, m))
    const rs = nudges('right-size').at(-1)!
    expect(rs.body).toMatch(/3 hours of deep work today; your realistic best has been about 2\./)
    useMew.getState().nudgeAction(rs.id, 'rightsize')
    const said = chat()
      .filter((m) => m.role === 'mew')
      .at(-1)!.body
    expect(said).toMatch(/^Right-sized — team sync moved/)
  })
})

describe('new blocks take the tags', () => {
  it('a braindump gives the tags', async () => {
    await boot(TUE(9, 40), RULES())
    await say('plan my day: paperwork 1h, gaming 45 min, partner time 1h, team sync 2h')
    expect(tagOf('paperwork')).toBe('private')
    expect(tagOf('gaming')).toBe('private')
    expect(tagOf('partner time')).toBe('private')
    expect(tagOf('team sync')).toBe('work')
  })

  it('a day proposal gives the tags: the float and the flex pieces', async () => {
    const flex = rule('flex', 'gaming', {
      t: 'flex',
      minMin: 45,
      maxMin: 45,
      earliestStartMin: 16 * 60 + 45,
      latestStartMin: 18 * 60,
    })
    await boot(TUE(9, 40), [...RULES(), flex])
    await runTool('propose_day', { dayOffset: 0, apply: true }, makeExecutor())
    await flush()
    const placed = useMew.getState().blocks.filter((b) => b.dayKey === TODAY && !b.placedBy)
    expect(Object.fromEntries(placed.map((b) => [b.title, b.tag]))).toMatchObject({
      Gaming: 'private',
      'Reading or gaming': 'private',
    })
  })
})

describe('the history read through the rules stays one array while only the week moves', () => {
  it('a drag hands back the same history; a hand tag reads it again', async () => {
    await boot(TUE(9, 40), [...RULES(), ...HISTORY()], DAY())
    const first = livedMemory(useMew.getState())
    expect(first).not.toBe(useMew.getState().memory)
    useMew.setState((s) => ({
      blocks: s.blocks.map((b) =>
        b.title === 'team sync' ? { ...b, startMin: b.startMin + 30, endMin: b.endMin + 30 } : b
      ),
    }))
    expect(livedMemory(useMew.getState())).toBe(first)
    /* partner time tagged work by hand on a day of its history */
    useMew.setState((s) => ({
      blocks: [
        ...s.blocks,
        block('partner time', 19 * 60, 20 * 60, {
          id: 'b-partner-hand',
          dayKey: '2026-06-08',
          tagBy: 'owner',
        }),
      ],
    }))
    const handTagged = livedMemory(useMew.getState())
    expect(handTagged).not.toBe(first)
    expect(
      handTagged.find((e) => e.dayKey === '2026-06-08' && e.title === 'partner time')?.tag
    ).toBe('work')
  })
})

describe('round-299 R3: the pass says what it moved, with one tap that puts it back', () => {
  const lifeLine = () => chat().filter((m) => /apart from work now/.test(m.body))
  const pick = async (id: string) => {
    const msg = chat().find((m) => m.choices?.some((c) => c.id === id))!
    await useMew.getState().pickChoice(msg.id, id)
    await flush()
  }

  it('at the start: one line names what moved and how many; "put them back" makes them work, as the owner\'s', async () => {
    await boot(TUE(9, 40), RULES(), DAY())
    expect(lifeLine().map((m) => m.body)).toEqual([
      /* the house's short list (#90) */
      'I count paperwork, gaming and 2 more apart from work now: 4 blocks.',
    ])
    expect(lifeLine()[0].choices!.map((c) => c.label)).toEqual(['put them back'])
    await pick('life-back')
    expect(tagsToday()).toMatchObject({
      paperwork: 'work',
      Gaming: 'work',
      'partner time': 'work',
      'Evening float': 'work',
    })
    expect(chat().at(-1)!.body).toBe(
      'Put back: 4 blocks count as work again, and keep that tag as yours.'
    )
    /* past the undo's reach, the next pass leaves them, and says nothing */
    await say('thanks')
    tick(TUE(10, 31))
    expect(tagOf('Gaming')).toBe('work')
    expect(lifeLine()).toHaveLength(1)
  })

  it('after a rule is taught: the line lands after the reply, once', async () => {
    await boot(TUE(9, 40), [], DAY())
    expect(lifeLine()).toEqual([])
    await say('at least 3h of gaming a week')
    expect(tagOf('Gaming')).toBe('private')
    expect(chat().at(-1)!.body).toBe('I count gaming apart from work now: 1 block.')
    tick(TUE(10, 30))
    expect(lifeLine()).toHaveLength(1)
  })

  it('a start with nothing to move says nothing', async () => {
    await boot(
      TUE(9, 40),
      RULES(),
      DAY().map((b) => (b.title === 'team sync' ? b : { ...b, tag: 'private' as const }))
    )
    expect(lifeLine()).toEqual([])
  })

  it('"put them back" after "undo that" took the retags back: they are work already, and nothing changes', async () => {
    await boot(TUE(9, 40), [], DAY())
    await say('at least 3h of gaming a week')
    await say('undo that')
    const before = useMew.getState().blocks
    await pick('life-back')
    expect(chat().at(-1)!.body).toBe(
      'Those blocks count as work already, so everything stays as it is.'
    )
    expect(useMew.getState().blocks).toEqual(before)
  })
})

describe('a block the owner tagged by hand keeps its tag', () => {
  it('tagged work by hand: a new rule and every later pass leave it as work', async () => {
    await boot(TUE(9, 40), [], DAY())
    /* the owner's edit, before any rule names gaming */
    await runTool('edit_block', { query: 'Gaming', tag: 'work' }, makeExecutor())
    /* the rules arrive (as from the brain); the tick's pass runs */
    useMew.setState((s) => ({ memory: [...s.memory, ...RULES()] }))
    /* the pass waits while "undo that" could still take the edit back */
    tick(TUE(10, 30))
    expect(tagOf('paperwork')).toBe('work')
    await say('thanks')
    tick(TUE(10, 31))
    expect(tagOf('Gaming')).toBe('work')
    expect(tagOf('paperwork')).toBe('private')
    expect(tagOf('Evening float')).toBe('private')
  })

  it('a retag back to work after the pass stays work', async () => {
    await boot(TUE(9, 40), RULES(), DAY())
    expect(tagOf('Gaming')).toBe('private')
    await runTool('edit_block', { query: 'Gaming', tag: 'work' }, makeExecutor())
    tick(TUE(10, 30))
    await say('at least 4h of paperwork a week')
    tick(TUE(10, 31))
    expect(tagOf('Gaming')).toBe('work')
  })

  it('"undo that" after teaching a rule takes the rule and its retags back together', async () => {
    await boot(TUE(9, 40), [], DAY())
    await say('at least 3h of gaming a week')
    expect(tagOf('Gaming')).toBe('private')
    await say('undo that')
    expect(tagOf('Gaming')).toBe('work')
    expect(chat().at(-1)!.body).not.toMatch(/something else changed/)
    /* the next tick's pass reads the rulebook without the rule */
    tick(TUE(10, 30))
    expect(tagOf('Gaming')).toBe('work')
    await say('thanks')
    tick(TUE(10, 31))
    expect(tagOf('Gaming')).toBe('work')
  })

  it('"undo that" with the brain on: the tick after it leaves the block as work, also while the brain still lists the rule', async () => {
    await boot(TUE(9, 40), [], DAY())
    useMew.getState().updateSettings({ brainEnabled: true, brainUrl: 'http://brain.test' })
    await flush()
    await say('at least 3h of gaming a week')
    expect(tagOf('Gaming')).toBe('private')
    /* the brain has the rule, and lists it until the undo's word reaches it */
    brainSide.prefs = useMew
      .getState()
      .memory.filter((e) => e.kind === 'preference')
      .map((e) => e.pref)
    await say('undo that')
    await flush()
    expect(tagOf('Gaming')).toBe('work')
    expect(useMew.getState().brainPrefs?.map((p) => p.match)).toEqual(['gaming'])
    tick(TUE(10, 30))
    expect(tagOf('Gaming')).toBe('work')
    /* past the undo's reach too */
    await say('thanks')
    tick(TUE(10, 31))
    expect(tagOf('Gaming')).toBe('work')
  })

  it('"tag all of today\'s gaming as work" over a block already work makes it the owner\'s: a gaming rule taught later leaves it', async () => {
    await boot(TUE(9, 40), [], DAY())
    await say("tag all of today's gaming as work")
    const gaming = () => useMew.getState().blocks.find((b) => b.title === 'Gaming')!
    expect(gaming()).toMatchObject({ tag: 'work', tagBy: 'owner' })
    await say('at least 3h of gaming a week')
    tick(TUE(10, 30))
    expect(gaming().tag).toBe('work')
    /* the other life blocks the rule names are not the owner's: paperwork has no rule yet */
    expect(tagOf('paperwork')).toBe('work')
  })

  it("the same retag over two gaming blocks, one private and one already work: both are the owner's", async () => {
    const late = block('Gaming', 22 * 60, 22 * 60 + 30, { id: 'b-gaming-late', tag: 'private' })
    await boot(TUE(9, 40), [], [...DAY(), late])
    await say("tag all of today's gaming as work")
    const gaming = useMew.getState().blocks.filter((b) => b.title === 'Gaming')
    expect(gaming.map((b) => [b.id, b.tag, b.tagBy])).toEqual([
      ['b-gaming', 'work', 'owner'],
      ['b-gaming-late', 'work', 'owner'],
    ])
  })
})
