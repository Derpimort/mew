/* Task 158, through the REAL store: a budget named for a tag ("at most 20h of
   work a week") counts the blocks that carry the tag, not the titles that say
   the word. A budget named for a title (paperwork, gym) still counts by title,
   a tag set by hand counts where the owner put it, what the life pass keeps
   apart from work (#299) is not work, and the plan's "hour-plus work block"
   count reads the same blocks. Keyless; storeHarness fakes the adapters. */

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
import { runTool } from '../../adapters/model/tools'

const pristine = useMew.getState()
const NOW = new Date(2026, 5, 9, 8, 0) // Tuesday, June 9, 08:00
const [MON, TUE, WED, THU, FRI] = [
  '2026-06-08',
  '2026-06-09',
  '2026-06-10',
  '2026-06-11',
  '2026-06-12',
]

let n = 0
const rule = (kind: PrefPayload['kind'], match: string, spec: PrefSpec): MemoryEvent => ({
  id: `pref-${n}`,
  ts: NOW.getTime() - 86_400_000 + n++,
  kind: 'preference',
  dayKey: MON,
  pref: { kind, match, value: match, stated: match, spec, source: 'stated' },
})
const RULES = (): MemoryEvent[] => [
  rule('budget', 'work', { t: 'budget', unit: 'min', cap: 20 * 60 }),
  rule('budget', 'paperwork', { t: 'budget', unit: 'min', floor: 210 }),
  rule('budget', 'gym', { t: 'budget', unit: 'count', floor: 3 }),
  rule('budget', 'partner time', { t: 'budget', unit: 'min', floor: 420 }),
]

