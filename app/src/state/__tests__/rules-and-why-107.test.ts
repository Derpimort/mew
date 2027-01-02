/* Task 107 through the REAL store, keyless: "what are my rules" lists the
   standing rules by kind, and "why is X there?" answers from what placed the
   block. The scenario walk's five questions are asked of its own week
   (walkWeekFixture, from its export), where no block keeps a reason yet: the
   answers come from the rule each block sits by, or say it was placed
   before reasons were kept. A neutral Wednesday shows the reasons MEW keeps
   from now on: an ask and the rule it followed, a move MEW made to clear
   room with its way back, and the owner's own move, typed and dragged. The
   guards: questions about anything but a block of the week read as they do
   today. No network, no keys. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage } from '../../domain/types'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'
import { WALK_NOW, walkBlocks, walkMemory } from './walkWeekFixture'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const st = () => useMew.getState()
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await st().speak(t)
  await flush()
}
const lastMew = (): ChatMessage | undefined => st().chat.findLast((m) => m.role === 'mew')
const said = () => lastMew()?.body ?? ''

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/* the walk's week and rules, at the walk's clock (Thursday 8:35) */
async function walk() {
  vi.setSystemTime(WALK_NOW)
  await freshStore(useMew, {
    at: WALK_NOW,
    blocks: walkBlocks(),
    memory: walkMemory(),
    settings: { sustenance: 'off', energyFit: 'off' },
    pristine,
  })
  await flush()
}

describe('task 107: the walk’s five questions, asked of its own week', () => {
  it('"what are my rules" lists them by kind, each as the memory console words it', async () => {
    await walk()
    await say('what are my rules')
    const lines = said().split('\n')
    expect(
      lines.slice(0, 4),
      'CLAIM: the heading, the priorities, the fixed times, the flexible pieces'
    ).toEqual([
      'Your rules, by kind:',
      'Priorities: 1 fitness · 2 paperwork · 3 work · 4 personal time',
      'Fixed times: fitness → starts 05:45 · work → starts 08:20 · work stop → starts 16:45 · dinner → starts 18:45 · paperwork → starts 20:30',
      'Flexible pieces: personal time → 60–90 min, starting between 6:45 and 7:15 · lunch → 45–60 min, starting between 11:00 and 13:30 · gaming → 45 min, starting between 16:45 and 18:00 · evening float → 45 min, starting between 20:30 and 21:15',
    ])
    const group = (head: string) =>
      (lines.find((l) => l.startsWith(`${head}: `)) ?? '').slice(head.length + 2).split(' · ')
    for (const b of [
      'paperwork → at least 3.5h a week',
      'partner time → at least 7h a week',
      'gaming → at least 3 sessions a week',
      'personal time → at least 21h a week',
    ])
      expect(group('Budgets'), `CLAIM: the budget "${b}"`).toContain(b)
    for (const a of [
      'gaming → after work',
      'partner time → after dinner',
      'fitness → stays where it is',
      'fitness → 60m',
    ])
      expect(group('Also'), `CLAIM: the rule "${a}"`).toContain(a)
    expect(
      lines.some((l) => l.startsWith('Floats: ')),
      'the walk kept no float'
    ).toBe(false)
  })

  it('"why is paperwork there?" names the rule it sits by', async () => {
    await walk()
    await say('why is paperwork there?')
    expect(said(), 'CLAIM: the next paperwork, by its rule').toBe(
      'Paperwork sits today 20:30–21:15, where your rule puts it: paperwork starts 20:30.'
    )
  })

  it('"why did you move gaming?" says it sits where its rule puts it (MEW kept no move of it)', async () => {
    await walk()
    await say('why did you move gaming?')
    expect(said(), 'CLAIM: no move is kept, and its rule holds').toBe(
      'Gaming sits today 17:30–18:15, where your rule puts it: gaming 45 min, starting between 16:45 and 18:00.'
    )
  })

  it('"why did you move lunch?" finds the lunch off its rule, placed before reasons were kept', async () => {
    await walk()
    await say('why did you move lunch?')
    expect(said(), 'CLAIM: the lunch off its rule, and that no reason was kept for it').toBe(
      'Lunch sits tomorrow 15:30–16:30, off your rule for it (lunch 45–60 min, starting between 11:00 and 13:30); it was placed before I kept reasons.'
    )
  })

  it('"why is budget review at 21:15 on friday?" finds that block by its place', async () => {
    await walk()
    await say('why is budget review at 21:15 on friday?')
    expect(said(), 'CLAIM: Friday’s 21:15, with no rule and no reason kept').toBe(
      'Budget review sits tomorrow 21:15–23:15; it was placed before I kept reasons.'
    )
  })
})

