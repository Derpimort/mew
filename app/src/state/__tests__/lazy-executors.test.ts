/* PERF 25 (task 204), the cold path of the tool executors' chunk (lazy-load
   rules 1, 2, 3, 5 and 7). The 28 exec* functions and the helpers only they
   use ride state/executors.ts, loaded by state/executorsChunk.ts; hydrate
   starts it at idle (at once here: the test runner paints no frames). Each
   case starts the store's modules afresh, with the chunk's import answered as
   the case says. Keyless, on Wednesday 2026-12-30 at 08:30. Neutral fixtures.

   The rows the contract names: the chunk blocked on the first tool call (a
   plan, a batch, an undo, a remove), the chunk arriving late while a second
   line is typed, and a restore landing while it is on its way (the seat
   take-over is two-tabs.test.ts's, which has two real tabs). The reviewer's
   early look adds H1 (what the executors share with the store, read from the
   AST), H2 ("forget that" sent before the chunk is in) and H3 (two taps made
   during a cold load act once). The landing merge adds the web offer's tap
   (#302's offer door) to H3 and to Y2's doors. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent, Settings } from '../../domain/types'
import { parseBudget, priorityPref } from '../../domain/planPrefs'
import { NOT_LOADED } from '../firstUse'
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

/* the harness's storage, with an import that lands a backup in the fake
   database the way the Dexie import replaces the tables (a restore) */
function restoringStorage() {
  const base = storageMock().createDexieStorage()
  return {
    createDexieStorage: () => ({
      ...base,
      importJson: async (json: string) => {
        const state = JSON.parse(json) as {
          blocks?: { id: string }[]
          captures?: { id: string }[]
          chat?: { id: string }[]
          memory?: { id: string }[]
          settings?: Settings | null
        }
        fakeDb.reset()
        for (const b of state.blocks ?? []) fakeDb.blocks.set(b.id, b)
        for (const c of state.captures ?? []) fakeDb.captures.set(c.id, c)
        for (const m of state.chat ?? []) fakeDb.chat.set(m.id, m)
        for (const e of state.memory ?? []) fakeDb.memory.set(e.id, e)
        fakeDb.settings = state.settings ?? null
      },
    }),
  }
}

vi.mock('../../adapters/storage', () => restoringStorage())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const CHUNK = '../executors'
/* lazy-load rule 7: the line says what stays and that a reload brings it */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const AT = new Date(2026, 11, 30, 8, 30)
const TODAY = '2026-12-30'

const block = (id: string, title: string, dayKey: string, start: number, end: number): Block => ({
  id,
  title,
  tag: 'work',
  dayKey,
  startMin: start,
  endMin: end,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
/* the owner's own week, so the start seeds no sample week: one block on
   Monday, two this afternoon */
const WEEK = (): Block[] => [
  block('desk', 'Desk tidy', '2026-12-28', 16 * 60, 16 * 60 + 30),
  block('deck', 'Deck', TODAY, 15 * 60 + 30, 16 * 60 + 30),
  block('notes', 'Notes', TODAY, 17 * 60, 17 * 60 + 30),
]

type Answer = (real: () => Promise<unknown>) => Promise<unknown>
/** the chunk as it really is */
const real: Answer = (load) => load()
/** a chunk whose start (hydrate's ask) fails and whose next ask waits for
    `open()`: a load on its way while the case acts */
function onItsWay() {
  let asks = 0
  let open: () => void = () => {}
  const gate = new Promise<void>((done) => (open = done))
  const answer: Answer = async (load) => {
    if (++asks === 1) throw new Error('chunk load failed')
    await gate
    return load()
  }
  return { answer, open: () => open(), asks: () => asks }
}
/** a chunk that stays out until `back()`: every ask fails before it */
function outUntilBack() {
  let out = true
  const answer: Answer = async (load) => {
    if (out) throw new Error('chunk load failed')
    return load()
  }
  return { answer, back: () => (out = false) }
}

/** The store's modules afresh, booted, with each ask for the chunk answered
    by `answer`. */
async function boot(answer: Answer, opts: { memory?: MemoryEvent[] } = {}) {
  vi.doMock(CHUNK, async (importOriginal) => answer(importOriginal))
  vi.resetModules()
  const store = await import('../store')
  const { executorsChunk } = await import('../executorsChunk')
  const { useMew } = store
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks: WEEK(),
    ...(opts.memory ? { memory: opts.memory } : {}),
    /* no meals placed by the start, so the times below are the owner's alone */
    settings: { sustenance: 'off' },
    pristine: useMew.getState(),
  })
  const flush = async () => {
    for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
  }
  const st = () => useMew.getState()
  return {
    store,
    useMew,
    st,
    chunk: executorsChunk,
    flush,
    say: async (t: string) => {
      await st().speak(t)
      await flush()
    },
    /** the week, the inbox and memory, as the owner would see them */
    week: () => ({
      blocks: st()
        .blocks.map((b) => `${b.title}|${b.dayKey}|${b.startMin}|${b.endMin}|${b.status}`)
        .sort(),
      captures: st()
        .captures.map((c) => `${c.title}|${c.status}`)
        .sort(),
      memory: st()
        .memory.map((e) => `${e.kind}|${e.title ?? ''}|${e.pref?.match ?? ''}`)
        .sort(),
    }),
    /** what MEW said to the last line: every message after it */
    reply: () => {
      const chat = st().chat
      const at = chat.findLastIndex((m) => m.role === 'user')
      return chat
        .slice(at + 1)
        .map(
          (m) =>
            [
              m.role,
              m.tool ? `${m.tool.name}:${m.tool.state}` : m.body,
              (m.choices ?? []).map((c) => c.label),
            ] as const
        )
    },
    /** a message put on screen as a past turn left it */
    show: (msg: ChatMessage) => useMew.setState({ chat: [...st().chat, msg] }),
    titled: (title: string) => st().blocks.filter((b) => b.title.toLowerCase() === title),
  }
}