const block = (
  title: string,
  dayKey: string,
  h: number,
  hours: number,
  over: Partial<Block> = {}
): Block => ({
  id: `b-${title.replace(/\s+/g, '-').toLowerCase()}-${dayKey}-${h}`,
  title,
  tag: 'work',
  dayKey,
  startMin: h * 60,
  endMin: (h + hours) * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
/* 31h of work-tagged blocks, not one of them titled "work"; two titles that
   say "work" and are not work; a block tagged by hand each way; the life
   pass's partner time; and an optional work block, which holds no time */
const WEEK = (): Block[] => [
  ...[MON, TUE, WED, THU].map((d) => block('Feature build', d, 9, 4)),
  block('Feature build', FRI, 9, 4, { tag: 'private', tagBy: 'owner' }),
  ...[MON, TUE, WED, THU].map((d) => block('Code review', d, 14, 2)),
  block('Report draft', THU, 16, 3),
  block('Planning session', FRI, 14, 3),
  block('Gaming', FRI, 18, 1, { tagBy: 'owner' }),
  block('Gaming after work', MON, 18, 2, { tag: 'private' }),
  block('Walk after work', TUE, 18, 1, { tag: 'private' }),
  block('paperwork', WED, 16, 1, { tag: 'private' }),
  block('paperwork', THU, 20, 1, { tag: 'private' }),
  block('Gym', MON, 7, 1, { tag: 'health' }),
  block('Gym', WED, 7, 1, { tag: 'health' }),
  /* stored as work, the way the walk recorded it: the life pass moves it */
  block('partner time', TUE, 20, 1),
  block('Optional sync', FRI, 10, 2, { optional: true }),
]

const boot = async () => {
  vi.setSystemTime(NOW)
  await freshStore(useMew, { at: NOW, blocks: WEEK(), memory: RULES(), pristine })
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await settle((ms) => vi.advanceTimersByTime(ms))
}
const mewSaid = () =>
  useMew
    .getState()
    .chat.filter((m) => m.role === 'mew')
    .map((m) => m.body)
const budgetLine = (match: string) =>
  mewSaid()
    .at(-1)!
    .split('\n')
    .find((l) => l.startsWith(`• ${match}:`))

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('task 158: a budget named for a tag counts the blocks that carry it', () => {
  it("31h of work under a 20h cap reads 31h, past the cap, in the ledger's own words", async () => {
    await boot()
    await say('how are my budgets?')
    expect(budgetLine('work')).toBe(
      '• work: 31h planned this week — 11h past your cap of 20h; moving some to next week brings it back within'
    )
  })

  it('a budget named for a title still counts by title', async () => {
    await boot()
    await say('how are my budgets?')
    expect(budgetLine('paperwork')).toMatch(
      /^• paperwork: 2h planned this week — 1h 30m more reaches your 3h 30m floor/
    )
    expect(budgetLine('gym')).toMatch(
      /^• gym: 2 sessions planned this week — 1 session more reaches your 3 sessions floor/
    )
  })

  it('a tag set by hand counts where the owner put it, and what is apart from work is not work', async () => {
    await boot()
    /* the life pass moved partner time apart from work (#299) */
    expect(useMew.getState().blocks.find((b) => b.title === 'partner time')?.tag).toBe('private')
    await say('how are my budgets?')
    /* Friday's Feature build (4h, tagged private by hand) is out; Friday's
       Gaming (1h, tagged work by hand) is in; "Gaming after work", "Walk
       after work" and partner time are out: 31h either way only if each
       of those reads as its tag */
    expect(budgetLine('work')).toMatch(/^• work: 31h planned this week/)
    useMew.setState((s) => ({
      blocks: s.blocks.map((b) =>
        b.title === 'Gaming' ? { ...b, tag: 'private' as const, tagBy: 'owner' as const } : b
      ),
    }))
    await say('how are my budgets?')
    expect(budgetLine('work')).toMatch(/^• work: 30h planned this week — 10h past your cap of 20h/)
  })

  it("the plan's hour-plus work count reads the same blocks as the work budget", async () => {
    await boot()
    await say('block 1h for budget prep tomorrow at 17:00')
    /* 11 hour-plus work blocks before it: four Feature builds, four Code
       reviews, Report draft, Planning session and the hand-tagged Gaming;
       the optional sync holds no time, in either count */
    expect(
      mewSaid().some((m) => m.includes("That's your 12th hour-plus work block this week."))
    ).toBe(true)
    await say('how are my budgets?')
    expect(budgetLine('work')).toMatch(/^• work: 32h planned this week — 12h past your cap of 20h/)
  })

  it('a new work block weighs the work cap; a walk after work does not', async () => {
    await boot()
    await say('add design review tomorrow')
    expect(mewSaid().at(-1)).toBe(
      'design review is held tomorrow 17:30–18:30 (takes work past your 20h a week), and Monday 15 June 8:00–9:00 is the other option.'
    )
    await boot()
    await say('add walk after work tomorrow')
    expect(mewSaid().at(-1)).toBe('Done — Wednesday 17:30–18:30 is held for walk after work.')
  })

  /* round 2, B2: the tool's tag is the model's guess; the block gets placeTag's */
  it('suggest_slots weighs the tag the block will get: gaming, kept apart from work, meets no work cap', async () => {
    vi.setSystemTime(NOW)
    const apart = rule('priority', 'gaming', { t: 'priority', rank: 2, tag: 'private' })
    await freshStore(useMew, { at: NOW, blocks: WEEK(), memory: [...RULES(), apart], pristine })
    const out = await runTool(
      'suggest_slots',
      { title: 'Gaming', tag: 'work', durationMin: 60 },
      await makeExecutor()
    )
    expect(out).not.toContain('takes work past')
    expect(out).toMatch(/^Best slots for "Gaming", highest first: (today|tomorrow) /)
  })

  it('with no work budget, "how am I doing on work this week?" reads the work-tagged week', async () => {
    vi.setSystemTime(NOW)
    await freshStore(useMew, { at: NOW, blocks: WEEK(), memory: [], pristine })
    await say('how am I doing on work this week?')
    /* partner time is work here: no rule names it, so it keeps its stored tag */
    expect(mewSaid().at(-1)).toBe(
      'Work: 32h planned this week. Say "at least 5h of work a week" and I\'ll keep the week to it.'
    )
  })
})
