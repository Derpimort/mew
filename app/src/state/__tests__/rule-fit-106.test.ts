/* Task 106 (PLANNER), through the real store, keyless: a rule the owner
   changes is about the week in front of them. The scenario walk's step 7,
   both ways: the owner narrows the lunch rule, and the lunches already
   placed from now to the end of the week sit outside it. The receipt is
   followed by the count and one tap ("fit them to it", with its preview, or
   "leave them"); the tap fits each on its own day in one undo step. Putting
   the rule back offers the same tap the other way. "plan thursday" names a
   lunch outside the rule in place of "already holds", and says "already
   holds" when the day does. Settings' meal row writes the same rule, and the
   chat reads the edit back. The pure side is in
   domain/__tests__/rule-fit-106.test.ts.

   Neutral fixtures: a lunch every day of the week, an hour each, at 12:00
   but Wednesday's at 13:30 and Friday's at 15:30, under the owner's rule
   "lunch between 12:00 and 16:00 for 60 min". Wednesday 2026-12-30 at
   09:40; the meal scaffold is off, so the lunches are the owner's alone. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { taughtMeal, taughtMealNext } from '../../domain/mealRule'
import { fmtTime } from '../../domain/time'
import type { Block, ChatMessage, MemoryEvent } from '../../domain/types'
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

import { RULE_FIT, standingRulebook, useMew } from '../store'

const pristine = useMew.getState()
const AT = new Date(2026, 11, 30, 9, 40)
const MON = '2026-12-28'
const TUE = '2026-12-29'
const WED = '2026-12-30' // today
const THU = '2026-12-31'
const FRI = '2027-01-01'
const SAT = '2027-01-02'
const SUN = '2027-01-03'
const h = (n: number) => n * 60

const lunch = (dayKey: string, startMin: number): Block => ({
  id: `lunch-${dayKey}`,
  title: 'Lunch',
  tag: 'private',
  dayKey,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const WEEK = (): Block[] => [
  lunch(MON, h(12)),
  lunch(TUE, h(12)),
  lunch(WED, h(13.5)),
  lunch(THU, h(12)),
  lunch(FRI, h(15.5)),
  lunch(SAT, h(12)),
  lunch(SUN, h(12)),
]
/** the owner's lunch rule before the change */
const WIDE: MemoryEvent = {
  id: 'pref-lunch',
  ts: AT.getTime() - 86_400_000,
  kind: 'preference',
  dayKey: TUE,
  pref: {
    kind: 'flex',
    match: 'lunch',
    value: '1h, starting between 12:00 and 16:00',
    stated: 'lunch between 12:00 and 16:00 for 60 min',
    spec: { t: 'flex', minMin: 60, maxMin: 60, earliestStartMin: h(12), latestStartMin: h(16) },
    source: 'stated',
  },
}
/** a gym rule, for the stale day chip's shape: an hour, starting 17:00–18:00 */
const GYM: MemoryEvent = {
  ...WIDE,
  id: 'pref-gym',
  pref: {
    kind: 'flex',
    match: 'gym',
    value: '1h, starting between 17:00 and 18:00',
    stated: 'gym between 17:00 and 18:00 for 60 min',
    spec: { t: 'flex', minMin: 60, maxMin: 60, earliestStartMin: h(17), latestStartMin: h(18) },
    source: 'stated',
  },
}
const NARROW = 'remember that lunch between 12:00 and 13:00 for 30 min'
const PUT_BACK = 'remember that lunch between 12:00 and 16:00 for 60 min'

const st = () => useMew.getState()
const flush = async () => {
  for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}
const say = async (t: string) => {
  await st().speak(t)
  await flush()
}
async function boot(memory: MemoryEvent[] = [WIDE]) {
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks: WEEK(),
    memory,
    settings: { sustenance: 'off' },
    pristine,
  })
  await flush()
}
/** the fit offers on screen, oldest first */
const offers = () => st().chat.filter((m) => m.choices?.some((c) => c.id.startsWith(RULE_FIT)))
const pick = async (msg: ChatMessage, label: string) => {
  const c = msg.choices!.find((x) => x.label === label)!
  await st().pickChoice(msg.id, c.id)
  await flush()
}
/** what MEW said after the owner's last line */
const said = () => {
  const chat = st().chat
  const at = chat.findLastIndex((m) => m.role === 'user')
  return chat.slice(at + 1).map((m) => m.body)
}
/** each lunch as "day start–end", in day order */
const lunches = () =>
  st()
    .blocks.filter((b) => b.title === 'Lunch')
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))
    .map((b) => `${b.dayKey} ${fmtTime(b.startMin)}–${fmtTime(b.endMin)}`)