type Booted = Awaited<ReturnType<typeof boot>>

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.doUnmock(CHUNK)
  vi.useRealTimers()
})

describe("PERF 25 — the tool executors' chunk, cold", () => {
  it('(a) the start asks for the chunk once, runs nothing of it, and the first line after it acts', async () => {
    let asked = 0
    let made = 0
    const { st, say, titled } = await boot(async (load) => {
      asked++
      const m = (await load()) as typeof import('../executors')
      return {
        ...m,
        createExecutors: (ctx: Parameters<typeof m.createExecutors>[0]) => {
          made++
          return m.createExecutors(ctx)
        },
      }
    })
    /* hydrate ended: the chunk is in, and nothing of the executors ran */
    expect(asked).toBe(1)
    expect(made).toBe(0)
    await say('add paperwork at 1pm')
    expect(titled('paperwork')).toHaveLength(1)
    expect(asked).toBe(1)
    expect(made).toBe(1)
    expect(st().chat.some((m) => m.body === NOT_LOADED.executors)).toBe(false)
  })

  it('(b) a line sent while the load is on its way waits with the gate up: a line typed meanwhile queues, and each acts once when it lands', async () => {
    const chunk = onItsWay()
    const { store, st, flush, titled } = await boot(chunk.answer)
    const first = st().speak('add fitness at 1pm')
    await vi.waitFor(() => expect(chunk.asks()).toBe(2))
    await flush()
    expect(store.turnInFlightNow()).toBe(true)
    expect(st().thinking).toBe(true)
    /* the composer's send, mid-turn: it waits as the queued message (#280) */
    st().send('add paperwork at 6pm')
    expect(st().queuedSpeak).toBe('add paperwork at 6pm')
    expect(titled('fitness')).toEqual([])
    chunk.open()
    await first
    await vi.waitFor(() => expect(titled('paperwork')).toHaveLength(1))
    await flush()
    expect(titled('fitness').map((b) => b.startMin)).toEqual([13 * 60])
    expect(titled('paperwork').map((b) => b.startMin)).toEqual([18 * 60])
    expect(store.turnInFlightNow()).toBe(false)
  })

  it('(c) a failed load: the line gets the reload line and its chip, the line stays in the chat, nothing changes; the next send loads it and acts once', async () => {
    const chunk = outUntilBack()
    const { store, st, say, week, titled } = await boot(chunk.answer)
    const before = week()
    await say('add paperwork at 1pm')
    expect(week()).toEqual(before)
    const chat = st().chat
    const offer = chat.at(-1)!
    expect(offer).toMatchObject({ role: 'nudge', nudgeType: 'reload', body: NOT_LOADED.executors })
    expect(offer.actions!.map((a) => a.label)).toEqual(['reload MEW'])
    expect(offer.body).not.toMatch(NEGATION)
    /* no typed text is lost: the line is in the chat, and on disk */
    const line = chat.at(-2)!
    expect(line).toMatchObject({ role: 'user', body: 'add paperwork at 1pm' })
    expect(fakeDb.chat.has(line.id)).toBe(true)
    /* the turn ended: the gate is down and nothing is thinking */
    expect(store.turnInFlightNow()).toBe(false)
    expect(st().thinking).toBe(false)
    chunk.back()
    await say('add paperwork at 1pm')
    expect(titled('paperwork')).toHaveLength(1)
  })

  /* the first tool call with the chunk out, for each kind the contract names:
     the reload line, the week as it was and the undo hold as it was; the same
     line sent once the chunk is in does what it does with the chunk in at
     the start (a warm store, the same line) */
  const FIRST_CALLS: { kind: string; line: string; before?: (b: Booted) => void }[] = [
    { kind: 'plan', line: 'add paperwork at 1pm' },
    { kind: 'batch', line: 'push everything after 3pm back an hour' },
    { kind: 'remove', line: 'remove the notes' },
    /* a drag takes its own undo step (#162), with no executor: the undo is
       the line's first tool call */
    {
      kind: 'undo',
      line: 'undo that',
      before: (b) => b.st().dragMove('deck', TODAY, 18 * 60),
    },
  ]

  it.each(FIRST_CALLS)(
    '(d) $kind as the first tool call with the chunk out: the reload line and the week as it was; sent again once it is in, the same outcome as a warm start',
    async ({ line, before }) => {
      const warm = await boot(real)
      before?.(warm)
      await warm.flush()
      await warm.say(line)
      const expected = { week: warm.week(), reply: warm.reply() }
      expect(expected.reply.length).toBeGreaterThan(0)

      const chunk = outUntilBack()
      const cold = await boot(chunk.answer)
      before?.(cold)
      await cold.flush()
      const was = cold.week()
      await cold.say(line)
      expect(cold.week()).toEqual(was)
      expect(cold.st().chat.at(-1)).toMatchObject({
        nudgeType: 'reload',
        body: NOT_LOADED.executors,
      })
      chunk.back()
      await cold.say(line)
      expect({ week: cold.week(), reply: cold.reply() }).toEqual(expected)
    }
  )

  it('(e) a restore that lands while the chunk is on its way replaces the chat, the waiting line with it: that line acts on nothing, and the next line acts on the restored week', async () => {
    const chunk = onItsWay()
    const { store, st, say, flush, titled } = await boot(chunk.answer)
    const LINE = 'add paperwork at 1pm'
    const saying = st().speak(LINE)
    await vi.waitFor(() => expect(chunk.asks()).toBe(2))
    await flush()
    const kept = block('kept', 'Budget review', TODAY, 10 * 60, 11 * 60)
    const backup = JSON.stringify({
      blocks: [kept],
      captures: [],
      chat: [],
      memory: [],
      settings: fakeDb.settings,
    })
    const restoring = st().importData(backup)
    await vi.waitFor(() => expect(st().blocks.map((b) => b.id)).toContain('kept'))
    expect(titled('paperwork')).toEqual([])
    chunk.open()
    await saying
    await restoring
    await flush()
    /* the restored week as the backup holds it, and the gate down: the line
       the restore replaced placed nothing, and no older line answered */
    expect(titled('paperwork')).toEqual([])
    expect(titled('budget review')).toHaveLength(1)
    expect(st().blocks.some((b) => b.id === 'deck' || b.id === 'notes')).toBe(false)
    expect(st().chat.some((m) => m.role === 'user' && m.body === LINE)).toBe(false)
    expect(store.turnInFlightNow()).toBe(false)
    /* the same line sent now acts once, on the restored week */
    await say(LINE)
    expect(titled('paperwork').map((b) => [b.dayKey, b.startMin])).toEqual([[TODAY, 13 * 60]])
    expect(titled('budget review')).toHaveLength(1)
  })
})

