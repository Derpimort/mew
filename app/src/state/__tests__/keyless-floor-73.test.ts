/* Task 73: the keyless floor understands what owners type first (the browser
   check of #268, board note 3420, S1-S3 and check 5a; rulings 3509 and 3687).
   Real store, keyless floor. Fixtures use the neutral scenario. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, Tag } from '../../domain/types'
import { asDayDump } from '../../domain/parse'
import { priorityOrder } from '../../domain/planPrefs'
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

import { activePrefsFrom, useMew } from '../store'

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const SUNDAY = '2026-06-14'
const TODAY = '2026-06-09'
const TOMORROW = '2026-06-10'

let n = 0
/** a session finished `d` days before Tuesday the 9th */
const done = (d: number, title: string, tag: Tag, startMin: number, min: number): MemoryEvent => ({
  id: `e${n++}`,
  ts: TUE(9).getTime() - d * 86_400_000,
  kind: 'completed',
  dayKey: `2026-06-${String(9 - d).padStart(2, '0')}`,
  title,
  tag,
  plannedMin: min,
  startMin,
  endMin: startMin + min,
})
const block = (over: Partial<Block>): Block => ({
  id: 'x',
  title: 'Paperwork',
  tag: 'work',
  dayKey: TOMORROW,
  startMin: 10 * 60 + 30,
  endMin: 11 * 60 + 30,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
  ...over,
})

const boot = async (at: Date, memory: MemoryEvent[] = [], blocks: Block[] = []) => {
  vi.setSystemTime(at)
  await freshStore(useMew, { at, memory, blocks, pristine })
  booted = new Set(useMew.getState().blocks.map((b) => b.id))
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const chat = () => useMew.getState().chat
const mewSaid = () => chat().filter((m) => m.role === 'mew')
const priorities = () => priorityOrder(activePrefsFrom(useMew.getState().memory, null))
const captures = () => useMew.getState().captures.map((c) => c.title)
/* the blocks a test's asks added (MEW's breathers and meals aside), against
   the week the boot left */
let booted = new Set<string>()
const fresh = () => useMew.getState().blocks.filter((b) => !booted.has(b.id) && !b.placedBy)
const own = () =>
  fresh()
    .map((b) => [b.title, b.dayKey, b.startMin, b.endMin].join(' '))
    .sort()

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 73 (1): a bare "forget that" asks, and captures nothing', () => {
  it('with rules, it asks which to let go, the newest one tap away', async () => {
    await boot(TUE(9))
    await say('priorities: fitness, paperwork')
    await say('forget that')
    const ask = mewSaid().at(-1)!
    expect(ask.body).toBe(
      'Which rule should I let go? The newest is paperwork; "forget" with another rule\'s name lets that one go.'
    )
    expect(ask.choices?.map((c) => [c.label, c.reply])).toEqual([
      ['forget paperwork as a priority', 'forget paperwork as a priority'],
    ])
    expect(captures()).toEqual([])
    expect(priorities()).toEqual(['fitness', 'paperwork'])
    /* the tap lets that one go */
    await useMew.getState().pickChoice(ask.id, ask.choices![0].id)
    await flush()
    expect(priorities()).toEqual(['fitness'])
  })

  it('with no rules, it says how a rule is let go', async () => {
    await boot(TUE(9))
    await say('forget it')
    expect(mewSaid().at(-1)!.body).toBe(
      'Your standing rules are open for now. Once you set one ("lunch between 11:00 and 13:30 for 45-60 min"), "forget lunch" lets it go.'
    )
    expect(captures()).toEqual([])
    /* the line's own example, typed exactly as it reads, is a rule, and its
       own "forget lunch" lets it go (ruling 5116) */
    const example = mewSaid()
      .at(-1)!
      .body.match(/\("(.+?)"\)/)![1]
    await say(example)
    expect(captures()).toEqual([])
    await say('forget lunch')
    expect(mewSaid().at(-1)!.body).toMatch(
      /^Let go of lunch \(45–60 min, starting between 11:00 and 13:30\)/
    )
  })
})

