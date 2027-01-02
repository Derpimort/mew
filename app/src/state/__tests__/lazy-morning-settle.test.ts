/* PERF 23: the morning queue's settle loads on its first flush. Each case
   starts a cold module registry and awaits tick(), never a timer. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { dayKey } from '../../domain/time'
import { NOT_LOADED } from '../firstUse'

const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const AT = new Date(2026, 5, 9, 8, 40)
const QUEUED: ChatMessage = {
  id: 'queued',
  role: 'nudge',
  nudgeType: 'learn-offer',
  body: 'A note for this morning',
  ts: new Date(2026, 5, 9, 8, 0).getTime(),
}
const chunk = { loads: 0, fail: false }

type Store = typeof import('../store')
let useMew: Store['useMew']

beforeEach(async () => {
  vi.useFakeTimers()
  vi.resetModules()
  chunk.loads = 0
  chunk.fail = false
  vi.doMock('../../domain/nudges/morningSettle', async (importOriginal) => {
    chunk.loads++
    if (chunk.fail) throw new TypeError('Failed to fetch dynamically imported module')
    return importOriginal()
  })
  fakeDb.reset()
  ;({ useMew } = await import('../store'))
  const pristine = useMew.getState()
  vi.setSystemTime(AT)
  fakeDb.settings = { ...pristine.settings }
  useMew.setState(
    {
      ...pristine,
      hydrated: true,
      queuedNudges: [QUEUED],
      lastTickDay: dayKey(AT),
      nowMs: AT.getTime(),
      lastActivityMs: AT.getTime(),
    },
    true
  )
})

afterEach(() => {
  vi.doUnmock('../../domain/nudges/morningSettle')
  vi.useRealTimers()
})

describe('the morning settle, cold', () => {
  it('the first flush loads the settle and posts the queued note', async () => {
    expect(dayKey(new Date(useMew.getState().nowMs))).toBe('2026-06-09')
    expect(useMew.getState().queuedNudges).toEqual([QUEUED])
    await useMew.getState().tick()
    expect(chunk.loads).toBe(1)
    expect(useMew.getState().queuedNudges).toEqual([])
    expect(useMew.getState().chat.map((m) => m.body)).toContain(QUEUED.body)
  })

  it('ticks sharing the first load post the queued note once', async () => {
    await Promise.all([useMew.getState().tick(), useMew.getState().tick()])
    expect(chunk.loads).toBe(1)
    expect(useMew.getState().queuedNudges).toEqual([])
    expect(useMew.getState().chat.filter((m) => m.body === QUEUED.body)).toHaveLength(1)
  })

  it('with the settle in, a tick that is not awaited has posted before it returns', async () => {
    await useMew.getState().tick()
    useMew.setState({ queuedNudges: [QUEUED] })
    void useMew.getState().tick()
    expect(useMew.getState().queuedNudges).toEqual([])
    expect(useMew.getState().chat.map((m) => m.body)).toContain(QUEUED.body)
  })

  it('ticks sharing a failed load post the reload line once', async () => {
    chunk.fail = true
    await Promise.all([useMew.getState().tick(), useMew.getState().tick()])
    expect(useMew.getState().queuedNudges).toEqual([QUEUED])
    expect(useMew.getState().chat.filter((m) => m.body === NOT_LOADED.morning)).toHaveLength(1)
  })

  it('a failed load leaves the queue intact with the reload line; the next tick retries', async () => {
    chunk.fail = true
    await useMew.getState().tick()
    expect(useMew.getState().queuedNudges).toEqual([QUEUED])
    expect(useMew.getState().chat.map((m) => m.body)).not.toContain(QUEUED.body)
    const line = useMew.getState().chat.find((m) => m.body === NOT_LOADED.morning)!
    expect(line).toMatchObject({ nudgeType: 'reload', body: NOT_LOADED.morning })
    expect
      .soft(line.body)
      .toBe(
        'Your morning brief is one reload away: reloading MEW brings it, with your week and chats as they are.'
      )
    expect(line.actions).toEqual([{ id: 'reload', label: 'reload MEW', kind: 'primary' }])
    expect(line.body).not.toMatch(NEGATION)

    chunk.fail = false
    await useMew.getState().tick()
    expect(chunk.loads).toBe(2)
    expect(useMew.getState().queuedNudges).toEqual([])
    expect(useMew.getState().chat.map((m) => m.body)).toContain(QUEUED.body)
    expect(useMew.getState().chat.find((m) => m.id === line.id)?.resolved).toBe(
      'the morning notes are checked'
    )
  })

  it('a retry that lets a stale note go says the notes are checked', async () => {
    const stale = { ...QUEUED, nudgeType: 'heads-up' as const, payload: { blockId: 'gone' } }
    useMew.setState({ queuedNudges: [stale] })
    chunk.fail = true
    await useMew.getState().tick()
    const line = useMew.getState().chat.find((m) => m.body === NOT_LOADED.morning)!

    chunk.fail = false
    await useMew.getState().tick()
    expect(useMew.getState().queuedNudges).toEqual([])
    expect(useMew.getState().chat.map((m) => m.body)).not.toContain(stale.body)
    expect(useMew.getState().chat.find((m) => m.id === line.id)?.resolved).toBe(
      'the morning notes are checked'
    )
  })
})