describe('PERF 25 — taps that run an executor, cold (H3)', () => {
  const PICKER: ChatMessage = {
    id: 'picker',
    role: 'mew',
    body: "here's the afternoon, roughed out — accept it, or tell me what to change.",
    ts: AT.getTime(),
    scenarios: [
      {
        id: 'early',
        name: 'early paperwork',
        line: 'paperwork right after lunch',
        todayKey: TODAY,
        places: [
          { title: 'Paperwork', tag: 'work', dayOffset: 0, startMin: 13 * 60, durationMin: 60 },
        ],
        dayLoad: { [TODAY]: 60 },
      },
    ],
  }
  const HAND_OFF: ChatMessage = {
    id: 'hand-off',
    role: 'nudge',
    nudgeType: 'delegate',
    body: 'the billing thread has been with you a while — hand it to Sam?',
    ts: AT.getTime(),
    actions: [
      { id: 'capture', label: 'capture it', kind: 'primary' },
      { id: 'later', label: 'later', kind: 'secondary' },
    ],
    payload: { label: 'billing', personLabel: 'Sam' },
  }
  const handOffs = (st: () => { captures: { title: string }[] }) =>
    st().captures.filter((c) => c.title === 'Hand the billing thread to Sam')

  it('two picks of one scenario during a cold load: it applies once', async () => {
    const chunk = onItsWay()
    const { st, show, chunk: loader, flush, titled } = await boot(chunk.answer)
    show(PICKER)
    st().pickScenario(PICKER.id, 'early')
    st().pickScenario(PICKER.id, 'early')
    await flush()
    expect(titled('paperwork')).toEqual([])
    chunk.open()
    await loader.load()
    await flush()
    expect(titled('paperwork').map((b) => b.startMin)).toEqual([13 * 60])
    expect(st().chat.find((m) => m.id === PICKER.id)!.scenarios![0].picked).toBe(true)
  })

  it("two taps on one hand-off's capture during a cold load: one capture", async () => {
    const chunk = onItsWay()
    const { st, show, flush } = await boot(chunk.answer)
    show(HAND_OFF)
    const taps = [
      st().nudgeAction(HAND_OFF.id, 'capture'),
      st().nudgeAction(HAND_OFF.id, 'capture'),
    ]
    await flush()
    expect(handOffs(st)).toEqual([])
    chunk.open()
    await Promise.all(taps)
    await flush()
    expect(handOffs(st)).toHaveLength(1)
    expect(st().chat.find((m) => m.id === HAND_OFF.id)!.resolved).toBeTruthy()
  })

  it('a pick while the chunk stays out: the reload line, and the picker stays open for the same tap', async () => {
    const chunk = outUntilBack()
    const { st, show, chunk: loader, flush, week, titled } = await boot(chunk.answer)
    show(PICKER)
    const was = week()
    /* the tap hands back its own wait (lazy-load rule 3) */
    const pick = st().pickScenario(PICKER.id, 'early')
    expect(pick).toBeInstanceOf(Promise)
    await loader.load()
    await flush()
    await pick
    expect(week()).toEqual(was)
    const said = st().chat.at(-1)!
    expect(said).toMatchObject({
      role: 'nudge',
      nudgeType: 'reload',
      body: NOT_LOADED.executorsTap,
    })
    expect(said.body).not.toMatch(NEGATION)
    expect(st().chat.find((m) => m.id === PICKER.id)!.scenarios![0].picked).toBeFalsy()
    chunk.back()
    st().pickScenario(PICKER.id, 'early')
    await loader.load()
    await flush()
    expect(titled('paperwork')).toHaveLength(1)
  })

  /* the offer door (#302's offer tap, met in this PR's landing merge): a
     change a turn that read the web offered runs through MEW's executors, so
     its tap waits for their chunk as the taps above do */
  const DO_IT = 'offer-do-web-0'
  const OFFER: ChatMessage = {
    id: 'web-offer',
    role: 'mew',
    body: 'This turn read the web, so adding “call the plumber” waits for your tap.',
    ts: AT.getTime(),
    choices: [
      {
        id: DO_IT,
        label: 'do it',
        reply: 'do it',
        appliesTool: {
          name: 'capture_intention',
          input: { title: 'call the plumber' },
          line: 'add "call the plumber"',
        },
        lasting: true,
      },
      {
        id: 'offer-keep-web',
        label: 'keep things as they are',
        reply: 'keep things as they are',
        lasting: true,
      },
    ],
  }
  const plumbers = (st: () => { captures: { title: string }[] }) =>
    st().captures.filter((c) => c.title === 'call the plumber')
  const doIt = (st: () => { chat: ChatMessage[] }) =>
    st()
      .chat.find((m) => m.id === OFFER.id)!
      .choices!.find((c) => c.id === DO_IT)!

  it("two taps on one web offer's line during a cold load: its change is made once", async () => {
    const chunk = onItsWay()
    const { st, show, flush } = await boot(chunk.answer)
    show(OFFER)
    const taps = [st().pickChoice(OFFER.id, DO_IT), st().pickChoice(OFFER.id, DO_IT)]
    await flush()
    expect(plumbers(st)).toEqual([])
    expect(doIt(st).picked).toBeFalsy()
    chunk.open()
    await Promise.all(taps)
    await flush()
    expect(plumbers(st)).toHaveLength(1)
    expect(doIt(st).picked).toBe(true)
  })

  it('a tap on a web offer while the chunk stays out: the reload line, and the line stays live for the same tap', async () => {
    const chunk = outUntilBack()
    const { st, show, chunk: loader, flush, week } = await boot(chunk.answer)
    show(OFFER)
    const was = week()
    const tap = st().pickChoice(OFFER.id, DO_IT)
    await loader.load()
    await flush()
    await tap
    expect(week()).toEqual(was)
    expect(st().chat.at(-1)).toMatchObject({
      role: 'nudge',
      nudgeType: 'reload',
      body: NOT_LOADED.executorsTap,
    })
    expect(doIt(st).picked).toBeFalsy()
    chunk.back()
    await st().pickChoice(OFFER.id, DO_IT)
    await loader.load()
    await flush()
    expect(plumbers(st)).toHaveLength(1)
    expect(doIt(st).picked).toBe(true)
  })
})

