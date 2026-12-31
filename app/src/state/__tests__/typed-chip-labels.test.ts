/* #139 slice 1: typing a live chip's own label does what tapping it does. Before
   this, only a remove ask read typed answers (#131) — elsewhere the words on
   screen did nothing: "roll to tomorrow" and "tomorrow 9:15" became inbox
   thoughts, "do it" and "just this one" got the generic help line. The four
   audited families are driven here through the REAL offers (a pulled meeting, a
   full day, a wide sweep, a repeating split), and each typed label goes through
   pickChoice, so the tap's own pick-time re-checks (#94) and chip retirement
   are not re-implemented. Adapters faked at their seams; no jsdom. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent, PrefSpec, Settings } from '../../domain/types'
import { addDaysKey, dayKey } from '../../domain/time'
import { chatOrder } from '../../adapters/storage-port'
import { choicesActive, typedChipLabel } from '../../domain/choices'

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

import { useMew } from '../store'

/* ── harness ──────────────────────────────────────────────────────── */

const pristine = useMew.getState()
const TUE = (h: number, m = 0) => new Date(2026, 5, 9, h, m) // Tuesday, June 9
const TODAY = '2026-06-09'
const WED = addDaysKey(TODAY, 1)
const THU = addDaysKey(TODAY, 2)
const WED_0005 = new Date(2026, 5, 10, 0, 5)

