/* Task 258 through the REAL store, keyless: a nudge's button typed while its
   card is open is that button's tap, and a scenario card's name typed while the
   cards are shown is its pick. One row per nudge family (the inbox offer, a
   learn offer, a block reminder's quick action, the backup-found offer in
   lazy-restore-offer.test.ts, a library nudge, the store's own), the shared
   label, and the scenario. Each claim reads what the tap does, and that no
   note, no inbox item and no line of the owner's is written from the words.
   The guards: the same words with no card open, or with its card answered,
   read as they always have.

   The inbox offer is posted by its own pass; the other cards are posted in the
   shape their makers post (rule-taps-undoable.test.ts posts its learn offer
   the same way). Wednesday 9:40, Team standup running since 9:30, Deck polish
   at 14:00. Neutral fixtures; no network, no keys. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LearnedRule } from '../../domain/prefs'
import type { Block, ChatMessage, NudgeAction, Settings } from '../../domain/types'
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
const WED = new Date(2026, 5, 10, 9, 40)
const TODAY = '2026-06-10'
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
const STANDUP = block({
  id: 'standup',
  title: 'Team standup',
  startMin: h(9, 30),
  endMin: h(10, 30),
})
const DECK = block({ id: 'deck', title: 'Deck polish', startMin: h(14), endMin: h(15) })

const st = () => useMew.getState()
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await st().speak(t)
  await flush()
}
const boot = async (settings: Partial<Settings> = {}) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    /* a week of the owner's: an empty one would bring the sample */
    blocks: [STANDUP, DECK],
    settings: { sustenance: 'off', energyFit: 'off', ...settings },
    pristine,
  })
}
/* a card as its maker posts it */
const card = (
  id: string,
  nudgeType: ChatMessage['nudgeType'],
  body: string,
  actions: Pick<NudgeAction, 'id' | 'label'>[],
  over: Partial<ChatMessage> = {}
): ChatMessage => ({
  id,
  role: 'nudge',
  body,
  ts: WED.getTime(),
  nudgeType,
  actions: actions.map((a, i) => ({
    ...a,
    kind: i ? ('secondary' as const) : ('primary' as const),
  })),
  ...over,
})
const show = (m: ChatMessage) => useMew.setState((s) => ({ chat: [...s.chat, m] }))
const msg = (id: string) => st().chat.find((m) => m.id === id)
const items = () => st().captures.map((c) => c.title)
const ownLines = () =>
  st()
    .chat.filter((m) => m.role === 'user')
    .map((m) => m.body)
const kept = () => JSON.stringify(st().memory)
const mewSaid = () =>
  st()
    .chat.filter((m) => m.role === 'mew')
    .map((m) => m.body)

