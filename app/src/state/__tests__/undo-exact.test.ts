/* Task 78: "undo that" takes back exactly what the action did, and nothing
   else. Data-safety audit M2, M10, M12, m6, m7 (rlx team show 3451, 3453,
   3454), the life-line rows of 5824 and the tip walk's check-off row. Through
   the REAL store on the keyless floor, a fixed clock and neutral fixtures;
   storeHarness fakes the adapters, so `fakeDb` is the disk. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload, Settings } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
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
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'
const h = (hh: number, mm = 0) => hh * 60 + mm
const block = (over: Partial<Block> & Pick<Block, 'id' | 'title' | 'startMin' | 'endMin'>) =>
  ({
    tag: 'work',
    dayKey: TODAY,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }) as Block

const PAPER = block({ id: 'paper', title: 'Paperwork', startMin: h(10), endMin: h(11) })
const boot = async (blocks: Block[] = [PAPER], memory: MemoryEvent[] = [], at = TUE(9)) => {
  vi.setSystemTime(at)
  await freshStore(useMew, {
    at,
    blocks,
    memory,
    settings: { sustenance: 'off' } as Partial<Settings>,
    pristine,
  })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const st = () => useMew.getState()
const byId = (id: string) => st().blocks.find((b) => b.id === id)!
const lastMew = () =>
  st()
    .chat.filter((m) => m.role !== 'user')
    .at(-1)!.body
const onDisk = () => [...fakeDb.memory.values()] as MemoryEvent[]
const GAMING: PrefPayload = {
  kind: 'budget',
  match: 'gaming',
  value: 'gaming',
  stated: 'gaming',
  spec: { t: 'budget', unit: 'count', floor: 3, cap: 4 },
  source: 'stated',
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 78 — the tip walk: a check-off is a change of its own', () => {
  it('after a move, a check-off on the card: "undo that" takes back the check-off and its mew', async () => {
    await boot([PAPER, block({ id: 'sync', title: 'Team sync', startMin: h(9), endMin: h(9, 30) })])
    await say('move paperwork to 15:00')
    expect(byId('paper').startMin).toBe(h(15))
    st().toggleComplete('sync')
    await flush()
    expect(byId('sync').status).toBe('done')
    await say('undo that')
    expect(byId('sync').status).toBe('open')
    expect(st().memory.filter((e) => e.kind === 'completed')).toEqual([])
    expect(onDisk().filter((e) => e.kind === 'completed')).toEqual([])
    /* the move before it is its own step, and stays */
    expect(byId('paper').startMin).toBe(h(15))
  })
})

describe('task 78 M2 — undo restores only the memory its step touched', () => {
  it('a rule saved in the console between a move and undo survives the undo', async () => {
    await boot()
    await say('move paperwork to 15:00')
    st().saveStandingPref(GAMING)
    await flush()
    const rule = st().memory.find((e) => e.kind === 'preference' && e.pref?.match === 'gaming')!
    expect(rule).toBeDefined()
    await say('undo that')
    expect(byId('paper').startMin).toBe(h(10))
    expect(st().memory.map((e) => e.id)).toContain(rule.id)
    expect(onDisk().map((e) => e.id)).toContain(rule.id)
  })

  it('a day event merged from another device between an action and its undo survives', async () => {
    await boot()
    await say('move paperwork to 15:00')
    /* what the brain outbox's mergeInto writes for another device's day */
    const theirs: MemoryEvent = {
      id: 'dev-b-rolled-1',
      ts: TUE(9, 5).getTime(),
      kind: 'rolled',
      dayKey: TODAY,
    } as MemoryEvent
    useMew.setState({ memory: [...st().memory, theirs] })
    fakeDb.memory.set(theirs.id, theirs)
    await say('undo that')
    expect(byId('paper').startMin).toBe(h(10))
    expect(st().memory.map((e) => e.id)).toContain(theirs.id)
    expect(onDisk().map((e) => e.id)).toContain(theirs.id)
  })

  it("the step's own rule goes with its undo (the control)", async () => {
    await boot()
    await runTool(
      'remember',
      { kind: 'budget', match: 'gaming', value: 'gaming', spec: GAMING.spec },
      makeExecutor()
    )
    await flush()
    expect(st().memory.some((e) => e.kind === 'preference')).toBe(true)
    await say('undo that')
    expect(st().memory.some((e) => e.kind === 'preference')).toBe(false)
    expect(onDisk().some((e) => e.kind === 'preference')).toBe(false)
  })
})

