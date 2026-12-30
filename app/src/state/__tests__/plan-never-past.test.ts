/* #116, through the REAL store: a placement MEW picks the time for never
   starts in the past. When the scorer finds nothing left today, the first-fit
   fallback used to start from the plannable day's START, so at 20:46 "block 2h
   for writing" landed at 8:00 that morning, with a breather tucked in after it.
   (v0.7.0 did the same from 18:30 on: pre-existing, and rarer since #51's
   plannable hours.) Now today's first-fit looks from now, a day already gone
   has no slot to find, and (PLANNER slice 1) an ask that cannot fit inside the
   hours lands at the best place still ahead — tonight past the usual end — with
   tomorrow one tap away. The breather pass never tucks a rest into time
   already gone. Keyless and keyed; adapters faked at their seams
   (the batch-blocks harness); no jsdom. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent, Settings } from '../../domain/types'
import { chatOrder } from '../../adapters/storage-port'

/* ── fakes ────────────────────────────────────────────────────────── */

const fakeDb = {
  blocks: new Map<string, unknown>(),
  captures: new Map<string, unknown>(),
  chat: new Map<string, unknown>(),
  memory: new Map<string, unknown>(),
  settings: null as Settings | null,
  chatAsc(): ChatMessage[] {
    return ([...this.chat.values()] as ChatMessage[]).sort(chatOrder)
  },
  reset() {
    this.blocks.clear()
    this.captures.clear()
    this.chat.clear()
    this.memory.clear()
    this.settings = null
  },
}

vi.mock('../../adapters/storage', () => ({
  createDexieStorage: () => ({
    load: async () => ({
      blocks: [...fakeDb.blocks.values()],
      captures: [...fakeDb.captures.values()],
      chat: fakeDb.chatAsc(),
      memory: [...fakeDb.memory.values()],
      settings: fakeDb.settings,
    }),
    putBlocks: async (bs: { id: string }[]) => bs.forEach((b) => fakeDb.blocks.set(b.id, b)),
    deleteBlocks: async (ids: string[]) => ids.forEach((i) => fakeDb.blocks.delete(i)),
    putCaptures: async (cs: { id: string }[]) => cs.forEach((c) => fakeDb.captures.set(c.id, c)),
    deleteCaptures: async (ids: string[]) => ids.forEach((i) => fakeDb.captures.delete(i)),
    putChat: async (ms: { id: string }[]) => ms.forEach((m) => fakeDb.chat.set(m.id, m)),
    countChat: async () => fakeDb.chat.size,
    loadChatBefore: async () => [],
    loadChatOlderThan: async () => [],
    deleteChat: async (ids: string[]) => ids.forEach((i) => fakeDb.chat.delete(i)),
    putMemory: async (es: { id: string }[]) => es.forEach((e) => fakeDb.memory.set(e.id, e)),
    deleteMemory: async (ids: string[]) => ids.forEach((i) => fakeDb.memory.delete(i)),
    putSettings: async (s: Settings) => {
      fakeDb.settings = s
    },
    loadSyncMap: async () => [],
    saveSyncMap: async () => {},
    deleteSyncForCalendar: async () => {},
    exportJson: async () => '{}',
    importJson: async () => {},
    getAuditLog: async () => [],
    wipe: async () => fakeDb.reset(),
  }),
}))

vi.mock('../../adapters/desktop', () => ({
  isTauri: () => false,
  readBackup: async () => null,
  latestBackupDate: async () => null,
  writeBackup: async () => {},
  registerCloseFlush: () => {},
  backupPath: () => '',
  openBackupFolder: async () => {},
  onUpdateReady: () => {},
  applyUpdate: async () => {},
  brainEndpoint: async () => null,
  brainStatus: async () => null,
  onBrainEndpoint: () => {},
  onBrainStatus: () => {},
  onShellTick: () => {},
  onTrayAction: () => {},
  updateTray: async () => {},
}))

vi.mock('../../adapters/notify', () => {
  const stub = () => ({ mirror: () => {} })
  return { createNotifier: stub, createBrowserNotifier: stub }
})

vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: () => ({
    ingest: async () => {},
    recall: async () => [],
    health: async () => false,
    listPrefs: async () => [],
    links: async () => [],
  }),
}))

/* a scripted local model — the recurrence-on-duplicate pin needs a keyed turn
   that fires exec.duplicate() with an rrule (keyless carries no recurrence).
   Provider 'ollama' (modelLocation:'local') runs midTurn; nothing touches net. */
const scriptedModel = {
  chunks: [] as string[],
  midTurn: null as null | ((exec: import('../../adapters/model').ToolExecutor) => void),
  reset() {
    this.chunks = []
    this.midTurn = null
  },
}
vi.mock('../../adapters/model/aiAdapter', () => ({
  createAiAdapter: (spec: { provider: string }) => ({
    id: spec.provider,
    async *converse(
      _thread: unknown,
      _ctx: unknown,
      exec: import('../../adapters/model').ToolExecutor
    ) {
      if (spec.provider !== 'ollama') throw Object.assign(new Error('offline'), { statusCode: 503 })
      const [first, ...rest] = scriptedModel.chunks
      if (first) yield first
      scriptedModel.midTurn?.(exec)
      for (const c of rest) yield c
    },
  }),
}))

