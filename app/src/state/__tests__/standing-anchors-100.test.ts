/* Task 100 through the REAL store, keyless, from the scenario walk's steps
   (board 4128): fitness taught as "always at 5:45", "takes 60 min" and "stays
   put", ranked first, is in "plan my day", "propose tomorrow" and "plan
   <weekday>"; with the default 08:00 day the line says so and one tap moves
   the start; dinner taught at 18:45 is proposed there; the Thursday team sync
   past a 16:45 stop is named. Fixtures use the neutral scenario. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage } from '../../domain/types'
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
import { useMew } from '../store'
import { addDaysKey } from '../../domain/time'
import { choicesActive } from '../../domain/choices'

const pristine = useMew.getState()
const MON = '2027-01-04' // the walk's week: Mon 4 – Sun 10 January 2027
const at = (d: number, h: number, m = 0) => new Date(2027, 0, 4 + d, h, m)
const sync = (id: string, dayKey: string, startMin: number, endMin: number): Block => ({
  id,
  title: 'Team sync',
  tag: 'work',
  dayKey,
  startMin,
  endMin,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  external: { calId: 'cal', eventId: id },
})
/* the walk's calendar: 09:00-12:00 Mon-Fri, Wed 12:00-13:30, Thu 16:30-17:30 */
const CALENDAR: Block[] = [
  ...[0, 1, 2, 3, 4].map((d) => sync(`sync-${d}`, addDaysKey(MON, d), 540, 720)),
  sync('wed-noon', addDaysKey(MON, 2), 720, 810),
  sync('thu-late', addDaysKey(MON, 3), 990, 1050),
]
const TEACH = [
  'remember that fitness is always at 5:45',
  'remember that fitness takes 60 min',
  'remember that fitness stays put',
  'my priorities are fitness, paperwork, work, personal time',
]
const boot = async (
  when: Date,
  extra: { blocks?: Block[]; hours?: { startMin: number; endMin: number } } = {}
) => {
  vi.setSystemTime(when)
  await freshStore(useMew, {
    at: when,
    memory: [],
    blocks: [...CALENDAR, ...(extra.blocks ?? [])],
    /* the work calendar is connected, so its events stay calendar events */
    settings: {
      calendars: [{ id: 'cal', name: 'Work', who: 'me', provider: 'ics', kind: 'import' }],
      ...(extra.hours ? { plannableHours: extra.hours } : {}),
    },
    pristine,
  })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const pick = async (msg: ChatMessage, id: string) => {
  await useMew.getState().pickChoice(msg.id, id)
  await flush()
}
const chat = () => useMew.getState().chat
const mew = () => chat().filter((m) => m.role === 'mew')
const fitnessOn = (dayKey: string) =>
  useMew
    .getState()
    .blocks.filter((b) => b.dayKey === dayKey && /fitness/i.test(b.title))
    .map((b) => [b.startMin, b.endMin])

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 100: the taught fitness is on every day it applies (keyless)', () => {
  it('"plan my day" at 05:30 sets fitness 5:45-6:45, says the day begins at 8:00, and one tap moves the start', async () => {
    await boot(at(0, 5, 30))
    for (const t of TEACH) await say(t)
    await say('plan my day')
    expect(fitnessOn(MON)).toEqual([[345, 405]])
    const set = mew().find((m) => m.body.startsWith('Today is set:'))!
    expect(set.body).toMatch(/fitness 5:45–6:45/)
    expect(set.body).toMatch(/\. Fitness 5:45–6:45 starts before your day begins at 8:00/)
    /* the first time, the line says why (ruling 4386) */
    const WHY = 'Fitness is in your priorities, so I hold 5:45 for it each day.'
    expect(set.body).toContain(WHY)
    const others = chat().at(-1)!
    const start = others.choices!.find((c) => c.id === 'day-start')!
    expect(start.label).toBe('start my day at 5:45')
    await pick(others, 'day-start')
    expect(useMew.getState().settings.plannableHours.startMin).toBe(345)
    expect(mew().at(-1)!.body).toBe(
      'Your day now begins at 5:45. Settings, under Plannable day, holds your hours, and "undo that" puts 8:00 back.'
    )

    /* the day now holds it: "propose tomorrow" offers fitness and no second tap */
    const week = JSON.stringify(useMew.getState().blocks)
    await say('propose tomorrow')
    const offer = chat()
      .filter((m) => m.choices?.some((c) => c.id === 'day-use'))
      .at(-1)!
    const ghosts = offer.choices!.find((c) => c.id === 'day-use')!.preview!.ghosts
    expect(
      ghosts.filter((g) => /fitness/i.test(g.title)).map((g) => [g.dayKey, g.startMin, g.endMin])
    ).toEqual([[addDaysKey(MON, 1), 345, 405]])
    expect(offer.choices!.some((c) => c.id === 'day-start')).toBe(false)
    expect(JSON.stringify(useMew.getState().blocks)).toBe(week)
    /* … and once said, the reason is left to the chat */
    expect(offer.body).not.toContain('in your priorities')
    expect(mew().filter((m) => m.body.includes(WHY))).toHaveLength(1)

    /* "plan <weekday>" sets it on that day */
    await say('plan wednesday')
    expect(fitnessOn(addDaysKey(MON, 2))).toEqual([[345, 405]])
  })

  it('dinner taught at 18:45 is proposed at 18:45', async () => {
    await boot(at(0, 5, 30))
    await say('remember that dinner is always at 18:45')
    await say('plan my day')
    const dinner = useMew
      .getState()
      .blocks.filter((b) => b.dayKey === MON && /dinner/i.test(b.title))
    expect(dinner.map((b) => [b.startMin, b.endMin])).toEqual([[1125, 1185]])
  })

  it('the Thursday team sync past a 16:45 stop is named in the proposal', async () => {
    await boot(at(0, 20))
    await say('remember that work stop is always at 16:45')
    await say('propose thursday')
    const offer = chat()
      .filter((m) => m.choices?.some((c) => c.id === 'day-use'))
      .at(-1)!
    expect(offer.body).toMatch(/Team sync runs to 17:30, 45 min past your 16:45 stop/)
    expect(offer.body.match(/past your 16:45 stop/g)).toHaveLength(1)
  })
})

