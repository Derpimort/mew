/* Task 255 through the REAL store: a taught meal rule is read by every meal
   placer, in each of its three stored shapes — a time ("lunch is always at
   11am"), a window ("lunch between 11:00 and 11:45 for 45 min") and an
   anchor with a length (the model writes one: 11:00, 15 minutes either side,
   45 minutes). The placers: a typed "add lunch tomorrow", the morning pass
   (the tick's day proposal), a scenario (propose_scenarios, keyed) and a
   drift (new work on the lunch). A lunch no rule names keeps today's window,
   12:00–14:00 (the guards). The pure side is in
   domain/__tests__/meal-window-255.test.ts. Tuesday 2026-06-09 at 8:00, an
   empty week; neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload, PrefSpec, Settings } from '../../domain/types'
import { parseFlex, specValueText } from '../../domain/planPrefs'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  scriptedModel,
  settle,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { standingRulebook, useMew } from '../store'

const pristine = useMew.getState()
const TUE = (hh: number, mm = 0) => new Date(2026, 5, 9, hh, mm) // a Tuesday
const TODAY = '2026-06-09'
const TOMORROW = '2026-06-10'
const h = (hh: number, mm = 0) => hh * 60 + mm

const TIME: PrefPayload = {
  kind: 'time-default',
  match: 'lunch',
  value: 'starts 11:00',
  stated: 'lunch is always at 11am',
}
const WINDOW = parseFlex('lunch between 11:00 and 11:45 for 45 min')!
const ANCHOR_SPEC: PrefSpec = { t: 'anchor', atMin: h(11), durationMin: 45, toleranceMin: 15 }
const ANCHOR: PrefPayload = {
  kind: 'anchor',
  match: 'lunch',
  value: specValueText(ANCHOR_SPEC),
  stated: 'lunch at 11:00 for 45 min',
  spec: ANCHOR_SPEC,
}

/** each shape, and the starts its rule gives a lunch (a time is placed at
    it when asked; its recentred window holds the scorer's picks) */
type Shape = {
  name: string
  rules: PrefPayload[]
  /** where a typed lunch starts */
  typed: [number, number]
  /** where every scenario's lunch starts */
  scenario: [number, number]
}
const SHAPES: Shape[] = [
  { name: 'a time, 11:00', rules: [TIME], typed: [h(11), h(11)], scenario: [h(10), h(11, 15)] },
  {
    name: 'a window, 11:00–11:45',
    rules: [WINDOW],
    typed: [h(11), h(11, 45)],
    scenario: [h(11), h(11, 45)],
  },
  {
    name: 'an anchor with a length, 11:00 ±15',
    rules: [ANCHOR],
    typed: [h(10, 45), h(11, 15)],
    scenario: [h(10, 45), h(11, 15)],
  },
  {
    name: '(guard) no rule: today’s 12:00–14:00',
    rules: [],
    typed: [h(12), h(13)],
    scenario: [h(12), h(13, 15)],
  },
]

const told = (prefs: PrefPayload[]): MemoryEvent[] =>
  prefs.map((pref, n) => ({
    id: `pref-${n}`,
    ts: TUE(7).getTime() + n,
    kind: 'preference',
    dayKey: TODAY,
    pref: { source: 'stated', ...pref },
  }))
const lunchBlock = (startMin: number): Block => ({
  id: 'lunch',
  title: 'Lunch',
  tag: 'private',
  dayKey: TODAY,
  startMin,
  endMin: startMin + 45,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})

const boot = async (
  rules: PrefPayload[],
  blocks: Block[] = [],
  settings: Partial<Settings> = {}
) => {
  vi.setSystemTime(TUE(8))
  await freshStore(useMew, {
    at: TUE(8),
    memory: told(rules),
    blocks,
    /* sampleLetGo: an empty week stays empty (no first-run sample) */
    settings: { energyFit: 'off', sampleLetGo: true, ...settings },
    pristine,
  })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const st = () => useMew.getState()
const say = async (t: string) => {
  await st().speak(t)
  await flush()
}
const lunches = (dayKey: string) =>
  st().blocks.filter((b) => b.dayKey === dayKey && /^lunch$/i.test(b.title))
/** the start as a clock, for the failure message */
const clock = (min: number | undefined) =>
  min == null ? 'none' : `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
const inside = (min: number | undefined, [from, to]: [number, number]) =>
  min != null && min >= from && min <= to
/** the claim: `min` starts inside `range`, said with the start it got */
const startsIn = (min: number | undefined, range: [number, number], what: string) =>
  expect(
    inside(min, range),
    `${what}: starts ${clock(min)}, the rule's starts ${clock(range[0])}–${clock(range[1])}`
  ).toBe(true)

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 255: a typed "add lunch tomorrow" starts where the taught rule says', () => {
  it.each(SHAPES)('$name', async ({ rules, typed }) => {
    await boot(rules, [], { sustenance: 'off' })
    await say('add lunch tomorrow')
    const placed = lunches(TOMORROW)
    expect(placed, '(premise) one lunch tomorrow').toHaveLength(1)
    startsIn(placed[0].startMin, typed, 'the typed lunch')
  })
})

