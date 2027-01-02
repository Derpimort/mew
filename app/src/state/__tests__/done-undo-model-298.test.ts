/* Task 298: with a model connected, a done tick can be taken back.

   Two claims, each through the tool call a model makes (a scripted local
   model hands the turn the real executor), with a keyless twin beside it:
   (1) "undo" right after a done tick opens the block again, with a nudge
       posted in between (the micro-break the Done offers), and after that
       nudge's "Keep going";
   (2) a finished block opens again when the owner asks in plain words:
       reopen, not done, uncheck, or taking its mew off.
   A block opened again keeps its time and loses its credit, and nothing
   else goes back: the block the keyed turn placed, the morning's done block
   and its mew, and lunch all stay.

   Neutral fixture, through the real store: Wednesday 2026-06-10 at 12:20,
   an inbox sweep done this morning (10:00-10:45) and lunch at 12:30. The
   keyed turn places "Draft review" now, for an hour (over lunch, allowed),
   and the dock's checkbox ticks it done: the stretch since 10:00 is long
   enough for the micro-break offer, and lunch leaves ten minutes. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MEW_TOOLS, runTool } from '../../adapters/model/tools'
import { MEW_VOICE, type ToolExecutor } from '../../adapters/model/types'
import { parseCommand } from '../../domain/parse'
import type { Block, MemoryEvent } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  scriptedModel,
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
const NOON = new Date(2026, 5, 10, 12, 20)
const TODAY = '2026-06-10'
const block = (over: Partial<Block>): Block => ({
  id: 'x',
  title: 'x',
  tag: 'work',
  dayKey: TODAY,
  startMin: 0,
  endMin: 0,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})
const SWEEP = block({
  id: 'sweep',
  title: 'Inbox sweep',
  startMin: 10 * 60,
  endMin: 10 * 60 + 45,
  status: 'done',
  completedAt: new Date(2026, 5, 10, 10, 45).getTime(),
})
const SWEEP_MEW: MemoryEvent = {
  id: 'c-sweep',
  ts: new Date(2026, 5, 10, 10, 45).getTime(),
  kind: 'completed',
  dayKey: TODAY,
  tag: 'work',
  plannedMin: 45,
  deep: false,
  title: 'Inbox sweep',
  startMin: 10 * 60,
  endMin: 10 * 60 + 45,
  blockId: 'sweep',
}
const LUNCH = block({
  id: 'lunch',
  title: 'Lunch',
  tag: 'private',
  startMin: 12 * 60 + 30,
  endMin: 13 * 60 + 15,
})

const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
const st = () => useMew.getState()
const boot = async () => {
  vi.setSystemTime(NOON)
  await freshStore(useMew, {
    at: NOON,
    blocks: [SWEEP, LUNCH],
    memory: [SWEEP_MEW],
    settings: { sustenance: 'off', modelLocation: 'local' },
    pristine,
  })
}
/** a keyed turn: the scripted model makes `call`, and its answer is kept */
const keyed = async (text: string, call: (exec: ToolExecutor) => Promise<string>) => {
  let out = ''
  scriptedModel.reset()
  scriptedModel.midTurn = async (exec) => {
    out = await call(exec)
  }
  await st().speak(text)
  await tick()
  return out
}
/** the floor answers this turn (the model steps aside) */
const onTheFloor = async (text: string) => {
  useMew.setState((s) => ({ settings: { ...s.settings, modelLocation: 'remote' as const } }))
  await st().speak(text)
  await tick()
  useMew.setState((s) => ({ settings: { ...s.settings, modelLocation: 'local' as const } }))
}
const draft = () => st().blocks.find((b) => b.title === 'Draft review')
const of = (id: string) => st().blocks.find((b) => b.id === id)
const mewsFor = (id: string) => ({
  here: st().memory.filter((e) => e.kind === 'completed' && e.blockId === id).length,
  onDisk: [...fakeDb.memory.values()].filter(
    (e) => (e as MemoryEvent).kind === 'completed' && (e as MemoryEvent).blockId === id
  ).length,
})
const microBreak = () =>
  st().chat.findLast((m) => m.role === 'nudge' && m.nudgeType === 'micro-break')

/** the keyed turn places the draft now, then the dock's checkbox ticks it */
const placeAndTick = async () => {
  await boot()
  await keyed('draft review now for an hour', (exec) =>
    runTool(
      'plan_blocks',
      {
        places: [
          {
            title: 'Draft review',
            tag: 'work',
            dayOffset: 0,
            startMin: 12 * 60 + 20,
            durationMin: 60,
            allowOverlap: true,
          },
        ],
      },
      exec
    )
  )
  const placed = draft()
  expect(placed, 'SPEC: the keyed turn placed the draft').toBeDefined()
  expect([placed!.startMin, placed!.endMin], 'SPEC: now, for an hour').toEqual([740, 800])
  const count = st().blocks.length
  st().toggleComplete(placed!.id)
  await tick()
  expect(draft()!.status, 'SPEC: the checkbox ticked it done').toBe('done')
  expect(mewsFor(placed!.id).here, 'SPEC: with its mew').toBe(1)
  expect(microBreak()?.resolved, 'SPEC: the Done posted its micro-break offer').toBeFalsy()
  return { id: placed!.id, count }
}