const RULE: LearnedRule = { match: 'deep work', tag: 'work', durationMin: 90, window: 'morning' }
const LEARN = () =>
  card(
    'n-learn',
    'learn-offer',
    'deep work lands in the morning most days. Want me to always do that?',
    [
      { id: 'confirm', label: 'yes, always' },
      { id: 'dismiss', label: 'not a rule' },
    ],
    { payload: { match: RULE.match, rule: JSON.stringify(RULE) } }
  )

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe("task 258: a nudge's button, typed while its card is open, is its tap", () => {
  it('(a) the inbox offer: "not now" answers it, and the item waits in the inbox, with no item of the words', async () => {
    await boot()
    st().capture('Water the plants')
    st().offerNextInboxPlacement()
    const offer = st().chat.findLast((m) => m.nudgeType === 'inbox-offer')
    expect(offer, '(premise) the inbox offer is open').toBeDefined()
    expect(offer!.resolved, '(premise) open').toBeUndefined()

    await say('not now')
    expect(msg(offer!.id)?.resolved, 'CLAIM: the offer is answered "not now"').toBe('not now')
    expect(items(), 'CLAIM: no inbox item of the words; the item waits').toEqual([
      'Water the plants',
    ])
    expect(st().captures[0].status, 'the item still waits').toBe('open')
    expect(ownLines(), 'as a tap: no line of the owner’s').toEqual([])
  })

  it('(b) a learn offer: "yes, always" keeps its rule, and no note of the words', async () => {
    await boot()
    show(LEARN())
    await say('yes, always')
    expect(msg('n-learn')?.resolved, 'CLAIM: the offer is answered').toBe('yes, always')
    expect(
      st()
        .memory.filter((e) => e.kind === 'learned_rule')
        .map((e) => e.rule?.match),
      'CLAIM: its rule is kept'
    ).toEqual(['deep work'])
    expect(kept(), 'CLAIM: no note of the words').not.toMatch(/yes, always/i)
    expect(items(), 'no inbox item').toEqual([])
    expect(ownLines(), 'as a tap: no line of the owner’s').toEqual([])
  })

  it('a block reminder: "Done" typed completes its block, as the card’s Done does', async () => {
    await boot()
    show(
      card(
        'n-remind',
        'heads-up',
        'Team standup is on now.',
        [
          { id: 'ack', label: 'Got it' },
          { id: 'done', label: 'Done' },
        ],
        { nudgeLabel: 'heads-up', payload: { blockId: 'standup' } }
      )
    )
    await say('Done')
    expect(msg('n-remind')?.resolved, 'CLAIM: the card is answered').toBe('Done')
    expect(st().blocks.find((b) => b.id === 'standup')?.status, 'CLAIM: its block is done').toBe(
      'done'
    )
    expect(items(), 'no inbox item').toEqual([])
    expect(kept(), 'no note of the words').not.toMatch(/"done"/i)
  })

  it('a library nudge: "guard the block" typed guards the running block', async () => {
    await boot()
    show(
      card(
        'n-guard',
        'guard',
        'Team standup is running. Want me to hold the noise until it ends?',
        [
          { id: 'guard', label: 'Guard the block' },
          { id: 'notnow', label: 'Not now' },
        ],
        { nudgeLabel: 'guard the block', payload: { blockId: 'standup' } }
      )
    )
    await say('guard the block')
    expect(msg('n-guard')?.resolved, 'CLAIM: the card is answered').toBe('Guard the block')
    expect(st().guardUntilMin, 'CLAIM: guarded until the block ends').toBe(h(10, 30))
    expect(mewSaid().at(-1), 'the tap’s own line').toBe(
      'Guarded until 10:30 — nothing non-urgent gets through.'
    )
    expect(items(), 'no inbox item').toEqual([])
  })

  it('the store’s own card: "show me" typed on the week’s review offer opens the review', async () => {
    await boot()
    show(
      card('n-review', 'weekly-review', 'friday — want your week in review?', [
        { id: 'open', label: 'show me' },
        { id: 'later', label: 'not now' },
      ])
    )
    await say('show me')
    expect(msg('n-review')?.resolved, 'CLAIM: the offer is answered').toBe('show me')
    expect(st().weeklyReviewOpen, 'CLAIM: the review is open').toBe(true)
    expect(items(), 'no inbox item').toEqual([])
  })

  it('two open cards with the same button: the newest is answered, and MEW says which', async () => {
    await boot()
    st().capture('Water the plants')
    st().offerNextInboxPlacement()
    const offer = st().chat.findLast((m) => m.nudgeType === 'inbox-offer')!
    expect(offer, '(premise) the inbox offer is open').toBeDefined()
    show(
      card(
        'n-update',
        'update',
        'v2027.1.0 is downloaded and ready — restart when you like.',
        [
          { id: 'restart', label: 'restart now' },
          { id: 'later', label: 'not now' },
        ],
        { nudgeLabel: 'update ready' }
      )
    )
    await say('not now')
    expect(msg('n-update')?.resolved, 'CLAIM: the newest card is answered').toBe('not now')
    expect(msg(offer.id)?.resolved, 'CLAIM: the earlier card stays open').toBeUndefined()
    expect(mewSaid().at(-1), 'CLAIM: MEW names the card it answered').toBe(
      '"not now" answered the newest card, update ready; the earlier one stays open for a tap.'
    )
    expect(items(), 'no inbox item of the words').toEqual(['Water the plants'])
  })

  it('guard: the same words with no card open, or with its card answered, read as they always have', async () => {
    /* the reading today, from a profile with no card at all */
    await boot()
    await say('yes, always')
    await say('not now')
    const today = { items: items(), kept: kept().includes('yes, always'), lines: ownLines() }
    expect(today.lines, '(premise) both are lines of the owner’s today').toEqual([
      'yes, always',
      'not now',
    ])

    /* a card answered by its tap, then the same words */
    await boot()
    show(LEARN())
    st().nudgeAction('n-learn', 'dismiss')
    await flush()
    st().capture('Water the plants')
    st().offerNextInboxPlacement()
    const offer = st().chat.findLast((m) => m.nudgeType === 'inbox-offer')!
    st().nudgeAction(offer.id, 'notnow')
    await flush()
    await say('yes, always')
    await say('not now')
    expect(ownLines(), 'the words are the owner’s lines, as today').toEqual(today.lines)
    expect(
      items().filter((t) => t !== 'Water the plants'),
      'the inbox reads them as today'
    ).toEqual(today.items)
    expect(kept().includes('yes, always'), 'a note of them, as today').toBe(today.kept)
  })
})

describe("task 258: a scenario's name, typed while the cards are shown, is its pick", () => {
  it('"front-loaded" picks that shape and places its blocks', async () => {
    await boot({ planMode: 'always' })
    await say('block 1h for the report, block 1h for the slides, block 30 min for errands')
    const picker = st().chat.findLast((m) => (m.scenarios?.length ?? 0) > 0)
    expect(picker, '(premise) the scenario cards are shown').toBeDefined()
    const front = picker!.scenarios!.find((x) => x.name === 'front-loaded')
    expect(front, '(premise) a front-loaded shape').toBeDefined()

    await say('front-loaded')
    const after = msg(picker!.id)!
    expect(
      after.scenarios!.filter((x) => x.picked).map((x) => x.name),
      'CLAIM: that shape is picked'
    ).toEqual(['front-loaded'])
    for (const p of front!.places)
      expect(
        st().blocks.some((b) => b.title === p.title && b.startMin === p.startMin),
        `CLAIM: ${p.title} is placed where the shape put it`
      ).toBe(true)
    expect(items(), 'no inbox item of the words').toEqual([])
    expect(
      ownLines().filter((l) => l === 'front-loaded'),
      'as a tap'
    ).toEqual([])
  })
})
