/* VIEW 5: what an option draws is what its tap does, with a key and without.
   Keyless, a chip's reply is read by the rules floor, the same reading its
   picture is drawn from (option-previews.test.ts holds that). With a key, the
   reply went to the model, which could make a different week from the one
   drawn. Each row here runs keyed, with a model that answers in words and
   moves nothing: the pointer goes over the option through the views' own
   handler, the picture is the one the views would draw (drawnPreview), the
   option is tapped, and the week stored after the tap is the week drawn.

   Through the real store; the model is the harness's scripted one. Fixtures
   use the neutral scenario: paperwork, personal time. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { applyGhosts, type OptionPreview } from '../../domain/preview'
import { addDaysKey } from '../../domain/time'
import type { Block, ChatMessage, MemoryEvent } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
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
/* after the harness: these read the store */
import { drawnPreview } from '../../ui/focus/drawnPreview'
import { previewItems } from '../../ui/focus/ghostModel'
import {
  clearOptionPreview,
  getShownPreview,
  optionKey,
  optionPreviewHandlers,
} from '../../ui/focus/optionPreview'

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40) // Wednesday, June 10
const TODAY = '2026-06-10'

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
    title: 'Paperwork',
    tag: 'work',
    dayKey: TODAY,
    startMin: 14 * 60,
    endMin: 16 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

const st = () => useMew.getState()
const blocks = () => st().blocks
const chipMsgs = () => st().chat.filter((m) => m.choices?.length)
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))

const boot = async (
  bs: Block[],
  over: { memory?: MemoryEvent[]; ask?: boolean; at?: Date; endMin?: number } = {}
) => {
  const at = over.at ?? WED
  vi.setSystemTime(at)
  await freshStore(useMew, {
    at,
    blocks: bs,
    memory: over.memory,
    settings: {
      sustenance: 'off',
      modelLocation: 'local',
      ...(over.ask ? { estimateAutosize: 'ask' as const } : {}),
      ...(over.endMin ? { plannableHours: { startMin: 9 * 60, endMin: over.endMin } } : {}),
    },
    pristine,
  })
}
/** the floor answers this turn (the model steps aside); the tap after is keyed */
async function onTheFloor(text: string) {
  useMew.setState((s) => ({ settings: { ...s.settings, modelLocation: 'remote' as const } }))
  await st().speak(text)
  await tick()
  useMew.setState((s) => ({ settings: { ...s.settings, modelLocation: 'local' as const } }))
}

/** the model of the pick's turn: it answers in words and moves nothing */
function quietModel() {
  scriptedModel.reset()
  scriptedModel.chunks = ['Okay.']
}

/** the week as stored, without ids (an added block's id is the executor's) */
const weekOf = (bs: Block[]) =>
  bs.map((b) => [b.title, b.tag, b.dayKey, b.startMin, b.endMin, b.status].join(' ')).sort()

/** Point at the option, read the picture the views draw, tap it. */
async function hoverThenTap(
  key: string,
  preview: OptionPreview | undefined,
  tap: () => Promise<void> | void
) {
  optionPreviewHandlers(key, preview).onPointerEnter?.({ pointerType: 'mouse' })
  const drawn = drawnPreview(getShownPreview(), blocks(), TODAY)
  const before = blocks()
  quietModel()
  clearOptionPreview(key)
  await tap()
  await tick()
  return { drawn, before, after: blocks(), askedModel: scriptedModel.ctxToday != null }
}

const hoverThenPick = (msg: ChatMessage, chipId: string) => {
  const chip = msg.choices!.find((c) => c.id === chipId)!
  return hoverThenTap(optionKey(msg.id, chip.id), chip.preview, () =>
    st().pickChoice(msg.id, chip.id)
  )
}

/** the row's claim: something was drawn, and the owner's week stored after
    the tap is the week drawn. Returns the rests MEW's pacing pass added past
    the picture (a long work run earns a Breather after a plan or a split,
    keyed and keyless alike; no picture draws it yet), so each row names them.
    A ghost drawn as a window (hatched, "between 8:00 and 22:30") holds when
    its block lands on the window's day, inside it. */
function expectLandedAsDrawn(r: Awaited<ReturnType<typeof hoverThenTap>>, what: string) {
  expect(r.drawn, what).not.toBeNull()
  expect(r.drawn!.ghosts.length + (r.drawn!.touches?.length ?? 0), what).toBeGreaterThan(0)
  const own = (bs: Block[]) => bs.filter((b) => b.placedBy !== 'pacing')
  const drawnWeek = applyGhosts(r.before, r.drawn!).map((b) => {
    const g = r.drawn!.ghosts.find((x) => x.blockId === b.id && x.range)
    const got = g && r.after.find((x) => x.id === b.id)
    if (!g?.range || !got || got.dayKey !== g.dayKey) return b
    const len = got.endMin - got.startMin
    const inside =
      got.startMin >= g.range.earliestStartMin &&
      got.startMin <= g.range.latestStartMin &&
      len >= g.range.minMin &&
      len <= g.range.maxMin
    return inside ? { ...b, startMin: got.startMin, endMin: got.endMin } : b
  })
  expect(weekOf(own(r.after)), what).toEqual(weekOf(own(drawnWeek)))
  expect(weekOf(r.after), what).not.toEqual(weekOf(r.before))
  return r.after
    .filter((b) => b.placedBy === 'pacing' && !r.before.some((x) => x.id === b.id))
    .map((b) => `${b.title} ${b.startMin}-${b.endMin}`)
}

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  clearOptionPreview()
  scriptedModel.reset()
  vi.useRealTimers()
})

