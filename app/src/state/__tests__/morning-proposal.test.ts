/* PLANNER slice 6, through the REAL store: the morning day proposal. Once a
   day, after the morning brief, MEW proposes the day against its calendar in
   one message: the owner's standing shapes around the day's meetings, then
   the missing meals and breather (the #299 scaffold, folded in), each chip
   with its preview. The week changes only on a tap, and the tap applies
   exactly the ghosts it previewed, one undo step. Asked for ("plan my day",
   propose_day with apply), the day is set at once and the other shapes wait
   as chips. storeHarness fakes the adapters; the keyless floor unless a test
   scripts the model. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent, PrefPayload, PrefSpec } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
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

import { makeExecutor, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'
const TOMORROW = '2026-06-10'

const rule = (
  kind: PrefPayload['kind'],
  match: string,
  spec: PrefSpec,
  i: number
): MemoryEvent => ({
  id: `pref-${i}`,
  ts: TUE(7).getTime() + i,
  kind: 'preference',
  dayKey: TODAY,
  pref: { kind, match, value: match, stated: match, spec, source: 'stated' },
})
/** the owner's standing shapes: lunch somewhere 11:00–13:30 for 45–60 min,
    and 30–90 min of personal time starting 20:00–21:00 */
const SHAPES = [
  rule(
    'flex',
    'lunch',
    { t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: 11 * 60, latestStartMin: 13 * 60 + 30 },
    0
  ),
  rule(
    'flex',
    'personal time',
    { t: 'flex', minMin: 30, maxMin: 90, earliestStartMin: 20 * 60, latestStartMin: 21 * 60 },
    1
  ),
]
const MEETING: Block = {
  id: 'meet',
  title: 'Team meeting',
  tag: 'work',
  dayKey: TODAY,
  startMin: 12 * 60,
  endMin: 13 * 60 + 30,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  external: { calId: 'cal', eventId: 'e1' },
}