const AS_PLACED = [
  `${MON} 12:00–13:00`,
  `${TUE} 12:00–13:00`,
  `${WED} 13:30–14:30`,
  `${THU} 12:00–13:00`,
  `${FRI} 15:30–16:30`,
  `${SAT} 12:00–13:00`,
  `${SUN} 12:00–13:00`,
]
const NARROWED = [
  `${MON} 12:00–13:00`,
  `${TUE} 12:00–13:00`,
  `${WED} 13:00–13:30`,
  `${THU} 12:00–12:30`,
  `${FRI} 13:00–13:30`,
  `${SAT} 12:00–12:30`,
  `${SUN} 12:00–12:30`,
]

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 106: a changed rule names the placed blocks outside it, and offers to fit them', () => {
  it('narrowed: the receipt, then the count and one tap with its preview; nothing moves yet', async () => {
    await boot()
    await say(NARROW)
    expect(said().find((b) => b.startsWith('Remembered'))).toMatch(
      /^Remembered — lunch 30 min, starting between 12:00 and 13:00\./
    )
    expect(offers()).toHaveLength(1)
    const [offer] = offers()
    expect(offer.body).toBe('5 lunches this week sit outside that.')
    expect(offer.choices!.map((c) => c.label)).toEqual(['fit them to it', 'leave them'])
    /* the preview: each of the five, from where it is to where the tap puts it */
    expect(
      offer.choices![0].preview!.ghosts.map(
        (g) => `${g.kind} ${g.dayKey} ${fmtTime(g.startMin)}–${fmtTime(g.endMin)}`
      )
    ).toEqual(NARROWED.slice(2).map((l) => `move ${l}`))
    expect(lunches()).toEqual(AS_PLACED)
  })

  it('the tap fits the five, each on its own day, Monday and Tuesday as they were; "undo that" takes it back in one step', async () => {
    await boot()
    await say(NARROW)
    expect(offers()).toHaveLength(1)
    await pick(offers()[0], 'fit them to it')
    expect(lunches()).toEqual(NARROWED)
    expect(st().chat.map((m) => m.body)).toContain(
      'Moved — 5 lunches inside your rule: today 13:00–13:30, tomorrow 12:00–12:30, Friday 13:00–13:30, Saturday 12:00–12:30, Sunday 12:00–12:30.'
    )
    await say('undo that')
    expect(lunches()).toEqual(AS_PLACED)
  })

  it('"leave them" changes nothing', async () => {
    await boot()
    await say(NARROW)
    expect(offers()).toHaveLength(1)
    await pick(offers()[0], 'leave them')
    expect(lunches()).toEqual(AS_PLACED)
  })

  it('put back: the fitted lunches sit outside the wider rule, and the same tap fits them to it', async () => {
    await boot()
    await say(NARROW)
    expect(offers()).toHaveLength(1)
    await pick(offers()[0], 'fit them to it')
    await say(PUT_BACK)
    expect(offers()).toHaveLength(2)
    const back = offers()[1]
    expect(back.body).toBe('5 lunches this week sit outside that.')
    await pick(back, 'fit them to it')
    expect(lunches()).toEqual([
      `${MON} 12:00–13:00`,
      `${TUE} 12:00–13:00`,
      `${WED} 13:00–14:00`,
      `${THU} 12:00–13:00`,
      `${FRI} 13:00–14:00`,
      `${SAT} 12:00–13:00`,
      `${SUN} 12:00–13:00`,
    ])
  })

  it('a rule every placed block keeps: the receipt alone', async () => {
    await boot()
    await say(PUT_BACK)
    expect(said().find((b) => b.startsWith('I already hold'))).toBe(
      'I already hold "lunch 1h, starting between 12:00 and 16:00". Nothing changed.'
    )
    expect(offers()).toEqual([])
  })

  it('"plan thursday" names the lunch outside the rule, with its tap, in place of "already holds"', async () => {
    await boot()
    await say(NARROW)
    await say('plan thursday')
    expect(said().join('\n')).not.toMatch(/already holds what your rules/)
    expect(offers()).toHaveLength(2)
    const day = offers()[1]
    expect(day.body).toBe(
      "Tomorrow's lunch sits outside your rule for it (30 min, starting between 12:00 and 13:00). The rest of tomorrow holds what your rules and meals ask of it."
    )
    expect(day.choices!.map((c) => c.label)).toEqual(['fit it to the rule', 'leave it'])
    await pick(day, 'fit it to the rule')
    expect(lunches()).toEqual(AS_PLACED.map((l) => (l.startsWith(THU) ? `${THU} 12:00–12:30` : l)))
  })

  /* review n2: the reply that carries tasks. The tasks go in, then the
     lunch outside the rule is named, with its tap, ahead of "the rest of"
     the day; the reply names no "rest" before the lunch is named */
  it('"plan thursday: gym 1h": the gym goes in, then the lunch outside the rule is named ahead of the rest of the day', async () => {
    await boot()
    await say(NARROW)
    await say('plan thursday: gym 1h')
    expect(st().blocks.filter((b) => b.dayKey === THU && /gym/i.test(b.title))).toHaveLength(1)
    const lines = said()
    const gym = lines.findIndex((b) => /gym/i.test(b))
    const fit = lines.findIndex((b) => b.startsWith("Tomorrow's lunch sits outside"))
    expect(gym).toBeGreaterThan(-1)
    expect(lines[gym]).not.toMatch(/The rest of|already holds/)
    expect(fit).toBeGreaterThan(gym)
    expect(lines[fit]).toBe(
      "Tomorrow's lunch sits outside your rule for it (30 min, starting between 12:00 and 13:00). The rest of tomorrow holds what your rules and meals ask of it."
    )
    expect(offers()).toHaveLength(2)
    expect(offers()[1].choices!.map((c) => c.label)).toEqual(['fit it to the rule', 'leave it'])
  })

  /* review n2: a day chip tapped after its day changed. The owner puts the
     shape's gym on Thursday themselves; the tap says so, then names the
     lunch outside the rule with its tap, in place of "already holds" */
  it('a stale day chip: the changed line, then the lunch outside the rule with its tap', async () => {
    await boot([WIDE, GYM])
    await say(NARROW)
    await say('propose tomorrow')
    const shape = st().chat.findLast((m) => m.choices?.some((c) => c.id === 'day-use'))!
    const ghost = shape
      .choices!.find((c) => c.id === 'day-use')!
      .preview!.ghosts.find((g) => g.kind === 'add' && /gym/i.test(g.title))!
    expect(ghost.dayKey).toBe(THU)
    useMew.setState((s) => ({
      blocks: [
        ...s.blocks,
        { ...lunch(THU, ghost.startMin), id: 'own-gym', title: 'Gym', endMin: ghost.endMin },
      ],
    }))
    const before = st().chat.length
    await st().pickChoice(shape.id, 'day-use')
    await flush()
    const after = st()
      .chat.slice(before)
      .filter((m) => m.role === 'mew')
    expect(after.map((m) => m.body)).toEqual([
      `Tomorrow already holds Gym ${fmtTime(ghost.startMin)}–${fmtTime(ghost.endMin)}, so everything stays as it is.`,
      "Tomorrow's lunch sits outside your rule for it (30 min, starting between 12:00 and 13:00).",
    ])
    expect(after[1].choices!.map((c) => c.label)).toEqual(['fit it to the rule', 'leave it'])
  })

  it('"plan thursday" says "already holds" when the day does', async () => {
    await boot()
    await say('plan thursday')
    expect(said().join('\n')).toMatch(/Tomorrow already holds what your rules and meals ask of it/)
    expect(offers()).toEqual([])
  })

  it("Settings' meal row writes the same rule, and the chat reads the edit back", async () => {
    await boot()
    await say(NARROW)
    const taught = taughtMeal(standingRulebook(st()).prefs, 'lunch')
    expect(taught?.value).toBe('30 min, starting between 12:00 and 13:00')
    /* the row's start, tapped once */
    await st().saveStandingPref(taughtMealNext(taught!, 'lunch', 'starts'))
    await flush()
    const lunchRules = standingRulebook(st()).prefs.filter((p) => p.match === 'lunch')
    expect(lunchRules.map((p) => p.value)).toEqual(['30 min, starting between 12:30 and 13:30'])
    await say('what do you know about me?')
    const reply = said().join('\n')
    expect(reply).toContain('• you told me: lunch → 30 min, starting between 12:30 and 13:30')
    expect(reply).not.toContain('starting between 12:00 and 13:00')
  })
})

