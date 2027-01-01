/* PLANNER slice 0: the exported makeExecutor, driven the way the ACCESS lane's
   MCP bridge will drive it, with runTool from adapters/model/tools.ts and no
   chat turn around it. It is the same executor speak() uses (the AST pin in
   executor-forwarding.test.ts holds that), so these prove the door works from
   outside a turn: a change lands through the one mutation path and undoes as
   one step, a read changes nothing, and the hooks a caller lends are called
   where a turn would call them. Neutral fixtures: paperwork. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { runTool } from '../../adapters/model/tools'
import type { Block } from '../../domain/types'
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

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40)
const PAPER: Block = {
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
}

const boot = async (extra: Block[] = []) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks: [PAPER, ...extra],
    settings: { sustenance: 'off' },
    pristine,
  })
}
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
const paper = (id = 'paper') => useMew.getState().blocks.find((b) => b.id === id)!

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 0 — makeExecutor, from outside a chat turn', () => {
  it('a move lands through the store and one undo takes it back; each leaves its card', async () => {
    await boot()
    const exec = await makeExecutor()
    const moved = await runTool(
      'move_task',
      { query: 'paperwork', toDayOffset: 0, toStartMin: 17 * 60 },
      exec
    )
    await tick()
    expect(moved).toMatch(/^Moved — Paperwork now lives today at 17:00/)
    expect(paper().startMin).toBe(17 * 60)

    const undone = await runTool('undo_last_action', {}, exec)
    await tick()
    expect(undone).toMatch(/^Undone/)
    expect(paper().startMin).toBe(14 * 60)

    const cards = useMew.getState().chat.filter((m) => m.role === 'tool')
    expect(cards.map((m) => m.tool?.state)).toEqual(['done', 'done'])
  })

  it('a change made outside a turn: the next chat message can still undo it, once', async () => {
    await boot()
    const exec = await makeExecutor()
    await runTool('move_task', { query: 'paperwork', toDayOffset: 0, toStartMin: 17 * 60 }, exec)
    await tick()
    expect(paper().startMin).toBe(17 * 60)

    /* the owner's next message reaches it (the hold a scenario pick gets, #293) */
    await useMew.getState().speak('undo that')
    await tick()
    expect(paper().startMin).toBe(14 * 60)

    /* once: a change outside a turn, then an unrelated message, and the hold
       has gone by the message after it */
    await runTool('move_task', { query: 'paperwork', toDayOffset: 0, toStartMin: 16 * 60 }, exec)
    await tick()
    await useMew.getState().speak('how does my afternoon look?')
    await tick()
    await useMew.getState().speak('undo that')
    await tick()
    expect(paper().startMin).toBe(16 * 60)
  })

  it('a read changes nothing, and chips it posts carry previews', async () => {
    await boot()
    const exec = await makeExecutor()
    const before = JSON.stringify(useMew.getState().blocks)
    await runTool('list_blocks', { day: 0 }, exec)
    expect(JSON.stringify(useMew.getState().blocks)).toBe(before)

    await runTool(
      'offer_choices',
      {
        prompt: 'when should the paperwork happen?',
        options: [
          { label: '16:00', reply: 'move the Paperwork to 16:00' },
          { label: 'keep it', reply: 'ok, keep it as it is' },
        ],
      },
      exec
    )
    const chips = useMew.getState().chat.at(-1)!.choices!
    expect(chips.map((c) => c.preview?.ghosts.length)).toEqual([1, 0])
  })

  it('uncomplete_task reopens by title with the same receipt and one undo, ignoring an id-like extra', async () => {
    await boot()
    useMew.getState().toggleComplete('paper')
    await tick()
    const exec = await makeExecutor()
    const receipt = await runTool(
      'uncomplete_task',
      { query: 'Paperwork', blockId: 'made-up-id' },
      exec
    )
    expect(receipt).toBe(
      'Paperwork (today 14:00) is open again: zero mews today; say "undo that" and it\'s done again.'
    )
    expect(paper().status).toBe('open')
    expect(useMew.getState().memory.filter((e) => e.kind === 'completed')).toEqual([])

    await runTool('undo_last_action', {}, exec)
    await tick()
    expect(paper().status).toBe('done')
    expect(useMew.getState().memory.filter((e) => e.kind === 'completed')).toHaveLength(1)
  })

  it('uncomplete_task reads title + day, and two done names ask which before anything opens', async () => {
    await boot([{ ...PAPER, id: 'paper-yesterday', dayKey: '2026-06-09' }])
    useMew.getState().toggleComplete('paper')
    await tick()
    useMew.getState().toggleComplete('paper-yesterday')
    await tick()
    const exec = await makeExecutor()

    const ask = await runTool('uncomplete_task', { query: 'Paperwork' }, exec)
    expect(ask).toBe(
      'The options are on screen as clickable chips: "today 14:00" · "Tuesday 14:00". END your turn here; the pick (or the user\'s own typed words) arrives as the next user message.'
    )
    expect(paper().status).toBe('done')
    expect(paper('paper-yesterday').status).toBe('done')

    const receipt = await runTool('uncomplete_task', { query: 'Paperwork', fromDayOffset: 0 }, exec)
    expect(receipt).toBe(
      'Paperwork (today 14:00) is open again: zero mews today; say "undo that" and it\'s done again.'
    )
    expect(paper().status).toBe('open')
    expect(paper('paper-yesterday').status).toBe('done')
  })

  it('the hooks a caller lends are called where a turn calls them', async () => {
    await boot()
    const acts: string[] = []
    const labels: string[] = []
    let cardsAhead = 0
    const keys: string[] = []
    const exec = await makeExecutor({
      onAct: () => acts.push('act'),
      working: (l) => labels.push(l),
      beforeCard: () => cardsAhead++,
      dedupReadOnly: (key, run) => {
        keys.push(key)
        return run()
      },
    })
    await runTool('find_slot', { durationMin: 30, dayOffset: 0 }, exec)
    expect(acts).toEqual([]) // a read is not an act
    expect(keys).toHaveLength(1)
    expect(labels).toEqual(['finding a slot…'])

    await runTool('move_task', { query: 'paperwork', toDayOffset: 0, toStartMin: 16 * 60 }, exec)
    await tick()
    expect(acts).toEqual(['act'])
    expect(labels.at(-1)).toBe('moving it…')
    expect(cardsAhead).toBe(2) // the row closes before each card
  })
})
