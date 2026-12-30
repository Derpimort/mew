/* SEC 3 (task 115), MEW's tools on the tap of an offer, cold (lazy-load-rule.md §5).
   A turn that read the web offers its changes; the tap runs the call through MEW's
   tools (adapters/model/tools.ts, a lazy chunk). A turn that searched has loaded them
   already; an offer kept from an earlier session, tapped after a reload, loads them
   on its tap. So every case here taps after a reload: one store posts the offers and
   writes them, then a fresh module registry boots the next store from the same disk,
   with the chunk cold while the store has hydrated (lazy-load rule §5, manager 5126).
   Every case awaits the tap it drives; none waits by time. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import type { Block, ChatMessage } from '../../domain/types'
import { dayKey } from '../../domain/time'
import { NOT_LOADED } from '../firstUse'
import { offerBody } from '../../adapters/model/webGate'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* the chunk, counted, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline. Registered per test (doMock,
   after resetModules), so each test's first import runs it afresh. */
const chunk = { loads: 0, failNext: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failNext) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return importOriginal()
}

type Store = typeof import('../store')
let useMew: Store['useMew']
let makeExecutor: Store['makeExecutor']
const st = () => useMew.getState()

const AT = new Date(2026, 5, 10, 9, 40) // Wednesday, June 10
const block = (id: string, title: string, dayKey: string, startMin: number): Block => ({
  id,
  title,
  tag: 'work',
  dayKey,
  startMin,
  endMin: startMin + 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
const PAPER = block('paper', 'Paperwork', '2026-06-10', 14 * 60)
const DECK = block('deck', 'Q3 deck', '2026-06-11', 10 * 60)

/* the store's module, cold MEW's tools beside it (doMock after resetModules, so the
   registry's first import of the chunk runs countedChunk) */
async function loadStore() {
  vi.resetModules()
  vi.doMock('../../adapters/model/tools', countedChunk)
  ;({ useMew, makeExecutor } = await import('../store'))
}

/* a reload, as the owner makes one: the store's writes land, then the next store
   boots from the same disk with the tools chunk cold; it counts from here */
async function reload() {
  const { writesSettled } = await import('../pendingWrites')
  await writesSettled()
  await loadStore()
  useMew.setState({ lastTickDay: dayKey(AT), nowMs: AT.getTime(), lastActivityMs: AT.getTime() })
  await st().hydrate()
  chunk.loads = 0
}

/* an offer as a turn that read the web posts it */
const offer = async (name: string, input: unknown, line: string): Promise<ChatMessage> => {
  ;(await makeExecutor()).offer!({ name, input, line, body: offerBody(line) })
  return st().chat.at(-1)!
}
const doIt = (m: ChatMessage) => m.choices!.find((c) => c.appliesTool)!
/* the same message, as the store holds it now */
const held = (m: ChatMessage) => st().chat.find((x) => x.id === m.id)
const tap = (m: ChatMessage) => st().pickChoice(m.id, doIt(m).id)
const picked = (m: ChatMessage) =>
  st()
    .chat.find((x) => x.id === m.id)!
    .choices!.some((c) => c.picked)
const ours = () => st().blocks.filter((b) => b.id === 'paper' || b.id === 'deck')

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(AT)
  chunk.loads = 0
  chunk.failNext = false
  await loadStore()
  await freshStore(useMew, {
    at: AT,
    blocks: [PAPER, DECK],
    settings: { sustenance: 'off' },
    pristine: useMew.getState(),
  })
})
afterEach(() => {
  vi.useRealTimers()
})

