/* PLANNER (task 102): "plan my week" places what the owner asked and what
   their budgets still ask, as one offer with previews and one tap. The week
   is a neutral reference week: a team sync every weekday morning, the owner's
   own work in the afternoons, a client call on Thursday, and the reference
   scenario's rules (fitness first, paperwork on its days, gaming three to
   four times, partner time daily after dinner, personal time toward 21h).
   The rows read the placed week the way a judge reads it: day by day, each
   budget counted the way the ledger counts it (domain/ledger.ts countsFor).
   Keyless; storeHarness fakes the adapters. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent, PrefPayload } from '../../domain/types'
import { HOURS, at, block, rule } from '../../domain/__tests__/referenceDay'
import { addDaysKey } from '../../domain/time'
import { countsFor, ledgerLine } from '../../domain/ledger'
import { scenariosActive } from '../../domain/choices'
import { parseWeeklyCount } from '../../domain/plainRules'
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

import { useMew } from '../store'

const pristine = useMew.getState()

/* the week: Monday June 8 to Sunday June 14 */
const MON = '2026-06-08'
const WEEK = Array.from({ length: 7 }, (_, i) => addDaysKey(MON, i))
const [, TUE, , THU, , SAT, SUN] = WEEK
/** Monday 05:30, as the owner's hours begin */
const EARLY = new Date(2026, 5, 8, 5, 30)

/* the calendar: a team sync each weekday morning, the owner's own work in
   the afternoon, and Thursday's client call where that work ends */
const CALENDAR: Block[] = [
  ...WEEK.slice(0, 5).map((d) => block('Team sync', at(9), at(12), { dayKey: d, protected: true })),
  ...WEEK.slice(0, 5).map((d) =>
    block('Work', at(13), d === THU ? at(16, 30) : at(16, 45), { dayKey: d })
  ),
  block('Client call', at(16, 30), at(17, 30), { dayKey: THU, protected: true }),
]

/* the reference scenario's rules, neutral */
const RULES: PrefPayload[] = [
  rule('priority', 'fitness', { t: 'priority', rank: 1 }),
  rule('priority', 'paperwork', { t: 'priority', rank: 2 }),
  rule('anchor', 'fitness', { t: 'anchor', atMin: at(5, 45), durationMin: 60, toleranceMin: 15 }),
  rule('anchor', 'dinner', { t: 'anchor', atMin: at(18, 45), durationMin: 45, toleranceMin: 15 }),
  rule('flex', 'morning personal time', {
    t: 'flex',
    minMin: 75,
    maxMin: 125,
    earliestStartMin: at(6, 45),
    latestStartMin: at(7),
  }),
  rule('flex', 'lunch', {
    t: 'flex',
    minMin: 45,
    maxMin: 60,
    earliestStartMin: at(11),
    latestStartMin: at(13, 30),
  }),
  rule('flex', 'gaming', {
    t: 'flex',
    minMin: 45,
    maxMin: 45,
    earliestStartMin: at(16, 45),
    latestStartMin: at(18),
    skippable: true,
  }),
  rule('float', 'evening float', {
    t: 'float',
    startMin: at(20, 30),
    endMin: at(21, 15),
    uses: ['paperwork', 'personal time', 'gaming', 'partner time'],
    useByDay: { tue: 'paperwork', thu: 'paperwork' },
  }),
  rule('budget', 'personal time', {
    t: 'budget',
    unit: 'min',
    floor: 21 * 60,
    target: 25 * 60,
    dailyFloorMin: 60,
  }),
  rule('budget', 'partner time', {
    t: 'budget',
    unit: 'min',
    floor: 7 * 60,
    dailyFloorMin: 60,
    days: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
  }),
  rule('budget', 'gaming', { t: 'budget', unit: 'count', floor: 3, cap: 4 }),
  rule('budget', 'paperwork', {
    t: 'budget',
    unit: 'min',
    floor: 210,
    days: ['tue', 'thu', 'sat'],
  }),
  {
    kind: 'ordering',
    match: 'partner time',
    value: 'after dinner',
    stated: 'partner time comes after dinner',
    source: 'stated',
  },
]

