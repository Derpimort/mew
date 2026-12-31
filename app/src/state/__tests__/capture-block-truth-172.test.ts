/* Task 172: quick capture and keyless blocks keep what the owner typed.
   Through the real store; storeHarness fakes the adapters. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fmtTime } from '../../domain/time'
import type { MemoryEvent, Tag } from '../../domain/types'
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
const NOW = new Date(2026, 5, 9, 9, 40)
const TOMORROW = '2026-06-10'
const TEAM_RULE: MemoryEvent = {
  id: 'team-review-rule',
  ts: NOW.getTime() - 86_400_000,
  kind: 'preference',
  dayKey: '2026-06-08',
  pref: {
    kind: 'priority',
    match: 'Team review',
    value: 'Team review is private',
    stated: 'Team review is private',
    spec: { t: 'priority', rank: 1, tag: 'private' },
  },
}

async function boot(memory: MemoryEvent[] = []) {
  vi.setSystemTime(NOW)
  await freshStore(useMew, { at: NOW, settings: { sustenance: 'off' }, pristine })
  for (let i = 0; i < 3; i++) useMew.getState().advanceOnboarding()
  useMew.getState().endOnboardingEmpty()
  for (const event of memory) await useMew.getState().saveStandingPref(event.pref!)
}

async function say(text: string) {
  await useMew.getState().speak(text)
  await settle((ms) => vi.advanceTimersByTime(ms))
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('quick capture takes the tag its words and rules give', () => {
  it.each<[string, Tag, MemoryEvent[]?]>([
    ['Football training', 'health'],
    ['Morning run', 'health'],
    ['Workout - legs', 'health'],
    ['Exercise the dog', 'health'],
    ['Security training', 'work'],
    ['Exercise the release checklist', 'work'],
    ['Team review', 'private', [TEAM_RULE]],
  ])('%s keeps its tag, and the Placed line keeps its words', async (title, tag, memory) => {
    await boot(memory)
    const result = useMew.getState().quickCapture(title, true)
    const placed = useMew.getState().blocks.find((b) => b.title === title)
    expect(placed?.tag).toBe(tag)
    expect(placed).toBeDefined()
    expect(result).toEqual({
      kind: 'placed',
      message: `Placed: ${title} ${fmtTime(placed!.startMin)}–${fmtTime(placed!.endMin)} today`,
    })
  })
})

describe('a keyless block keeps its title as typed', () => {
  it.each<[string, string, Tag, number, number]>([
    [
      'block Training plan for new hires at 10:00 tomorrow',
      'Training plan for new hires',
      'work',
      600,
      660,
    ],
    ['block Morning run at 7:00 tomorrow', 'Morning run', 'health', 420, 480],
    ['add Evening walk at 18:00 tomorrow', 'Evening walk', 'private', 1080, 1140],
    ['add Weekly plan review at 11:00 tomorrow', 'Weekly plan review', 'work', 660, 720],
    ['block "Morning run" at 7:00 tomorrow', 'Morning run', 'health', 420, 480],
    ['add “Evening walk” at 18:00 tomorrow', 'Evening walk', 'private', 1080, 1140],
    ['block reading tomorrow morning', 'reading', 'private', 540, 720],
  ])('%s', async (text, title, tag, startMin, endMin) => {
    await boot()
    await say(text)
    const placed = useMew.getState().blocks.map((b) => ({
      title: b.title,
      tag: b.tag,
      dayKey: b.dayKey,
      startMin: b.startMin,
      endMin: b.endMin,
    }))
    expect(placed).toEqual([{ title, tag, dayKey: TOMORROW, startMin, endMin }])
    const receipt = useMew
      .getState()
      .chat.filter((m) => m.role === 'mew')
      .find((m) => m.body.startsWith('Done —'))
    expect(receipt?.body).toContain(`held for ${title}`)
  })
})