describe('keyed, a chip’s tap makes the week its picture drew', () => {
  it('a model’s own chip: the move drawn is the move made, and the model is not asked again', async () => {
    await boot([block({ id: 'paper' })])
    scriptedModel.midTurn = (exec) => {
      exec.offerChoices({
        prompt: 'where should the paperwork go?',
        options: [
          { label: '17:00', reply: 'move the Paperwork to 17:00' },
          { label: 'leave it', reply: 'ok, leave it as it is' },
        ],
      })
    }
    await st().speak('find the paperwork a better spot')
    await tick()
    const offer = chipMsgs().at(-1)!
    const r = await hoverThenPick(offer, offer.choices![0].id)
    expect(expectLandedAsDrawn(r, 'the 17:00 chip')).toEqual([])
    expect(r.drawn!.ghosts).toEqual([
      expect.objectContaining({ kind: 'move', blockId: 'paper', startMin: 17 * 60 }),
    ])
    expect(r.askedModel).toBe(false)
  })

  it('a calendar landing’s rescue chips: each one drawn is the one made', async () => {
    const paced: [string, string[]][] = []
    for (const id of ['shift', 'split', 'roll']) {
      await boot([block({ id: 'paper' })])
      st().simulatePull([
        { eventId: 'sync', title: 'Design sync', startMin: 14 * 60 + 30, endMin: 15 * 60 },
      ])
      await tick()
      const offer = chipMsgs().at(-1)!
      expect(offer.choices!.map((c) => c.id)).toContain(id)
      const r = await hoverThenPick(offer, id)
      paced.push([id, expectLandedAsDrawn(r, id)])
      expect(r.askedModel, id).toBe(false)
      /* the roll's time is MEW's to pick at the tap: its words name the
         window it lands in, never one span */
      if (id === 'roll')
        expect(previewItems(r.before, r.drawn!, TODAY, TODAY).map((i) => i.text)).toEqual([
          'tomorrow: Paperwork moves to a time between 8:00 and 22:30',
        ])
    }
    /* the split's part 2 runs on from the sync into a work run that earns a
       breather; the shift and the roll leave none */
    expect(paced).toEqual([
      ['shift', []],
      ['split', ['Breather 960-975']],
      ['roll', []],
    ])
  })

  it('a rescue offer’s drop chip: the block drawn leaving is the one removed', async () => {
    /* drift-fallback.test.ts's day: flexible Groceries at 14:00, walled
       around it, so new work at 14:00 offers to drop it */
    const wall = (id: string, dayKey: string, startMin: number, endMin: number) =>
      block({ id, title: 'Offsite', protected: true, dayKey, startMin, endMin })
    await boot([
      block({ id: 'groceries', title: 'Groceries', tag: 'private', endMin: 15.5 * 60 }),
      wall('wall-am', TODAY, 8 * 60, 14 * 60),
      wall('wall-pm', TODAY, 15.5 * 60, 22.5 * 60),
      wall('wed-early', addDaysKey(TODAY, 1), 8 * 60, 9 * 60),
      wall('thu-wall', addDaysKey(TODAY, 1), 10 * 60, 22.5 * 60),
    ])
    await onTheFloor('block 1h for the release review today at 14')
    const offer = chipMsgs().at(-1)!
    expect(offer.choices!.map((c) => c.id)).toContain('drop-groceries')
    const r = await hoverThenPick(offer, 'drop-groceries')
    expect(expectLandedAsDrawn(r, 'drop')).toEqual([])
    expect(blocks().some((b) => b.id === 'groceries')).toBe(false)
    expect(r.askedModel).toBe(false)
  })

  it('a which-one ask’s chip: the block drawn leaving is the one removed', async () => {
    await boot([
      block({ id: 'p-am', title: 'Personal time', tag: 'private', startMin: 600, endMin: 660 }),
      block({ id: 'p-pm', title: 'Personal time', tag: 'private', startMin: 1080, endMin: 1140 }),
    ])
    scriptedModel.midTurn = (exec) => {
      exec.remove({ query: 'personal time' })
    }
    await st().speak('remove personal time')
    await tick()
    const ask = chipMsgs().at(-1)!
    const pm = ask.choices!.find((c) => c.preview?.ghosts[0]?.blockId === 'p-pm')!
    const r = await hoverThenPick(ask, pm.id)
    expect(expectLandedAsDrawn(r, pm.label)).toEqual([])
    expect(blocks().map((b) => b.id)).toEqual(['p-am'])
    expect(r.askedModel).toBe(false)
  })

  it('the "give them room" chip: the length drawn is the length given', async () => {
    /* six lived days of hour-plus work finishing 24 min past a 2h plan, as in
       option-previews.test.ts: a plan of the same kind gets the pad offer */
    const lived: MemoryEvent[] = []
    for (let i = 1; i <= 6; i++) {
      const k = addDaysKey(TODAY, -i)
      lived.push({
        id: `done${i}`,
        ts: new Date(`${k}T11:24:00`).getTime(),
        kind: 'completed',
        dayKey: k,
        tag: 'work',
        plannedMin: 120,
        deep: true,
        startMin: 9 * 60,
        endMin: 11 * 60,
      })
    }
    await boot([block({ id: 'paper', tag: 'private', startMin: 17 * 60, endMin: 18 * 60 })], {
      memory: lived,
      ask: true,
    })
    /* the offer follows a placement; the floor places it, the tap is keyed */
    await onTheFloor('block the budget review tomorrow')
    const offer = chipMsgs().find((m) => m.choices!.some((c) => c.id === 'pad'))!
    const r = await hoverThenPick(offer, 'pad')
    expect(expectLandedAsDrawn(r, 'pad')).toEqual([])
    expect(r.askedModel).toBe(false)
  })

  it('an alternative beside what MEW did applies its own picture, as it did before', async () => {
    /* no-bounce.test.ts's evening: 21:50, hours to 22:30, a fixed call at
       23:15; the hour lands tonight, and tomorrow 9:00 is the other option */
    await boot(
      [block({ id: 'call', title: 'Home call', startMin: 23 * 60 + 15, endMin: 24 * 60 })],
      { at: new Date(2026, 5, 10, 21, 50), endMin: 22 * 60 + 30 }
    )
    await onTheFloor('block 1h for prod release tonight')
    const offer = chipMsgs().find((m) => m.choices!.some((c) => c.appliesPreview))
    expect(offer, 'an alternative chip was offered').toBeDefined()
    const alt = offer!.choices!.find((c) => c.appliesPreview)!
    const r = await hoverThenPick(offer!, alt.id)
    expect(expectLandedAsDrawn(r, alt.label)).toEqual([])
    expect(r.askedModel).toBe(false)
  })

  it('a scenario card places what it drew', async () => {
    await boot([block({ id: 'paper' })])
    scriptedModel.midTurn = (exec) => {
      exec.proposeScenarios({
        prompt: '',
        tasks: [
          { title: 'Tax forms', tag: 'private', durationMin: 60 },
          { title: 'Budget review', tag: 'work', durationMin: 45 },
        ],
      })
    }
    await st().speak('fit tax forms and budget review into this week')
    await tick()
    const msg = st().chat.find((m) => m.scenarios?.length)!
    const sc = msg.scenarios![0]
    const r = await hoverThenTap(optionKey(msg.id, sc.id), sc.preview, () =>
      st().pickScenario(msg.id, sc.id)
    )
    /* two hours of Paperwork after the placed pieces earns its breather */
    expect(expectLandedAsDrawn(r, sc.name)).toEqual(['Breather 960-975'])
    expect(r.askedModel).toBe(false)
  })
})

