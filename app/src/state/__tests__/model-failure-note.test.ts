/* PLANNER slice 1 (manager note #1817): when a model transport knows the step
   that fixes its failure (the ACCESS lane's sign-in, install and usage-limit
   lines), it writes that line on the error as `mewNote`, and the keyless floor's
   aside reads it. Every other error keeps today's wording. Through the REAL
   store; the scripted local model throws mid-turn. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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

import { setLoggerSink } from '../../adapters/logger'
import { mewNoteOf, useMew } from '../store'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)

const boot = async () => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [
      {
        id: 'paper',
        title: 'Paperwork',
        tag: 'private',
        dayKey: '2026-06-10',
        startMin: 14 * 60,
        endMin: 15 * 60,
        protected: false,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      },
    ],
    settings: { sustenance: 'off', modelLocation: 'local' },
    pristine,
  })
}
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
const asides = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew' && /^\(.*\)$/.test(m.body))
    .map((m) => m.body)

/* every line the app-wide logger writes, by level */
let logged: { level: string; head: string }[] = []
const adapterLines = (level: string) =>
  logged.filter((line) => line.level === level && line.head.includes('store/model/adapter'))

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
  logged = []
  const record =
    (level: string) =>
    (...args: unknown[]) =>
      logged.push({ level, head: String(args[0]) })
  setLoggerSink({
    error: record('error'),
    warn: record('warn'),
    info: record('info'),
    debug: record('debug'),
  })
})
afterEach(() => {
  setLoggerSink(null)
  vi.useRealTimers()
})

describe('mewNoteOf — a transport’s own line', () => {
  it('reads a written note, trimmed, its closing period dropped; null for everything else', () => {
    const err = (mewNote: unknown) => Object.assign(new Error('x'), { mewNote })
    expect(mewNoteOf(err('Sign in to your plan in Settings.  '))).toBe(
      'Sign in to your plan in Settings'
    )
    expect(mewNoteOf(err('  '))).toBeNull()
    expect(mewNoteOf(err(42))).toBeNull()
    expect(mewNoteOf(new Error('offline'))).toBeNull()
    expect(mewNoteOf(null)).toBeNull()
    expect(mewNoteOf('a string')).toBeNull()
  })
})

describe('the keyless floor’s aside after a model failure', () => {
  it('an error carrying mewNote speaks its own line', async () => {
    await boot()
    scriptedModel.midTurn = () => {
      throw Object.assign(new Error('signed out'), {
        mewNote: 'Your plan is signed out: sign in again in Settings.',
      })
    }
    await useMew.getState().speak('what is on today')
    await tick()
    expect(asides()).toEqual([
      '(Your plan is signed out: sign in again in Settings — I handled this one myself.)',
    ])
    /* a handled, owner-facing line is an outcome, logged below error level */
    expect(adapterLines('error')).toEqual([])
    expect(adapterLines('info')).toHaveLength(1)
  })

  it('every other error keeps today’s wording', async () => {
    await boot()
    scriptedModel.midTurn = () => {
      throw new Error('socket closed')
    }
    await useMew.getState().speak('what is on today')
    await tick()
    expect(asides()).toEqual(['(the model was out of reach just now — I handled this myself.)'])
    /* an unexplained failure stays an error, so its cause shows in devtools */
    expect(adapterLines('error')).toHaveLength(1)
  })
})