/** opened again: its time kept, its credit gone, and nothing else back */
const openedAgain = (id: string, count: number) => {
  expect(of(id)?.status, 'the draft is open again').toBe('open')
  expect([of(id)?.startMin, of(id)?.endMin], 'it keeps its time').toEqual([740, 800])
  expect(mewsFor(id), 'its mew is gone, here and on disk').toEqual({ here: 0, onDisk: 0 })
  expect(st().blocks.length, 'the block the keyed turn placed stays').toBe(count)
  expect(of('sweep')?.status, "the morning's done block stays done").toBe('done')
  expect(mewsFor('sweep'), 'with its mew').toEqual({ here: 1, onDisk: 1 })
  const lunch = of('lunch')
  expect(
    lunch && [lunch.title, lunch.startMin, lunch.endMin, lunch.status],
    'lunch stays as it was'
  ).toEqual(['Lunch', 750, 795, 'open'])
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
  scriptedModel.reset()
  vi.useRealTimers()
})

describe('task 298 (1): "undo" right after a done tick opens the block again', () => {
  it("the model's undo_last_action, with the Done's micro-break posted in between", async () => {
    const { id, count } = await placeAndTick()
    const said = await keyed('undo', (exec) => runTool('undo_last_action', {}, exec))
    expect(said, 'the undo acts').not.toMatch(/changed since|stays as it stands/)
    expect(said, "the model's undo says what it took back").toMatch(
      /Draft review is open again, still at 12:20/
    )
    openedAgain(id, count)
  })

  it('the model\'s undo_last_action after "Keep going" on that micro-break', async () => {
    const { id, count } = await placeAndTick()
    await st().nudgeAction(microBreak()!.id, 'keep')
    await tick()
    expect(microBreak()?.resolved, 'SPEC: the offer is answered').toBeTruthy()
    const said = await keyed('undo', (exec) => runTool('undo_last_action', {}, exec))
    expect(said, 'the undo acts').not.toMatch(/changed since|stays as it stands/)
    expect(said, "the model's undo says what it took back").toMatch(
      /Draft review is open again, still at 12:20/
    )
    openedAgain(id, count)
  })

  it('the keyless twin: "undo" on the floor', async () => {
    const { id, count } = await placeAndTick()
    await onTheFloor('undo')
    openedAgain(id, count)
  })
})

describe('task 298 (2): a finished block opens again when asked in plain words', () => {
  it("the model's uncomplete_task", async () => {
    const { id, count } = await placeAndTick()
    const said = await keyed('the draft review is not done', (exec) =>
      runTool('uncomplete_task', { query: 'Draft review' }, exec)
    )
    expect(said, 'its receipt').toMatch(/^Draft review \(today 12:20\) is open again/)
    openedAgain(id, count)
  })

  it('the keyless twins: "reopen draft review" and "draft review is not done"', async () => {
    for (const words of ['reopen draft review', 'draft review is not done']) {
      const { id, count } = await placeAndTick()
      await onTheFloor(words)
      openedAgain(id, count)
    }
  })

  it('"uncheck", "untick" and taking its mew off read as opening it again (keyless)', () => {
    const intents = [
      'uncheck draft review',
      'un-check draft review',
      'untick draft review',
      'remove the mew from draft review',
      'take the mew off draft review',
    ].map((words) => {
      const got = parseCommand(words, NOON) as { kind: string; query?: string }
      return `${words} → ${got.kind} ${got.query ?? ''}`.trim()
    })
    expect(intents).toEqual([
      'uncheck draft review → uncomplete draft review',
      'un-check draft review → uncomplete draft review',
      'untick draft review → uncomplete draft review',
      'remove the mew from draft review → uncomplete draft review',
      'take the mew off draft review → uncomplete draft review',
    ])
  })

  it('every verb the remove line leaves for "the mew from / off / off of" is one the reopen line reads (keyless)', () => {
    const words = ['remove', 'delete', 'drop', 'take'].flatMap((verb) =>
      ['from', 'off', 'off of'].map((prep) => `${verb} the mew ${prep} draft review`)
    )
    const read = words.map((w) => {
      const got = parseCommand(w, NOON) as { kind: string; query?: string }
      return `${w} → ${got.kind} ${got.query ?? ''}`.trim()
    })
    expect(read).toEqual(words.map((w) => `${w} → uncomplete draft review`))
    const others = ['cancel', 'scrap', 'skip'].map((verb) => {
      const w = `${verb} the mew from draft review`
      return `${w} → ${(parseCommand(w, NOON) as { kind: string }).kind}`
    })
    expect(
      others,
      'GUARD: the remove verbs the reopen line leaves stay with the remove line, as on the tip: none falls to the inbox'
    ).toEqual([
      'cancel the mew from draft review → remove',
      'scrap the mew from draft review → remove',
      'skip the mew from draft review → remove',
    ])
  })

  it('on the floor, "remove the mew from draft review" opens it again, and the block stays', async () => {
    const { id, count } = await placeAndTick()
    await onTheFloor('remove the mew from draft review')
    openedAgain(id, count)
  })

  it('the model is told those words open a finished block again', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'uncomplete_task')!
    for (const words of [/un-?check/i, /not done/i, /mew off/i])
      expect.soft(tool.description, `the tool's description names ${words}`).toMatch(words)
    const line = MEW_VOICE.split('\n').find((l) => l.includes('uncomplete_task'))!
    for (const words of [/un-?check/i, /not done/i, /mew off/i])
      expect.soft(line, `the prompt's line names ${words}`).toMatch(words)
  })
})
