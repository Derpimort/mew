/* Task 144: the sentences ui-tester-view typed in #292's browser check that the
   keyless floor still got wrong, each typed exactly, on Wednesday 2026-12-30 at
   08:30 (the check's clock). Real store, keyless floor. Neutral fixtures. */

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

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
/* the positive-voice ratchet's reading of a negation */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i
const WED = (h: number, m = 0) => new Date(2026, 11, 30, h, m) // Wednesday, Dec 30
const TODAY = '2026-12-30'
const THU = '2026-12-31'
const FRI = '2027-01-01'
const SAT = '2027-01-02'
const SUN = '2027-01-03'

/* one block of the owner's on Monday, so the start finds their week and
   seeds no sample one, as the check's fresh owners emptied it */
const desk: Block = {
  id: 'desk',
  title: 'Desk tidy',
  tag: 'work',
  dayKey: '2026-12-28',
  startMin: 16 * 60,
  endMin: 16 * 60 + 30,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
let booted = new Set<string>()
const boot = async (at: Date = WED(8, 30), blocks: Block[] = [desk]) => {
  vi.setSystemTime(at)
  await freshStore(useMew, { at, blocks, pristine })
  booted = new Set(useMew.getState().blocks.map((b) => b.id))
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const chat = () => useMew.getState().chat
const mewSaid = () => chat().filter((m) => m.role === 'mew')
/* the blocks the test's asks added (MEW's breathers and meals aside) */
const fresh = () =>
  useMew
    .getState()
    .blocks.filter((b) => !booted.has(b.id) && !b.placedBy)
    .map((b) => [b.title, b.dayKey, b.startMin, b.endMin] as const)
    .sort((a, b) => (a[1] + a[2]).localeCompare(b[1] + b[2]))
const lastChips = (): ChatMessage => chat().findLast((m) => (m.choices?.length ?? 0) > 0)!
async function tap(msg: ChatMessage, label: string) {
  const c = msg.choices!.find((x) => x.label === label)
  expect(
    c,
    `a chip "${label}" in ${JSON.stringify(msg.choices?.map((x) => x.label))}`
  ).toBeDefined()
  await useMew.getState().pickChoice(msg.id, c!.id)
  await flush()
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('(1) two things in one line: both are acted on, or the part left is named', () => {
  it('"add fitness at 7am and paperwork at 3pm": two blocks, one undo', async () => {
    await boot()
    await say('add fitness at 7am and paperwork at 3pm')
    expect(fresh()).toEqual([
      ['fitness', TODAY, 420, 480],
      ['paperwork', TODAY, 900, 960],
    ])
    await say('undo that')
    expect(fresh()).toEqual([])
  })

  it('"block deep work tomorrow 9 to 11:30 and team sync friday at 3pm": each on its own day', async () => {
    await boot()
    await say('block deep work tomorrow 9 to 11:30 and team sync friday at 3pm')
    expect(fresh()).toEqual([
      ['deep work', THU, 540, 690],
      ['team sync', FRI, 900, 960],
    ])
  })

  /* the overlap proof's seed line: a length is no when, so the side before
     the joiner stays in the title */
  it('"block 2h for quarterly investor narrative deck review with legal and finance today at 15": one block', async () => {
    await boot()
    await say(
      'block 2h for quarterly investor narrative deck review with legal and finance today at 15'
    )
    expect(fresh()).toEqual([
      ['quarterly investor narrative deck review with legal and finance', TODAY, 900, 1020],
    ])
  })

  it('"move standup and lunch to tomorrow" with both on the week: both move, one undo', async () => {
    await boot()
    await say('add standup at 9:30')
    await say('add lunch at 12:30')
    const before = fresh()
    await say('move standup and lunch to tomorrow')
    expect(fresh().map(([t, d]) => [t, d])).toEqual([
      ['standup', THU],
      ['lunch', THU],
    ])
    expect(mewSaid().at(-1)!.body).toMatch(/standup/)
    expect(mewSaid().at(-1)!.body).toMatch(/lunch/)
    await say('undo that')
    expect(fresh()).toEqual(before)
  })

  it('"move standup and lunch to 7" outside the hours asks and moves neither', async () => {
    await boot()
    await say('add standup at 9:30')
    await say('add lunch at 12:30')
    const before = fresh()
    await useMew
      .getState()
      .updateSettings({ plannableHours: { startMin: 8 * 60, endMin: 17 * 60 } })
    await say('move standup and lunch to 7')
    const asks = mewSaid().filter((m) => /outside your hours/i.test(m.body))
    expect(asks.map((m) => m.body)).toEqual([
      'standup at 19:00 is outside your hours (8:00–17:00). If you meant 7pm, tap 19:00 to move it there.',
      'lunch at 19:00 is outside your hours (8:00–17:00). If you meant 7pm, tap 19:00 to move it there.',
    ])
    expect(asks.map((m) => m.choices?.map((c) => [c.label, c.reply]))).toEqual([
      [['19:00', 'move standup to 19:00']],
      [['19:00', 'move lunch to 19:00']],
    ])
    expect(fresh()).toEqual(before)
  })

  it('"move standup and lunch to 7" inside the hours moves both to 19:00', async () => {
    await boot()
    await say('add standup at 9:30')
    await say('add lunch at 12:30')
    await useMew
      .getState()
      .updateSettings({ plannableHours: { startMin: 8 * 60, endMin: 22 * 60 + 30 } })
    await say('move standup and lunch to 7')
    expect(
      fresh()
        .map(([title, day, start]) => [title, day, start])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
    ).toEqual([
      ['lunch', TODAY, 19 * 60],
      ['standup', TODAY, 19 * 60],
    ])
  })

  it('"move standup and gym to tomorrow" with only standup on the week: standup moves and gym is named', async () => {
    await boot()
    await say('add standup at 9:30')
    await say('move standup and gym to tomorrow')
    expect(fresh().map(([t, d]) => [t, d])).toEqual([['standup', THU]])
    expect(mewSaid().at(-1)!.body).toMatch(/"gym"/)
  })

  /* reviewer-gate's yellow on #292 (ruling 5222): a joiner before the second span */
  it.each([
    'block focus 9-11 and 1-3',
    'block focus 9-11 then 1-3',
    'block focus 9-11 and then 1-3',
    'block focus 9-11; 1-3',
  ])('"%s": focus at 9-11, and "1-3" one tap away', async (line) => {
    await boot()
    await say(line)
    expect(fresh()).toEqual([['focus', TODAY, 540, 660]])
    const offer = chat().findLast((m) => m.body === 'The rest of that line, one tap away:')!
    expect(offer.choices!.map((c) => [c.label, c.reply])).toEqual([['focus 1-3', 'add focus 1-3']])
    /* the chip sits under the receipt it belongs to (manager 5342) */
    const receipt = chat().findIndex((m) => m.body.startsWith('Done — today 9:00–11:00'))
    expect(receipt).toBeGreaterThan(-1)
    expect(chat().indexOf(offer)).toBeGreaterThan(receipt)
    await tap(offer, 'focus 1-3')
    expect(fresh()).toEqual([
      ['focus', TODAY, 540, 660],
      ['focus', TODAY, 780, 900],
    ])
    /* the second half of the line places beside the first, with no twin offer */
    const after = chat().slice(chat().indexOf(offer) + 1)
    expect(after.flatMap((m) => m.choices ?? []).map((c) => c.label)).not.toContain(
      'move the existing one instead'
    )
    expect(after.find((m) => m.body.startsWith('Done — today 13:00–15:00'))!.body).not.toMatch(
      /already sits/
    )
    await say('undo that')
    expect(fresh()).toEqual([['focus', TODAY, 540, 660]])
  })

  it("with a focus already on the day, the line itself names it, and the chip's tap asks nothing more", async () => {
    await boot()
    await say('add focus at 9am')
    await say('add focus 11-12, 1-3')
    const twins = () =>
      chat().filter((m) => m.choices?.some((c) => c.label === 'move the existing one instead'))
    expect(twins()).toHaveLength(1)
    const offer = chat().findLast((m) => m.body === 'The rest of that line, one tap away:')!
    await tap(offer, 'focus 1-3')
    expect(fresh().map(([, , st]) => st)).toEqual([540, 660, 780])
    expect(twins()).toHaveLength(1)
  })
})

/* manager 5335, from a browser run: "bring it back" typed with no chip on
   screen moved a block ("Moved — paperwork now lives today at 15:30") */
describe('(5) "bring it back" names a way back, and the blocks stay where they are', () => {
  it('right after a change: nothing moves, and "undo that" is one tap away', async () => {
    await boot()
    await say('add paperwork at 15:00')
    await say('add walk at 16:00')
    const before = fresh()
    await say('bring it back')
    expect(fresh()).toEqual(before)
    const reply = mewSaid().at(-1)!
    expect(reply.body).toBe(
      'The week stays as it is: "bring it back" takes a way back shown on screen. "undo that" takes back your newest change:'
    )
    expect(reply.body).not.toMatch(NEGATION)
    expect(reply.choices!.map((c) => [c.label, c.reply])).toEqual([['undo that', 'undo that']])
    await tap(reply, 'undo that')
    expect(fresh()).toEqual([['paperwork', TODAY, 900, 960]])
  })

  it('with a way back on screen, "bring it back" is its tap', async () => {
    const review: Block = {
      ...desk,
      id: 'rev',
      title: 'Team review',
      dayKey: TODAY,
      startMin: 16 * 60,
      endMin: 17 * 60,
      external: { calId: 'work', eventId: 'r1' },
    }
    const call: Block = {
      ...desk,
      id: 'call',
      title: 'Client call',
      dayKey: TODAY,
      startMin: 14 * 60,
      endMin: 15 * 60,
    }
    await boot(WED(8, 30), [desk, review, call])
    expect(useMew.getState().dragMove('rev', TODAY, 14 * 60)).toBe('moved')
    await flush()
    expect(lastChips().choices!.map((c) => c.label)).toContain('put it back')
    const offer = lastChips()
    await say('bring it back')
    const rev = useMew.getState().blocks.find((b) => b.id === 'rev')!
    expect([rev.startMin, rev.endMin]).toEqual([16 * 60, 17 * 60])
    expect(
      chat()
        .find((m) => m.id === offer.id)!
        .choices!.find((c) => c.label === 'put it back')!.picked
    ).toBe(true)
    expect(chat().some((m) => m.body.startsWith('The week stays as it is'))).toBe(false)
  })

  it.each(['bring it back', 'bring that back', 'Bring it back.'])(
    '"%s" with no change to take back: nothing moves, and the line says so',
    async (line) => {
      await boot()
      await say('add paperwork at 15:00')
      await say('what is on today?')
      const before = fresh()
      await say(line)
      expect(fresh()).toEqual(before)
      const reply = mewSaid().at(-1)!
      expect(reply.body).toBe(
        'The week stays as it is: "bring it back" takes a way back shown on screen.'
      )
      expect(reply.body).not.toMatch(NEGATION)
      expect(reply.choices ?? []).toEqual([])
    }
  )
})

describe('(2) a choice or a condition on a plain "add" asks; the title stays the thing', () => {
  it('"add gym at 6 or 7": both times are chips, and nothing is placed until the tap', async () => {
    await boot()
    await say('add gym at 6 or 7')
    expect(fresh()).toEqual([])
    const ask = lastChips()
    expect(ask.choices!.map((c) => [c.label, c.reply])).toEqual([
      ['gym at 18:00', 'add gym at 18:00'],
      ['gym at 19:00', 'add gym at 19:00'],
    ])
    await tap(ask, 'gym at 19:00')
    expect(fresh()).toEqual([['gym', TODAY, 1140, 1200]])
  })

  it('"add gym at 6 if I\'m free", with 18:00 free: it is placed and the reply says it was free', async () => {
    await boot()
    await say("add gym at 6 if I'm free")
    expect(fresh()).toEqual([['gym', TODAY, 1080, 1140]])
    expect(mewSaid().at(-1)!.body).toMatch(/free/)
  })

  it('"add gym at 6 if I\'m free", with 18:00 held: it names what holds it and offers the nearest free time', async () => {
    await boot()
    await say('add call at 18:00')
    await say("add gym at 6 if I'm free")
    expect(fresh().map(([t]) => t)).toEqual(['call'])
    const ask = mewSaid().at(-1)!
    expect(ask.body).toMatch(/call/)
    expect(ask.choices?.length).toBeGreaterThan(0)
    await tap(ask, ask.choices![0].label)
    const gym = fresh().find(([t]) => t === 'gym')!
    expect(gym[1]).toBe(TODAY)
    expect(gym[2] >= 1140 || gym[3] <= 1080).toBe(true)
  })
})

describe('(3) the words of a time leave the title', () => {
  it('"add dentist on the 3rd at 11am": the next 3rd, titled dentist, the date said', async () => {
    await boot()
    await say('add dentist on the 3rd at 11am')
    expect(fresh()).toEqual([['dentist', SUN, 660, 720]])
    expect(mewSaid().find((m) => m.body.startsWith('Done — '))!.body).toMatch(/3 January/)
  })

  it('"add study 1h30 on saturday at 10am": 90 minutes, titled study', async () => {
    await boot()
    await say('add study 1h30 on saturday at 10am')
    expect(fresh()).toEqual([['study', SAT, 600, 690]])
  })

  it.each(['1h30m', '1:30h'])(
    '"add study %s on saturday at 10am" is 90 minutes too',
    async (len) => {
      await boot()
      await say(`add study ${len} on saturday at 10am`)
      expect(fresh()).toEqual([['study', SAT, 600, 690]])
    }
  )

  /* reviewer-gate on #326: after "at", "11h30" is a clock, as many write it */
  it.each([
    ['add meeting at 11h30', TODAY, 690],
    ['add meeting at 9h15 tomorrow', THU, 555],
    /* reviewer-mem on #326, round 2: "14:30h" after "at" is a clock too */
    ['add meeting at 14:30h', TODAY, 870],
    ['add meeting at 9:15 h tomorrow', THU, 555],
    /* reviewer-mem on #326, round 3 (m6): "hrs", "hr", "hour" and "hours"
       after a clock are the clock's too */
    ['add meeting at 14:30 hrs', TODAY, 870],
    ['add meeting at 9:15 hours tomorrow', THU, 555],
  ])('"%s": meeting at that time, an hour long', async (line, day, start) => {
    await boot()
    await say(line)
    expect(fresh()).toEqual([['meeting', day, start, start + 60]])
  })
})

/* reviewer-mem on #326, round 3 (m5): after a resize verb, "to" names a
   length, as the resize reads it; "from … to …" stays a range */
describe('(3b) a length after a resize verb, a range after "from"', () => {
  const focus: Block = {
    ...desk,
    id: 'focus',
    title: 'Focus',
    dayKey: TODAY,
    startMin: 13 * 60,
    endMin: 14 * 60,
  }
  const span = () => {
    const b = useMew.getState().blocks.find((x) => x.id === 'focus')!
    return b.endMin - b.startMin
  }
  it.each(['shorten focus to 1:30h', 'change focus to 1h30', 'set focus to 1:30 hours'])(
    '"%s": Focus runs 90 minutes',
    async (line) => {
      await boot(WED(8, 30), [desk, focus])
      await say(line)
      expect(span()).toBe(90)
    }
  )

  /* reviewer-mem on #326, round 4 (m7 and the guard's row): after a resize
     verb, an hour of 13 to 23 after "to" is a clock, a clock after "from"
     opens a range, and a length after "from" is the one it had */
  it.each([
    ['change focus to 14h30', 870, 930],
    ['change focus to 14:30h', 870, 930],
    ['change focus from 9h30 to 11h30', 570, 690],
    ['set focus from 2h to 1h30', 780, 870],
    /* round 6 (m9 and the table's bare-hour column): an hour of 13 to 23 is
       a clock, after "to" or in a pair after "from"; any resize verb opens a
       span; the colon form reads as the h form */
    ['change focus to 14h', 840, 900],
    ['change focus from 9h to 14h', 540, 840],
    ['set focus from 14h to 16h30', 840, 990],
    ['shorten focus from 9h30 to 11h30', 570, 690],
    ['change focus from 9:30 to 11:30', 570, 690],
  ])('"%s": Focus runs %i–%i', async (line, start, end) => {
    await boot(WED(8, 30), [desk, focus])
    await say(line)
    const b = useMew.getState().blocks.find((x) => x.id === 'focus')!
    expect([b.startMin, b.endMin]).toEqual([start, end])
    expect(fresh()).toEqual([])
  })

  /* the manager's ruling on reviewer-mem's m9: a pair that runs forward is
     the time range, in any form; one that runs back is the new length. The
     bare "Nh" column of the table, for each verb and each frame: "to" an
     hour of 13 to 23 moves Focus there (the length verbs keep it as a note
     in the inbox, as they do "to 14:30"), and "to 2h" is a length */
  const VERBS = ['change', 'set', 'make', 'update', 'shorten', 'extend']
  const moves = (v: string) => !['shorten', 'extend'].includes(v)
  it.each(
    VERBS.flatMap(
      (v) =>
        [
          [`${v} focus from 9h to 11h`, 540, 660],
          [`${v} focus from 9h to 11h30`, 540, 690],
          [`${v} focus from 3h to 2h`, 780, 900],
          [`${v} focus to 2h`, 780, 900],
          [`${v} focus to 14h`, ...(moves(v) ? [840, 900] : [780, 840])],
        ] as [string, number, number][]
    )
  )('"%s": Focus runs %i–%i', async (line, start, end) => {
    await boot(WED(8, 30), [desk, focus])
    await say(line)
    const b = useMew.getState().blocks.find((x) => x.id === 'focus')!
    expect([b.startMin, b.endMin]).toEqual([start, end])
    expect(fresh()).toEqual([])
    const v = line.split(' ')[0]
    expect(useMew.getState().captures.map((c) => c.title)).toEqual(
      line.endsWith('to 14h') && !moves(v) ? [`${v} focus to 14:00`] : []
    )
  })

  /* the manager's ruling 6144 on reviewer-mem's review of round 7: after
     extend or shorten, a forward pair in hours that starts before the
     owner's day start (8:00 here) names lengths, so Focus keeps its start
     and takes the second one; from the day's start on, the pair is the span */
  it.each([
    ['extend focus from 1h to 2h', 780, 900],
    ['shorten focus from 1h to 2h', 780, 900],
    ['extend focus from 9h to 11h', 540, 660],
    ['make focus from 1h to 2h', 780, 900],
  ])('"%s": Focus runs %i–%i (ruling 6144)', async (line, start, end) => {
    await boot(WED(8, 30), [desk, focus])
    await say(line)
    const b = useMew.getState().blocks.find((x) => x.id === 'focus')!
    expect([b.startMin, b.endMin]).toEqual([start, end])
    expect(fresh()).toEqual([])
  })

  it('"block focus from 9h30 to 11h30": 9:30–11:30 today', async () => {
    await boot()
    await say('block focus from 9h30 to 11h30')
    expect(fresh()).toEqual([['focus', TODAY, 570, 690]])
  })
})

describe('(4) seen along the way', () => {
  it('with "standup takes 30 min" ruled, the tool row says the block\'s own span', async () => {
    await boot()
    await say('remember that standup takes 30 min')
    await say('add standup at 9:30')
    expect(fresh()).toEqual([['standup', TODAY, 570, 600]])
    const row = chat().findLast((m) => m.tool?.name === 'plan')!.tool!
    expect([row.verb, row.target]).toEqual(['placing blocks', 'today 9:30–10:00'])
  })

  /* reviewer-mem on #326, round 2 (m3): a plan asked for today that lands on
     the nearest day with room says that day on its row, as the receipt does */
  it("a plan that lands tomorrow says tomorrow's span on its tool row", async () => {
    await boot(WED(23, 45))
    await say('add paperwork')
    expect(fresh()).toEqual([['paperwork', THU, 480, 540]])
    expect(mewSaid().at(-1)!.body).toMatch(/^Done — Thursday 8:00–9:00 is held for paperwork/)
    const row = chat().findLast((m) => m.tool?.name === 'plan')!.tool!
    expect([row.verb, row.target]).toEqual(['placing blocks', 'tomorrow 8:00–9:00'])
  })

  it('a morning braindump places nothing before now: fitness ruled at 5:45 goes later today, tomorrow one tap away', async () => {
    await boot()
    await say('remember that fitness is always at 5:45')
    await say(
      'plan my day: paperwork 1h, team sync 30m, fitness 40 min, partner time 1h, personal time 2h'
    )
    const fit = fresh().filter(([t]) => t === 'fitness')
    expect(fit).toHaveLength(1)
    expect(fit[0][1]).toBe(TODAY)
    expect(fit[0][2]).toBeGreaterThanOrEqual(8 * 60 + 30)
    expect(
      chat()
        .filter((m) => m.choices?.length)
        .flatMap((m) => m.choices!.map((c) => c.label))
        .some((l) => /5:45/.test(l))
    ).toBe(true)
  })

  it('"can you add gym at 6pm, then remind me to stretch": the line names gym at 18:00 and offers it', async () => {
    await boot()
    await say('can you add gym at 6pm, then remind me to stretch')
    expect(fresh()).toEqual([])
    const reply = mewSaid().at(-1)!
    expect(reply.body).toMatch(/gym at 18:00/)
    expect(reply.choices!.map((c) => c.reply)).toContain('add gym at 18:00')
  })
})