/* review M2: a rule changed outside chat (Settings' meal row, the memory
   console's save or bring-back) counts the placed blocks outside it in place,
   under that row, with the chat's two taps; chat says nothing. The tap fits
   them in one undo step and the line in place says where. Settings' Lunch
   row's length, tapped once: 60 min steps to 30, so each of the five lunches
   from now on keeps its start and takes 30 min. */
describe('task 106: a rule changed in Settings or the console counts the blocks outside it in place', () => {
  const shorter = () =>
    taughtMealNext(taughtMeal(standingRulebook(st()).prefs, 'lunch')!, 'lunch', 'length')
  const FITTED = [
    `${MON} 12:00–13:00`,
    `${TUE} 12:00–13:00`,
    `${WED} 13:30–14:00`,
    `${THU} 12:00–12:30`,
    `${FRI} 15:30–16:00`,
    `${SAT} 12:00–12:30`,
    `${SUN} 12:00–12:30`,
  ]

  it("the meal row's tap: the count and its two taps under the row, and nothing in chat", async () => {
    await boot()
    await st().saveStandingPref(shorter(), 'meal')
    await flush()
    const here = st().ruleFitHere
    expect(here?.place).toBe('meal')
    expect(here?.match).toBe('lunch')
    expect(here?.body).toBe('5 lunches this week sit outside that.')
    expect(here?.choices.map((c) => c.label)).toEqual(['fit them to it', 'leave them'])
    expect(offers()).toEqual([])
    expect(lunches()).toEqual(AS_PLACED)
  })

  it('"fit them to it" fits the five in one undo step, and the line in place says where', async () => {
    await boot()
    await st().saveStandingPref(shorter(), 'meal')
    await flush()
    expect(st().ruleFitHere?.choices).toHaveLength(2)
    st().pickRuleFitHere(st().ruleFitHere!.choices[0].id)
    await flush()
    expect(lunches()).toEqual(FITTED)
    expect(st().ruleFitHere?.body).toBe(
      'Moved — 5 lunches inside your rule: today 13:30–14:00, tomorrow 12:00–12:30, Friday 15:30–16:00, Saturday 12:00–12:30, Sunday 12:00–12:30.'
    )
    expect(st().ruleFitHere?.choices).toEqual([])
    expect(offers()).toEqual([])
    await say('undo that')
    expect(lunches()).toEqual(AS_PLACED)
  })

  it('"leave them" changes nothing, and the place clears', async () => {
    await boot()
    await st().saveStandingPref(shorter(), 'meal')
    await flush()
    expect(st().ruleFitHere?.choices).toHaveLength(2)
    const leave = st().ruleFitHere!.choices.find((c) => c.label === 'leave them')!
    st().pickRuleFitHere(leave.id)
    await flush()
    expect(st().ruleFitHere).toBeNull()
    expect(lunches()).toEqual(AS_PLACED)
  })

  it("the console's save shows it under that rule", async () => {
    await boot()
    await st().saveStandingPref(shorter())
    await flush()
    expect(st().ruleFitHere?.place).toBe('console')
    expect(st().ruleFitHere?.body).toBe('5 lunches this week sit outside that.')
    expect(offers()).toEqual([])
  })

  it("the console's save with a trailing note keeps the flex rule, every word and the count", async () => {
    await boot()
    const original = standingRulebook(st()).prefs.find((p) => p.match === 'lunch')!
    const value = '30 min, starting between 12:00 and 13:00, away from my desk'
    await st().saveStandingPref({ ...original, value, stated: `lunch ${value}` })
    await flush()
    const saved = standingRulebook(st()).prefs.find((p) => p.match === 'lunch')!
    expect(saved.value).toBe(value)
    expect(saved.spec).toEqual({
      t: 'flex',
      minMin: 30,
      maxMin: 30,
      earliestStartMin: 720,
      latestStartMin: 780,
    })
    expect(st().ruleFitHere?.body).toBe('5 lunches this week sit outside that.')
    expect(st().ruleFitHere?.choices.map((c) => c.label)).toEqual(['fit them to it', 'leave them'])
  })

  it("the console's bring-back shows it under that rule", async () => {
    await boot()
    await st().bringBackRule({ pref: shorter() })
    await flush()
    expect(st().ruleFitHere?.place).toBe('console')
    expect(st().ruleFitHere?.body).toBe('5 lunches this week sit outside that.')
    expect(offers()).toEqual([])
  })

  it('a rule every placed block keeps: the place stays empty', async () => {
    await boot()
    await st().saveStandingPref(WIDE.pref!, 'meal')
    await flush()
    expect(st().ruleFitHere).toBeNull()
  })
})
