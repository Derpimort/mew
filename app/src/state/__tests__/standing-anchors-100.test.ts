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
const boot = async (when: Date) => {
  vi.setSystemTime(when)
  await freshStore(useMew, {
    at: when,
    memory: [],
    blocks: CALENDAR,
    /* the work calendar is connected, so its events stay calendar events */
    settings: {
      calendars: [{ id: 'cal', name: 'Work', who: 'me', provider: 'ics', kind: 'import' }],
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
    expect(set.body).toMatch(/fitness 5:45–6:45 starts before your day begins at 8:00/)
    /* the first time, the line says why (ruling 4386) */
    const WHY = 'Fitness is in your priorities, so I hold 5:45 for it each day.'
    expect(set.body).toContain(WHY)
    const others = chat().at(-1)!
    const start = others.choices!.find((c) => c.id === 'day-start')!
    expect(start.label).toBe('start my day at 5:45')
    await pick(others, 'day-start')
    expect(useMew.getState().settings.plannableHours.startMin).toBe(345)
    expect(mew().at(-1)!.body).toBe(
      'Your day now begins at 5:45. Settings, under Plannable day, holds your hours.'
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