import { useMew } from '../store'

/* ── harness ──────────────────────────────────────────────────────── */

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'

function block(over: Partial<Block>): Block {
  return {
    id: over.id ?? Math.random().toString(36).slice(2),
    title: 'Deck',
    tag: 'work',
    dayKey: TODAY,
    startMin: 9 * 60,
    endMin: 10 * 60,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

async function fresh(
  blocks: Block[],
  memory: MemoryEvent[] = [],
  location: 'remote' | 'local' = 'remote'
) {
  fakeDb.reset()
  blocks.forEach((b) => fakeDb.blocks.set(b.id, b))
  memory.forEach((e) => fakeDb.memory.set(e.id, e))
  /* a connected calendar (id 'c') so external blocks survive hydrate's
     adopt-orphaned-externals sweep; 'import' kind ⇒ no background live sync. */
  fakeDb.settings = {
    ...pristine.settings,
    modelLocation: location,
    sustenance: 'off', // the fixtures are the whole week: no seeded meals
    calendars: [
      { id: 'c', name: 'Work', who: 'me', provider: 'google', kind: 'import', readOnly: true },
    ],
  }
  vi.setSystemTime(TUE(8, 30))
  useMew.setState(
    {
      ...pristine,
      lastTickDay: TODAY,
      nowMs: TUE(8, 30).getTime(),
      lastActivityMs: TUE(8, 30).getTime(),
    },
    true
  )
  await useMew.getState().hydrate()
}

const chat = () => useMew.getState().chat
const blocks = () => useMew.getState().blocks
const say = (text: string) => useMew.getState().speak(text)
const settle = async () => {
  await Promise.resolve()
  vi.advanceTimersByTime(1)
  await Promise.resolve()
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  scriptedModel.reset()
})

/* ── fixtures ─────────────────────────────────────────────────────── */

const WED = '2026-06-10'
const chipMsgs = () => chat().filter((m) => (m.choices?.length ?? 0) > 0)
const lastMew = () =>
  chat()
    .filter((m) => m.role === 'mew')
    .at(-1)!.body
const onToday = () => blocks().filter((b) => b.dayKey === TODAY)
const titled = (t: string) => blocks().filter((b) => b.title === t)
const clock = (h: number, m = 0) => vi.setSystemTime(TUE(h, m))
/** Tuesday: the morning 8:00–9:00 free, a long deck, dinner; tomorrow's
    morning is taken until 10:00 */
const week = () => [
  block({ id: 'deck', title: 'Q3 deck', startMin: 9 * 60, endMin: 11 * 60 + 30 }),
  block({ id: 'dinner', title: 'Dinner', tag: 'private', startMin: 19 * 60, endMin: 20 * 60 }),
  block({ id: 'wed-am', title: 'Standup prep', dayKey: WED, startMin: 8 * 60, endMin: 10 * 60 }),
]

describe('#116 — a placement MEW times never starts in the past', () => {
  it('at 20:46 "block 2h for writing": nothing lands this morning; it lands tomorrow, tonight one tap away', async () => {
    await fresh(week())
    clock(20, 46)
    const before = onToday().map((b) => b.id)
    await say('block 2h for writing')
    await settle()
    /* task 101: tonight holds no 2 h inside the hours, so the nearest day
       with room takes it, and tonight past the usual 22:30 is the one tap;
       never this morning */
    expect(titled('writing').map((b) => [b.dayKey, b.startMin, b.endMin])).toEqual([
      [WED, 10 * 60 + 30, 12 * 60 + 30],
    ])
    const writing = titled('writing')[0]
    expect(onToday().map((b) => b.id)).toEqual(before)
    expect(chat().some((m) => /runs 30 min past your usual 22:30/.test(m.body))).toBe(true)
    const offer = chipMsgs().at(-1)!
    expect(offer.choices!.map((c) => c.label)).toEqual(['today 21:00 instead', 'keep 10:30'])
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await settle()
    /* the same block moves, still ahead of the clock */
    expect(titled('writing').map((b) => [b.id, b.dayKey, b.startMin, b.endMin])).toEqual([
      [writing.id, TODAY, 21 * 60, 23 * 60],
    ])
  })

  it('"keep" leaves it where it landed', async () => {
    await fresh(week())
    clock(20, 46)
    await say('block 2h for writing')
    await settle()
    const offer = chipMsgs().at(-1)!
    await useMew.getState().pickChoice(offer.id, offer.choices![1].id)
    await settle()
    expect(titled('writing').map((b) => [b.dayKey, b.startMin])).toEqual([[WED, 10 * 60 + 30]])
  })

  it('"tonight" too', async () => {
    await fresh(week())
    clock(20, 46)
    await say('block 2h for writing tonight')
    await settle()
    expect(
      blocks().filter(
        (b) => b.dayKey === TODAY && b.startMin < 20 * 60 + 46 && /writing/.test(b.title)
      )
    ).toEqual([])
  })

  it('a plan that fits after now lands there, as before', async () => {
    await fresh(week())
    clock(20, 46)
    await say('block 1h for email')
    await settle()
    expect(titled('email').map((b) => [b.dayKey, b.startMin, b.endMin])).toEqual([
      [TODAY, 21 * 60, 22 * 60],
    ])
  })

  it('a morning ask the scorer finds no room for today stays out of the hour already gone', async () => {
    /* 9:40: the only free hour today is 8:00–9:00, already past */
    await fresh([block({ id: 'deck', title: 'Q3 deck', startMin: 9 * 60, endMin: 22 * 60 + 30 })])
    clock(9, 40)
    await say('block 1h for reading')
    await settle()
    /* never in the hour already gone: it lands on the nearest day with room,
       and tonight after the deck is the one tap (task 101) */
    expect(titled('reading').filter((b) => b.dayKey === TODAY)).toEqual([])
    expect(titled('reading').map((b) => b.dayKey)).toEqual([WED])
    expect(chipMsgs().at(-1)!.body).toMatch(
      /^reading is held tomorrow [0-9:]+–[0-9:]+ \(the nearest day with room\), and today 22:30–23:30 is the other option \(past your usual 22:30\)\.$/
    )
  })

  it('before the plannable start, the first-fit still waits for it', async () => {
    await fresh([block({ id: 'deck', title: 'Q3 deck', startMin: 8 * 60, endMin: 22 * 60 + 30 })])
    /* the store's clock only moves forward (#96): set it back to 6:30 outright */
    clock(6, 30)
    useMew.setState({ nowMs: TUE(6, 30).getTime(), lastActivityMs: TUE(6, 30).getTime() })
    await say('block 1h for reading')
    await settle()
    /* nothing before the plannable start: the nearest day with room, and
       the first free air past the deck is the one tap (task 101) */
    expect(titled('reading').filter((b) => b.dayKey === TODAY)).toEqual([])
    expect(titled('reading')[0].startMin).toBeGreaterThanOrEqual(8 * 60)
    expect(chipMsgs().at(-1)!.body).toMatch(/and today 22:30–23:30 is the other option/)
  })

  it('keyed: work logged on a day already gone gets no breather there', async () => {
    const MON = '2026-06-08'
    await fresh(
      [
        block({ id: 'a', title: 'Q3 deck', dayKey: MON, startMin: 8 * 60, endMin: 10 * 60 }),
        block({ id: 'b', title: 'Budget', dayKey: MON, startMin: 10 * 60, endMin: 12 * 60 }),
      ],
      [],
      'local'
    )
    clock(14, 0)
    scriptedModel.midTurn = (exec) => {
      exec.plan({
        places: [
          { title: 'notes', tag: 'work', dayOffset: -1, startMin: 12 * 60, durationMin: 60 },
        ],
        frees: [],
      })
    }
    await say('I also did an hour of notes yesterday at noon')
    await settle()
    expect(titled('notes').map((b) => [b.dayKey, b.startMin])).toEqual([[MON, 12 * 60]])
    expect(blocks().filter((b) => b.dayKey === MON && b.tag === 'rest')).toEqual([])
  })

  it('the breather pass never tucks a rest into a stretch that has already ended', async () => {
    /* a four-hour unbroken morning run, then a plan at 14:00 for later today */
    await fresh([
      block({ id: 'a', title: 'Q3 deck', startMin: 8 * 60, endMin: 10 * 60 }),
      block({ id: 'b', title: 'Budget', startMin: 10 * 60, endMin: 12 * 60 }),
    ])
    clock(14, 0)
    await say('block 1h for notes at 15:00')
    await settle()
    expect(titled('notes').map((b) => [b.dayKey, b.startMin])).toEqual([[TODAY, 15 * 60]])
    expect(onToday().filter((b) => b.tag === 'rest' && b.startMin < 14 * 60)).toEqual([])
    expect(lastMew()).not.toMatch(/breather/)
  })

  it('keyed: a place with no time on a day already gone lands today and says so', async () => {
    await fresh(week(), [], 'local')
    clock(14, 0)
    let reply = ''
    scriptedModel.midTurn = (exec) => {
      reply = exec.plan({
        places: [{ title: 'notes', tag: 'work', dayOffset: -1, durationMin: 60 }],
        frees: [],
      })
    }
    await say('block an hour for notes yesterday')
    await settle()
    const notes = titled('notes')
    expect(notes.map((b) => b.dayKey)).toEqual([TODAY])
    expect(notes[0].startMin).toBeGreaterThanOrEqual(14 * 60) // still ahead of the clock
    expect(reply).toMatch(
      /is held for notes — Monday has already gone by; the other option is one tap away on screen/
    )
  })
})