/* The round of #298 (manager's round-298.md; ui-tester-view's checks 2, 4 and
   8 on 05c69f6), through the real store, keyless. */
describe('round of #298: what a real morning trips on', () => {
  const offerOf = () =>
    chat()
      .filter((m) => m.choices?.some((c) => c.id === 'day-use'))
      .at(-1)!

  it('the "start my day" tap leaves the proposal live: "use this day" still lands tomorrow', async () => {
    await boot(at(0, 5, 30))
    for (const t of TEACH) await say(t)
    await say('propose tomorrow')
    const offer = offerOf()
    await pick(offer, 'day-start')
    expect(useMew.getState().settings.plannableHours.startMin).toBe(345)
    const live = chat().find((m) => m.id === offer.id)!
    expect(live.choices!.find((c) => c.id === 'day-start')!.picked).toBe(true)
    expect(choicesActive(chat(), live)).toBe(true)
    await pick(live, 'day-use')
    expect(fitnessOn(addDaysKey(MON, 1))).toEqual([[345, 405]])
  })

  it('"undo that" after the tap puts the old start back', async () => {
    await boot(at(0, 5, 30))
    for (const t of TEACH) await say(t)
    await say('propose tomorrow')
    await pick(offerOf(), 'day-start')
    expect(mew().at(-1)!.body).toContain('"undo that" puts 8:00 back')
    await say('undo that')
    expect(useMew.getState().settings.plannableHours.startMin).toBe(480)
    /* the proposal's chips follow the undo's line (task 96, 4689) */
    expect(mew().at(-2)!.body).toContain('your day begins at 8:00 again')
  })

  it('the record that makes a standing time says so; a forget that ends it says so too', async () => {
    await boot(at(0, 5, 30))
    for (const t of TEACH) await say(t)
    const held = mew().filter((m) => m.body.includes('So I hold 5:45 for fitness each day.'))
    expect(held).toHaveLength(1)
    await say('plan my day')
    expect(fitnessOn(MON)).toEqual([[345, 405]])
    await say('forget that fitness takes 60 min')
    expect(mew().at(-1)!.body).toContain(
      'Fitness is off its 5:45 each day now; the blocks already placed stay where they are.'
    )
    expect(fitnessOn(MON)).toEqual([[345, 405]])
    /* a time and a length with no weight say nothing of a daily hold */
    await say('remember that dentist is always at 9')
    await say('remember that dentist takes 30 min')
    expect(mew().at(-1)!.body).not.toContain('So I hold')
  })

  it('"does tomorrow fit?" counts the taught fitness through the planner\'s reader', async () => {
    await boot(at(0, 20))
    /* with no rule counted, the reply asks for the day's shape; once the
       taught fitness stands, the fit counts it */
    await say('does tomorrow fit?')
    expect(mew().at(-1)!.body).toContain('Tell me the shape of your day')
    for (const t of [
      'remember that fitness is always at 5:45',
      'remember that fitness takes 60 min',
    ])
      await say(t)
    await say('does tomorrow fit?')
    expect(mew().at(-1)!.body).toContain('Tell me the shape of your day')
    await say('my priorities are fitness, paperwork')
    await say('does tomorrow fit?')
    expect(mew().at(-1)!.body).toMatch(
      /^Tomorrow has room for your maximums: .* free around your blocks \(measured/
    )
  })

  it('a day already holding something on the anchor says so on both paths, with one tap to the nearest room', async () => {
    const paperwork = (d: number): Block => ({
      ...sync(`paper-${d}`, addDaysKey(MON, d), 330, 390),
      title: 'Paperwork',
      tag: 'work',
      external: undefined,
    })
    await boot(at(0, 5, 20), {
      blocks: [paperwork(0), paperwork(1)],
      hours: { startMin: 330, endMin: 22 * 60 },
    })
    for (const t of TEACH) await say(t)
    const LINE =
      'Fitness needs 1h near 5:45, and Paperwork holds 5:30–6:30; 6:30–7:30 is the nearest room, one tap away.'
    await say('plan my day')
    const set = mew().find((m) => m.body.startsWith('Today is set:'))!
    expect(set.body).toContain(LINE)
    const room = chat()
      .flatMap((m) => (m.choices ?? []).map((c) => ({ m, c })))
      .find(({ c }) => c.id.startsWith('day-room-'))!
    expect(room.c.label).toBe('fitness at 6:30')
    await pick(room.m, room.c.id)
    expect(fitnessOn(MON)).toEqual([[390, 450]])

    await say('propose tomorrow')
    const offer = offerOf()
    expect(offer.body).toContain(LINE)
    expect(offer.choices!.find((c) => c.id.startsWith('day-room-'))!.label).toBe('fitness at 6:30')
  })
})

/* Task 96, the two things ui-tester-view saw on #298 (board 4689): a side
   chip taken back leaves the proposal's own chips one tap away, and a side
   chip's receipt says the one piece is placed while the rest waits. */
describe('task 96 (4689): a side chip on a proposal, and its undo', () => {
  const offerOf = () =>
    chat()
      .filter((m) => m.choices?.some((c) => c.id === 'day-use'))
      .at(-1)!
  const paperwork = (d: number): Block => ({
    ...sync(`paper-${d}`, addDaysKey(MON, d), 330, 390),
    title: 'Paperwork',
    tag: 'work',
    external: undefined,
  })

  it('"undo that" after the start chip leaves the shapes one tap away: "use this day" lands tomorrow', async () => {
    await boot(at(0, 5, 30))
    for (const t of TEACH) await say(t)
    await say('propose tomorrow')
    const first = offerOf()
    await pick(first, 'day-start')
    await say('undo that')
    expect(useMew.getState().settings.plannableHours.startMin).toBe(480)
    const again = offerOf()
    expect(again.id).not.toBe(first.id)
    expect(again.body).toBe("Tomorrow's shapes are one tap away again.")
    expect(choicesActive(chat(), again)).toBe(true)
    expect(again.choices!.map((c) => [c.id, !!c.picked])).toEqual(
      first.choices!.map((c) => [c.id, false])
    )
    await pick(again, 'day-use')
    expect(fitnessOn(addDaysKey(MON, 1))).toEqual([[345, 405]])
    expect(mew().filter((m) => /^Tomorrow is set: /.test(m.body))).toHaveLength(1)
  })

  it('a room chip places its one piece and says the rest waits; "use this day" then sets the rest', async () => {
    await boot(at(0, 5, 20), {
      blocks: [paperwork(0), paperwork(1)],
      hours: { startMin: 330, endMin: 22 * 60 },
    })
    for (const t of TEACH) await say(t)
    await say('propose tomorrow')
    const offer = offerOf()
    const room = offer.choices!.find((c) => c.id.startsWith('day-room-'))!
    await pick(offer, room.id)
    expect(fitnessOn(addDaysKey(MON, 1))).toEqual([[390, 450]])
    expect(mew().at(-1)!.body).toBe(
      'Fitness 6:30–7:30 is placed tomorrow; the rest of tomorrow\'s shape waits for "use this day". "undo that" takes it back in one step.'
    )
    await pick(
      chat().find((m) => m.id === offer.id)!,
      'day-use'
    )
    expect(mew().at(-1)!.body).toMatch(/^Tomorrow is set: /)
    expect(fitnessOn(addDaysKey(MON, 1))).toEqual([[390, 450]])
  })

  it('"undo that" after a room chip takes the piece back and leaves the shapes one tap away', async () => {
    await boot(at(0, 5, 20), {
      blocks: [paperwork(0), paperwork(1)],
      hours: { startMin: 330, endMin: 22 * 60 },
    })
    for (const t of TEACH) await say(t)
    await say('propose tomorrow')
    const first = offerOf()
    const room = first.choices!.find((c) => c.id.startsWith('day-room-'))!
    await pick(first, room.id)
    await say('undo that')
    expect(fitnessOn(addDaysKey(MON, 1))).toEqual([])
    const again = offerOf()
    expect(again.id).not.toBe(first.id)
    expect(choicesActive(chat(), again)).toBe(true)
    expect(again.choices!.find((c) => c.id === room.id)!.picked).toBe(false)
    await pick(again, room.id)
    expect(fitnessOn(addDaysKey(MON, 1))).toEqual([[390, 450]])
  })

  it('on a day already set, a room chip says the piece is placed, and names no shape that waits', async () => {
    await boot(at(0, 5, 20), {
      blocks: [paperwork(0), paperwork(1)],
      hours: { startMin: 330, endMin: 22 * 60 },
    })
    for (const t of TEACH) await say(t)
    await say('plan my day')
    const room = chat()
      .flatMap((m) => (m.choices ?? []).map((c) => ({ m, c })))
      .find(({ c }) => c.id.startsWith('day-room-'))!
    await pick(room.m, room.c.id)
    expect(fitnessOn(MON)).toEqual([[390, 450]])
    expect(mew().at(-1)!.body).toBe(
      'Fitness 6:30–7:30 is placed today. "undo that" takes it back in one step.'
    )
  })
})

/* SEC 3's offer taps beside a side chip's change: the two undo paths meet in one
   undo step. Offer taps in a row stack, newest first; a change made before them is
   out of reach, as any earlier change is; and the proposal's chips come back with
   the chip's own undo only, whichever earlier tap the stack brings back. The offer
   message is the one a turn that read the web posts, put straight into the chat. */
describe('a side chip and offer taps, one undo path (SEC 3 with task 96)', () => {
  const proposal = () =>
    chat()
      .filter((m) => m.choices?.some((c) => c.id === 'day-use'))
      .at(-1)!
  const start = () => useMew.getState().settings.plannableHours.startMin
  const chipsBack = () =>
    mew().filter((m) => m.body === "Tomorrow's shapes are one tap away again.")
  const plumber = () => useMew.getState().captures.some((c) => c.title === 'call the plumber')
  const rules = () => useMew.getState().memory.length
  const WEB_OFFER: ChatMessage = {
    id: 'web-offer',
    role: 'mew',
    body: 'This turn read the web, so these 2 changes wait for your tap, each on its own or all at once:',
    ts: at(0, 5, 30).getTime(),
    choices: [
      {
        id: 'offer-do-web-0',
        label: 'do it',
        reply: 'do it',
        lasting: true,
        side: true,
        appliesTool: {
          name: 'capture_intention',
          input: { title: 'call the plumber' },
          line: 'jot "call the plumber"',
        },
      },
      {
        id: 'offer-do-web-1',
        label: 'do it',
        reply: 'do it',
        lasting: true,
        side: true,
        appliesTool: {
          name: 'remember',
          input: { kind: 'fact', match: 'meetings', value: 'none before noon' },
          line: 'keep the rule "meetings: none before noon" (fact)',
        },
      },
    ],
  }
  const tapBoth = async () => {
    useMew.setState((s) => ({ chat: [...s.chat, WEB_OFFER] }))
    await pick(WEB_OFFER, 'offer-do-web-0')
    await pick(WEB_OFFER, 'offer-do-web-1')
  }

  it('the start chip, then two offer taps: "undo that" takes back each tap, newest first, and the chips stay put', async () => {
    await boot(at(0, 5, 30))
    for (const t of TEACH) await say(t)
    await say('propose tomorrow')
    await pick(proposal(), 'day-start')
    expect(start()).toBe(345)
    const taught = rules()
    await tapBoth()
    expect(plumber()).toBe(true)
    expect(rules()).toBe(taught + 1)

    await say('undo that')
    expect(rules()).toBe(taught)
    expect(plumber()).toBe(true)
    expect(start()).toBe(345)
    expect(chipsBack()).toHaveLength(0)

    await say('undo that')
    expect(plumber()).toBe(false)
    expect(start()).toBe(345)
    expect(chipsBack()).toHaveLength(0)
  })

  it('two offer taps, then the start chip: "undo that" puts the start back and the chips come back once', async () => {
    await boot(at(0, 5, 30))
    for (const t of TEACH) await say(t)
    await tapBoth()
    await say('propose tomorrow')
    await pick(proposal(), 'day-start')
    expect(start()).toBe(345)

    await say('undo that')
    expect(start()).toBe(480)
    expect(chipsBack()).toHaveLength(1)
    expect(plumber()).toBe(true)
  })
})

/* Round 2 of #298, item 10: one source says whether a thing is work (the
   owner's word, else the root tag), and the receipt names the days it holds. */
describe('round 2 of #298: work days and every day, from one source', () => {
  const on = (dayKey: string, title: RegExp) =>
    useMew
      .getState()
      .blocks.filter((b) => b.dayKey === dayKey && title.test(b.title))
      .map((b) => [b.startMin, b.endMin])

  it('sprint planning (stays put) holds work days and gaming (stays put) every day, and each receipt says which', async () => {
    await boot(at(0, 5, 30))
    await say('remember that sprint planning is always at 14:00')
    await say('remember that sprint planning takes 60 min')
    await say('remember that sprint planning stays put')
    expect(mew().at(-1)!.body).toContain('So I hold 14:00 for sprint planning on your work days.')
    await say('remember that gaming is always at 21:00')
    await say('remember that gaming takes 60 min')
    await say('remember that gaming stays put')
    expect(mew().at(-1)!.body).toContain('So I hold 21:00 for gaming each day.')
    await say('plan friday')
    expect(on(addDaysKey(MON, 4), /sprint planning/i)).toEqual([[840, 900]])
    expect(on(addDaysKey(MON, 4), /gaming/i)).toEqual([[1260, 1320]])
    await say('plan saturday')
    expect(on(addDaysKey(MON, 5), /sprint planning/i)).toEqual([])
    expect(on(addDaysKey(MON, 5), /gaming/i)).toEqual([[1260, 1320]])
  })
})