describe('task 255: the morning pass proposes lunch where the taught rule says', () => {
  /* the morning pass's own order: a window and an anchor are the day's rule
     pieces, a time is the meal's said time, and no rule is the Settings
     window (#299) */
  const MORNING: [string, PrefPayload[], [number, number]][] = [
    ['a time, 11:00', [TIME], [h(11), h(11)]],
    ['a window, 11:00–11:45', [WINDOW], [h(11), h(11, 45)]],
    ['an anchor with a length, 11:00 ±15', [ANCHOR], [h(10, 45), h(11, 15)]],
    ['(guard) no rule: the Settings window, 12:00–14:00', [], [h(12), h(13, 15)]],
  ]
  it.each(MORNING)('%s', async (_name, rules, starts) => {
    await boot(rules)
    vi.setSystemTime(TUE(8, 31))
    st().tick()
    await flush()
    const proposal = st().chat.find((m) => m.choices?.some((c) => c.id === 'day-use'))
    expect(proposal, '(premise) the morning proposal').toBeDefined()
    const use = proposal!.choices!.find((c) => c.id === 'day-use')!
    const lunch = use.preview!.ghosts.find((g) => g.title === 'Lunch')
    expect(lunch?.dayKey, '(premise) today’s lunch').toBe(TODAY)
    startsIn(lunch?.startMin, starts, 'the proposed lunch')
  })
})

describe('task 255 (review F1): the morning pass follows the newer of two meal rules', () => {
  /* "lunch between 11:00 and 11:45 for 45 min", then later "lunch is always
     at 1:30pm": rules are kept per kind and name, so both stay */
  const LATE: PrefPayload = {
    kind: 'time-default',
    match: 'lunch',
    value: 'starts 13:30',
    stated: 'lunch is always at 1:30pm',
  }
  it('the window, then a time: the proposed lunch starts at the time, 13:30', async () => {
    await boot([WINDOW, LATE])
    expect(standingRulebook(st()).prefs[0], '(premise) the time is the newest rule').toEqual(
      expect.objectContaining({ kind: 'time-default', value: 'starts 13:30' })
    )
    vi.setSystemTime(TUE(8, 31))
    st().tick()
    await flush()
    const proposal = st().chat.find((m) => m.choices?.some((c) => c.id === 'day-use'))
    expect(proposal, '(premise) the morning proposal').toBeDefined()
    const use = proposal!.choices!.find((c) => c.id === 'day-use')!
    const lunch = use.preview!.ghosts.filter((g) => g.title === 'Lunch')
    expect(lunch.map((g) => clock(g.startMin))).toEqual(['13:30'])
  })
})

describe('task 255: a scenario places lunch where the taught rule says', () => {
  it.each(SHAPES)('$name', async ({ rules, scenario }) => {
    await boot(rules, [], { sustenance: 'off', modelLocation: 'local' })
    let said = ''
    scriptedModel.midTurn = (exec) => {
      said = exec.proposeScenarios({
        prompt: '',
        tasks: [{ title: 'Lunch', tag: 'private', durationMin: 45 }],
      })
    }
    await say('fit lunch in')
    /* several shapes post a picker; one shape is said in a line */
    const card = st().chat.find((m) => m.scenarios?.length)
    const starts = card
      ? card.scenarios!.flatMap((sc) =>
          sc.places.filter((p) => /^lunch$/i.test(p.title)).map((p) => p.startMin)
        )
      : [...said.matchAll(/Lunch \S+ (\d{1,2}):(\d\d)–/g)].map((m) => h(+m[1], +m[2]))
    expect(starts.length, `(premise) a lunch placed: ${said}`).toBeGreaterThan(0)
    for (const s of starts) startsIn(s, scenario, 'a scenario’s lunch')
  })
})

describe('task 255: new work on lunch drifts it inside the taught rule', () => {
  const report = () => st().blocks.find((b) => b.title === 'report')
  const lunchNow = () => st().blocks.find((b) => b.id === 'lunch')
  const clear = (l: Block | undefined, r: Block | undefined) =>
    !!l && !!r && (l.endMin <= r.startMin || l.startMin >= r.endMin)

  it('a window, 11:00–11:45: lunch moves past the report and still starts by 11:45', async () => {
    await boot([WINDOW], [lunchBlock(h(11))], { sustenance: 'off' })
    await say('block 30m for report today at 11:00')
    expect(report()?.startMin, '(premise) report lands at 11:00').toBe(h(11))
    expect(clear(lunchNow(), report()), `clear of the report: ${clock(lunchNow()?.startMin)}`).toBe(
      true
    )
    startsIn(lunchNow()?.startMin, [h(11), h(11, 45)], 'the moved lunch')
  })

  it('(guard) a time, 11:00: lunch moves inside its recentred window, 10:00–12:00', async () => {
    await boot([TIME], [lunchBlock(h(11))], { sustenance: 'off' })
    await say('block 30m for report today at 11:00')
    expect(report()?.startMin, '(premise) report lands at 11:00').toBe(h(11))
    expect(clear(lunchNow(), report()), `clear of the report: ${clock(lunchNow()?.startMin)}`).toBe(
      true
    )
    startsIn(lunchNow()?.startMin, [h(10), h(11, 15)], 'the moved lunch')
  })

  it('(guard) an anchor with a length: lunch keeps its usual time', async () => {
    await boot([ANCHOR], [lunchBlock(h(11))], { sustenance: 'off' })
    await say('block 30m for report today at 11:00')
    expect(report()?.startMin, '(premise) report lands at 11:00').toBe(h(11))
    expect(lunchNow()?.startMin).toBe(h(11))
  })

  it('(guard) no rule: lunch moves inside today’s window, 12:00–14:00', async () => {
    await boot([], [lunchBlock(h(12))], { sustenance: 'off' })
    await say('block 30m for report today at 12:00')
    expect(report()?.startMin, '(premise) report lands at 12:00').toBe(h(12))
    expect(clear(lunchNow(), report()), `clear of the report: ${clock(lunchNow()?.startMin)}`).toBe(
      true
    )
    startsIn(lunchNow()?.startMin, [h(12), h(13, 15)], 'the moved lunch')
  })
})