/* a neutral week of the owner's: Wednesday 9:40, Team standup running */
const WED = new Date(2026, 5, 10, 9, 40)
const TODAY = '2026-06-10'
const TOMORROW = '2026-06-11'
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
const STANDUP = block({ id: 'standup', title: 'Team standup', startMin: h(9, 30), endMin: h(10) })
const byTitle = (t: string) => st().blocks.find((b) => b.title === t)
const at = (b: Block | undefined) =>
  b && { dayKey: b.dayKey, startMin: b.startMin, endMin: b.endMin }

async function boot(blocks: Block[]) {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    /* a week of the owner's: an empty one would bring the sample */
    blocks: [STANDUP, ...blocks],
    settings: { sustenance: 'off', energyFit: 'off' },
    pristine,
  })
  await flush()
}

/* task 105's own week for the move MEW makes to clear room (mover-way-back:
   "the receipt carries put Lunch back"), on its clock: Tuesday 8:31 */
const TUE = new Date(2026, 5, 9, 8, 31)
const TUE_KEY = '2026-06-09'
async function bootTuesday(blocks: Block[]) {
  vi.setSystemTime(TUE)
  await freshStore(useMew, {
    at: TUE,
    blocks: blocks.map((b) => ({ ...b, dayKey: TUE_KEY })),
    settings: { sustenance: 'off' },
    pristine,
  })
  await flush()
}