describe('PERF 25 — "forget that" sent before the chunk is in (H2)', () => {
  const KEPT: MemoryEvent = {
    id: 'kept-work',
    ts: AT.getTime() - 60_000,
    kind: 'preference',
    dayKey: TODAY,
    pref: priorityPref('work', 1, 'priorities: work'),
  }
  const RECEIPT: ChatMessage = {
    id: 'receipt',
    role: 'mew',
    body: 'Got it — work is your first priority: 1 work. "Forget that" lets it go.',
    ts: AT.getTime(),
    payload: { learnedKind: 'priority', learnedMatch: 'work' },
  }

  it('the line waits in the turn, then lets the rule go once, as a warm start does; "undo that" brings it back', async () => {
    const warm = await boot(real, { memory: [KEPT] })
    warm.show(RECEIPT)
    await warm.say('forget that')
    const expected = { week: warm.week(), reply: warm.reply() }
    const keeps = (b: Booted) =>
      b.store
        .standingRulebook(b.st())
        .prefs.some((p) => p.kind === 'priority' && p.match === 'work')
    expect(keeps(warm)).toBe(false)

    const chunk = onItsWay()
    const cold = await boot(chunk.answer, { memory: [KEPT] })
    cold.show(RECEIPT)
    const was = cold.week()
    const saying = cold.st().speak('forget that')
    await cold.flush()
    /* waiting in the turn, gate up, the rule still kept */
    expect(cold.store.turnInFlightNow()).toBe(true)
    expect(cold.week()).toEqual(was)
    expect(keeps(cold)).toBe(true)
    chunk.open()
    await saying
    await cold.flush()
    expect({ week: cold.week(), reply: cold.reply() }).toEqual(expected)
    expect(keeps(cold)).toBe(false)
    await cold.say('undo that')
    expect(keeps(cold)).toBe(true)
  })
})