describe('keyed, what draws no change still reaches the model', () => {
  it('a chip that leaves the week as it is, and a chip whose picture went stale, speak to the model', async () => {
    await boot([block({ id: 'paper' })])
    scriptedModel.midTurn = (exec) => {
      exec.offerChoices({
        prompt: 'where should the paperwork go?',
        options: [
          { label: '17:00', reply: 'move the Paperwork to 17:00' },
          { label: 'leave it', reply: 'ok, leave it as it is' },
        ],
      })
    }
    await st().speak('find the paperwork a better spot')
    await tick()
    const offer = chipMsgs().at(-1)!
    const leave = await hoverThenPick(offer, offer.choices![1].id)
    expect(leave.drawn!.ghosts).toEqual([])
    expect(leave.askedModel).toBe(true)
    expect(weekOf(leave.after)).toEqual(weekOf(leave.before))

    /* the same offer again, then the paperwork moves before the tap: the
       picture no longer describes the week, so none is drawn and the model
       reads the reply */
    scriptedModel.midTurn = (exec) => {
      exec.offerChoices({
        prompt: 'where should the paperwork go?',
        options: [{ label: '17:00', reply: 'move the Paperwork to 17:00' }],
      })
    }
    await st().speak('find the paperwork a better spot')
    await tick()
    const again = chipMsgs().at(-1)!
    st().dragMove('paper', TODAY, 11 * 60)
    const stale = await hoverThenPick(again, again.choices![0].id)
    expect(stale.drawn).toBeNull()
    expect(stale.askedModel).toBe(true)
  })
})
