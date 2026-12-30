/* PLANNER slice 5, through the REAL store: plan_blocks no longer needs a day.
   Places that name no day go through planAcross together, so several
   sessions of one activity take a day each, inside the owner's weekly budget;
   a place that names its day keeps it; and a slot MEW picks that a planner
   rule has something to say about lands with that note and the best slot the
   rules say nothing about as its one-tap alternative, with a preview.
   Keyless; storeHarness fakes the adapters. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload, PrefSpec } from '../../domain/types'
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

import { makeExecutor, useMew } from '../store'
import { MEW_TOOLS, runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const TUE = new Date(2026, 5, 9, 8, 0) // Tuesday, June 9, 08:00
const TODAY = '2026-06-09'

const rule = (
  kind: PrefPayload['kind'],
  match: string,
  spec: PrefSpec,
  i: number
): MemoryEvent => ({
  id: `pref-${i}`,
  ts: TUE.getTime() - 1000 + i,
  kind: 'preference',
  dayKey: TODAY,
  pref: { kind, match, value: match, stated: match, spec, source: 'stated' },
})
const boot = async (memory: MemoryEvent[] = [], blocks: Block[] = []) => {
  vi.setSystemTime(TUE)
  await freshStore(useMew, { at: TUE, memory, blocks, settings: { sustenance: 'off' }, pristine })
}
const plan = async (places: Record<string, unknown>[]) => {
  const out = await runTool('plan_blocks', { places }, makeExecutor())
  await settle((ms) => vi.advanceTimersByTime(ms))
  return out
}
const titled = (t: string) =>
  useMew
    .getState()
    .blocks.filter((b) => b.title === t)
    .sort((a, b) => a.dayKey.localeCompare(b.dayKey))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 5 — MEW picks the day', () => {
  it('plan_blocks asks for a title and a tag; the day is the owner’s to name or MEW’s to pick', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'plan_blocks')!
    const items = (tool.parameters as { properties: { places: { items: { required: string[] } } } })
      .properties.places.items
    expect(items.required).toEqual(['title', 'tag'])
  })

  it('three day-less sessions of one activity take three days', async () => {
    await boot()
    const one = { title: 'Personal time', tag: 'private', durationMin: 60 }
    await plan([one, one, one])
    const days = titled('Personal time').map((b) => b.dayKey)
    expect(days).toHaveLength(3)
    expect(new Set(days).size).toBe(3)
  })

  it('inside the weekly cap: the session past it this week goes to the next', async () => {
    await boot([rule('budget', 'personal time', { t: 'budget', unit: 'min', cap: 120 }, 0)])
    const one = { title: 'Personal time', tag: 'private', durationMin: 60 }
    await plan([one, one, one])
    const days = titled('Personal time').map((b) => b.dayKey)
    expect(days).toHaveLength(3)
    expect(days.filter((d) => d <= '2026-06-14')).toHaveLength(2)
    expect(days.filter((d) => d >= '2026-06-15')).toHaveLength(1)
  })

  it('a place that names its day keeps it', async () => {
    await boot()
    await plan([{ title: 'Paperwork', tag: 'work', durationMin: 60, dayOffset: 2 }])
    expect(titled('Paperwork').map((b) => b.dayKey)).toEqual(['2026-06-11'])
  })

  it('a pick a rule speaks about lands with its note, and the clean slot waits one tap away', async () => {
    const held: Block = {
      id: 'held',
      title: 'Workshop',
      tag: 'work',
      dayKey: TODAY,
      startMin: 14 * 60,
      endMin: 17 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
      external: { calId: 'cal', eventId: 'w1' },
    }
    await boot(
      [
        rule(
          'flex',
          'paperwork',
          { t: 'flex', minMin: 30, maxMin: 60, earliestStartMin: 14 * 60, latestStartMin: 16 * 60 },
          0
        ),
      ],
      [held]
    )
    const out = await plan([{ title: 'Paperwork', tag: 'work', durationMin: 60, dayOffset: 0 }])
    const [pw] = titled('Paperwork')
    expect(pw.dayKey).toBe(TODAY)
    expect(out).toContain('starts outside your 14:00–16:00 window for paperwork')
    expect(out).toContain('the other option is tomorrow 14:00–15:00, one tap away on screen')
    const offer = useMew
      .getState()
      .chat.filter((m) => m.choices?.length)
      .at(-1)!
    const alt = offer.choices!.find((c) => c.id === 'alt')!
    expect(alt.preview?.ghosts[0]).toMatchObject({
      kind: 'move',
      blockId: pw.id,
      dayKey: '2026-06-10',
      startMin: 14 * 60,
    })
  })

  it('suggest_slots names what a planner rule says beside each slot', async () => {
    const hour: Block = {
      id: 'pw-mon',
      title: 'Paperwork',
      tag: 'work',
      dayKey: TODAY,
      startMin: 9 * 60,
      endMin: 10 * 60,
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    /* an hour of paperwork in each week the oracle reads: every slot passes a cap */
    const weeks = [hour, { ...hour, id: 'pw-next', dayKey: '2026-06-15' }]
    await boot([rule('budget', 'paperwork', { t: 'budget', unit: 'min', cap: 60 }, 0)], weeks)
    const out = await runTool(
      'suggest_slots',
      { title: 'Paperwork', tag: 'work', durationMin: 60 },
      makeExecutor()
    )
    expect(out).toMatch(/^Best slots for "Paperwork", highest first: tomorrow /)
    expect(out).toContain('; takes paperwork past your 1h a week)')
  })
})