describe("PERF 25 — the executors' other doors, cold", () => {
  it('makeExecutor waits for the chunk (H4): it rejects with the reload line while the chunk stays out, and gives the executor once it is in', async () => {
    const chunk = outUntilBack()
    const { store } = await boot(chunk.answer)
    await expect(store.makeExecutor()).rejects.toThrow(NOT_LOADED.executors)
    chunk.back()
    const exec = await store.makeExecutor()
    expect(typeof exec.plan).toBe('function')
  })

  it("the store's queryBrain answers with the reload line while the chunk stays out", async () => {
    const chunk = outUntilBack()
    const { st } = await boot(chunk.answer)
    await expect(st().queryBrain('how did the review go?')).resolves.toBe(NOT_LOADED.executors)
  })

  /* the memory console's two doors, in Settings: their reload line is said
     on the console, where the tap was, and the chat stays as it is */
  const READING = priorityPref('reading', 2, 'priorities: reading')
  const kept = (st: Booted['st']) =>
    st().memory.filter((e) => e.kind === 'preference' && e.pref?.match === 'reading')

  it.each([
    ['a rule saved', (st: Booted['st']) => st().saveStandingPref(READING)],
    ['a rule brought back', (st: Booted['st']) => st().bringBackRule({ pref: READING })],
  ])(
    '%s from the memory console while the chunk stays out: the console says the reload line, the chat and memory stay as they are; once it is in, the same tap keeps the rule once',
    async (_what, tap) => {
      const chunk = outUntilBack()
      const { st, flush } = await boot(chunk.answer)
      const chat = st().chat.map((m) => m.id)
      const first = tap(st)
      expect(first).toBeInstanceOf(Promise)
      await flush()
      await first
      expect(st().consoleReload).toBe(NOT_LOADED.executorsTap)
      expect(NOT_LOADED.executorsTap).not.toMatch(NEGATION)
      expect(st().chat.map((m) => m.id)).toEqual(chat)
      expect(kept(st)).toEqual([])
      chunk.back()
      const again = tap(st)
      await flush()
      await again
      expect(kept(st)).toHaveLength(1)
      expect(st().consoleReload).toBeNull()
    }
  )

  it('a rule edited while the chunk is on its way has its spec re-derived when the chunk lands', async () => {
    const originalRule = parseBudget('about 2 sessions of reading a week')!
    const original: MemoryEvent = {
      id: 'reading-original',
      ts: AT.getTime() - 60_000,
      kind: 'preference',
      dayKey: TODAY,
      pref: originalRule,
    }
    const chunk = onItsWay()
    const { store, st, flush } = await boot(chunk.answer, { memory: [original] })
    const saving = st().saveStandingPref({ ...originalRule, value: 'about 4 sessions a week' })
    await flush()
    expect(store.standingRulebook(st()).prefs[0]?.spec).toEqual({
      t: 'budget',
      unit: 'count',
      target: 2,
    })
    chunk.open()
    await saving
    await flush()
    expect(store.standingRulebook(st()).prefs[0]).toMatchObject({
      value: 'about 4 sessions a week',
      spec: { t: 'budget', unit: 'count', target: 4 },
    })
  })

  it('"update" on a rule that drifted, while the chunk stays out: the reload line in the chat, the nudge stays open and memory as it is; once it is in, the same tap updates the rule once', async () => {
    const DRIFT: ChatMessage = {
      id: 'drift',
      role: 'nudge',
      nudgeType: 'pref-drift',
      body: 'your rule says reading starts 07:00, but it has lived near 08:30 three times running. Update the rule, or keep 07:00?',
      ts: AT.getTime(),
      actions: [
        { id: 'update', label: 'Update to 08:30', kind: 'primary' },
        { id: 'keep', label: 'Keep 07:00', kind: 'secondary' },
      ],
      payload: {
        kind: 'time-default',
        match: 'reading',
        observed: 'starts 08:30',
        stated: 'reading at 7',
      },
    }
    const chunk = outUntilBack()
    const { st, show, flush } = await boot(chunk.answer)
    show(DRIFT)
    const updated = () =>
      st().memory.filter((e) => e.kind === 'preference' && e.pref?.value === 'starts 08:30')
    const first = st().nudgeAction(DRIFT.id, 'update')
    await flush()
    await first
    expect(st().chat.at(-1)).toMatchObject({
      role: 'nudge',
      nudgeType: 'reload',
      body: NOT_LOADED.executorsTap,
    })
    expect(st().chat.find((m) => m.id === DRIFT.id)!.resolved).toBeFalsy()
    expect(updated()).toEqual([])
    chunk.back()
    const again = st().nudgeAction(DRIFT.id, 'update')
    await flush()
    await again
    expect(updated()).toHaveLength(1)
    expect(st().chat.find((m) => m.id === DRIFT.id)!.resolved).toBeTruthy()
  })
})