function block(over: Partial<Block>): Block {
  return {
    id: over.id ?? Math.random().toString(36).slice(2),
    title: 'Deck polish',
    tag: 'work',
    dayKey: TODAY,
    startMin: 9 * 60,
    endMin: 11 * 60,
    protected: true,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}

const flexRule = (id: string, match: string, spec: PrefSpec): MemoryEvent => ({
  id,
  ts: TUE(7).getTime(),
  kind: 'preference',
  dayKey: TODAY,
  pref: { kind: 'flex', match, value: match, stated: match, spec, source: 'stated' },
})

function livedMemory(): MemoryEvent[] {
  const out: MemoryEvent[] = []
  let n = 0
  for (let i = 1; i <= 15; i++) {
    const k = addDaysKey(TODAY, -i)
    const ts = new Date(k + 'T17:00:00').getTime()
    out.push(
      {
        id: `typed-${n++}`,
        ts,
        kind: 'completed',
        dayKey: k,
        tag: 'work',
        plannedMin: 240,
        deep: true,
      },
      { id: `typed-${n++}`, ts: ts + 1, kind: 'completed', dayKey: k, tag: 'work', plannedMin: 60 }
    )
  }
  return out
}

async function fresh(blocks: Block[], memory: MemoryEvent[] = [], start = TUE(8, 0)) {
  fakeDb.reset()
  blocks.forEach((b) => fakeDb.blocks.set(b.id, b))
  memory.forEach((e) => fakeDb.memory.set(e.id, e))
  fakeDb.settings = { ...pristine.settings, sustenance: 'off' }
  vi.setSystemTime(start)
  useMew.setState(
    {
      ...pristine,
      lastTickDay: dayKey(start),
      nowMs: start.getTime(),
      lastActivityMs: start.getTime(),
    },
    true
  )
  await useMew.getState().hydrate()
}

const fmtT = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
const chat = () => useMew.getState().chat
const chipMsgs = () => chat().filter((m) => (m.choices?.length ?? 0) > 0)
const blocks = () => useMew.getState().blocks
const lastMew = () =>
  chat()
    .filter((m) => m.role === 'mew')
    .at(-1)!
/** the words themselves: the harness's lastMew is the MESSAGE, and asserting
    toContain on an object passes for the wrong reason (it did, until it didn't) */
const lastBody = () => lastMew().body
const settle = async () => {
  await Promise.resolve()
  vi.advanceTimersByTime(1)
  await Promise.resolve()
}
/** the clock rolls to `d` and the store ticks, as the shell does */
const rollTo = (d: Date) => {
  vi.setSystemTime(d)
  useMew.getState().tick()
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

/* ── fixtures ─────────────────────────────────────────────────────── */

/** #286: a meeting pulled onto Deck polish (9:00–11:00) at 9:30–10:15 */
async function rescueOffer(day = TODAY, extras: Block[] = []) {
  await fresh([block({ id: 'deck', dayKey: day }), ...extras])
  useMew
    .getState()
    .simulatePull([
      { eventId: 'sim1', title: 'Product sync', dayKey: day, startMin: 570, endMin: 615 },
    ])
  await settle()
  return chipMsgs()[0]
}

/* ── the four audited families ────────────────────────────────────── */

const say = (text: string) => useMew.getState().speak(text)
const captures = () => useMew.getState().captures
const labels = () =>
  chipMsgs()
    .at(-1)!
    .choices!.map((c) => c.label)
const at = (id: string) => {
  const b = blocks().find((x) => x.id === id)
  return b ? [b.dayKey, b.startMin, b.endMin] : null
}

describe("#139 — a typed chip label is that chip's pick, in every family", () => {
  it('the rescue offer: "roll to tomorrow" rolls it, instead of landing in the inbox', async () => {
    const offer = await rescueOffer()
    expect(offer.choices!.map((c) => c.label)).toContain('roll to tomorrow')
    await say('roll to tomorrow')
    await settle()
    expect(at('deck')![0]).toBe(WED)
    /* the bug this closes: it used to read as a thought */
    expect(captures()).toEqual([])
    expect(lastBody()).not.toContain('Captured')
    /* the chips are retired by the pick, exactly as a tap retires them */
    expect(
      choicesActive(
        chat(),
        chat().find((m) => m.id === offer.id)!
      )
    ).toBe(false)
  })

  it('the other-option offer: typing its label moves the block there', async () => {
    /* the plannable day is 8:00–22:30 (#22) and a wall covers all of it, so
       the report lands on the nearest day with room and tonight past the
       usual end is the other option (task 101) */
    await fresh([block({ id: 'wall', title: 'Workshop', startMin: 8 * 60, endMin: 22 * 60 + 30 })])
    await say('block 1h for the report today')
    await settle()
    const placed = blocks().filter((b) => /report/i.test(b.title))
    expect(placed.map((b) => [b.dayKey, fmtT(b.startMin)])).toEqual([[WED, '8:00']])
    const offered = labels().find((l) => l.startsWith('today '))!
    expect(offered).toBe('today 22:30 instead')
    await say(offered)
    await settle()
    const report = blocks().filter((b) => /report/i.test(b.title))
    /* the same block moved: one report, now tonight at the offered time */
    expect(report.map((b) => [b.id, b.dayKey, fmtT(b.startMin)])).toEqual([
      [placed[0].id, TODAY, '22:30'],
    ])
    expect(captures()).toEqual([])
  })

  it('the batch confirm: "do it" moves the blocks, instead of the help line', async () => {
    await fresh([
      block({ id: 'a', title: 'Deck', startMin: 17 * 60, endMin: 18 * 60 }),
      block({ id: 'b', title: 'Inbox', startMin: 18 * 60, endMin: 18 * 60 + 30 }),
      block({ id: 'c', title: 'Notes', startMin: 19 * 60, endMin: 19 * 60 + 30 }),
    ])
    await say('push everything after 4pm later by 30 min')
    await settle()
    expect(labels()).toEqual(['do it', 'keep them as they are'])
    await say('do it')
    await settle()
    expect(lastBody()).toMatch(/^Moved 3 blocks 30 min later today — /)
    expect(at('a')).toEqual([TODAY, 17 * 60 + 30, 18 * 60 + 30])
  })

  it('the series-scope ask: "just this one" splits that occurrence only', async () => {
    await fresh([
      block({
        id: 'g1',
        title: 'Gym',
        tag: 'health',
        startMin: 9 * 60,
        endMin: 11 * 60,
        recurringBlockId: 'r1',
      }),
      block({
        id: 'g2',
        title: 'Gym',
        tag: 'health',
        dayKey: WED,
        startMin: 9 * 60,
        endMin: 11 * 60,
        recurringBlockId: 'r1',
      }),
    ])
    await say('split the gym around 10:00-10:30')
    await settle()
    expect(labels()).toEqual(['just this one', 'this & the ones after', 'the whole series'])
    await say('just this one')
    await settle()
    /* today's occurrence is in two pieces around the gap; tomorrow's is whole */
    expect(blocks().filter((b) => b.dayKey === TODAY && b.title.startsWith('Gym'))).toHaveLength(2)
    expect(at('g2')).toEqual([WED, 9 * 60, 11 * 60])
    expect(captures()).toEqual([])
  })

  it("the batch scope ask (#150, the RC's newest chips): typed, it answers the sweep", async () => {
    /* #150 landed a FIFTH family after this slice was written, and it speaks two
         of the same words as the split's scope ask. The resolver reads whatever
         labels the LIVE ask carries rather than keying on a family, so the newest
         chip in the RC answers to its own words — pinned here because the owner
         will meet this ask first, and a fix for "typing a chip label works" that
         failed on it would be worse than no fix. */
    await fresh([
      block({
        id: 'g1',
        title: 'Gym',
        tag: 'health',
        startMin: 18 * 60,
        endMin: 19 * 60,
        recurringBlockId: 'r1',
      }),
      block({
        id: 'g2',
        title: 'Gym',
        tag: 'health',
        dayKey: WED,
        startMin: 18 * 60,
        endMin: 19 * 60,
        recurringBlockId: 'r1',
      }),
    ])
    await say('push all health after 4pm today later by 30 min')
    await settle()
    expect(labels()).toEqual(['just this one', 'this & the ones after', 'the whole series'])
    await say('the whole series')
    await settle()
    /* two occurrences is a narrow change, so the answer acts straight away — and
       the receipt names each row with its own day, #150's own copy fix */
    expect(lastBody()).toBe(
      'Moved 2 blocks 30 min later — Gym today 18:00→18:30 · Gym tomorrow 18:00→18:30.'
    )
    expect(at('g1')).toEqual([TODAY, 18 * 60 + 30, 19 * 60 + 30])
    expect(at('g2')).toEqual([WED, 18 * 60 + 30, 19 * 60 + 30])
    expect(captures()).toEqual([])
  })

  it('the which-block ask: the label without the day it carries in brackets (#139 slice 2)', async () => {
    /* found by typing at the real ask: the chips read "the 8:30 (Wednesday)" and
         typing "the 8:30" became a thought in the inbox — the owner typed what
         they read, minus a bracket they had no reason to think was load-bearing */
    const wed = () => [
      block({ id: 'g1', title: 'Gym', tag: 'health', dayKey: WED, startMin: 510, endMin: 570 }),
      block({ id: 'g2', title: 'Gym', tag: 'health', dayKey: WED, startMin: 1110, endMin: 1170 }),
    ]
    await fresh(wed())
    await say('move the gym to 15:00')
    await settle()
    expect(labels()).toEqual(['the 8:30 (Wednesday)', 'the 18:30 (Wednesday)'])
    await say('the 8:30')
    await settle()
    expect(lastBody()).toBe('Moved — Gym now lives Wednesday at 15:00.')
    expect(at('g1')).toEqual([WED, 15 * 60, 16 * 60])
    expect(at('g2')).toEqual([WED, 1110, 1170])
    expect(captures()).toEqual([])
  })

  it('the which-block ask: the bare time its own question offers (#139 slice 2)', async () => {
    /* the ask reads 'two "gym" blocks — 8:30 or 18:30? Which one?' and then
         declined "8:30". A question that refuses the words it just offered is
         worse than a missing feature: the owner did exactly what they were told. */
    await fresh([
      block({ id: 'a', title: 'Gym', tag: 'health', startMin: 510, endMin: 570 }),
      block({ id: 'b', title: 'Gym', tag: 'health', startMin: 1110, endMin: 1170 }),
    ])
    await say('move the gym to 15:00')
    await settle()
    expect(chipMsgs().at(-1)!.body).toBe('two "gym" blocks — 8:30 or 18:30? Which one?')
    await say('18:30')
    await settle()
    expect(lastBody()).toBe('Moved — Gym now lives today at 15:00.')
    expect(at('b')).toEqual([TODAY, 15 * 60, 16 * 60])
    expect(at('a')).toEqual([TODAY, 510, 570])
    expect(captures()).toEqual([])
  })

  it('the day-load offer answers to its label, exactly as it reads', async () => {
    /* covered already per the audit, pinned because the per-family risk lives in
         the ASK rather than the shared reader — this one has no bracket and no
         article, so it proves the second pass did not break a plain label */
    await fresh(
      [
        block({
          id: 'spec',
          title: 'Spec draft — deep work',
          dayKey: WED,
          startMin: 9 * 60,
          endMin: 13 * 60,
        }),
        block({
          id: 'budget',
          title: 'Board notes',
          dayKey: WED,
          startMin: 14 * 60,
          endMin: 17 * 60,
        }),
      ],
      livedMemory()
    )
    await say('block 30m for Design sync tomorrow at 18')
    await settle()
    const load = chat().find((m) => /against your usual/.test(m.body))
    expect(load).toBeDefined()
    expect(load!.choices!.map((c) => c.label)).toEqual([
      'keep it as planned',
      'move Board notes to thursday 8:00',
    ])
    const label = load!.choices!.find((c) => c.id === 'trim')!.label
    await say(label)
    await settle()
    expect(at('budget')).toEqual([THU, 8 * 60, 11 * 60])
    expect(captures()).toEqual([])
    expect(lastBody()).toBe(
      'Board notes sits Thursday 8:00–11:00, as you asked: it keeps the day to your usual. It stood tomorrow 14:00–17:00 before.'
    )
  })
})

describe('#139 — the words a question offers are words the reader accepts', () => {
  /* The class behind both of slice 2's gaps: MEW's QUESTION and MEW's CHIPS are
     built from the same data by different code, so a question can offer words its
     chips do not carry — and the reader keys on the chips. Today that was the
     which-block ask ("8:30 or 18:30?" while the chips read "the 8:30"). Any ask
     that enumerates its alternatives in prose is a latent instance.

     This pins the rule rather than the instance: for a real ask, every
     alternative its own question names must resolve through the reader to exactly
     one chip. It asks the RESOLVER rather than typing each alternative, so a new
     case costs one fixture and no week mutation. The honest limit: an ask family
     added later is only covered once someone adds it below — which is the same
     limit every journey has, and the comment says so on purpose. */

  /** the alternatives a question names: the tail between its dash and its '?' */
  const offeredWords = (question: string): string[] => {
    const tail = question.match(/—\s*(.+?)\?/)
    if (!tail) return []
    return tail[1]
      .split(/,\s*or\s+|\s+or\s+|,\s*/)
      .map((s) => s.trim())
      .filter((s) => s && !/^(which|tell me)/i.test(s))
  }

  const acceptsEveryWordItOffers = () => {
    const ask = chipMsgs().at(-1)!
    const words = offeredWords(ask.body)
    /* LOAD-BEARING, and it looks trivial on purpose-free inspection: without it
       an ask whose question has no enumerated tail yields [] and the loop below
       runs zero times, so the invariant would PASS while checking nothing — a
       green that means nothing, which is this shift's own defect class one level
       up. coderpa verified the failure mode rather than reading the regex: the
       scope ask, the drift offer, the batch confirm and a question with no dash
       all yield [] and therefore fail HERE, loudly. Do not delete this line to
       tidy the test; delete the test instead if it stops earning its place.

       The boundary, also verified: the tail heuristic equals "the alternatives"
       only for asks that ENUMERATE their chips in the question. The room offer
       yields one whole clause ("want me to give them room"), so pointing this at
       that family would demand the resolver accept a sentence and fail noisily —
       the right failure mode, but check this first if you extend the table. */
    expect(words.length).toBeGreaterThan(0)
    for (const word of words) {
      const hit = typedChipLabel(chat(), word)
      expect(hit, `the question offers "${word}" — the reader must accept it`).toBeTruthy()
      expect(hit!.msgId).toBe(ask.id)
    }
    return words
  }

  it('the which-block ask, two blocks today', async () => {
    await fresh([
      block({ id: 'a', title: 'Gym', tag: 'health', startMin: 510, endMin: 570 }),
      block({ id: 'b', title: 'Gym', tag: 'health', startMin: 1110, endMin: 1170 }),
    ])
    await say('move the gym to 15:00')
    await settle()
    expect(acceptsEveryWordItOffers()).toEqual(['8:30', '18:30'])
  })

  it('the which-block ask, three blocks, whose tail reads "a, b, or c"', async () => {
    await fresh([
      block({ id: 'a', title: 'Gym', tag: 'health', startMin: 510, endMin: 570 }),
      block({ id: 'b', title: 'Gym', tag: 'health', startMin: 1110, endMin: 1170 }),
      block({ id: 'c', title: 'Gym', tag: 'health', startMin: 1200, endMin: 1260 }),
    ])
    await say('move the gym to 15:00')
    await settle()
    expect(acceptsEveryWordItOffers()).toEqual(['8:30', '18:30', '20:00'])
  })

  it('the which-block ask, on a day that is not today, so the labels carry brackets', async () => {
    await fresh([
      block({ id: 'a', title: 'Gym', tag: 'health', dayKey: WED, startMin: 510, endMin: 570 }),
      block({ id: 'b', title: 'Gym', tag: 'health', dayKey: WED, startMin: 1110, endMin: 1170 }),
    ])
    await say('move the gym to 15:00')
    await settle()
    /* the question still offers bare times while the chips carry "(Wednesday)" —
       the widest gap between the two vocabularies, and the reader spans it */
    expect(acceptsEveryWordItOffers()).toEqual(['8:30', '18:30'])
  })

  /* THE REMOVE ASK WAS THE INSTANCE THIS INVARIANT FOUND, on its first run and in
     a family slice 2 was not fixing: its question offered "the 12:00 (Wednesday
     12:00–12:30)" while its chips read "tomorrow 12:00", so the words it printed
     resolved to nothing. It rode here as an expected failure, by ruling, so the
     defect was visible to everyone who ran the suite rather than only to whoever
     opened this file.

     #161 IS FIXED, so it is an ordinary test now — the RC's expected-fail count
     returns to zero because the bug went away, not because the row did. That is
     the whole reason the expected-fail form was the right one: it created the
     obligation that this line is now discharging. */
  it('a block past the day words gets NO chip, and the question still names it (#166 part 1)', async () => {
    /* coderpa's finding on this PR, pinned here rather than left to #166: widening
       the day-naming rule to "the candidates span days" makes an existing,
       load-bearing, UNPINNED guard matter in strictly more asks. A block ten days
       out has no day word — a chip saying "friday 14:00" would reply "on friday"
       and remove THIS Friday's block, one the owner never named. Dropping its chip
       is the SAFE failure and #62 says the question must still name it.

       Their mutant, which this test now kills: let a chipless candidate through
       and the ask ships a chip reading "null 14:00" whose reply is "remove lunch on
       null at 14:00", while 778 state tests stay green. Both halves are asserted
       so it cannot pass by dropping the block from the question too. */
    await fresh([
      block({ id: 'near', title: 'Lunch', startMin: 720, endMin: 750 }),
      block({
        id: 'far',
        title: 'Lunch',
        dayKey: addDaysKey(TODAY, 10),
        startMin: 840,
        endMin: 870,
      }),
    ])
    await say('remove the lunch')
    await settle()
    const ask = chipMsgs().at(-1)!
    /* the far block has no chip … */
    expect(ask.choices!.map((c) => c.label)).toEqual(['today 12:00', 'both'])
    expect(ask.choices!.every((c) => !/null/.test(c.label) && !/null/.test(c.reply))).toBe(true)
    /* … and the question still names it, in the descriptive form it keeps for a
       candidate with no chip to speak for it */
    expect(ask.body).toContain('14:00')
    expect(ask.body).toMatch(/2 "lunch" blocks ahead/)
  })

  it('the remove ask names a day only when the blocks span days (#161)', async () => {
    /* the other half of the rule, so it cannot be satisfied by naming the day
       everywhere: three lunches on ONE day need no day word, and the question
       still reads exactly what the chips read */
    await fresh([
      block({ id: 'a', title: 'Lunch', startMin: 720, endMin: 765 }),
      block({ id: 'b', title: 'Lunch', startMin: 780, endMin: 825 }),
      block({ id: 'c', title: 'Lunch', startMin: 840, endMin: 885 }),
    ])
    await say('remove the lunch')
    await settle()
    const ask = chipMsgs().at(-1)!
    expect(ask.choices!.map((c) => c.label)).toEqual([
      'the 12:00',
      'the 13:00',
      'the 14:00',
      'all of them',
    ])
    expect(ask.body).toBe(
      '3 "lunch" blocks ahead — the 12:00, the 13:00, or the 14:00? Tell me which, or say "all of them" to drop them all.'
    )
    /* and each word it offers is one the reader takes */
    for (const word of ['the 12:00', 'the 13:00', 'the 14:00'])
      expect(typedChipLabel(chat(), word)).toBeTruthy()
  })

  it('the remove ask, whose question now reads its own chips (#161)', async () => {
    await fresh([
      block({ id: 'l1', title: 'Lunch', dayKey: WED, startMin: 720, endMin: 750 }),
      block({ id: 'l2', title: 'Lunch', dayKey: THU, startMin: 720, endMin: 750 }),
    ])
    await say('remove the lunch')
    await settle()
    acceptsEveryWordItOffers()
  })
})

describe('#139 — and only while the words really are a live chip', () => {
  it('a label typed after the chips are spent names the answered offer, not an inbox item', async () => {
    const offer = await rescueOffer()
    await useMew.getState().pickChoice(offer.id, offer.choices!.find((c) => c.id === 'roll')!.id)
    await settle()
    const where = at('deck')
    const turns = chat().filter((m) => m.role === 'user').length
    await say('roll to tomorrow')
    await settle()
    /* the chips are spent, so the second time those words name the answered
       offer rather than moving the week again or becoming an inbox item */
    expect(at('deck')).toEqual(where)
    expect(chat().filter((m) => m.role === 'user').length).toBe(turns + 1)
    expect(lastMew().role).toBe('mew')
    expect(lastBody()).toBe(
      '"roll to tomorrow" was for a rescue offer already answered. For those words, type "move the Deck polish to tomorrow".'
    )
    expect(captures()).toEqual([])
  })

  it('a label buried in a longer sentence is not a pick: the match is the whole message', async () => {
    /* "do it" inside a sentence is conversation, not a tap — a substring reading
       would act on words the owner never meant as an answer */
    await fresh([
      block({ id: 'a', title: 'Deck', startMin: 17 * 60, endMin: 18 * 60 }),
      block({ id: 'b', title: 'Inbox', startMin: 18 * 60, endMin: 18 * 60 + 30 }),
      block({ id: 'c', title: 'Notes', startMin: 19 * 60, endMin: 19 * 60 + 30 }),
    ])
    await say('push everything after 4pm later by 30 min')
    await settle()
    expect(labels()).toEqual(['do it', 'keep them as they are'])
    await say('do it after the gym instead')
    await settle()
    expect(at('a')).toEqual([TODAY, 17 * 60, 18 * 60])
    expect(lastBody()).not.toMatch(/^Moved /)
  })

  it('a remove ask keeps its own richer reading: "both" for three still answers', async () => {
    await fresh([
      block({ id: 'l1', title: 'Lunch', dayKey: TODAY, startMin: 12 * 60, endMin: 12 * 60 + 30 }),
      block({ id: 'l2', title: 'Lunch', dayKey: WED, startMin: 12 * 60, endMin: 12 * 60 + 30 }),
      block({ id: 'l3', title: 'Lunch', dayKey: THU, startMin: 12 * 60, endMin: 12 * 60 + 30 }),
    ])
    await say('remove the lunch')
    await settle()
    await say('both')
    await settle()
    expect(blocks().filter((b) => b.title === 'Lunch')).toHaveLength(3)
    expect(captures()).toEqual([])
  })

  it('#94 still guards a typed label: offered yesterday, it acts only if it still means the same', async () => {
    await rescueOffer()
    rollTo(WED_0005)
    await say('roll to tomorrow')
    await settle()
    expect(lastBody()).toContain('offered on Tuesday')
    expect(at('deck')![0]).toBe(TODAY)
    expect(captures()).toEqual([])
  })

  it('the brain ask after it is spent: the switch still answers, with no capture', async () => {
    await fresh([])
    useMew.getState().updateSettings({ brainEnabled: true })
    expect(chipMsgs().some((m) => m.body.startsWith('Shall your gbrain'))).toBe(true)
    await say('hi')
    await say('keep it in my brain')
    await settle()
    expect(useMew.getState().settings.brainRecords).toBe(true)
    expect(lastBody()).toBe(
      'Done: your brain keeps my memory from now on, and every change is saved here first.'
    )
    expect(captures()).toEqual([])
  })

  it('a kept note after its chip is spent: "make it a to-do" takes the note, not those four words', async () => {
    await fresh([])
    const words = 'paperwork after partner time'
    await say(words)
    expect(
      chipMsgs()
        .at(-1)!
        .choices!.map((c) => c.label)
    ).toEqual(['make it a to-do'])
    await say('hi')
    await say('make it a to-do')
    await settle()
    expect(captures().map((c) => c.title)).toEqual([words])
    expect(useMew.getState().memory.filter((e) => e.kind === 'preference')).toEqual([])
  })

  it('a day shape after its chip is spent: "use this day" lays the shape, with no capture', async () => {
    await fresh(
      [],
      [
        flexRule('lunch', 'lunch', {
          t: 'flex',
          minMin: 45,
          maxMin: 60,
          earliestStartMin: 11 * 60,
          latestStartMin: 13 * 60 + 30,
        }),
        flexRule('personal', 'personal time', {
          t: 'flex',
          minMin: 30,
          maxMin: 90,
          earliestStartMin: 20 * 60,
          latestStartMin: 21 * 60,
        }),
      ]
    )
    rollTo(TUE(8, 31))
    await settle()
    expect(
      chipMsgs()
        .at(-1)!
        .choices!.map((c) => c.label)
    ).toContain('use this day')
    await say('hi')
    await say('use this day')
    await settle()
    expect(blocks()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ title: 'Lunch', startMin: 11 * 60 }),
        expect.objectContaining({ title: 'Personal time', startMin: 20 * 60 }),
      ])
    )
    expect(captures()).toEqual([])
  })

  it('a brain chip already tapped still applies when its switch is off again', async () => {
    await fresh([])
    useMew.getState().updateSettings({ brainEnabled: true })
    const ask = chipMsgs().at(-1)!
    await useMew
      .getState()
      .pickChoice(ask.id, ask.choices!.find((c) => c.id === 'brain-records-yes')!.id)
    useMew.getState().updateSettings({ brainRecords: false })
    await say('keep it in my brain')
    await settle()
    expect(useMew.getState().settings.brainRecords).toBe(true)
    expect(lastBody()).toBe(
      'Done: your brain keeps my memory from now on, and every change is saved here first.'
    )
    expect(captures()).toEqual([])
  })

  it('a spent series label makes no standing note, whatever its weekday', async () => {
    await fresh([])
    await say('add yoga every second monday at 7am')
    await settle()
    const offer = chipMsgs().at(-1)!
    expect(offer.choices!.map((c) => c.label)).toContain('every other Monday')
    expect(offer.choices!.find((c) => c.label === 'every other Monday')?.family).toBe('series')
    await say('hi')
    await say('every other Monday')
    await settle()
    expect(lastBody()).toBe(
      '"every other Monday" was for a series offer now closed. For those words, type "repeat yoga every second monday at 7am".'
    )
    expect(captures()).toEqual([])
  })

  it.each([
    ['roll to thursday', WED, false],
    ['shift to 15:00', TODAY, true],
    ['split around it', TODAY, false],
  ])('a spent rescue label gets the one line and no capture: %s', async (label, day, wall) => {
    const offer = await rescueOffer(
      day,
      wall ? [block({ id: 'wall', dayKey: day, startMin: 615, endMin: 900 })] : []
    )
    const choice = offer.choices!.find((c) => c.label.toLowerCase() === label)!
    expect(choice).toBeDefined()
    await useMew.getState().pickChoice(offer.id, offer.choices!.find((c) => c.id === 'roll')!.id)
    await settle()
    await say(choice.label)
    await settle()
    expect(lastBody()).toBe(
      `"${choice.label}" was for a rescue offer already answered. For those words, type "${choice.reply}".`
    )
    expect(captures()).toEqual([])
  })

  it('a spent acknowledgment gets one line and no capture', async () => {
    await fresh([
      block({ id: 'a', title: 'Deck', startMin: 17 * 60, endMin: 18 * 60 }),
      block({ id: 'b', title: 'Inbox', startMin: 18 * 60, endMin: 18 * 60 + 30 }),
      block({ id: 'c', title: 'Notes', startMin: 19 * 60, endMin: 19 * 60 + 30 }),
    ])
    await say('push everything after 4pm later by 30 min')
    await settle()
    await say('hi')
    await say('keep them as they are')
    await settle()
    expect(chat().some((m) => m.role === 'user' && m.body === 'keep them as they are')).toBe(true)
    expect(lastBody()).toBe('Good. Mewing away.')
    expect(captures()).toEqual([])
  })

  it('a tapped acknowledgment typed again keeps the owner’s turn and gets no second act', async () => {
    await fresh([
      block({ id: 'a', title: 'Deck', startMin: 17 * 60, endMin: 18 * 60 }),
      block({ id: 'b', title: 'Inbox', startMin: 18 * 60, endMin: 18 * 60 + 30 }),
      block({ id: 'c', title: 'Notes', startMin: 19 * 60, endMin: 19 * 60 + 30 }),
    ])
    await say('push everything after 4pm later by 30 min')
    await settle()
    const offer = chipMsgs().at(-1)!
    const keep = offer.choices!.find((c) => c.label === 'keep them as they are')!
    await useMew.getState().pickChoice(offer.id, keep.id)
    await settle()
    await say('keep them as they are')
    await settle()
    expect(chat().some((m) => m.role === 'user' && m.body === 'ok, keep them as they are')).toBe(
      true
    )
    expect(
      chat().filter((m) => m.role === 'user' && m.body === 'keep them as they are')
    ).toHaveLength(1)
    expect(lastBody()).toBe(
      '"keep them as they are" was for an offer already answered. The week shows that answer. "undo that" takes back the newest change.'
    )
    expect(captures()).toEqual([])
  })
})