describe('task 107: the reasons MEW keeps from now on', () => {
  it('a block placed by an ask and a rule: "why is paperwork there?" names both', async () => {
    await boot([])
    await say('remember that paperwork is always at 20:30')
    await say('block 1h for paperwork tomorrow')
    expect(at(byTitle('paperwork')), '(premise) the rule placed it').toEqual({
      dayKey: TOMORROW,
      startMin: h(20, 30),
      endMin: h(21, 30),
    })
    await say('why is paperwork there?')
    expect(said(), 'CLAIM: the ask and the rule').toBe(
      'Paperwork sits tomorrow 20:30–21:30 because you asked for it ("block 1h for paperwork tomorrow"), and your rule puts it there: paperwork starts 20:30.'
    )
  })

  it('a move MEW made to clear room: "why did you move lunch?" names it, and its way back is one tap', async () => {
    await bootTuesday([
      block({ id: 'lunch', title: 'Lunch', tag: 'private', startMin: h(12), endMin: h(12, 45) }),
    ])
    await say('block 1h for report today at 12:00')
    expect(at(byTitle('Lunch')), '(premise) the lunch moved aside').toEqual({
      dayKey: TUE_KEY,
      startMin: h(13),
      endMin: h(13, 45),
    })
    expect(
      st().chat.some((m) => m.choices?.some((c) => c.id === 'drift-back')),
      '(premise) the receipt carries its way back'
    ).toBe(true)

    await say('why did you move lunch?')
    const answer = lastMew()!
    expect(answer.body, 'CLAIM: MEW moved it, to clear report, and the way back is one tap').toBe(
      'I moved Lunch to today 13:00–13:45 to clear report. Putting it back is one tap away.'
    )
    expect(
      answer.choices?.map((c) => c.label),
      'CLAIM: the tap is on the answer'
    ).toEqual(['put Lunch back'])
    await st().pickChoice(answer.id, answer.choices![0].id)
    await flush()
    expect(at(byTitle('Lunch')), 'CLAIM: the tap puts the lunch back').toEqual({
      dayKey: TUE_KEY,
      startMin: h(12),
      endMin: h(12, 45),
    })
    expect(at(byTitle('report')), 'the report stays where it was asked').toEqual({
      dayKey: TUE_KEY,
      startMin: h(12),
      endMin: h(13),
    })
  })

  it('the owner’s own move, typed or dragged: MEW says the owner moved it', async () => {
    await boot([
      block({ id: 'gaming', title: 'Gaming', tag: 'private', startMin: h(17), endMin: h(17, 45) }),
    ])
    await say('move gaming to 18:00')
    expect(at(byTitle('Gaming')), '(premise) the move landed').toEqual({
      dayKey: TODAY,
      startMin: h(18),
      endMin: h(18, 45),
    })
    await say('why is gaming there?')
    expect(said(), 'CLAIM: a typed move is the owner’s').toBe(
      'You moved Gaming to today 18:00–18:45.'
    )

    expect(st().dragMove('gaming', TODAY, h(19)), '(premise) the drag lands').toBe('moved')
    await flush()
    await say('why did you move gaming?')
    expect(said(), 'CLAIM: a drag is the owner’s').toBe('You moved Gaming to today 19:00–19:45.')
  })

  /* review Y2: "put it back" on the owner's own move brings the block back
     with the reason it had there, as undo does. A protected focus hour is
     held time, so a drag onto it offers the way back. */
  const FOCUS = block({
    id: 'focus',
    title: 'Focus hour',
    startMin: h(14),
    endMin: h(15),
    protected: true,
  })
  const dragOntoFocus = async (title: string) => {
    const b = byTitle(title)!
    expect(st().dragMove(b.id, TODAY, h(14)), '(premise) the drag lands').toBe('moved')
    await flush()
    const offer = st().chat.findLast((m) => m.choices?.some((c) => c.label === 'put it back'))
    expect(offer, '(premise) the drag offers its way back').toBeDefined()
    return offer!
  }
  const tapPutBack = async (offer: ChatMessage) => {
    await st().pickChoice(offer.id, offer.choices!.find((c) => c.label === 'put it back')!.id)
    await flush()
  }

  it('review Y2: a block MEW placed for an ask, dragged and put back: the answer is the ask again', async () => {
    await boot([FOCUS])
    await say('block 1h for report today at 11:00')
    expect(at(byTitle('report')), '(premise) the ask placed it').toEqual({
      dayKey: TODAY,
      startMin: h(11),
      endMin: h(12),
    })
    await tapPutBack(await dragOntoFocus('report'))
    expect(at(byTitle('report')), '(premise) put back where it stood').toEqual({
      dayKey: TODAY,
      startMin: h(11),
      endMin: h(12),
    })
    await say('why is report there?')
    expect(said(), 'CLAIM: the reason it had there, not a move of the owner’s').toBe(
      'Report sits today 11:00–12:00 because you asked for it ("block 1h for report today at 11:00").'
    )
  })

  it('review Y2: a block from before reasons were kept, dragged and put back: the answer says so again', async () => {
    await boot([
      FOCUS,
      block({ id: 'gaming', title: 'Gaming', tag: 'private', startMin: h(17), endMin: h(17, 45) }),
    ])
    await tapPutBack(await dragOntoFocus('Gaming'))
    expect(at(byTitle('Gaming')), '(premise) put back where it stood').toEqual({
      dayKey: TODAY,
      startMin: h(17),
      endMin: h(17, 45),
    })
    await say('why is gaming there?')
    expect(said(), 'CLAIM: no reason kept, as before the drag').toBe(
      'Gaming sits today 17:00–17:45; it was placed before I kept reasons.'
    )
  })

  it('review Y2 (guard): "undo that" after the drag brings the ask’s reason back too', async () => {
    await boot([FOCUS])
    await say('block 1h for report today at 11:00')
    await dragOntoFocus('report')
    await say('undo that')
    expect(at(byTitle('report')), '(premise) undone to where it stood').toEqual({
      dayKey: TODAY,
      startMin: h(11),
      endMin: h(12),
    })
    await say('why is report there?')
    expect(said()).toBe(
      'Report sits today 11:00–12:00 because you asked for it ("block 1h for report today at 11:00").'
    )
  })

  it('an empty rulebook: "what are my rules" says how to keep the first', async () => {
    await boot([])
    await say('what are my rules')
    expect(said(), 'CLAIM: the first rule’s way in').toBe(
      'Your rulebook is ready for its first rule. Tell me one like "remember that paperwork is always at 20:30" and I\'ll keep it.'
    )
  })

  it('a name the week does not hold, and "it" with nothing touched', async () => {
    await boot([])
    await say('why is gardening there?')
    expect(said(), 'CLAIM: the name is not in the week').toBe(
      '"gardening" is a name the week has yet to hold.'
    )
    await say('why is it there?')
    expect(said(), 'CLAIM: "it" with nothing touched asks for the name').toBe(
      'Name the block, and I’ll say what placed it.'
    )
  })

  it('questions about anything but a block of the week read as they do today (guard)', async () => {
    await boot([])
    for (const q of [
      'why is the sky blue?',
      'what are the rules of chess?',
      'why did you say that?',
    ]) {
      await say(q)
      expect(said(), q).not.toMatch(
        /^Your rules, by kind:| sits | moved |^Name the block|a name the week has yet to hold|^Your rulebook/
      )
    }
  })
})
