/* Task 139, the close journal's replay chunk, cold (lazy-load-rule.md §5).
   The replay of a close's journal and its lines (state/closeReplay.ts) load
   only when a start finds a journal: hydrate waits for it before the week is
   read. Each test starts with a fresh module registry, so the chunk is cold
   when the store first asks for it; every case awaits hydrate, and none
   waits by time. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Block } from '../../domain/types'
import { dayKey } from '../../domain/time'
import { SCHEMA_VERSION } from '../../adapters/storage-port'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'
import { memStorage } from './memStorage'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { NOT_LOADED } from '../firstUse'

/* the chunk, counted, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline (doMock per test, after
   resetModules, so each test's first import runs it afresh) */
const chunk = { loads: 0, failNext: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return importOriginal()
}

const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi
const AT = new Date(2026, 11, 30, 9, 0)
const deck: Block = {
  id: 'deck',
  title: 'Q3 deck',
  tag: 'work',
  dayKey: dayKey(AT),
  startMin: 10 * 60,
  endMin: 11 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const JOURNAL = 'mew-close-journal'
const journal = (extra: object = {}) =>
  JSON.stringify({
    v: SCHEMA_VERSION,
    rows: { blocks: { deck: { ...deck, status: 'done' } } },
    ...extra,
  })

let ls: ReturnType<typeof memStorage>
async function start() {
  vi.resetModules()
  vi.doMock('../closeReplay', countedChunk)
  const { useMew } = await import('../store')
  useMew.setState({ nowMs: AT.getTime(), lastActivityMs: AT.getTime() })
  await useMew.getState().hydrate()
  return useMew
}
const deckIn = (useMew: Awaited<ReturnType<typeof start>>) =>
  useMew.getState().blocks.find((b) => b.id === 'deck')?.status

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  ls = memStorage()
  vi.stubGlobal('localStorage', ls)
  chunk.loads = 0
  chunk.failNext = false
  fakeDb.reset()
  fakeDb.blocks.set('deck', deck)
  fakeDb.settings = { ...DEFAULT_SETTINGS, mewName: 'Pixie' }
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('task 139: the replay chunk, cold', () => {
  it('a start with no journal loads nothing', async () => {
    await start()
    expect(chunk.loads).toBe(0)
  })

  it('(a) a journal waits: hydrate resolves with it laid from the chunk it loaded, and it goes', async () => {
    ls.setItem(JOURNAL, journal())
    const useMew = await start()
    expect(chunk.loads).toBe(1)
    expect(deckIn(useMew)).toBe('done')
    expect((fakeDb.blocks.get('deck') as Block | undefined)?.status).toBe('done')
    expect(ls.getItem(JOURNAL)).toBeNull()
  })

  it('(b) an ask the journal holds is said once the chunk is in, once', async () => {
    ls.setItem(JOURNAL, journal({ ask: { id: 'm-ask', text: 'plan my afternoon', ts: 1 } }))
    const useMew = await start()
    const line = useMew
      .getState()
      .chat.filter((m) => m.body === 'You asked "plan my afternoon" just before MEW closed.')
    expect(line).toHaveLength(1)
    expect(line[0].choices?.map((c) => c.label)).toEqual(['ask it again', 'let it go'])
    expect(ls.getItem(JOURNAL), 'offered once: the journal goes with it').toBeNull()
  })

  it('(c) a failed load says the reload line with its chip; the journal waits, and the next start lays it', async () => {
    ls.setItem(JOURNAL, journal())
    chunk.failNext = true
    const cold = await start()
    expect(deckIn(cold), 'the week as stored meanwhile').toBe('open')
    const line = cold.getState().chat.find((m) => m.body === NOT_LOADED.closeEdits)
    expect(line?.actions?.map((a) => a.label)).toEqual(['reload MEW'])
    expect(NOT_LOADED.closeEdits).not.toMatch(NEGATION)
    expect(ls.getItem(JOURNAL), 'the journal waits for the next start').not.toBeNull()
    const next = await start()
    expect(deckIn(next)).toBe('done')
    expect(ls.getItem(JOURNAL)).toBeNull()
  })

  /* review m1: a journal kept aside counts its 7 days in the chunk, and
     its two chips are answered there */
  const other = () => journal({ v: SCHEMA_VERSION + 1 })
  const asideLine = (useMew: Awaited<ReturnType<typeof start>>) =>
    useMew.getState().chat.find((m) => /another version of MEW/.test(m.body))!

  it('(d) a start with only a copy kept aside loads the chunk; with it out, nothing is said and the copy stays', async () => {
    ls.setItem(JOURNAL, other())
    await start()
    expect(chunk.loads).toBe(1)
    const kept = ls.getItem('mew-close-journal-aside')
    expect(kept).not.toBeNull()
    chunk.failNext = true
    const cold = await start()
    expect(chunk.loads).toBe(2)
    expect(cold.getState().chat.some((m) => m.body === NOT_LOADED.closeEdits)).toBe(false)
    expect(ls.getItem('mew-close-journal-aside')).toBe(kept)
  })

  it('(e) a chip tapped while the chunk is out: the reload line with its chip, and the same chip answers once it is in', async () => {
    ls.setItem(JOURNAL, other())
    await start()
    chunk.failNext = true
    const cold = await start()
    chunk.failNext = true
    const line = asideLine(cold)
    const go = line.choices!.find((c) => c.label === 'let them go')!
    await cold.getState().pickChoice(line.id, go.id)
    const reload = cold.getState().chat.find((m) => m.body === NOT_LOADED.closeAside)
    expect(reload?.actions?.map((a) => a.label)).toEqual(['reload MEW'])
    expect(NOT_LOADED.closeAside).not.toMatch(NEGATION)
    expect(
      asideLine(cold).choices!.some((c) => c.picked),
      'the chip stays live'
    ).toBe(false)
    expect(ls.getItem('mew-close-journal-aside')).not.toBeNull()
    await cold.getState().pickChoice(line.id, go.id)
    expect(ls.getItem('mew-close-journal-aside')).toBeNull()
    expect(asideLine(cold).choices!.find((c) => c.id === go.id)?.picked).toBe(true)
  })

  it('(f) a chip tapped on a later day is answered by this chunk alone, with the keyless floor out', async () => {
    ls.setItem(JOURNAL, other())
    await start()
    vi.setSystemTime(AT.getTime() + 2 * 24 * 60 * 60 * 1000)
    vi.resetModules()
    vi.doMock('../closeReplay', countedChunk)
    vi.doMock('../../adapters/model/keylessFloor', () => {
      throw new TypeError('Failed to fetch dynamically imported module')
    })
    const { useMew: later } = await import('../store')
    const at = Date.now()
    later.setState({ nowMs: at, lastActivityMs: at })
    await later.getState().hydrate()
    const line = asideLine(later)
    const go = line.choices!.find((c) => c.label === 'let them go')!
    await later.getState().pickChoice(line.id, go.id)
    expect(ls.getItem('mew-close-journal-aside')).toBeNull()
    expect(asideLine(later).choices!.find((c) => c.id === go.id)?.picked).toBe(true)
    expect(later.getState().chat.some((m) => m.body === NOT_LOADED.keylessTap)).toBe(false)
  })
})

/* Task 239 (DATA SAFETY): a journal the start could not lay (its chunk was
   out) waits for the reload its line offers. A write made meanwhile, by the
   start's own pass or by the owner, was read from the copy the journal was
   not laid over, so it outdates only the fields it changed: the journal's
   other edits wait, and the reload lays them with the newer ones kept. Keys
   and tokens stay out of the journal throughout. */
describe('task 239: a journal waiting for its chunk keeps what a later write left as it was', () => {
  const settingsJournal = (patch: object) =>
    JSON.stringify({
      v: SCHEMA_VERSION,
      rows: { settings: { settings: { ...fakeDb.settings, ...patch } } },
    })
  const stored = () => fakeDb.settings as unknown as Record<string, unknown>
  /** the writes the store made have landed (the store's own tracker, of this start) */
  const settled = async () => (await import('../pendingWrites')).writesSettled()

  it("(1) the start's own settings write, the chunk out: the reload brings the journal's change back, and the start's write stays", async () => {
    const today = dayKey(AT)
    fakeDb.blocks.set('walk', {
      ...deck,
      id: 'walk',
      title: 'Walk',
      startMin: 7 * 60,
      endMin: 7 * 60 + 30,
      recurringBlockId: 'walk-s',
      rrule: { freq: 'DAILY', interval: 1 },
    })
    fakeDb.settings = {
      ...fakeDb.settings!,
      seriesFill: { 'walk-s': { from: today, through: today } },
    }
    ls.setItem(JOURNAL, settingsJournal({ showReasoning: true }))
    chunk.failNext = true
    const cold = await start()
    expect(
      cold.getState().chat.some((m) => m.body === NOT_LOADED.closeEdits),
      '(precondition) the start says the reload line'
    ).toBe(true)
    await settled()
    const filled = (stored().seriesFill as Record<string, { through: string }>)['walk-s'].through
    expect(filled > today, "(precondition) the start's own pass wrote settings").toBe(true)
    const next = await start()
    expect(next.getState().settings.showReasoning, "the journal's change is back").toBe(true)
    expect(stored().showReasoning, '... on disk too').toBe(true)
    expect(
      (stored().seriesFill as Record<string, { through: string }>)['walk-s'].through,
      "the start's own write stays"
    ).toBe(filled)
    expect(ls.getItem(JOURNAL), 'laid, the journal goes').toBeNull()
  })

  it("(2) the owner changes settings before the reload: the journal's fields the owner left are back, and the owner's newer field wins", async () => {
    ls.setItem(JOURNAL, settingsJournal({ showReasoning: true, mewName: 'Nova' }))
    chunk.failNext = true
    const cold = await start()
    expect(cold.getState().chat.some((m) => m.body === NOT_LOADED.closeEdits)).toBe(true)
    cold.getState().updateSettings({ mewName: 'Kit', showScience: false })
    await settled()
    const next = await start()
    const s = next.getState().settings
    expect(s.showReasoning, "the journal's field the owner left").toBe(true)
    expect(s.mewName, "the owner's newer field wins").toBe('Kit')
    expect(s.showScience, "the owner's own change stays").toBe(false)
    expect(stored().showReasoning).toBe(true)
    expect(stored().mewName).toBe('Kit')
  })

  it('(3) a block the journal holds, edited before the reload: its journal edit is back, and the newer edit stays', async () => {
    ls.setItem(JOURNAL, journal())
    chunk.failNext = true
    const cold = await start()
    expect(deckIn(cold), '(precondition) the week as stored meanwhile').toBe('open')
    cold.getState().toggleProtected('deck')
    await settled()
    expect(
      (fakeDb.blocks.get('deck') as Block).protected,
      '(precondition) the edit is on disk'
    ).toBe(true)
    const next = await start()
    const laid = next.getState().blocks.find((b) => b.id === 'deck')
    expect(laid?.status, "the journal's edit is back").toBe('done')
    expect(laid?.protected, 'the newer edit stays').toBe(true)
    expect((fakeDb.blocks.get('deck') as Block).status).toBe('done')
  })

  it('guard (4): a key set while the journal waits never reaches the journal, and the reload keeps it', async () => {
    ls.setItem(JOURNAL, settingsJournal({ showReasoning: true }))
    chunk.failNext = true
    const cold = await start()
    cold
      .getState()
      .updateSettings({ anthropicKey: 'sk-ant-test-0000', brainToken: 'tok-test-0000' })
    await settled()
    const text = ls.getItem(JOURNAL) ?? ''
    expect(text).not.toContain('sk-ant-test-0000')
    expect(text).not.toContain('tok-test-0000')
    /* review n1: the journal's settings row outlived that write, and the reload lays it */
    const next = await start()
    const s = next.getState().settings
    expect(s.showReasoning, "(precondition) the journal's change is laid").toBe(true)
    expect(s.anthropicKey, 'the key set while the journal waited stays').toBe('sk-ant-test-0000')
    expect(s.brainToken, 'the token set while the journal waited stays').toBe('tok-test-0000')
  })

  /* review m1: the store fills in the defaults of a setting the stored copy
     lacks (a key newer than the copy), so every settings write carries them */
  it('(5) a setting the stored copy lacks, set in the journal: a write before the reload leaves it, and the reload brings it back', async () => {
    const { showReasoning: _older, ...copy } = fakeDb.settings!
    fakeDb.settings = copy as typeof fakeDb.settings
    expect('showReasoning' in stored(), '(precondition) the stored copy lacks the key').toBe(false)
    expect(DEFAULT_SETTINGS.showReasoning, '(precondition) its default').toBe(false)
    ls.setItem(JOURNAL, settingsJournal({ showReasoning: true }))
    chunk.failNext = true
    const cold = await start()
    expect(cold.getState().chat.some((m) => m.body === NOT_LOADED.closeEdits)).toBe(true)
    cold.getState().updateSettings({ mewName: 'Kit' })
    await settled()
    expect(stored().mewName, '(precondition) the write is on disk').toBe('Kit')
    const next = await start()
    const s = next.getState().settings
    expect(s.showReasoning, "the journal's setting is back").toBe(true)
    expect(s.mewName, "the owner's newer field wins").toBe('Kit')
  })

  /* review m2: a setting that is a map keeps each entry the write left as it was */
  it('(6) a meal plan the journal edited, and another the owner edits before the reload: both are back', async () => {
    const meals = DEFAULT_SETTINGS.sustenanceMeals
    const lunch = { ...meals.lunch, durationMin: 30 }
    const dinner = { ...meals.dinner, durationMin: 90 }
    ls.setItem(JOURNAL, settingsJournal({ sustenanceMeals: { ...meals, lunch } }))
    chunk.failNext = true
    const cold = await start()
    expect(cold.getState().chat.some((m) => m.body === NOT_LOADED.closeEdits)).toBe(true)
    expect(
      cold.getState().settings.sustenanceMeals.lunch,
      '(precondition) the week as stored meanwhile'
    ).toEqual(meals.lunch)
    cold.getState().updateSettings({
      sustenanceMeals: { ...cold.getState().settings.sustenanceMeals, dinner },
    })
    await settled()
    expect(
      (stored().sustenanceMeals as typeof meals).dinner,
      "(precondition) the owner's edit is on disk"
    ).toEqual(dinner)
    const next = await start()
    const s = next.getState().settings.sustenanceMeals
    expect(s.lunch, "the journal's lunch plan is back").toEqual(lunch)
    expect(s.dinner, "the owner's dinner plan stays").toEqual(dinner)
  })
})