/* the rules were taught the evening before */
const memoryOf = (rules: PrefPayload[]): MemoryEvent[] =>
  rules.map((pref, i) => ({
    id: `p${i}`,
    ts: EARLY.getTime() - 12 * 3_600_000 + i,
    kind: 'preference',
    dayKey: addDaysKey(MON, -1),
    pref,
  }))

const boot = async (opts: { rules?: PrefPayload[]; blocks?: Block[] } = {}) => {
  vi.setSystemTime(EARLY)
  await freshStore(useMew, {
    at: EARLY,
    blocks: opts.blocks ?? CALENDAR,
    memory: memoryOf(opts.rules ?? RULES),
    settings: { sustenance: 'off', plannableHours: HOURS },
    pristine,
  })
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await vi.dynamicImportSettled()
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const chat = () => useMew.getState().chat
const offers = () => chat().filter((m) => (m.scenarios?.length ?? 0) > 0)
const lastOffer = (): ChatMessage => {
  const m = offers().at(-1)
  expect(m, 'an offer of the week').toBeDefined()
  return m!
}
const pick = (m: ChatMessage, i = 0) => useMew.getState().pickScenario(m.id, m.scenarios![i].id)

type Placed = Pick<Block, 'title' | 'tag' | 'dayKey' | 'startMin' | 'endMin'>
/** an option's places, on their days */
const placesOf = (m: ChatMessage, i = 0): Placed[] => {
  const sc = m.scenarios![i]
  return sc.places.map((p) => ({
    title: p.title,
    tag: p.tag,
    dayKey: addDaysKey(sc.todayKey, p.dayOffset),
    startMin: p.startMin,
    endMin: p.startMin + p.durationMin,
  }))
}
/** the blocks the tap placed */
const placed = (before: readonly Block[]): Placed[] =>
  useMew.getState().blocks.filter((b) => !before.some((x) => x.id === b.id))
const of = (xs: Placed[], match: string) => xs.filter((b) => countsFor(match)(b))
const total = (xs: Placed[]) => xs.reduce((s, b) => s + b.endMin - b.startMin, 0)
const days = (xs: Placed[]) => [...new Set(xs.map((b) => b.dayKey))].sort()
const overlaps = (xs: Placed[]) =>
  xs.flatMap((a, i) =>
    xs
      .slice(i + 1)
      .filter((b) => b.dayKey === a.dayKey && b.startMin < a.endMin && a.startMin < b.endMin)
      .map(
        (b) =>
          `${a.dayKey} ${a.title} ${a.startMin}–${a.endMin} × ${b.title} ${b.startMin}–${b.endMin}`
      )
  )

/** what every placed week holds to: this week from now on, inside the
    owner's hours, clear of the fitness hour and of every other block */
function judgeFrame(week: Placed[], all: Placed[]) {
  expect(week.length).toBeGreaterThan(0)
  expect(week.filter((b) => !WEEK.includes(b.dayKey))).toEqual([])
  expect(week.filter((b) => b.startMin < HOURS.startMin || b.endMin > HOURS.endMin)).toEqual([])
  expect(overlaps(all)).toEqual([])
  /* nothing else sits in a day's fitness hour */
  for (const f of of(all, 'fitness')) {
    const inside = all.filter(
      (b) =>
        b.dayKey === f.dayKey &&
        !countsFor('fitness')(b) &&
        b.startMin < f.endMin &&
        f.startMin < b.endMin
    )
    expect(inside).toEqual([])
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 102 — the week ask places the amounts asked', () => {
  /* paperwork on its days, 3 gaming sessions, partner time with one longer
     weekend block, personal time to 21h: all between now and Sunday */
  it("the walk's ask places each amount on the days its rules allow", async () => {
    await boot()
    const before = useMew.getState().blocks
    await say(
      'plan my week: paperwork 4h, gaming 3 sessions, partner time long block, personal time 21h'
    )
    const m = lastOffer()
    /* an offer: nothing lands before the tap, each option shows its preview,
       and one tap places it */
    expect(useMew.getState().blocks).toEqual(before)
    expect(m.scenarios!.map((sc) => sc.name)).toEqual(['your whole week', 'just what you asked'])
    expect(m.scenarios!.every((sc) => (sc.preview?.ghosts.length ?? 0) > 0)).toBe(true)
    expect(scenariosActive(chat(), m)).toBe(true)
    /* the reply names each item it placed */
    expect(m.body).toMatch(/• paperwork /)
    expect(m.body).toMatch(/• gaming 3 sessions/)
    expect(m.body).toMatch(/• partner time /)
    expect(m.body).toMatch(/• personal time /)

    pick(m)
    const week = placed(before)
    const all = [...before, ...week]
    judgeFrame(week, all)
    /* fitness: every day of the week */
    expect(days(of(week, 'fitness'))).toEqual(WEEK)
    /* paperwork: Tuesday, Thursday and Saturday, with 2h on Saturday morning */
    const paper = of(week, 'paperwork')
    expect(days(paper)).toEqual([TUE, THU, SAT])
    expect(total(paper)).toBeGreaterThanOrEqual(240)
    expect(
      paper.some((b) => b.dayKey === SAT && b.startMin < at(12) && b.endMin - b.startMin >= 120)
    ).toBe(true)
    /* gaming: the 3 sessions asked, inside the cap of 4 */
    expect(of(week, 'gaming')).toHaveLength(3)
    /* partner time: the floor, one longer block on the weekend, and the
       daily ones after dinner */
    const partner = of(week, 'partner time')
    expect(total(partner)).toBeGreaterThanOrEqual(420)
    const long = partner.filter((b) => [SAT, SUN].includes(b.dayKey) && b.endMin - b.startMin > 60)
    expect(long).toHaveLength(1)
    for (const d of WEEK.filter((d) => d !== long[0].dayKey)) {
      const dinner = all.find((b) => b.dayKey === d && /^dinner$/i.test(b.title))!
      const daily = partner.filter((b) => b.dayKey === d)
      expect(daily.length, `partner time on ${d}`).toBeGreaterThan(0)
      expect(daily.every((b) => b.startMin >= dinner.endMin)).toBe(true)
    }
    /* personal time: the 21h asked */
    expect(total(of(week, 'personal time'))).toBeGreaterThanOrEqual(21 * 60)
  })

  it('the other option places just the items asked, at the same times', async () => {
    await boot()
    const before = useMew.getState().blocks
    await say(
      'plan my week: paperwork 4h, gaming 3 sessions, partner time long block, personal time 21h'
    )
    const m = lastOffer()
    const whole = placesOf(m, 0)
    const asked = placesOf(m, 1)
    /* every piece it places is one the whole week places too */
    for (const p of asked) expect(whole).toContainEqual(p)
    expect(of(asked, 'fitness')).toEqual([])
    expect(asked.filter((p) => /^(?:lunch|dinner)$/i.test(p.title))).toEqual([])
    pick(m, 1)
    const week = placed(before)
    judgeFrame(week, [...before, ...week])
    expect(total(of(week, 'paperwork'))).toBeGreaterThanOrEqual(240)
    expect(of(week, 'gaming')).toHaveLength(3)
    expect(total(of(week, 'partner time'))).toBeGreaterThanOrEqual(420)
  })

  it('what the week has no room for is named with how much it came to', async () => {
    await boot()
    await say('plan my week: personal time 60h')
    const m = lastOffer()
    expect(m.body).toMatch(
      /Personal time comes to \d+h(?: \d+m)? of the 60h you asked: that is all the room the week has\./
    )
    /* what fits is still offered, one tap away */
    expect(total(of(placesOf(m), 'personal time'))).toBeGreaterThan(21 * 60)
  })

  it('a bare "plan my week" places what the budgets still ask, with no history-made deep work', async () => {
    await boot()
    const before = useMew.getState().blocks
    await say('plan my week')
    const m = lastOffer()
    expect(m.scenarios!.map((sc) => sc.name)).toEqual(['your whole week', 'just your budgets'])
    expect(
      m.scenarios!.flatMap((sc) => sc.places).filter((p) => /deep work/i.test(p.title))
    ).toEqual([])
    pick(m)
    const week = placed(before)
    judgeFrame(week, [...before, ...week])
    /* each budget to its floor, the gaming cap kept */
    expect(of(week, 'gaming')).toHaveLength(3)
    expect(total(of(week, 'paperwork'))).toBeGreaterThanOrEqual(210)
    expect(days(of(week, 'paperwork'))).toEqual([TUE, THU, SAT])
    expect(total(of(week, 'partner time'))).toBeGreaterThanOrEqual(420)
    expect(total(of(week, 'personal time'))).toBeGreaterThanOrEqual(21 * 60)
  })

  it('a work stop alone leaves a bare "plan my week" with the weekly ritual', async () => {
    /* GUARD: the stop has no length, so the week engine has nothing of it
       to place; the ritual reads it as the end of the working day */
    await boot({
      rules: [rule('anchor', 'work stop', { t: 'anchor', atMin: at(16, 45), toleranceMin: 0 })],
    })
    const n = chat().length
    await say('plan my week')
    const reply = chat().slice(n + 1)
    expect(reply.length, 'a reply to the ask').toBeGreaterThan(0)
    expect(reply.filter((m) => m.scenarios?.some((sc) => sc.week))).toEqual([])
    expect(reply.filter((m) => /from today to Sunday/.test(m.body))).toEqual([])
  })
})

describe('task 102 — "plan X this week"', () => {
  it('with a budget: places what the weekly budget still asks, as one offer and one tap', async () => {
    const budget = [rule('budget', 'fitness', { t: 'budget', unit: 'count', floor: 3 })]
    await boot({ rules: budget })
    const before = useMew.getState().blocks
    await say('plan fitness this week')
    const m = lastOffer()
    expect(useMew.getState().blocks).toEqual(before)
    expect(m.scenarios).toHaveLength(1)
    const ps = placesOf(m)
    expect(ps).toHaveLength(3)
    expect(ps.every((p) => /^fitness$/i.test(p.title))).toBe(true)
    expect(days(ps)).toHaveLength(3)
    expect(m.scenarios![0].preview?.ghosts).toHaveLength(3)
    pick(m)
    const week = placed(before)
    judgeFrame(week, [...before, ...week])
    expect(week.map((b) => b.title.toLowerCase())).toEqual(['fitness', 'fitness', 'fitness'])
  })

  it('with no budget: one block titled as said, the scope words left out', async () => {
    await boot({ rules: [] })
    const before = useMew.getState().blocks
    await say('plan fitness this week')
    const m = lastOffer()
    expect(useMew.getState().blocks).toEqual(before)
    expect(m.scenarios).toHaveLength(1)
    const ps = placesOf(m)
    expect(ps).toHaveLength(1)
    expect(ps[0].title).toMatch(/^fitness$/i)
    pick(m)
    const week = placed(before)
    expect(week.map((b) => b.title.toLowerCase())).toEqual(['fitness'])
    judgeFrame(week, [...before, ...week])
  })

  it('an amount said with it is the amount placed, on the days its budget allows', async () => {
    await boot()
    await say('plan 3h of paperwork this week')
    const m = lastOffer()
    expect(m.scenarios).toHaveLength(1)
    const ps = placesOf(m)
    expect(ps.every((p) => /^paperwork$/i.test(p.title))).toBe(true)
    expect(total(ps)).toBeGreaterThanOrEqual(180)
    expect(days(ps).every((d) => [TUE, THU, SAT].includes(d))).toBe(true)
  })

  /* the plain rule writes a target alone: "fitness 3 times a week" */
  it('with a budget of a target alone, as the plain rule writes it: places its target', async () => {
    const said = parseWeeklyCount('fitness 3 times a week')!.pref
    expect(said.spec).toEqual({ t: 'budget', unit: 'count', target: 3 })
    await boot({ rules: [said] })
    await say('plan fitness this week')
    const ps = placesOf(lastOffer())
    expect(ps).toHaveLength(3)
    expect(ps.every((p) => /^fitness$/i.test(p.title))).toBe(true)
    expect(days(ps)).toHaveLength(3)
  })
})

describe('task 102 — a capped session budget holds in a day plan', () => {
  /* four gaming sessions already this week, Monday to Thursday */
  const held = WEEK.slice(0, 4).map((d) =>
    block('Gaming', d === THU ? at(17, 30) : at(16, 45), d === THU ? at(18, 15) : at(17, 30), {
      dayKey: d,
      tag: 'private',
    })
  )

  /* judged as the ledger judges: every block that counts for gaming, the
     evening float titled with its uses included */
  const GAMING = { t: 'budget', unit: 'count', floor: 3, cap: 4 } as const
  const sessions = () => ledgerLine(useMew.getState().blocks, 'gaming', GAMING, WEEK, MON).planned

  it('at the cap, "plan saturday" leaves gaming out', async () => {
    await boot({ blocks: [...CALENDAR, ...held] })
    await say('plan saturday')
    const sat = useMew.getState().blocks.filter((b) => b.dayKey === SAT)
    expect(sat.length).toBeGreaterThan(0)
    expect(of(sat, 'gaming')).toEqual([])
    expect(sessions()).toBe(4)
    /* the evening float still holds its other uses */
    expect(
      sat.filter((b) => /^paperwork or personal time or partner time$/i.test(b.title))
    ).toHaveLength(1)
  })

  it('under the cap, "plan saturday" still places gaming, and only up to the cap', async () => {
    await boot({ blocks: [...CALENDAR, ...held.slice(0, 3)] })
    await say('plan saturday')
    const sat = useMew.getState().blocks.filter((b) => b.dayKey === SAT)
    expect(of(sat, 'gaming').map((b) => b.title)).toEqual(['Gaming'])
    expect(sessions()).toBe(4)
  })
})

describe('task 102 — a stale pick of the week offer', () => {
  it('re-computes from now and shows the fresh offer in the same reply, with live chips', async () => {
    await boot()
    const before = useMew.getState().blocks
    await say(
      'plan my week: paperwork 4h, gaming 3 sessions, partner time long block, personal time 21h'
    )
    const m = lastOffer()
    const count = chat().length
    /* the owner taps at 08:31: this morning's fitness and personal time have passed */
    const later = new Date(2026, 5, 8, 8, 31)
    vi.setSystemTime(later)
    useMew.setState({ nowMs: later.getTime() })
    pick(m)
    expect(useMew.getState().blocks).toEqual(before)
    /* one reply: why it is fresh, and the fresh offer itself */
    expect(chat()).toHaveLength(count + 1)
    const fresh = chat().at(-1)!
    expect(fresh.body).toMatch(/^The week moved under this plan, so here is a fresh look\./)
    expect(chat().filter((x) => /want a fresh look/.test(x.body))).toEqual([])
    expect(scenariosActive(chat(), fresh)).toBe(true)
    expect(fresh.scenarios!.map((sc) => sc.name)).toEqual([
      'your whole week',
      'just what you asked',
    ])
    const ps = placesOf(fresh)
    expect(ps.filter((p) => p.dayKey === MON && p.startMin < at(8, 31))).toEqual([])
    /* the same ask, worked out again */
    expect(of(ps, 'gaming')).toHaveLength(3)
    pick(fresh)
    const week = placed(before)
    judgeFrame(week, [...before, ...week])
    expect(total(of(week, 'paperwork'))).toBeGreaterThanOrEqual(240)
  })

  it('a fresh look with nothing left to offer says only that the week moved', async () => {
    await boot()
    await say('plan my week: gaming 3 sessions')
    const m = lastOffer()
    /* the owner taps late on Sunday: the week has five minutes left */
    const late = new Date(2026, 5, 14, 21, 55)
    vi.setSystemTime(late)
    useMew.setState({ nowMs: late.getTime() })
    pick(m)
    const reply = chat().at(-1)!
    expect(reply.scenarios ?? []).toEqual([])
    expect(reply.body).toMatch(/^The week moved under this plan\. /)
    expect(reply.body).not.toMatch(/fresh look/)
  })
})

describe('task 102 — what a bare ask says of the budgets it reads', () => {
  it('a budget named by an area is named with what it still asks', async () => {
    const work = rule('budget', 'work', { t: 'budget', unit: 'min', floor: 60 * 60 })
    await boot({ rules: [...RULES, work] })
    await say('plan my week')
    expect(lastOffer().body).toMatch(
      /\bWork still asks \d+h(?: \d+m)?: it counts every work block, so it is yours to fill by name\./
    )
  })

  it('an area budget of a target alone is named too: "rest 3 times a week"', async () => {
    const rest = parseWeeklyCount('rest 3 times a week')!.pref
    expect(rest).toMatchObject({ match: 'rest', spec: { t: 'budget', unit: 'count', target: 3 } })
    await boot({ rules: [...RULES, rest] })
    await say('plan my week')
    expect(lastOffer().body).toMatch(
      /\bRest still asks \d+ sessions?: it counts every rest block, so it is yours to fill by name\./
    )
  })

  it('with no budget, the whole week is named as the days’ rules alone', async () => {
    await boot({ rules: RULES.filter((r) => r.spec?.t !== 'budget') })
    await say('plan my week')
    expect(lastOffer().scenarios!.map((sc) => sc.line)).toEqual(["your days' rules"])
  })
})

describe('task 102 — the budgets reader offers one tap that plans what they still ask', () => {
  const chipMsg = () =>
    chat()
      .filter((m) => (m.choices?.length ?? 0) > 0)
      .at(-1)

  it('"how are my budgets?" reads each one and offers one tap; the tap brings the offer', async () => {
    await boot()
    const before = useMew.getState().blocks
    await say('how are my budgets?')
    /* asking changes nothing; the reply reads true and carries one tap */
    expect(useMew.getState().blocks).toEqual(before)
    const read = chipMsg()
    expect(read, 'the reply carries a tap').toBeDefined()
    expect(read!.body).toMatch(/^Your budgets this week:/)
    expect(read!.body).toMatch(/more reaches your 7h floor/)
    expect(read!.choices!.map((c) => [c.label, c.reply])).toEqual([
      ['plan the rest this week', 'plan my budgets this week'],
    ])
    /* the tap places nothing itself: the offer it brings shows where */
    expect(read!.choices![0].preview?.ghosts).toEqual([])
    expect(read!.choices![0].preview?.unresolved).toBeUndefined()

    await useMew.getState().pickChoice(read!.id, read!.choices![0].id)
    await vi.dynamicImportSettled()
    await settle((ms) => vi.advanceTimersByTime(ms))
    expect(useMew.getState().blocks).toEqual(before)
    const m = lastOffer()
    expect(m.body).toMatch(/^Here's what your budgets still ask from today to Sunday\./)
    expect(m.scenarios!.map((sc) => sc.name)).toEqual(['just your budgets'])
    expect(m.scenarios![0].preview?.ghosts.length ?? 0).toBeGreaterThan(0)
    expect(scenariosActive(chat(), m)).toBe(true)

    pick(m)
    const week = placed(before)
    judgeFrame(week, [...before, ...week])
    /* each budget to its floor, and nothing the budgets leave alone */
    expect(of(week, 'gaming')).toHaveLength(3)
    expect(total(of(week, 'paperwork'))).toBeGreaterThanOrEqual(210)
    expect(days(of(week, 'paperwork'))).toEqual([TUE, THU, SAT])
    expect(total(of(week, 'partner time'))).toBeGreaterThanOrEqual(420)
    expect(total(of(week, 'personal time'))).toBeGreaterThanOrEqual(21 * 60)
    expect(week.filter((b) => /fitness|lunch|dinner/i.test(b.title))).toEqual([])
  })

  it('"how is partner time this week?" offers one tap for that budget alone', async () => {
    await boot()
    const before = useMew.getState().blocks
    await say('how is partner time this week?')
    const read = chipMsg()
    expect(read, 'the reply carries a tap').toBeDefined()
    expect(read!.body).toMatch(/^Partner time: /)
    expect(read!.choices!.map((c) => [c.label, c.reply])).toEqual([
      ['plan the rest this week', 'plan partner time this week'],
    ])
    await useMew.getState().pickChoice(read!.id, read!.choices![0].id)
    await vi.dynamicImportSettled()
    await settle((ms) => vi.advanceTimersByTime(ms))
    const m = lastOffer()
    expect(m.scenarios).toHaveLength(1)
    pick(m)
    const week = placed(before)
    judgeFrame(week, [...before, ...week])
    expect(week.every((b) => countsFor('partner time')(b))).toBe(true)
    expect(total(week)).toBeGreaterThanOrEqual(420)
  })

  it('a session budget with a target alone: the tap plans it to its target', async () => {
    /* gaming as a target of 3 sessions, with no floor, no cap and no flex
       rule of its own: what the tap places is the item's own */
    const rules = RULES.flatMap((r) =>
      r.match !== 'gaming'
        ? [r]
        : r.spec?.t === 'budget'
          ? [rule('budget', 'gaming', { t: 'budget', unit: 'count', target: 3 })]
          : []
    )
    await boot({ rules })
    const before = useMew.getState().blocks
    await say('how is gaming this week?')
    const read = chipMsg()
    expect(read, 'the reply carries a tap').toBeDefined()
    expect(read!.choices!.map((c) => c.reply)).toEqual(['plan gaming this week'])
    await useMew.getState().pickChoice(read!.id, read!.choices![0].id)
    await vi.dynamicImportSettled()
    await settle((ms) => vi.advanceTimersByTime(ms))
    pick(lastOffer())
    const week = placed(before)
    judgeFrame(week, [...before, ...week])
    expect(of(week, 'gaming')).toHaveLength(3)
  })

  it('a budget its week already covers reads so, with no tap', async () => {
    /* GUARD: three gaming sessions this week, its floor */
    const held = WEEK.slice(0, 3).map((d) =>
      block('Gaming', at(16, 45), at(17, 30), { dayKey: d, tag: 'private' })
    )
    await boot({ blocks: [...CALENDAR, ...held] })
    const n = chat().length
    await say('how is gaming this week?')
    const reply = chat().slice(n)
    expect(reply.some((m) => /your 3 sessions floor is covered/.test(m.body))).toBe(true)
    expect(reply.filter((m) => m.choices?.length)).toEqual([])
  })
})

describe("task 102 — a day plan carries each budget's share of the day", () => {
  it('"plan tuesday" holds partner time\'s daily hour after dinner', async () => {
    await boot()
    await say('plan tuesday')
    const tue = useMew.getState().blocks.filter((b) => b.dayKey === TUE)
    const dinner = tue.find((b) => /^dinner$/i.test(b.title))
    expect(dinner, 'dinner on tuesday').toBeDefined()
    const partner = of(tue, 'partner time').filter((b) => /^partner time$/i.test(b.title))
    expect(partner).toHaveLength(1)
    expect(partner[0].endMin - partner[0].startMin).toBe(60)
    expect(partner[0].startMin).toBeGreaterThanOrEqual(dinner!.endMin)
    expect(overlaps(tue)).toEqual([])
    /* personal time's daily hour is the morning's own piece: no second one */
    expect(tue.filter((b) => /^personal time$/i.test(b.title))).toEqual([])
    expect(total(of(tue, 'personal time'))).toBeGreaterThanOrEqual(60)
  })

  it('a day that already holds the share gets no second one', async () => {
    /* GUARD: an hour of partner time already on Tuesday evening */
    const hour = block('Partner time', at(20, 0), at(21, 0), { dayKey: TUE, tag: 'private' })
    await boot({ blocks: [...CALENDAR, hour] })
    await say('plan tuesday')
    const tue = useMew.getState().blocks.filter((b) => b.dayKey === TUE)
    expect(tue.filter((b) => /^partner time$/i.test(b.title))).toEqual([
      expect.objectContaining({ id: hour.id }),
    ])
  })
})