/* H1: every variable the executors share with the store is read live. The
   store's own `let`s in create() reach the chunk through accessors on the
   context object (a copy would go stale the first time the store sets it),
   and its module-level `let`s (brainPrefs, the reader and planner slots) are
   imports, which are live bindings. Read from the AST of both files, so a
   variable added to either side is checked the moment it exists. */
const STORE = fileURLToPath(new URL('../store.ts', import.meta.url))
const EXECUTORS = fileURLToPath(new URL('../executors.ts', import.meta.url))
const parse = (f: string) =>
  ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true)

function letNames(statements: readonly ts.Statement[]): Set<string> {
  const out = new Set<string>()
  for (const st of statements)
    if (ts.isVariableStatement(st) && st.declarationList.flags & ts.NodeFlags.Let)
      for (const d of st.declarationList.declarations)
        if (ts.isIdentifier(d.name)) out.add(d.name.text)
  return out
}

/** an identifier that reads a variable (not a key, a member name, a
    declaration, an import's name or a type) */
function reads(n: ts.Identifier): boolean {
  const p = n.parent
  if (ts.isPropertyAccessExpression(p) && p.name === n) return false
  if (
    (ts.isPropertyAssignment(p) ||
      ts.isPropertySignature(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isMethodSignature(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isGetAccessorDeclaration(p) ||
      ts.isSetAccessorDeclaration(p)) &&
    p.name === n
  )
    return false
  if (ts.isImportSpecifier(p) || ts.isImportClause(p) || ts.isNamespaceImport(p)) return false
  if (ts.isBindingElement(p) && (p.propertyName === n || p.name === n)) return false
  if (
    (ts.isVariableDeclaration(p) ||
      ts.isParameter(p) ||
      ts.isFunctionDeclaration(p) ||
      ts.isTypeAliasDeclaration(p) ||
      ts.isInterfaceDeclaration(p)) &&
    p.name === n
  )
    return false
  if (ts.isTypeReferenceNode(p) || ts.isQualifiedName(p)) return false
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false
  return true
}

describe('PERF 25 — what the executors share with the store is read live (H1)', () => {
  it("the store's lets reach the chunk through accessors or live imports, never by value", () => {
    const store = parse(STORE)
    const moduleLets = letNames(store.statements)
    let closureLets = new Set<string>()
    const accessors = { get: new Set<string>(), set: new Set<string>(), plain: new Set<string>() }
    const inStore = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.expression.getText(store) === 'create' && n.typeArguments) {
        const fn = n.arguments[0]
        if (fn && ts.isArrowFunction(fn) && ts.isBlock(fn.body))
          closureLets = letNames(fn.body.statements)
      }
      if (
        ts.isVariableDeclaration(n) &&
        n.type?.getText(store) === 'ExecCtx' &&
        n.initializer &&
        ts.isObjectLiteralExpression(n.initializer)
      )
        for (const p of n.initializer.properties) {
          const name = p.name?.getText(store)
          if (!name) continue
          if (ts.isGetAccessorDeclaration(p)) accessors.get.add(name)
          else if (ts.isSetAccessorDeclaration(p)) accessors.set.add(name)
          else accessors.plain.add(name)
        }
      n.forEachChild(inStore)
    }
    inStore(store)

    const chunk = parse(EXECUTORS)
    const viaCtx = new Set<string>()
    const destructured = new Set<string>()
    const imported = new Set<string>()
    const read = new Set<string>()
    const inChunk = (n: ts.Node): void => {
      if (
        ts.isImportDeclaration(n) &&
        ts.isStringLiteral(n.moduleSpecifier) &&
        n.moduleSpecifier.text === './store' &&
        n.importClause &&
        !n.importClause.isTypeOnly &&
        n.importClause.namedBindings &&
        ts.isNamedImports(n.importClause.namedBindings)
      )
        for (const e of n.importClause.namedBindings.elements)
          if (!e.isTypeOnly) imported.add(e.name.text)
      if (ts.isPropertyAccessExpression(n) && n.expression.getText(chunk) === 'ctx')
        viaCtx.add(n.name.text)
      if (
        ts.isVariableDeclaration(n) &&
        n.initializer?.getText(chunk) === 'ctx' &&
        ts.isObjectBindingPattern(n.name)
      )
        for (const el of n.name.elements)
          destructured.add((el.propertyName ?? el.name).getText(chunk))
      if (ts.isIdentifier(n) && reads(n)) read.add(n.text)
      n.forEachChild(inChunk)
    }
    inChunk(chunk)

    /* anti-vacuous: each reader found its subject */
    expect(closureLets.size).toBeGreaterThan(0)
    expect(moduleLets.size).toBeGreaterThan(0)
    expect(accessors.get.size).toBeGreaterThan(0)
    expect(accessors.plain.size).toBeGreaterThan(0)
    expect(destructured.size).toBeGreaterThan(0)

    /* every accessor reads and writes a real let of the store's */
    expect([...accessors.set].sort()).toEqual([...accessors.get].sort())
    expect([...accessors.get].filter((n) => !closureLets.has(n))).toEqual([])
    /* what the chunk reads through ctx is exactly those accessors */
    expect([...viaCtx].sort()).toEqual([...accessors.get].sort())
    /* no let of the store's goes in by value: not as a plain member, not
       destructured, and none is read by its own name unless imported */
    const lets = new Set([...closureLets, ...moduleLets])
    expect([...accessors.plain].filter((n) => lets.has(n))).toEqual([])
    expect([...destructured].filter((n) => lets.has(n))).toEqual([])
    expect([...read].filter((n) => lets.has(n) && !imported.has(n))).toEqual([])
    /* the module-level ones the chunk reads, each a live import */
    expect([...imported].filter((n) => moduleLets.has(n)).sort()).toEqual(
      expect.arrayContaining(['brainPrefs', 'dayPlanner', 'replyReader'])
    )
  })
})