describe('task 73 (2): a priority said as a fact is set, with a receipt and undo', () => {
  it('"work is my top priority" puts work first, says so, and one undo takes it back', async () => {
    await boot(TUE(9))
    await say('priorities: fitness, paperwork')
    await say('work is my top priority')
    expect(priorities()).toEqual(['work', 'fitness', 'paperwork'])
    expect(mewSaid().at(-1)!.body).toBe(
      'Priorities set — 1 work · 2 fitness · 3 paperwork. "Undo that" puts them back as they were.'
    )
    expect(captures()).toEqual([])
    await say('undo that')
    expect(priorities()).toEqual(['fitness', 'paperwork'])
  })

  it('"work matters most" and "work comes first" do the same', async () => {
    for (const said of ['work matters most', 'work comes first']) {
      await boot(TUE(9))
      await say('priorities: fitness, paperwork')
      await say(said)
      expect(priorities()).toEqual(['work', 'fitness', 'paperwork'])
    }
  })

  it('"put work first" acts, and keeping them as they were is one tap', async () => {
    await boot(TUE(9))
    await say('priorities: fitness, paperwork')
    await say('put work first')
    expect(priorities()).toEqual(['work', 'fitness', 'paperwork'])
    const receipt = mewSaid().at(-1)!
    expect(receipt.body).toBe(
      'Priorities set — 1 work · 2 fitness · 3 paperwork. "Undo that" puts them back as they were.'
    )
    expect(receipt.choices?.map((c) => [c.label, c.reply])).toEqual([
      ['keep them as they were', 'undo that'],
    ])
    await useMew.getState().pickChoice(receipt.id, receipt.choices![0].id)
    await flush()
    expect(priorities()).toEqual(['fitness', 'paperwork'])
  })
})

describe('task 73 (3): "your usual" is the owner\'s own finished history', () => {
  const evenings = () => [3, 5, 7].map((d) => done(d, 'partner time', 'private', 18 * 60, 60))

  it('three 18:00 finishes put partner time at 18:00, and the line says "your usual"', async () => {
    await boot(TUE(9), evenings())
    await say('plan partner time on sunday')
    expect(own()).toEqual([`partner time ${SUNDAY} 1080 1140`])
    const receipt = mewSaid().find((m) => m.body.startsWith('Done — '))!.body
    expect(receipt).toMatch(/^Done — Sunday 18:00–19:00 is held for partner time \(your usual\)/)
    /* partner time is personal, so no work count rides along */
    expect(receipt).not.toMatch(/work block/)
  })

  it('with no history it lands as it always has, and the line says nothing of "usual"', async () => {
    await boot(TUE(9))
    await say('plan partner time on sunday')
    const receipt = mewSaid().find((m) => m.body.startsWith('Done — '))!.body
    expect(receipt).not.toMatch(/usual/)
    expect(receipt).not.toMatch(/work block/)
  })

  it('the work count counts work alone: personal, partner and family time are personal', async () => {
    await boot(TUE(9))
    for (const title of ['personal time', 'partner time', 'family time']) {
      await say(`plan ${title} 2h tomorrow`)
      const receipt = mewSaid().find((m) => m.body.startsWith('Done — ') && m.body.includes(title))!
      expect(receipt.body).not.toMatch(/work block/)
    }
    expect(fresh().map((b) => b.tag)).toEqual(['private', 'private', 'private'])
  })
})

describe('task 73 (4): two titles the owner has used, joined by "and", are two blocks', () => {
  it('"plan paperwork and partner time tomorrow" makes two blocks', async () => {
    await boot(TUE(9), [
      ...[2, 4, 6].map((d) => done(d, 'paperwork', 'work', 9 * 60, 60)),
      ...[3, 5, 7].map((d) => done(d, 'partner time', 'private', 18 * 60, 60)),
    ])
    await say('plan paperwork and partner time tomorrow')
    expect(fresh().map((b) => [b.title, b.dayKey])).toEqual([
      ['paperwork', TOMORROW],
      ['partner time', TOMORROW],
    ])
  })

  it('"plan research and development tomorrow" stays one block', async () => {
    await boot(TUE(9), [...[2, 4, 6].map((d) => done(d, 'paperwork', 'work', 9 * 60, 60))])
    await say('plan research and development tomorrow')
    expect(fresh().map((b) => b.title)).toEqual(['research and development'])
  })
})