describe('task 78 M12 — un-completing a block takes back its own completion, on disk too', () => {
  it('complete then uncomplete leaves no completed event on disk, records off', async () => {
    await boot()
    st().toggleComplete('paper')
    await flush()
    expect(onDisk().filter((e) => e.kind === 'completed')).toHaveLength(1)
    st().toggleComplete('paper')
    await flush()
    expect(byId('paper').status).toBe('open')
    expect(st().memory.filter((e) => e.kind === 'completed')).toEqual([])
    expect(onDisk().filter((e) => e.kind === 'completed')).toEqual([])
  })

  it("uncompleting one of two same-length blocks keeps the other's completion", async () => {
    const memo = block({ id: 'memo', title: 'Memo', startMin: h(13), endMin: h(14) })
    await boot([PAPER, memo])
    st().toggleComplete('paper')
    vi.setSystemTime(TUE(9, 10))
    st().toggleComplete('memo')
    await flush()
    st().toggleComplete('paper')
    await flush()
    const left = st().memory.filter((e) => e.kind === 'completed')
    expect(left.map((e) => e.title)).toEqual(['Memo'])
    expect(
      onDisk()
        .filter((e) => e.kind === 'completed')
        .map((e) => e.title)
    ).toEqual(['Memo'])
  })
})

describe('task 78 m7 — clear_blocks with an unknown scope', () => {
  it('clear_blocks with an unknown scope clears nothing and asks which', async () => {
    await boot()
    const out = await runTool('clear_blocks', { scope: 'everything' }, makeExecutor())
    await flush()
    expect(byId('paper')).toBeDefined()
    expect(String(out)).toMatch(/today, tomorrow, the rest of this week or everything upcoming/)
    expect(String(out)).not.toMatch(/\b(never|not|no|without|nothing|cannot)\b|\w+n't/i)
  })
})

describe('task 78 (5824 b) — a tap that changes nothing takes no undo step', () => {
  it('"put them back" on blocks the owner has tagged by hand since leaves the move\'s undo in place', async () => {
    await boot([PAPER, block({ id: 'gaming', title: 'Gaming', startMin: h(19), endMin: h(20) })])
    /* a change teaches the rule; the life pass at its end counts gaming
       apart from work and says so, with its lasting way back */
    await runTool(
      'remember',
      { kind: 'budget', match: 'gaming', value: 'gaming', spec: GAMING.spec },
      makeExecutor()
    )
    await flush()
    const line = st().chat.findLast((m) => m.choices?.some((c) => c.id === 'life-back'))!
    expect(line).toBeDefined()
    expect(byId('gaming').tag).not.toBe('work')
    /* the owner tags it by hand: that tag is theirs, so the way back finds
       nothing to put back */
    await runTool('edit_block', { query: 'gaming', tag: 'health' }, makeExecutor())
    await flush()
    await say('move paperwork to 15:00')
    expect(byId('paper').startMin).toBe(h(15))
    await useMew.getState().pickChoice(line.id, 'life-back')
    await flush()
    expect(byId('gaming').tag).toBe('health')
    expect(lastMew()).toBe('Gaming keeps the tag you gave it, so everything stays as it is.')
    await say('undo that')
    expect(byId('paper').startMin).toBe(h(10))
  })
})