describe('SEC 3 — MEW’s tools on the tap of an offer, cold', () => {
  it('the tap waits for its tools, then makes exactly that change', async () => {
    const m = await offer('clear_blocks', { scope: 'week' }, "clear the week's open blocks")
    await reload()
    expect(held(m)?.choices).toEqual(m.choices)
    expect(chunk.loads).toBe(0)

    const tapped = tap(m)
    /* on its way: the week as it was, the chip still live */
    expect(ours()).toHaveLength(2)
    expect(picked(m)).toBe(false)

    await tapped
    expect(chunk.loads).toBe(1)
    expect(ours()).toEqual([])
    expect(picked(m)).toBe(true)
    expect(st().chat.at(-1)?.body).toMatch(/^Done: .*Paperwork was removed/)
  })

  it('taps that arrive while the tools load are answered after it, on one load', async () => {
    const clear = await offer('clear_blocks', { scope: 'week' }, "clear the week's open blocks")
    const jot = await offer(
      'capture_intention',
      { title: 'call the plumber' },
      'add "call the plumber"'
    )
    await reload()
    expect([held(clear), held(jot)].every(Boolean)).toBe(true)
    const taps = [tap(jot), tap(clear)]
    expect(st().captures.some((c) => c.title === 'call the plumber')).toBe(false)

    await Promise.all(taps)
    expect(chunk.loads).toBe(1)
    expect(st().captures.some((c) => c.title === 'call the plumber')).toBe(true)
    expect(ours()).toEqual([])
  })

  it('two taps on one line while the tools load make its change once; the other line waits', async () => {
    const m = await offer(
      'plan_blocks',
      { places: [{ title: 'reading', startMin: 1020 }] },
      'put "reading"'
    )
    /* the line beside a second, as a searched turn's one message holds them */
    const clear = {
      name: 'clear_blocks',
      input: { scope: 'week' },
      line: "clear the week's open blocks",
    }
    const two: ChatMessage = {
      ...m,
      id: 'two',
      choices: [
        { ...doIt(m), id: 'offer-do-x-0', side: true },
        { ...doIt(m), id: 'offer-do-x-1', side: true, appliesTool: clear },
        ...m.choices!.filter((c) => !c.appliesTool),
      ],
    }
    /* stored as the turn's one message is */
    fakeDb.chat.set(two.id, two)
    await reload()
    expect(held(two)?.choices).toHaveLength(two.choices!.length)
    const rows = st().chat.length
    await Promise.all([
      st().pickChoice('two', 'offer-do-x-0'),
      st().pickChoice('two', 'offer-do-x-0'),
    ])
    expect(chunk.loads).toBe(1)
    expect(st().blocks.filter((b) => b.title === 'reading')).toHaveLength(1)
    /* one run: its card and its one line */
    expect(
      st()
        .chat.slice(rows)
        .filter((x) => x.role !== 'tool')
    ).toHaveLength(1)
    expect(st().chat.at(-1)?.body).toMatch(/^Done: reading was added/)
    expect(ours()).toHaveLength(2)
  })

  it('a failed load says a reload brings it, with the chip; the offer stays live, and the next tap makes it', async () => {
    const m = await offer('clear_blocks', { scope: 'week' }, "clear the week's open blocks")
    const offline = () => st().chat.filter((x) => x.body === NOT_LOADED.offer)
    await reload()
    expect(held(m)).toBeDefined()

    chunk.failNext = true
    await tap(m)
    expect(ours()).toHaveLength(2)
    expect(picked(m)).toBe(false)
    expect(offline()).toHaveLength(1)
    const [line] = offline()
    expect(line.body).toMatch(/one reload away: reloading MEW brings it/)
    expect(line.body).not.toMatch(NEGATION)
    expect(line.actions?.map((a) => a.label)).toEqual(['reload MEW'])

    /* B7: a second refused tap, with a nudge landed after the line, brings that
       same line back into view and adds none */
    useMew.setState((s) => ({
      chat: [...s.chat, { id: 'later', role: 'nudge', body: 'a later nudge', ts: AT.getTime() }],
      scrollToMsgId: null,
    }))
    chunk.failNext = true
    await tap(m)
    expect(offline()).toHaveLength(1)
    expect(st().scrollToMsgId).toBe(line.id)
    expect(picked(m)).toBe(false)

    /* the loader still tries again on the next tap */
    await tap(m)
    expect(chunk.loads).toBe(3) // the first load, the refused second, this one
    expect(ours()).toEqual([])
    expect(picked(m)).toBe(true)
  })
})