describe('task 73 (5): "next <weekday>" said on that weekday is a week on (ruling 3509)', () => {
  const FRI = (h: number) => new Date(2027, 0, 1, h) // Friday, 1 January 2027

  it('said on Friday 1 January at 10:00, "next friday" is Friday 8 January, today one tap away', async () => {
    await boot(FRI(10))
    await say('block review next friday at 14:00')
    expect(own()).toEqual(['review 2027-01-08 840 900'])
    const receipt = mewSaid().find((m) => m.body.startsWith('Done — '))!.body
    expect(receipt).toMatch(/^Done — Friday 8 January 14:00–15:00 is held for review/)
    expect(receipt).toMatch(/the other option is one tap away on screen/)
    const offer = chat()
      .filter((m) => m.choices?.length)
      .at(-1)!
    /* task 105: the other option names what it moves out of its way */
    expect(offer.body).toMatch(
      /and today 14:00–15:00 is the other option \(moves Reply to Sam to 15:00\)\.$/
    )
    const today = offer.choices!.find((c) => c.id === 'alt')!
    expect(today.label).toBe('today 14:00 instead')
    await useMew.getState().pickChoice(offer.id, today.id)
    await flush()
    expect(own()).toEqual(['review 2027-01-01 840 900'])
  })

  it('said on Thursday, "next friday" is the coming Friday, as before, and the title holds no "next"', async () => {
    await boot(new Date(2026, 11, 31, 10)) // Thursday, 31 December 2026
    await say('block review next friday at 14:00')
    expect(own()).toEqual(['review 2027-01-01 840 900'])
  })
})

describe('task 73 (6): "add" always makes a new block (ruling 3687)', () => {
  it('"add paperwork 1h tomorrow" beside a paperwork block makes a second one, says so, and moving the existing one is one tap', async () => {
    await boot(TUE(9), [], [block({ id: 'pw' })])
    await say('add paperwork 1h tomorrow')
    const blocks = useMew.getState().blocks.filter((b) => !b.placedBy && /paperwork/i.test(b.title))
    expect(blocks).toHaveLength(2)
    expect(useMew.getState().blocks.find((b) => b.id === 'pw')).toMatchObject({
      startMin: 10 * 60 + 30,
    })
    const made = blocks.find((b) => b.id !== 'pw')!
    const receipt = mewSaid().find((m) => m.body.startsWith('Done — '))!.body
    expect(receipt).toMatch(/paperwork already sits tomorrow 10:30–11:30/)
    expect(receipt).not.toMatch(/moved/)
    const offer = chat()
      .filter((m) => m.choices?.some((c) => c.label === 'move the existing one instead'))
      .at(-1)!
    await useMew.getState().pickChoice(offer.id, 'alt')
    await flush()
    const after = useMew.getState().blocks.filter((b) => !b.placedBy && /paperwork/i.test(b.title))
    expect(after.map((b) => [b.id, b.dayKey, b.startMin])).toEqual([
      ['pw', TOMORROW, made.startMin],
    ])
  })
})

describe('walk D (board 3932): the onboarding box places the list the owner typed', () => {
  it('the five-item list from the box lands on today, keyless, and one undo takes it back', async () => {
    await boot(TUE(9))
    await say(
      asDayDump('paperwork 1h, team sync 30m, fitness 40 min, partner time 1h, personal time 2h')
    )
    expect(
      fresh()
        .map((b) => [b.title, b.dayKey, b.endMin - b.startMin])
        .sort()
    ).toEqual([
      ['fitness', TODAY, 40],
      ['paperwork', TODAY, 60],
      ['partner time', TODAY, 60],
      ['personal time', TODAY, 120],
      ['team sync', TODAY, 30],
    ])
    await say('undo that')
    expect(fresh()).toEqual([])
  })

  it('the box keeps an ask that starts with its own verb as said', () => {
    const canned = 'block the launch plan, block quarterly goals'
    expect(asDayDump(canned)).toBe(canned)
    expect(asDayDump('plan tomorrow: gym 1h')).toBe('plan tomorrow: gym 1h')
    expect(asDayDump('paperwork 1h, gym')).toBe('plan my day: paperwork 1h, gym')
  })
})