/* Y2: every door to the executors waits for them. ex() throws while their
   chunk is out, and the test runner loads it at once, so a door that skips
   the wait would pass every suite here and fail only cold. Read from the
   AST: each ex() call sits in a door named below, each door waits (exReady,
   loadExecutors or the chunk's own load) before its first ex() or
   executorFor(), and executorFor, the one factory, is called only from the
   doors named for it. A new door fails here until it is named, with its
   wait. */
const WAITS = new Set(['exReady', 'loadExecutors', 'executorsChunk.load'])
const EX_DOORS: Record<string, string> = {
  executorFactory:
    'the one ToolExecutor, built only by executorFor (whose callers are below); its tools run in a turn past its wait',
  queryBrain: 'waits on loadExecutors, or answers with the reload line',
  speak: 'the turn waits (exReady, else loadExecutors) before a tool runs',
  pickScenario: 'exReady, else tapOnceIn',
  nudgeAction: 'exReady, else tapOnceIn',
  bringBackRule: 'exReady, else tapOnceIn (the console line)',
  saveStandingPref: 'exReady, else tapOnceIn (the console line)',
  splitInTwo: 'exReady, else tapOnceIn (the dock tap waits for the split executor)',
}
const FACTORY_DOORS: Record<string, string> = {
  speak: 'builds the turn executor; its tools run past the turn wait',
  makeExecutor: 'waits on the chunk load first, and rejects with the reload line',
  offerHost: "the offer tap's executor: pickChoice reaches tapOffer past exReady, else tapOnceIn",
}