const boot = async (memory: MemoryEvent[], at = TUE(8)) => {
  vi.setSystemTime(at)
  await freshStore(useMew, { at, memory, blocks: [MEETING], pristine })
}
/** same storage, a fresh webview: the mid-day relaunch */
const restartAt = async (d: Date) => {
  vi.setSystemTime(d)
  useMew.setState(
    { ...pristine, lastTickDay: TODAY, nowMs: d.getTime(), lastActivityMs: d.getTime() },
    true
  )
  await useMew.getState().hydrate()
}
const tick = (d: Date) => {
  vi.setSystemTime(d)
  useMew.getState().tick()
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
const proposals = () => chat().filter((m) => m.choices?.some((c) => c.id === 'day-use'))
const shape = (
  bs: { title: string; dayKey: string; startMin: number; endMin: number; tag: string }[]
) => bs.map((b) => [b.title, b.dayKey, b.startMin, b.endMin, b.tag].join(' ')).sort()
const week = () => JSON.stringify(useMew.getState().blocks)
const added = (beforeIds: Set<string>) =>
  useMew.getState().blocks.filter((b) => !beforeIds.has(b.id))

const PROPOSAL =
  'Today has room for your maximums: about 8h 45m free around your blocks. A shape for today: lunch 11:00–12:00 · breather 13:30–13:45 · dinner 18:30–19:30 · personal time 20:00–21:30. Pick one and it lands; the day stays as it is until then.'

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 6 — the morning day proposal', () => {
  it('posts once a day, changes nothing until a tap, the tap applies exactly the previewed ghosts', async () => {
    await boot(SHAPES) // 08:00, before the 08:30 brief
    const before = week()
    const beforeIds = new Set(useMew.getState().blocks.map((b) => b.id))
    expect(proposals()).toHaveLength(0)

    tick(TUE(8, 31))
    expect(proposals()).toHaveLength(1)
    const msg = proposals()[0]
    /* one message, straight after the brief */
    const brief = chat().findIndex((m) => m.nudgeType === 'morning-brief')
    expect(brief).toBeGreaterThanOrEqual(0)
    expect(chat().indexOf(msg)).toBe(brief + 1)
    expect(msg.body).toBe(PROPOSAL)
    expect(msg.choices!.map((c) => c.label)).toEqual([
      'use this day',
      'at your minimums',
      'meals only',
      'keep the day as it is',
    ])
    expect(msg.choices!.every((c) => c.preview)).toBe(true)
    /* the meeting 12:00–13:30 puts lunch at 11:00 */
    const use = msg.choices!.find((c) => c.id === 'day-use')!
    expect(use.preview!.ghosts.find((g) => g.title === 'Lunch')).toMatchObject({
      kind: 'add',
      startMin: 11 * 60,
      endMin: 12 * 60,
    })
    expect(week()).toBe(before)
    expect(fakeDb.settings?.nudgeLastFired?.['day-proposal']?.key).toBe(TODAY)

    /* later ticks and a relaunch: still the one proposal, still the same week */
    tick(TUE(9, 0))
    tick(TUE(10, 0))
    await restartAt(TUE(10, 30))
    tick(TUE(10, 31))
    expect(proposals()).toHaveLength(1)
    expect(week()).toBe(before)

    /* the tap: exactly the ghosts it previewed, nothing else */
    await pick(proposals()[0], 'day-use')
    const now = added(beforeIds)
    expect(shape(now)).toEqual(
      shape(use.preview!.ghosts.map((g) => ({ ...g, tag: g.tag ?? '' }) as never))
    )
    expect(shape(now)).toEqual([
      `Breather ${TODAY} 810 825 rest`,
      `Dinner ${TODAY} 1110 1170 private`,
      `Lunch ${TODAY} 660 720 private`,
      `Personal time ${TODAY} 1200 1290 private`,
    ])
    expect(useMew.getState().blocks.filter((b) => beforeIds.has(b.id))).toEqual(JSON.parse(before))
    /* the meals and the breather are MEW's scaffolding (#123); the owner's shape is theirs */
    const by = Object.fromEntries(now.map((b) => [b.title, b.placedBy ?? null]))
    expect(by).toEqual({
      Lunch: 'sustenance',
      Dinner: 'sustenance',
      Breather: 'pacing',
      'Personal time': null,
    })
    expect(chat().at(-2)!.body).toBe(
      'Today is set: lunch 11:00–12:00 · breather 13:30–13:45 · dinner 18:30–19:30 · personal time 20:00–21:30. "undo that" takes it back in one step.'
    )
    /* the other shapes stay one tap away, as after "plan my day" */
    const others = chat().at(-1)!
    expect(others.body).toBe('Or shape today another way:')
    expect(others.choices!.map((c) => c.label)).toEqual([
      'at your minimums',
      'meals only',
      'keep the day as it is',
    ])
    await pick(others, 'day-min')
    expect(shape(added(beforeIds))).toEqual([
      `Dinner ${TODAY} 1110 1170 private`,
      `Lunch ${TODAY} 660 705 private`,
      `Personal time ${TODAY} 1200 1230 private`,
    ])
  })

  it('one a morning: a proposal the owner asked for before the brief stands, and the brief adds none', async () => {
    await boot(SHAPES) // 08:00, before the 08:30 brief
    await say('propose today')
    expect(proposals()).toHaveLength(1)
    /* measured from 08:00, so the fit has a little more room than the brief's */
    expect(proposals()[0].body).toBe(PROPOSAL.replace('about 8h 45m', '9h 15m'))

    tick(TUE(8, 31))
    expect(chat().some((m) => m.nudgeType === 'morning-brief')).toBe(true)
    expect(proposals()).toHaveLength(1)
    expect(fakeDb.settings?.nudgeLastFired?.['day-proposal']?.key).toBe(TODAY)

    /* a relaunch heals the key by the same chat, and it stays the one */
    await restartAt(TUE(9, 0))
    tick(TUE(9, 1))
    expect(proposals()).toHaveLength(1)
  })

  it('one a morning: a day set by "plan my day" before the brief takes no second proposal', async () => {
    await boot(SHAPES)
    await say('plan my day')
    expect(chat().at(-1)!.body).toBe('Or shape today another way:')
    const before = week()
    const said = chat().length

    tick(TUE(8, 31))
    const after = chat().slice(said)
    expect(after.some((m) => m.nudgeType === 'morning-brief')).toBe(true)
    expect(after.filter((m) => m.choices?.some((c) => c.reply === 'propose today again'))).toEqual(
      []
    )
    expect(week()).toBe(before)
  })

  it('one undo restores the day', async () => {
    await boot(SHAPES)
    tick(TUE(8, 31))
    const before = week()
    await pick(proposals()[0], 'day-use')
    expect(week()).not.toBe(before)
    await say('undo that')
    expect(week()).toBe(before)
  })

  it('a tap on a day that moved since: MEW says so and offers a fresh shape as its own message, and the week stays as MEW found it', async () => {
    await boot(SHAPES)
    tick(TUE(8, 31))
    /* the owner holds 11:00–12:00 for paperwork, where the proposal drew lunch */
    await runTool(
      'plan_blocks',
      {
        places: [
          { title: 'Paperwork', tag: 'work', dayOffset: 0, startMin: 11 * 60, durationMin: 60 },
        ],
      },
      await makeExecutor()
    )
    await flush()
    const before = week()
    const said = chat().length
    await pick(proposals()[0], 'day-use')
    /* MEW's line says the day changed, then the fresh proposal around the
       paperwork follows as MEW's own message; the owner's side holds only the
       tap (the picked chip), with nothing sent in their name */
    const after = chat().slice(said)
    expect(after.map((m) => m.role)).toEqual(['mew', 'mew'])
    expect(after[0].body).toBe(
      'Today changed since this shape was drawn, so everything stays as it is. Here is a fresh shape from the day as it stands.'
    )
    expect(after[1]).toBe(proposals()[1])
    expect(proposals()[0].choices!.find((c) => c.id === 'day-use')!.picked).toBe(true)
    expect(proposals()).toHaveLength(2)
    expect(week()).toBe(before)
    const fresh = proposals()[1].choices!.find((c) => c.id === 'day-use')!.preview!
    expect(fresh.ghosts.find((g) => g.title === 'Lunch')!.startMin).toBeGreaterThanOrEqual(
      13 * 60 + 30
    )
  })

  it('keyless, the chips are the reply: no proposal path shows the line written for a model', async () => {
    await boot(SHAPES)
    for (const ask of [
      'propose today',
      'propose tomorrow',
      'propose saturday',
      'propose today again',
    ]) {
      const said = chat().length
      await say(ask)
      const mew = chat()
        .slice(said)
        .filter((m) => m.role === 'mew')
      /* each ask posts its proposal, and MEW's words are the proposal's own */
      expect(
        mew.some((m) => m.choices?.some((c) => c.id === 'day-use')),
        ask
      ).toBe(true)
      expect(
        mew.filter((m) => /clickable chips|END your turn|owner's tap/.test(m.body)),
        ask
      ).toEqual([])
    }
  })

  it('"keep the day as it is" is answered in words that say so, and the week stays as it is', async () => {
    await boot(SHAPES)
    tick(TUE(8, 31))
    const before = week()
    const said = chat().length
    await pick(proposals()[0], 'day-keep')
    expect(
      chat()
        .slice(said)
        .map((m) => [m.role, m.body])
    ).toEqual([['mew', 'Today stays as it is; "propose today again" brings the shapes back.']])
    expect(week()).toBe(before)
  })

  it('keyless "plan my day: paperwork 1h, call the bank, gym": the day is set and every task goes in on it, one undo for all', async () => {
    await boot(SHAPES)
    const beforeIds = new Set(useMew.getState().blocks.map((b) => b.id))
    const before = week()
    await say('plan my day: paperwork 1h, call the bank, gym')
    const now = added(beforeIds)
    /* the shaped day, then each task the owner named, on today; none dropped */
    expect(now.map((b) => b.title).sort()).toEqual(
      ['Breather', 'Dinner', 'Lunch', 'Personal time', 'call the bank', 'gym', 'paperwork'].sort()
    )
    expect(now.every((b) => b.dayKey === TODAY)).toBe(true)
    const paperwork = now.find((b) => b.title === 'paperwork')!
    expect(paperwork.endMin - paperwork.startMin).toBe(60)
    const reply = chat()
      .filter((m) => m.role === 'mew' && / is set: /.test(m.body))
      .at(-1)!
    expect(reply.body).toMatch(/^Today is set: lunch 11:00–12:00 · /)
    expect(reply.body).toMatch(/paperwork/)
    expect(reply.body).toMatch(/"undo that" takes all of it back in one step\.$/)
    expect(useMew.getState().captures).toEqual([])
    await say('undo that')
    expect(week()).toBe(before)
  })

  it('a braindump on a day already set says the day holds its shapes, and its tasks land', async () => {
    await boot(SHAPES)
    await say('plan my day')
    const beforeIds = new Set(useMew.getState().blocks.map((b) => b.id))
    await say('plan my day: gym')
    expect(added(beforeIds).map((b) => b.title)).toEqual(['gym'])
    const reply = chat()
      .filter((m) => m.role === 'mew')
      .at(-1)!.body
    expect(reply).toMatch(
      /^Today already holds what your rules and meals ask of it\. Done — today .* is held for gym/
    )
    expect(reply).not.toMatch(/stays as it is/)
  })

  it('keyless braindump: a task with no time to be found goes to the inbox, and one undo takes it all back', async () => {
    await boot(SHAPES)
    const beforeIds = new Set(useMew.getState().blocks.map((b) => b.id))
    const before = week()
    /* thirty hours fits in no day, past the usual hours or beside other work */
    await say('plan my day: paperwork 1h, retreat 30h')
    expect(added(beforeIds).map((b) => b.title)).toContain('paperwork')
    expect(added(beforeIds).map((b) => b.title)).not.toContain('retreat')
    expect(useMew.getState().captures.map((c) => [c.title, c.durationMin])).toEqual([
      ['retreat', 30 * 60],
    ])
    /* MEW has just said where retreat stands, so no when-&-where offer follows */
    expect(chat().some((m) => m.nudgeType === 'when-where')).toBe(false)
    const reply = chat()
      .filter((m) => m.role === 'mew' && / is set: /.test(m.body))
      .at(-1)!
    expect(reply.body).toMatch(
      /"retreat" is in your inbox meanwhile\. "undo that" takes all of it back in one step\.$/
    )
    await say('undo that')
    expect(week()).toBe(before)
    expect(useMew.getState().captures).toEqual([])
  })

  it('works keyless: "plan my day" sets it and offers the others; "propose tomorrow" waits for a tap', async () => {
    await boot(SHAPES) // before the brief: the morning pass is still to come
    const beforeIds = new Set(useMew.getState().blocks.map((b) => b.id))
    await say('plan my day')
    expect(shape(added(beforeIds))).toEqual([
      `Breather ${TODAY} 810 825 rest`,
      `Dinner ${TODAY} 1110 1170 private`,
      `Lunch ${TODAY} 660 720 private`,
      `Personal time ${TODAY} 1200 1290 private`,
    ])
    const others = chat().at(-1)!
    /* the receipt lists the other shapes once; their chips follow with a lead */
    expect(others.body).toBe('Or shape today another way:')
    expect(others.choices!.map((c) => c.label)).toEqual([
      'at your minimums',
      'meals only',
      'keep the day as it is',
    ])
    const reply = chat()[chat().indexOf(others) - 1]
    expect(reply.body).toBe(
      'Today is set: lunch 11:00–12:00 · breather 13:30–13:45 · dinner 18:30–19:30 · personal time 20:00–21:30. The other options, one tap away on screen: at your minimums (lunch 11:00–11:45 · dinner 18:30–19:30 · personal time 20:00–20:30); meals only (lunch 11:00–11:45 · dinner 18:30–19:30). "undo that" takes it back in one step.'
    )
    expect(chat().filter((m) => m.body.includes('at your minimums ('))).toHaveLength(1)

    /* an alternate takes the set day's pieces back first, then lands its own */
    await pick(others, 'day-min')
    expect(shape(added(beforeIds))).toEqual([
      `Dinner ${TODAY} 1110 1170 private`,
      `Lunch ${TODAY} 660 705 private`,
      `Personal time ${TODAY} 1200 1230 private`,
    ])
    await say('undo that')
    expect(shape(added(beforeIds))).toHaveLength(4)

    /* asked to propose, it offers and waits */
    const set = week()
    await say('propose tomorrow')
    const tomorrow = proposals().at(-1)!
    expect(tomorrow.body).toMatch(/^Tomorrow has room/)
    expect(tomorrow.choices!.find((c) => c.id === 'day-use')!.preview!.ghosts[0].dayKey).toBe(
      TOMORROW
    )
    expect(week()).toBe(set)
  })

  it('an alternate after a set day survives a relaunch without the set day pieces', async () => {
    await boot(SHAPES)
    const beforeIds = new Set(useMew.getState().blocks.map((b) => b.id))
    await say('plan my day')
    await pick(chat().at(-1)!, 'day-min')
    const picked = shape(added(beforeIds))
    expect(picked).toEqual([
      `Dinner ${TODAY} 1110 1170 private`,
      `Lunch ${TODAY} 660 705 private`,
      `Personal time ${TODAY} 1200 1230 private`,
    ])
    /* storage holds the day as the alternate set it: one lunch, one dinner */
    await restartAt(TUE(9))
    expect(shape(added(beforeIds))).toEqual(picked)
  })

  it('a proposal tapped after the owner put in their own lunch lands no second lunch', async () => {
    await boot(SHAPES)
    tick(TUE(8, 31))
    const msg = proposals()[0]
    /* the owner's own lunch, later in the day, in free air of the proposal's */
    const own: Block = {
      ...MEETING,
      id: 'own-lunch',
      title: 'Lunch with Sam',
      startMin: 14 * 60,
      endMin: 14 * 60 + 30,
      external: undefined,
      tag: 'private',
    }
    useMew.setState({ blocks: [...useMew.getState().blocks, own] })
    await pick(msg, 'day-use')
    const lunches = useMew.getState().blocks.filter((b) => /lunch/i.test(b.title))
    expect(lunches.map((b) => b.title)).toEqual(['Lunch with Sam'])
    /* task 96: the lunch rule's piece reads the day as the draw does, so the
       line names what holds it */
    expect(
      chat().some((m) =>
        m.body.startsWith(
          'Today already holds Lunch with Sam 14:00–14:30, so everything stays as it is.'
        )
      )
    ).toBe(true)
  })

  it('an alternate leaves a set piece the owner renamed where it is', async () => {
    await boot(SHAPES)
    await say('plan my day')
    const others = chat().at(-1)!
    useMew.setState({
      blocks: useMew
        .getState()
        .blocks.map((b) => (b.title === 'Personal time' ? { ...b, title: 'Reading' } : b)),
    })
    await pick(others, 'day-min')
    const titles = useMew.getState().blocks.map((b) => b.title)
    expect(titles).toContain('Reading')
    expect(titles.filter((t) => t === 'Lunch')).toHaveLength(1)
    expect(chat().some((m) => m.body.startsWith('Today changed since this shape was drawn'))).toBe(
      true
    )
  })

  it('propose_day({apply:true}) acts when the owner asked in that turn and returns the alternates', async () => {
    await boot(SHAPES)
    useMew.getState().updateSettings({ modelLocation: 'local' }) // the scripted model path
    const beforeIds = new Set(useMew.getState().blocks.map((b) => b.id))
    let result = ''
    scriptedModel.chunks = ['done, today is set.']
    scriptedModel.midTurn = async (exec) => {
      result = await exec.proposeDay({ dayOffset: 0, apply: true })
    }
    await say('plan my day around the meeting')
    expect(result).toBe(
      'Today is set: lunch 11:00–12:00 · breather 13:30–13:45 · dinner 18:30–19:30 · personal time 20:00–21:30. The other options, one tap away on screen: at your minimums (lunch 11:00–11:45 · dinner 18:30–19:30 · personal time 20:00–20:30); meals only (lunch 11:00–11:45 · dinner 18:30–19:30). "undo that" takes it back in one step.'
    )
    expect(added(beforeIds)).toHaveLength(4)
    /* the alternates land after the reply, as the turn's own other options */
    const reply = chat().findIndex((m) => m.role === 'mew' && m.body === 'done, today is set.')
    const others = chat().findIndex((m) => m.body === 'Or shape today another way:')
    expect(reply).toBeGreaterThanOrEqual(0)
    expect(others).toBeGreaterThan(reply)

    /* apply false (MEW's own offer) posts and changes nothing */
    const set = week()
    const offered = await runTool('propose_day', { dayOffset: 1 }, await makeExecutor())
    expect(offered).toMatch(
      /^The options are on screen as clickable chips: the proposal for tomorrow/
    )
    expect(week()).toBe(set)
  })

  it('with no planner preferences, the meals the morning used to place are offered instead', async () => {
    await boot([])
    const before = week()
    tick(TUE(8, 31))
    const msg = proposals()[0]
    expect(msg.body).toBe(
      'Today has room: about 10h 45m free around your blocks. A shape for today: lunch 14:00–14:45 · dinner 19:00–20:00. Pick one and it lands; the day stays as it is until then.'
    )
    expect(msg.choices!.map((c) => c.label)).toEqual(['use this day', 'keep the day as it is'])
    expect(week()).toBe(before)
    expect(chat().some((m) => m.role === 'tool')).toBe(false)
    await pick(msg, 'day-use')
    const meals = useMew.getState().blocks.filter((b) => b.id !== 'meet')
    expect(meals.map((b) => [b.title, b.startMin, b.endMin, b.placedBy])).toEqual([
      ['Lunch', 14 * 60, 14 * 60 + 45, 'sustenance'],
      ['Dinner', 19 * 60, 20 * 60, 'sustenance'],
    ])
  })

  it('a day with nothing to propose stays quiet, and the key still burns; a lost proposal re-arms on relaunch', async () => {
    await boot([])
    useMew.getState().updateSettings({ sustenance: 'off' })
    const chatBefore = chat().length
    tick(TUE(8, 31))
    expect(proposals()).toHaveLength(0)
    expect(
      chat()
        .slice(chatBefore)
        .every((m) => m.role === 'nudge')
    ).toBe(true)
    expect(fakeDb.settings?.nudgeLastFired?.['day-proposal']?.key).toBe(TODAY)

    /* the crash window: the key persisted, the message never reached disk */
    useMew.getState().updateSettings({ sustenance: 'on' })
    await restartAt(TUE(9, 0))
    tick(TUE(9, 1))
    expect(proposals()).toHaveLength(1)
    await restartAt(TUE(9, 30))
    tick(TUE(9, 31))
    expect(proposals()).toHaveLength(1)
  })
})