describe('ruling 3988: a bare hour is a guess, and the other half of the day is one tap', () => {
  it('"block gym at 7 tomorrow" holds 19:00, says how it read "at 7", and 7:00 is one tap away', async () => {
    await boot(TUE(9))
    await say('block gym at 7 tomorrow')
    expect(own()).toEqual([`gym ${TOMORROW} 1140 1200`])
    const receipt = mewSaid().find((m) => m.body.startsWith('Done — '))!.body
    expect(receipt).toMatch(
      /^Done — Wednesday 19:00–20:00 is held for gym — "at 7" reads as 19:00; the other option is one tap away on screen/
    )
    const offer = chat()
      .filter((m) => m.choices?.length)
      .at(-1)!
    expect(offer.body).toMatch(/and tomorrow 7:00–8:00 is the other option\.$/)
    const morning = offer.choices!.find((c) => c.id === 'alt')!
    expect(morning.label).toBe('tomorrow 7:00 instead')
    await useMew.getState().pickChoice(offer.id, morning.id)
    await flush()
    expect(own()).toEqual([`gym ${TOMORROW} 420 480`])
  })

  it('today, with 7:00 gone by, it holds 19:00 and offers no morning', async () => {
    await boot(TUE(10))
    await say('block gym at 7 today')
    expect(own()).toEqual([`gym ${TODAY} 1140 1200`])
    const receipt = mewSaid().find((m) => m.body.startsWith('Done — '))!.body
    expect(receipt).toMatch(/^Done — today 19:00–20:00 is held for gym — "at 7" reads as 19:00/)
    expect(receipt).not.toMatch(/the other option/)
  })

  /* review of #292 (comment 8211830465) */
  it('a stated morning is the morning, and the receipt holds no guess', async () => {
    await boot(TUE(9))
    await say('block gym at 7 tomorrow morning')
    expect(own()).toEqual([`gym ${TOMORROW} 420 480`])
    const receipt = mewSaid().find((m) => m.body.startsWith('Done — '))!.body
    expect(receipt).toMatch(/^Done — Wednesday 7:00–8:00 is held for gym/)
    expect(receipt).not.toMatch(/reads as/)
  })

  it('"at 2.30" is 14:30, said as a guess, with 2:30 one tap away', async () => {
    await boot(TUE(9))
    await say('block paperwork tomorrow at 2.30')
    expect(own()).toEqual([`paperwork ${TOMORROW} 870 930`])
    const receipt = mewSaid().find((m) => m.body.startsWith('Done — '))!.body
    expect(receipt).toMatch(
      /^Done — Wednesday 14:30–15:30 is held for paperwork — "at 2:30" reads as 14:30/
    )
    expect(receipt).toMatch(/the other option is one tap away on screen/)
    const alt = chat()
      .flatMap((m) => m.choices ?? [])
      .find((c) => c.id === 'alt')!
    expect(alt.label).toBe('tomorrow 2:30 instead')
  })
})

describe('round of #287 (round-287.md, items 2, 3 and 5)', () => {
  const receipt = () => mewSaid().find((m) => m.body.startsWith('Done — '))!.body

  /* fitness is health at the root (ruling 4309, round-299 R1): one tag whether
     or not a rule names it; the other two are life */
  it.each([
    ['block fitness 2pm to 3:30pm friday', 'fitness', 'health'],
    ['block partner time on june 15 at 18:00 for 1h', 'partner time', 'private'],
    ['11-1 personal time tomorrow', 'personal time', 'private'],
  ])(
    'the tester\'s row "%s" is apart from work, and its receipt counts no work',
    async (text, title, tag) => {
      await boot(TUE(9))
      await say(text)
      expect(useMew.getState().blocks.find((b) => b.title === title)?.tag).toBe(tag)
      expect(receipt()).toMatch(new RegExp(`^Done — .* is held for ${title}`))
      expect(receipt()).not.toMatch(/work block/)
    }
  )

  it('a block in a later week says its date, and the count line stays for this week', async () => {
    await boot(TUE(9))
    await say('block 14:00 to 15:00 on june 15 for paperwork')
    expect(receipt()).toMatch(/^Done — Monday 15 June 14:00–15:00 is held for paperwork/)
    expect(receipt()).not.toMatch(/this week/)
  })

  it('a date in another year says the year', async () => {
    await boot(TUE(9))
    await say('block 14:00 to 15:00 on june 2 for paperwork')
    expect(receipt()).toMatch(/^Done — Wednesday 2 June 2027 14:00–15:00 is held for paperwork/)
  })

  it('a block this week keeps its weekday and its count line', async () => {
    await boot(TUE(9))
    /* a work title: paperwork is life since #298's root words */
    await say('block 14:00 to 15:00 friday for deck review')
    expect(receipt()).toMatch(/^Done — Friday 14:00–15:00 is held for deck review/)
    expect(receipt()).toMatch(/hour-plus work block this week\./)
  })

  it('said on a Saturday, next Tuesday is outside the week on screen and says its date', async () => {
    await boot(new Date(2026, 5, 13, 9)) // Saturday, June 13
    await say('block paperwork tuesday at 10am')
    expect(receipt()).toMatch(/^Done — Tuesday 16 June 10:00–11:00 is held for paperwork/)
  })

  it('the other option is named once: on the line with its chips, and the receipt points to it', async () => {
    await boot(TUE(16))
    await say('block 14:00 to 15:00 today for paperwork')
    expect(receipt()).toMatch(
      /^Done — today 14:00–15:00 is held for paperwork — 14:00 has already passed today; the other option is one tap away on screen/
    )
    expect(receipt()).not.toMatch(/tomorrow 14:00–15:00/)
    const offer = chat()
      .filter((m) => m.choices?.length)
      .at(-1)!
    expect(offer.body).toBe(
      'paperwork is held today 14:00–15:00, and tomorrow 14:00–15:00 is the other option.'
    )
  })
})