/** the door a node sits in: a top-level function, a member of create(), or
    a method of the store's api */
function doorOf(n: ts.Node): { name: string; node: ts.Node } | null {
  const chain: { name: string; node: ts.Node }[] = []
  for (let p = n.parent; p; p = p.parent) {
    const name =
      (ts.isFunctionDeclaration(p) || ts.isMethodDeclaration(p)) && p.name
        ? p.name.getText()
        : ts.isPropertyAssignment(p) || ts.isVariableDeclaration(p)
          ? p.name.getText()
          : ts.isBinaryExpression(p) &&
              p.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
              ts.isIdentifier(p.left)
            ? p.left.text
            : null
    if (name) chain.unshift({ name, node: p })
  }
  const at = chain[0]?.name === 'useMew' ? (chain[1]?.name === 'api' ? 2 : 1) : 0
  return chain[at] ?? null
}

describe('PERF 25 — every door to the executors waits for them (Y2)', () => {
  it('each ex() and executorFor() sits in a named door, past its wait', () => {
    const store = parse(STORE)
    const uses = new Map<string, { node: ts.Node; first: number; calls: number }>()
    const factory = new Map<string, { node: ts.Node; first: number }>()
    const waits: ts.CallExpression[] = []
    const walk = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression.getText(store)
        const door = callee === 'ex' || callee === 'executorFor' ? doorOf(n) : null
        if (door && callee === 'ex') {
          const u = uses.get(door.name) ?? { node: door.node, first: n.getStart(store), calls: 0 }
          u.first = Math.min(u.first, n.getStart(store))
          u.calls++
          uses.set(door.name, u)
        }
        if (door && callee === 'executorFor') {
          const f = factory.get(door.name) ?? { node: door.node, first: n.getStart(store) }
          f.first = Math.min(f.first, n.getStart(store))
          factory.set(door.name, f)
        }
        if (WAITS.has(callee)) waits.push(n)
      }
      n.forEachChild(walk)
    }
    walk(store)

    /* anti-vacuous: the reader found the doors there are */
    const calls = [...uses.values()].reduce((sum, u) => sum + u.calls, 0)
    expect(calls).toBeGreaterThan(30)
    expect(waits.length).toBeGreaterThan(5)

    /* every door is named, and every named door still exists */
    expect([...uses.keys()].sort()).toEqual(Object.keys(EX_DOORS).sort())
    expect([...factory.keys()].sort()).toEqual(Object.keys(FACTORY_DOORS).sort())

    /* each door waits before its first use (the factory's tools wait in the
       doors that build it) */
    const waitsIn = (node: ts.Node) =>
      waits
        .filter((w) => w.getStart(store) >= node.getStart(store) && w.getEnd() <= node.getEnd())
        .map((w) => w.getStart(store))
    for (const [name, u] of uses) {
      if (name === 'executorFactory') continue
      expect(Math.min(...waitsIn(u.node)), name).toBeLessThan(u.first)
    }
    expect(Math.min(...waitsIn(factory.get('makeExecutor')!.node))).toBeLessThan(
      factory.get('makeExecutor')!.first
    )
  })
})