/* Task 84: on a day already set, "propose today again" offers the shapes it
   did not take, as the morning tap does: the planner reads the pieces MEW set
   as its own, each chip takes them back first, and what the owner placed by
   hand stays put. */
describe('task 84 — "propose today again" on a set day', () => {
  const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
  /* the owner's own block, placed by hand */
  const OWN: Block = {
    id: 'own',
    title: 'Call the bank',
    tag: 'private',
    dayKey: TODAY,
    startMin: 16 * 60,
    endMin: 16 * 60 + 30,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  }
  const SET =
    'Today is set: lunch 11:00–12:00 · breather 13:30–13:45 · dinner 18:30–19:30 · personal time 20:00–21:30.'
  const setDay = async () => {
    vi.setSystemTime(TUE(8))
    await freshStore(useMew, { at: TUE(8), memory: SHAPES, blocks: [MEETING, OWN], pristine })
    await say('plan my day')
    expect(chat().at(-2)!.body.startsWith(SET)).toBe(true)
  }
  const mine = () => useMew.getState().blocks.filter((b) => b.estimateSource === 'mew')
  const theirs = () => useMew.getState().blocks.filter((b) => b.estimateSource !== 'mew')

  it('says the day is set and offers the shapes it did not take, each taking the set pieces back first; the week stays as it is', async () => {
    await setDay()
    const before = week()
    const pieces = mine()
      .map((b) => b.id)
      .sort()
    await say('propose today again')
    const offer = chat().at(-1)!
    expect(offer.body).toBe(`${SET} Or shape today another way:`)
    expect(offer.body).not.toMatch(NEGATION)
    expect(offer.choices!.map((c) => [c.id, c.label, c.reply])).toEqual([
      ['day-min', 'at your minimums', 'propose today again'],
      ['day-meals', 'meals only', 'propose today again'],
      ['day-keep', 'keep the day as it is', 'ok, keep it as it is'],
    ])
    for (const c of offer.choices!.slice(0, 2)) {
      const ghosts = c.preview!.ghosts
      expect(
        ghosts
          .filter((g) => g.kind === 'remove')
          .map((g) => g.blockId)
          .sort()
      ).toEqual(pieces)
      expect(ghosts.some((g) => g.blockId === 'own' || g.blockId === 'meet')).toBe(false)
    }
    /* keyless, the chips are the reply: no line written for a model */
    expect(chat().some((m) => m.body.includes('clickable chips'))).toBe(false)
    expect(week()).toBe(before)
  })

  it('a tap on one replaces the set pieces, and what the owner placed stays as it was', async () => {
    await setDay()
    const own = theirs()
    await say('propose today again')
    await pick(chat().at(-1)!, 'day-min')
    expect(shape(mine())).toEqual([
      `Dinner ${TODAY} 1110 1170 private`,
      `Lunch ${TODAY} 660 705 private`,
      `Personal time ${TODAY} 1200 1230 private`,
    ])
    expect(theirs()).toEqual(own)
  })

  it('one undo returns the first shape', async () => {
    await setDay()
    const first = week()
    await say('propose today again')
    await pick(chat().at(-1)!, 'day-min')
    expect(week()).not.toBe(first)
    await say('undo that')
    expect(week()).toBe(first)
  })

  it('after a restart the day holds one shape, on disk too', async () => {
    await setDay()
    await say('propose today again')
    await pick(chat().at(-1)!, 'day-min')
    expect(shape(mine())).toEqual([
      `Dinner ${TODAY} 1110 1170 private`,
      `Lunch ${TODAY} 660 705 private`,
      `Personal time ${TODAY} 1200 1230 private`,
    ])
    const now = shape(useMew.getState().blocks)
    await restartAt(TUE(9))
    expect(shape(useMew.getState().blocks)).toEqual(now)
    expect(shape([...fakeDb.blocks.values()] as Block[])).toEqual(now)
    expect(mine().filter((b) => b.title === 'Lunch')).toHaveLength(1)
  })

  it('asked again after a tap, it offers the shapes that tap left', async () => {
    await setDay()
    await say('propose today again')
    await pick(chat().at(-1)!, 'day-min')
    await say('propose today again')
    const offer = chat().at(-1)!
    expect(offer.body).toBe(
      'Today is set: lunch 11:00–11:45 · dinner 18:30–19:30 · personal time 20:00–20:30. Or shape today another way:'
    )
    expect(offer.choices!.map((c) => c.id)).toEqual(['day-use', 'day-meals', 'day-keep'])
    /* the tap on this list leaves no second list behind it */
    const said = chat().length
    await pick(offer, 'day-use')
    expect(
      chat()
        .slice(said)
        .filter((m) => m.choices?.length)
    ).toEqual([])
    expect(shape(mine())).toEqual([
      `Breather ${TODAY} 810 825 rest`,
      `Dinner ${TODAY} 1110 1170 private`,
      `Lunch ${TODAY} 660 720 private`,
      `Personal time ${TODAY} 1200 1290 private`,
    ])
  })

  it('a day whose pieces the owner placed by hand keeps them: the reply says the day holds its shapes', async () => {
    await setDay()
    useMew.setState({
      blocks: useMew
        .getState()
        .blocks.map(({ setBy: _laid, ...b }) => ({ ...b, estimateSource: 'user' as const })),
    })
    const before = week()
    await say('propose today again')
    expect(chat().at(-1)!.body).toBe(
      'Today already holds what your rules and meals ask of it, so the day stays as it is.'
    )
    expect(chat().at(-1)!.choices).toBeUndefined()
    expect(week()).toBe(before)
  })

  /* review M1: a roll stamps `estimateSource: 'mew'` on the owner's own
     work, so what a shape laid is read from its own mark (`setBy`) */
  const offerOn = async (owners: Block) => {
    vi.setSystemTime(TUE(8))
    await freshStore(useMew, { at: TUE(8), memory: SHAPES, blocks: [MEETING, owners], pristine })
    await say('plan my day')
    const laid = mine().filter((b) => b.id !== owners.id)
    expect(laid.length, 'the day was set').toBeGreaterThan(0)
    await say('propose today again')
    const offer = chat().at(-1)!
    const chips = (offer.choices ?? []).filter((c) => c.id !== 'day-keep')
    expect(chips.length, 'the other shapes are offered').toBeGreaterThan(0)
    return { offer, chips }
  }

  it("an owner's block MEW rolled onto the day stands in the other shapes: no preview lays a piece across it, and a tap lands", async () => {
    /* the owner's deck, its rest parked at 20:00 by MEW before the day was set */
    const DECK: Block = {
      ...OWN,
      id: 'deck',
      title: 'Q3 deck',
      tag: 'work',
      startMin: 20 * 60,
      endMin: 21 * 60,
      estimateSource: 'mew',
    }
    const { offer, chips } = await offerOn(DECK)
    const across = (g: { kind: string; startMin: number; endMin: number }) =>
      g.kind === 'add' && g.startMin < DECK.endMin && DECK.startMin < g.endMin
    expect(chips.filter((c) => c.preview!.ghosts.some(across)).map((c) => c.id)).toEqual([])
    expect(chips.some((c) => c.preview!.ghosts.some((g) => g.blockId === 'deck'))).toBe(false)
    const before = week()
    await pick(offer, chips[0].id)
    expect(chat().some((m) => m.body.includes('changed since this shape was drawn'))).toBe(false)
    expect(week(), 'the tap lands').not.toBe(before)
    expect(useMew.getState().blocks.find((b) => b.id === 'deck')).toMatchObject({
      title: 'Q3 deck',
      startMin: 20 * 60,
      endMin: 21 * 60,
      status: 'open',
    })
  })

  it("an owner's lunch MEW rolled onto the day stays theirs: no chip takes it back", async () => {
    const LUNCH: Block = {
      ...OWN,
      id: 'own-lunch',
      title: 'Lunch',
      startMin: 11 * 60,
      endMin: 12 * 60,
      estimateSource: 'mew',
    }
    const { chips } = await offerOn(LUNCH)
    expect(
      chips
        .filter((c) =>
          c.preview!.ghosts.some((g) => g.kind === 'remove' && g.blockId === 'own-lunch')
        )
        .map((c) => c.id)
    ).toEqual([])
  })

  /* review m1: the tap guard that keeps a set day's list from a second one
     covers the morning tap's follow-up list too, whose chips take the first
     tap's pieces back (slice 6): a tap there posts no further list */
  it("a tap on the morning proposal's follow-up list posts no further list", async () => {
    await boot(SHAPES)
    tick(TUE(8, 31))
    await pick(proposals()[0], 'day-min')
    const others = chat().at(-1)!
    expect(others.body).toBe('Or shape today another way:')
    expect(others.choices!.map((c) => c.id)).toContain('day-use')
    const firstTap = week()
    const said = chat().length
    await pick(others, 'day-use')
    expect(week(), 'the tap lands').not.toBe(firstTap)
    expect(
      chat()
        .slice(said)
        .filter((m) => m.choices?.length)
    ).toEqual([])
  })
})