describe('ruling 5116: three rows from the browser check, typed exactly', () => {
  it('"add gym at your usual time" is titled gym, taught or not', async () => {
    await boot(TUE(9))
    await say('remember that gym is always at 18:00')
    await say('add gym at your usual time')
    expect(fresh().map((b) => [b.title, b.dayKey, b.startMin])).toEqual([['gym', TODAY, 18 * 60]])
    await boot(TUE(9))
    await say('add gym at your usual time')
    expect(fresh().map((b) => b.title)).toEqual(['gym'])
  })

  it('"block focus 9-11, 1-3": the receipt names "1-3", and its chip places it', async () => {
    await boot(TUE(8))
    await say('block focus 9-11, 1-3')
    expect(fresh().map((b) => [b.title, b.startMin, b.endMin])).toEqual([['focus', 540, 660]])
    /* the receipt, then under it the rest of the line (task 144) and the way
       back for the Q3 deck it moved (task 105) */
    const said = mewSaid()
    const receipt = said.find((m) => m.body.startsWith('Done — '))!
    expect(receipt.body).toMatch(/ "1-3" is one tap away on screen\.$/)
    const offer = chat().findLast((m) => m.choices?.some((c) => c.reply === 'add focus 1-3'))!
    expect(said.indexOf(offer)).toBe(said.indexOf(receipt) + 1)
    expect(said.at(-1)!.choices?.map((c) => c.label)).toEqual(['put Q3 deck back'])
    expect(offer.body).toBe('The rest of that line, one tap away:')
    expect(offer.choices!.map((c) => [c.label, c.reply])).toEqual([['focus 1-3', 'add focus 1-3']])
    await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
    await flush()
    expect(fresh().map((b) => [b.title, b.startMin, b.endMin])).toEqual([
      ['focus', 540, 660],
      ['focus', 780, 900],
    ])
  })

  /* reviewer-gate on 5cffc46 (ruling 5222): the chip lands on the line's day */
  it.each([
    ['block focus tomorrow 9-11, 1-3', 'focus tomorrow 1-3', TOMORROW, TOMORROW],
    ['block focus friday 9-11, 1-3', 'focus friday 1-3', '2026-06-12', '2026-06-12'],
    ['block focus 9-11 tomorrow, 1-3', 'focus tomorrow 1-3', TOMORROW, TOMORROW],
    // a leftover that names its own day keeps it
    ['block focus tomorrow 9-11, friday 1-3', 'focus friday 1-3', TOMORROW, '2026-06-12'],
    // a day past the weekday words reads as its date
    ['block focus jun 19 9-11, 1-3', 'focus jun 19 1-3', '2026-06-19', '2026-06-19'],
  ])(
    '"%s": the chip reads "%s" and its tap lands on that day',
    async (line, label, first, second) => {
      await boot(TUE(8))
      await say(line)
      expect(fresh().map((b) => [b.title, b.dayKey, b.startMin, b.endMin])).toEqual([
        ['focus', first, 540, 660],
      ])
      // the day's own offers may follow; this is the line's
      const offer = chat().findLast((m) => m.body === 'The rest of that line, one tap away:')!
      expect(offer.choices!.map((c) => [c.label, c.reply])).toEqual([[label, `add ${label}`]])
      await useMew.getState().pickChoice(offer.id, offer.choices![0].id)
      await flush()
      expect(fresh().map((b) => [b.title, b.dayKey, b.startMin, b.endMin])).toEqual([
        ['focus', first, 540, 660],
        ['focus', second, 780, 900],
      ])
    }
  )
})
