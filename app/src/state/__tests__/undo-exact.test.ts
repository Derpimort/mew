/* Task 78: "undo that" takes back exactly what the action did, and nothing
   else. Data-safety audit M2, M10, M12, m6, m7 (rlx team show 3451, 3453,
   3454), the life-line rows of 5824 and the tip walk's check-off row. Through
   the REAL store on the keyless floor, a fixed clock and neutral fixtures;
   storeHarness fakes the adapters, so `fakeDb` is the disk. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent, PrefPayload, Settings } from '../../domain/types'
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

import { makeExecutor, standingRulebook, useMew } from '../store'
import { runTool } from '../../adapters/model/tools'
import { choicesActive } from '../../domain/choices'
import { isoWeekKey } from '../../domain/memory'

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

describe('task 78 — a carry-over tap is a change of its own (#336 browser check, N1c, N7l)', () => {
  it('after "Held — Paperwork lives tomorrow", "undo that" puts Paperwork back where it was', async () => {
    await boot([PAPER], [], TUE(18, 5))
    const before = st().blocks
    const offer: ChatMessage = {
      id: 'close-loop-1',
      role: 'mew',
      body: "Paperwork isn't done — shall it live tomorrow at 12:00?",
      ts: TUE(18, 5).getTime(),
      nudgeType: 'close-loop',
      payload: { blockId: 'paper', toDayKey: '2026-06-10', toStartMin: h(12) },
      actions: [
        { id: 'roll', label: 'yes, tomorrow', kind: 'primary' },
        { id: 'leave', label: 'leave it', kind: 'secondary' },
      ],
    }
    useMew.setState({ chat: [...st().chat, offer] })
    st().nudgeAction(offer.id, 'roll')
    await flush()
    expect(lastMew()).toBe('Held — Paperwork lives tomorrow at 12:00. Let it go for tonight.')
    expect(byId('paper').status).toBe('rolled')
    await say('undo that')
    expect(st().blocks).toEqual(before)
    expect(st().memory.filter((e) => e.kind === 'rolled')).toEqual([])
    expect(onDisk().filter((e) => e.kind === 'rolled')).toEqual([])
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

  it('a rule saved in the console between a check-off and undo survives the undo (the checkbox twin)', async () => {
    await boot()
    st().toggleComplete('paper')
    await flush()
    st().saveStandingPref(GAMING)
    await flush()
    const rule = st().memory.find((e) => e.kind === 'preference' && e.pref?.match === 'gaming')!
    expect(rule).toBeDefined()
    await say('undo that')
    expect(byId('paper').status).toBe('open')
    expect(onDisk().filter((e) => e.kind === 'completed')).toEqual([])
    expect(st().memory.map((e) => e.id)).toContain(rule.id)
    expect(onDisk().map((e) => e.id)).toContain(rule.id)
  })

  it('undo of an un-check puts its completion back, on disk too, and a rule saved since stays', async () => {
    await boot()
    st().toggleComplete('paper')
    await flush()
    const done = st().memory.find((e) => e.kind === 'completed')!
    st().toggleComplete('paper')
    await flush()
    expect(onDisk().filter((e) => e.kind === 'completed')).toEqual([])
    st().saveStandingPref(GAMING)
    await flush()
    const rule = st().memory.find((e) => e.kind === 'preference' && e.pref?.match === 'gaming')!
    await say('undo that')
    expect(byId('paper').status).toBe('done')
    expect(onDisk().find((e) => e.kind === 'completed')).toEqual(done)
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

  it("a rule adopted since with an older moment stays behind the device's own after the undo, as after a reload", async () => {
    /* this device holds the gaming budget from 8:30; another device's edit
       of the same rule, made at 8:00, is adopted between a move and its
       undo, so the device's newer one is the rule, before and after */
    const pref = (ts: number, id: string, cap: number): MemoryEvent =>
      ({
        id,
        ts,
        kind: 'preference',
        dayKey: TODAY,
        pref: { ...GAMING, spec: { ...GAMING.spec, floor: 1, cap } },
      }) as MemoryEvent
    const mine = pref(TUE(8, 30).getTime(), 'pref-mine', 4)
    const theirs = pref(TUE(8).getTime(), 'pref-theirs', 2)
    await boot([PAPER], [mine])
    await say('move paperwork to 15:00')
    /* the reconcile writes the row to disk, then the store shows it */
    fakeDb.memory.set(theirs.id, theirs)
    st().adoptBrainRecords({ put: [theirs], del: [] })
    await flush()
    /* a start reads memory in ts order (storage.ts, orderBy('ts')) */
    const afterReload = () =>
      standingRulebook({ ...st(), memory: [...onDisk()].sort((x, y) => x.ts - y.ts) }).prefs
    const cap = (prefs: PrefPayload[]) =>
      prefs.find((p) => p.match === 'gaming')?.spec as { cap?: number } | undefined
    expect(cap(standingRulebook(st()).prefs)?.cap).toBe(4)
    await say('undo that')
    expect(byId('paper').startMin).toBe(h(10))
    expect(st().memory.map((e) => e.id)).toContain(theirs.id)
    expect(cap(standingRulebook(st()).prefs)?.cap).toBe(4)
    expect(standingRulebook(st()).prefs).toEqual(afterReload())
  })

  it("the step's own rule goes with its undo (the control)", async () => {
    await boot()
    await runTool(
      'remember',
      { kind: 'budget', match: 'gaming', value: 'gaming', spec: GAMING.spec },
      await makeExecutor()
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

  const doneTitles = () => ({
    live: st()
      .memory.filter((e) => e.kind === 'completed')
      .map((e) => e.title),
    disk: onDisk()
      .filter((e) => e.kind === 'completed')
      .map((e) => e.title),
  })

  it('two same-length blocks checked off at the same moment: un-checking one keeps the other', async () => {
    const memo = block({ id: 'memo', title: 'Memo', startMin: h(13), endMin: h(14) })
    await boot([PAPER, memo])
    st().toggleComplete('paper')
    st().toggleComplete('memo')
    await flush()
    st().toggleComplete('paper')
    await flush()
    expect(doneTitles()).toEqual({ live: ['Memo'], disk: ['Memo'] })
  })

  it("un-checking a block that came in done with no completion of its own keeps another block's", async () => {
    /* a restore or another device's week can bring a block in done, its mew
       elsewhere; Memo is checked off at the very moment Paperwork says */
    const paper = { ...PAPER, status: 'done', completedAt: TUE(9).getTime() } as Block
    await boot([paper, block({ id: 'memo', title: 'Memo', startMin: h(13), endMin: h(14) })])
    st().toggleComplete('memo')
    await flush()
    st().toggleComplete('paper')
    await flush()
    expect(byId('paper').status).toBe('open')
    expect(doneTitles()).toEqual({ live: ['Memo'], disk: ['Memo'] })
  })

  /* renamed since, so only the check-off moment finds its row: #345's title
     and start key (joined in) finds a row whose block kept its name */
  it('a completion written before rows named their block still comes off by its check-off moment, renamed since', async () => {
    const memo = block({ id: 'memo', title: 'Memo', startMin: h(13), endMin: h(14) })
    const row = (id: string, title: string, at: Date) =>
      ({
        id,
        ts: at.getTime(),
        kind: 'completed',
        dayKey: TODAY,
        plannedMin: 60,
        title,
        tag: 'work',
      }) as MemoryEvent
    await boot(
      [
        {
          ...PAPER,
          title: 'Paperwork, signed',
          status: 'done',
          completedAt: TUE(8).getTime(),
        } as Block,
        { ...memo, status: 'done', completedAt: TUE(8, 30).getTime() } as Block,
      ],
      [row('old-paper', 'Paperwork', TUE(8)), row('old-memo', 'Memo', TUE(8, 30))]
    )
    st().toggleComplete('paper')
    await flush()
    expect(doneTitles()).toEqual({ live: ['Memo'], disk: ['Memo'] })
  })
})

describe('task 78 m7 — clear_blocks with an unknown scope', () => {
  it('clear_blocks with an unknown scope clears nothing and asks which', async () => {
    await boot()
    const out = await runTool('clear_blocks', { scope: 'everything' }, await makeExecutor())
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
      await makeExecutor()
    )
    await flush()
    const line = st().chat.findLast((m) => m.choices?.some((c) => c.id === 'life-back'))!
    expect(line).toBeDefined()
    expect(byId('gaming').tag).not.toBe('work')
    /* the owner tags it by hand: that tag is theirs, so the way back finds
       nothing to put back */
    await runTool('edit_block', { query: 'gaming', tag: 'health' }, await makeExecutor())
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

describe('task 78 (5824 a, c) — the life line and the undo', () => {
  const GAMING_BLOCK = block({ id: 'gaming', title: 'Gaming', startMin: h(19), endMin: h(20) })
  const lifeLines = () => st().chat.filter((m) => m.choices?.some((c) => c.id === 'life-back'))

  it('(a) undo withdraws the life line its step made: its way back goes with it', async () => {
    await boot([PAPER, GAMING_BLOCK])
    await runTool(
      'remember',
      { kind: 'budget', match: 'gaming', value: 'gaming', spec: GAMING.spec },
      await makeExecutor()
    )
    await flush()
    const line = lifeLines().at(-1)!
    expect(byId('gaming').tag).not.toBe('work')
    expect(choicesActive(st().chat, line)).toBe(true)
    await say('undo that')
    expect(byId('gaming').tag).toBe('work')
    const now = st().chat.find((m) => m.id === line.id)!
    expect(choicesActive(st().chat, now)).toBe(false)
    /* a tap on it changes nothing and says nothing */
    const said = st().chat.length
    await useMew.getState().pickChoice(line.id, 'life-back')
    await flush()
    expect(st().chat.length).toBe(said)
  })

  it('(c) a rule that arrives while an undo is pending moves its blocks in a step of their own, with one line', async () => {
    await boot([PAPER, GAMING_BLOCK])
    await say('move paperwork to 15:00')
    /* the console saves the rule while that undo is pending: the tick's
       life pass waits */
    st().saveStandingPref(GAMING)
    await flush()
    st().tick()
    await flush()
    /* the next change: the rule's retags are not part of its step */
    await runTool(
      'edit_block',
      { query: 'paperwork', title: 'Paperwork draft' },
      await makeExecutor()
    )
    await flush()
    expect(byId('gaming').tag).not.toBe('work')
    await say('undo that')
    expect(byId('paper').title).toBe('Paperwork')
    expect(byId('gaming').tag).not.toBe('work')
    vi.setSystemTime(TUE(9, 30))
    st().tick()
    await flush()
    expect(lifeLines()).toHaveLength(1)
  })
})

describe('task 78 m6 — an undo across the overnight fold', () => {
  it("undo after the overnight fold leaves the week's summary counted once, on disk too", async () => {
    /* the week of April 13: its Monday folded on an earlier night; its
       Tuesday's rolled block crosses the 56-day horizon at tonight's
       midnight */
    const WEEK = isoWeekKey('2026-04-13')
    const summary = {
      id: `ws:${WEEK}:local`,
      ts: new Date(2026, 3, 13, 18).getTime(),
      kind: 'weekly_summary',
      dayKey: '2026-04-13',
      foldedAt: new Date(2026, 5, 9, 0, 1).getTime(),
      summary: { completed: 0, rolled: 1, deepMin: 0, restKept: 0, restSkipped: 0, drifts: 0 },
    } as MemoryEvent
    const raw = {
      id: 'raw-apr14',
      ts: new Date(2026, 3, 14, 18).getTime(),
      kind: 'rolled',
      dayKey: '2026-04-14',
    } as MemoryEvent
    const planning = block({
      id: 'plan',
      title: 'Planning',
      dayKey: '2026-06-10',
      startMin: h(10),
      endMin: h(11),
    })
    await boot([planning], [summary, raw], TUE(23, 55))
    await runTool(
      'edit_block',
      { query: 'planning', title: 'Planning review' },
      await makeExecutor()
    )
    await flush()
    vi.setSystemTime(new Date(2026, 5, 10, 0, 1))
    st().tick()
    await flush()
    const rolledIn = (rows: MemoryEvent[]) =>
      rows
        .filter((e) => isoWeekKey(e.dayKey) === WEEK)
        .reduce((n, e) => n + (e.kind === 'rolled' ? 1 : (e.summary?.rolled ?? 0)), 0)
    expect(st().memory.some((e) => e.id === 'raw-apr14')).toBe(false)
    expect(rolledIn(st().memory)).toBe(2)
    const fold = st().memory.find((e) => e.id === summary.id)!
    expect(fold.summary?.rolled).toBe(2)
    await say('undo that')
    expect(byId('plan').title).toBe('Planning')
    expect(rolledIn(st().memory)).toBe(2)
    expect(rolledIn(onDisk())).toBe(2)
    /* the fold, written since the edit, stays as it landed */
    expect(st().memory.find((e) => e.id === summary.id)).toBe(fold)
    expect(fakeDb.memory.get(summary.id)).toStrictEqual(fold)
    expect(st().memory.some((e) => e.id === raw.id)).toBe(false)
    expect(fakeDb.memory.has(raw.id)).toBe(false)
  })
})
