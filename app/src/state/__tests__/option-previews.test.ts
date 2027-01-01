/* PLANNER slice 0, through the real store: every option MEW posts in chat
   carries a preview of what its pick would do to the week (domain/preview.ts),
   so the VIEW lane can draw it on the dial and the day list on hover.

   Two halves. The journeys post chips and scenarios down each kind of path (a
   calendar landing's rescue offer, a model's offer_choices, a model's
   propose_scenarios, the keyless floor's which-one ask) and assert every option
   carries one, and that the exact ones match what the pick then does. The
   source pin makes "every" hold for paths written later: in store.ts a chat
   message gets `choices` or `scenarios` only from choicesMsg / scenariosMsg,
   the two places the preview is filled.

   Fixtures use the neutral scenario: paperwork, personal time. */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyGhosts,
  leavesWeekAsIs,
  scenarioPreview,
  type GhostBlock,
  type OptionPreview,
} from '../../domain/preview'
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

const pristine = useMew.getState()
const WED = new Date(2026, 5, 10, 9, 40) // Wednesday, June 10
const TODAY = '2026-06-10'

function block(over: Partial<Block>): Block {
  return {
    id: 'x',
    title: 'Paperwork',
    tag: 'work', // a calendar landing offers its rescue on work it displaces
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

const boot = async (blocks: Block[], local = false) => {
  vi.setSystemTime(WED)
  await freshStore(useMew, {
    at: WED,
    blocks,
    settings: { sustenance: 'off', ...(local ? { modelLocation: 'local' as const } : {}) },
    pristine,
  })
}
const say = (t: string) => useMew.getState().speak(t)
const tick = () => settle((ms) => vi.advanceTimersByTime(ms))
const chat = () => useMew.getState().chat
const blocks = () => useMew.getState().blocks
const chipMsgs = () => chat().filter((m) => m.choices?.length)
const span = (b: Block | undefined) => b && [b.dayKey, b.startMin, b.endMin]

/** the claim itself, over the whole log: every chip and every scenario */
function everyOptionCarriesAPreview(msgs: ChatMessage[]) {
  const options = msgs.flatMap((m) => [...(m.choices ?? []), ...(m.scenarios ?? [])])
  const missing = options.filter((o) => o.preview?.v !== 1 || !Array.isArray(o.preview.ghosts))
  expect(missing.map((o) => ('label' in o ? o.label : o.name))).toEqual([])
  return options.length
}

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('PLANNER slice 0 — every option MEW posts carries a preview', () => {
  it('every posted choice and scenario carries a preview', async () => {
    /* 1. a calendar landing: the rescue offer's shift / split / roll chips */
    await boot([
      block({ id: 'paper' }),
      block({ id: 'p-am', title: 'Personal time', tag: 'private', startMin: 600, endMin: 660 }),
      block({ id: 'p-pm', title: 'Personal time', tag: 'private', startMin: 1080, endMin: 1140 }),
    ])
    useMew
      .getState()
      .simulatePull([
        { eventId: 'sync', title: 'Design sync', startMin: 14 * 60 + 30, endMin: 15 * 60 },
      ])
    await tick()
    expect(chipMsgs()).toHaveLength(1)

    /* 2. the keyless floor's which-one ask: two blocks answer to the name */
    await say('remove personal time')
    await tick()
    expect(chipMsgs()).toHaveLength(2)

    /* 3. a model's own chips, and 4. a model's scenarios, on the keyed path */
    useMew.setState((s) => ({ settings: { ...s.settings, modelLocation: 'local' as const } }))
    scriptedModel.midTurn = (exec) => {
      exec.offerChoices({
        prompt: 'where should the paperwork go?',
        options: [
          { label: '17:00', reply: 'move the Paperwork to 17:00' },
          { label: 'leave it', reply: 'ok, leave it as it is' },
        ],
      })
    }
    await say('find the paperwork a better spot')
    await tick()
    scriptedModel.midTurn = (exec) => {
      exec.proposeScenarios({
        prompt: '',
        tasks: [
          { title: 'Tax forms', tag: 'private', durationMin: 60 },
          { title: 'Budget review', tag: 'work', durationMin: 45 },
          { title: 'Reading', tag: 'private', durationMin: 30 },
        ],
      })
    }
    await say('fit tax forms, budget review and reading into this week')
    await tick()

    const scenarioMsgs = chat().filter((m) => m.scenarios?.length)
    expect(chipMsgs()).toHaveLength(3)
    expect(scenarioMsgs).toHaveLength(1)
    /* the whole log, every option: ten or more of them, none without a preview */
    expect(everyOptionCarriesAPreview(chat())).toBeGreaterThanOrEqual(9)

    /* and each one says what it says */
    const [rescue, which, model] = chipMsgs()
    expect(rescue.choices!.map((c) => c.id)).toEqual(['shift', 'split', 'roll'])
    expect(which.choices!.every((c) => c.preview!.ghosts.every((g) => g.kind === 'remove'))).toBe(
      true
    )
    expect(model.choices![0].preview!.ghosts).toEqual([
      expect.objectContaining({ kind: 'move', blockId: 'paper', startMin: 17 * 60 }),
    ])
    expect(leavesWeekAsIs(model.choices![1].preview!)).toBe(true) // leaves the week as it is
    for (const sc of scenarioMsgs[0].scenarios!) {
      expect(sc.preview).toEqual(scenarioPreview(sc)) // its own quote, exactly
      expect(sc.preview!.ghosts).toHaveLength(sc.places.length)
    }
  })

  it('the rescue chips picture exactly what their pick does: shift, then split', async () => {
    for (const id of ['shift', 'split'] as const) {
      await boot([block({ id: 'paper' })])
      useMew
        .getState()
        .simulatePull([
          { eventId: 'sync', title: 'Design sync', startMin: 14 * 60 + 30, endMin: 15 * 60 },
        ])
      await tick()
      const offer = chipMsgs().at(-1)!
      const chip = offer.choices!.find((c) => c.id === id)!
      const predicted = applyGhosts(blocks(), chip.preview!)
      expect(chip.preview!.ghosts.length, id).toBeGreaterThan(0)

      await useMew.getState().pickChoice(offer.id, chip.id)
      await tick()

      const own = (bs: Block[]) =>
        bs
          .filter((b) => b.title.startsWith('Paperwork'))
          .map((b) => [b.title, ...span(b)!])
          .sort()
      expect(own(blocks()), id).toEqual(own(predicted))
    }
  })

  it('the "give them room" chip pictures exactly the blocks the pad grows, to the length it gives', async () => {
    /* six lived days of hour-plus work finishing 24 min past a 2h plan (factor
       1.2): a plan of the same kind gets the pad offer (#322, ask mode). Its
       reply is a bare "give room" ask, so this preview is the executor's own. */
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
    vi.setSystemTime(WED)
    await freshStore(useMew, {
      at: WED,
      blocks: [block({ id: 'paper', tag: 'private', startMin: 17 * 60, endMin: 18 * 60 })],
      memory: lived,
      settings: { sustenance: 'off', estimateAutosize: 'ask' },
      pristine,
    })
    await say('block the budget review tomorrow')
    await tick()
    const offer = chipMsgs().find((m) => m.choices!.some((c) => c.id === 'pad'))!
    const pad = offer.choices!.find((c) => c.id === 'pad')!
    const leave = offer.choices!.find((c) => c.id === 'leave')!
    expect(pad.preview!.ghosts).toEqual([
      expect.objectContaining({ kind: 'resize', title: expect.stringMatching(/budget review/i) }),
    ])
    expect(leavesWeekAsIs(leave.preview!)).toBe(true)
    const predicted = applyGhosts(blocks(), pad.preview!)

    await useMew.getState().pickChoice(offer.id, 'pad')
    await tick()
    const id = pad.preview!.ghosts[0].blockId
    expect(span(blocks().find((b) => b.id === id))).toEqual(
      span(predicted.find((b) => b.id === id))
    )
    expect(pad.preview!.ghosts[0].endMin - pad.preview!.ghosts[0].startMin).toBe(70) // 60 × 1.2, rounded
  })
})

/* ── the contract's rule, through the real pick ────────────────────────
   An option whose pick changes the week carries a ghost, a touch or the
   unresolved mark; `ghosts: []` with neither means the week stays as it is
   (the slice 0 review's ruling). Each reply below is offered as a model's chip,
   so its preview comes from the store's own builder, then picked on the
   keyless floor, and the week before and after the pick is compared. */

describe('PLANNER slice 0 — no week-changing pick previews as an unmarked []', () => {
  const lived = () => [
    block({ id: 'paper', startMin: 14 * 60, endMin: 15 * 60 }),
    block({ id: 'p-am', title: 'Personal time', tag: 'private', startMin: 600, endMin: 630 }),
    block({ id: 'p-pm', title: 'Personal time', tag: 'private', startMin: 630, endMin: 660 }),
    block({
      id: 'partner',
      title: 'Partner time',
      tag: 'private',
      dayKey: addDaysKey(TODAY, 1),
      startMin: 19 * 60,
      endMin: 21 * 60,
    }),
    block({ id: 'done', title: 'Budget notes', startMin: 8 * 60, endMin: 9 * 60, status: 'done' }),
  ]
  const weekOf = (bs: Block[]) =>
    JSON.stringify(
      [...bs]
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((b) => [b.id, b.title, b.tag, b.dayKey, b.startMin, b.endMin, b.status])
    )

  /** offer `reply` as a model's chip, pick it on the keyless floor */
  const offerThenPick = async (reply: string) => {
    await boot(lived(), true)
    scriptedModel.midTurn = (exec) => {
      exec.offerChoices({ prompt: 'shall I?', options: [{ label: 'this one', reply }] })
    }
    await say('what would you do with my day?')
    await tick()
    const msg = chipMsgs().at(-1)!
    const preview = msg.choices![0].preview!
    useMew.setState((s) => ({ settings: { ...s.settings, modelLocation: 'remote' as const } }))
    const was = blocks()
    const before = weekOf(was)
    await useMew.getState().pickChoice(msg.id, msg.choices![0].id)
    await tick()
    return { preview, changed: weekOf(blocks()) !== before, was, now: blocks() }
  }

  /** Where a drawn preview and its real pick part ways, one line each: every
      ghost and every touch is checked against the week after the pick, on the
      blocks it names. An exact ghost lands on its span, a range ghost inside
      its window at a length inside its range, a remove leaves, an add arrives
      (a new block with its title on its day), and a touch's field changed. */
  function landedAsDrawn(preview: OptionPreview, was: Block[], now: Block[]): string[] {
    const off: string[] = []
    const byId = new Map(now.map((b) => [b.id, b]))
    const fresh = now.filter((b) => !was.some((w) => w.id === b.id))
    const lands = (g: GhostBlock, b: Block) => {
      if (b.dayKey !== g.dayKey) return false
      if (!g.range) return b.startMin === g.startMin && b.endMin === g.endMin
      const len = b.endMin - b.startMin
      return (
        b.startMin >= g.range.earliestStartMin &&
        b.startMin <= g.range.latestStartMin &&
        len >= g.range.minMin &&
        len <= g.range.maxMin
      )
    }
    for (const g of preview.ghosts) {
      if (g.kind === 'remove') {
        if (byId.has(g.blockId!)) off.push(`${g.title} was drawn removed and stayed`)
        continue
      }
      if (g.kind === 'add') {
        const i = fresh.findIndex(
          (b) => b.title.toLowerCase() === g.title.toLowerCase() && lands(g, b)
        )
        if (i < 0) off.push(`${g.title} was drawn added at ${g.dayKey} ${g.startMin}`)
        else fresh.splice(i, 1)
        continue
      }
      const b = byId.get(g.blockId!)
      if (!b || !lands(g, b))
        off.push(`${g.title} was drawn at ${g.dayKey} ${g.startMin}-${g.endMin}, landed ${span(b)}`)
    }
    for (const t of preview.touches ?? []) {
      const b = byId.get(t.blockId)
      const done =
        t.label === 'marked done'
          ? b?.status === 'done'
          : t.label.startsWith('renamed to ')
            ? b?.title === t.label.slice('renamed to '.length)
            : t.label.startsWith('tagged ')
              ? b?.tag === t.label.slice('tagged '.length)
              : true
      if (!done) off.push(`${t.blockId} was drawn ${t.label}`)
    }
    return off
  }

  it('the computed ones land where they were drawn: a clear, and a copy with no time', async () => {
    const clear = await offerThenPick('clear today')
    expect(clear.preview.ghosts.map((g) => [g.kind, g.blockId])).toEqual([
      ['remove', 'paper'],
      ['remove', 'p-am'],
      ['remove', 'p-pm'],
    ])
    expect(blocks().map((b) => b.id)).toEqual(['partner', 'done'])

    const copy = await offerThenPick('duplicate the paperwork')
    const [ghost] = copy.preview.ghosts
    expect(ghost).toMatchObject({ kind: 'add', title: 'Paperwork', dayKey: TODAY })
    const made = blocks().find((b) => !lived().some((l) => l.id === b.id))!
    expect(span(made)).toEqual([ghost.dayKey, ghost.startMin, ghost.endMin])
  })

  it('every reply that changed the week on its pick was marked, every drawn one landed as drawn, and every unmarked one left the week as it was', async () => {
    const replies = [
      'clear today',
      'clear tomorrow',
      'rename paperwork to taxes',
      'done with the paperwork',
      'duplicate the paperwork',
      'duplicate the paperwork to friday',
      'move the paperwork to 17:00',
      'move partner time to friday',
      'push the paperwork later',
      'remove the paperwork',
      'merge my two personal time blocks',
      'make the paperwork 90 min',
      'split the paperwork around 14:30-14:45',
      'block 30 min for a walk',
      'add a walk tomorrow',
      'add a walk at 17:00',
      'keep friday afternoon free',
      "tag all of today's blocks as private",
      'undo that',
      'plan a walk at 17:00 for 30 min',
      'mark the paperwork done',
      'ok, keep it as it is',
      'ok, not now',
      'no thanks',
      'show me today',
      'remind me to call the bank',
      'remember I like mornings for paperwork',
      'plan my week',
    ]
    const changed: string[] = []
    const unmarked: string[] = []
    const drawn: string[] = []
    for (const reply of replies) {
      const { preview, changed: moved, was, now } = await offerThenPick(reply)
      if (moved) changed.push(reply)
      if (leavesWeekAsIs(preview)) unmarked.push(reply)
      if (moved)
        expect({ reply, unmarked: leavesWeekAsIs(preview) }).toEqual({ reply, unmarked: false })
      /* and every drawn one landed as drawn (the slice 0 review's check) */
      if (!preview.unresolved && !leavesWeekAsIs(preview)) {
        drawn.push(reply)
        expect({ reply, off: landedAsDrawn(preview, was, now) }).toEqual({ reply, off: [] })
      }
    }
    expect(drawn.length).toBeGreaterThanOrEqual(15)
    /* anti-vacuous: most of the list really changed the week on its pick, and
       the unmarked ones are exactly the replies that leave it alone */
    expect(changed.length).toBeGreaterThanOrEqual(17)
    expect(unmarked).toEqual([
      'ok, keep it as it is',
      'ok, not now',
      'no thanks',
      'show me today',
      'remind me to call the bank',
      'remember I like mornings for paperwork',
      'plan my week',
    ])
  })
})

/* ── the source pin: one door for options into a chat message ─────────── */

const STORE = fileURLToPath(new URL('../store.ts', import.meta.url))
/* PERF 25 (task 204): the executors moved, as they were, to their own chunk,
   so the pin reads both files */
const EXECUTORS = fileURLToPath(new URL('../executors.ts', import.meta.url))

describe('PLANNER slice 0 — store.ts (and its executors, executors.ts) gives a message options only through the two builders', () => {
  it('every `choices:` / `scenarios:` written into an object sits in choicesMsg / scenariosMsg, or marks a pick', () => {
    const files = [STORE, EXECUTORS].map((f) =>
      ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true)
    )
    const seen: string[] = []
    const stray: string[] = []
    const enclosingFn = (n: ts.Node): string => {
      for (let p: ts.Node | undefined = n.parent; p; p = p.parent)
        if (ts.isFunctionDeclaration(p) && p.name) return p.name.text
      return '(module)'
    }
    const walk = (n: ts.Node): void => {
      if (
        (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) &&
        ts.isObjectLiteralExpression(n.parent) &&
        ['choices', 'scenarios'].includes(n.name.getText())
      ) {
        const where = enclosingFn(n)
        const text = n.getText().replace(/\s+/g, ' ')
        seen.push(`${where}: ${text.slice(0, 60)}`)
        /* a pick marks the option it took on the message it already holds: the
           stored options (and their previews) carry over, one flag flips */
        const marksAPick =
          ts.isPropertyAssignment(n) &&
          /^m\.(choices|scenarios)!\.map\(/.test(n.initializer.getText())
        /* the lazy reply reader's refill reads the previews of chips posted
           before it loaded: the same options, their previews filled in */
        const fillsPreviews = where === 'refillUnreadPreviews'
        /* task 77 (H8): a stored row as a tab that does not hold its copy
           shows it: the same options, fewer (a view; the stored row keeps
           them all) */
        const narrowsTheView = where === 'wayBackHere'
        /* task 197: a line can offer two ways back; the one whose copy is
           gone gives up its own options and the other's stay: the same
           options, fewer, stored */
        const dropsAGoneWayBack = where === 'dropPutBackChip'
        /* task 106 (review M2): a count shown in place, under the Settings row
           or console rule a rule changed from, that a tap answered gives up
           its taps; its line takes their place: the same options, none */
        const answersAFitInPlace = where === 'fitAnswered'
        if (
          where !== 'choicesMsg' &&
          where !== 'scenariosMsg' &&
          !marksAPick &&
          !fillsPreviews &&
          !narrowsTheView &&
          !dropsAGoneWayBack &&
          !answersAFitInPlace
        )
          stray.push(text)
      }
      n.forEachChild(walk)
    }
    files.forEach(walk)
    /* anti-vacuous: the reader found both builders and both pick marks */
    expect(seen.filter((s) => s.startsWith('choicesMsg')).length).toBe(1)
    expect(seen.filter((s) => s.startsWith('scenariosMsg')).length).toBe(1)
    expect(seen.filter((s) => s.startsWith('refillUnreadPreviews')).length).toBe(1)
    expect(seen.filter((s) => s.startsWith('wayBackHere')).length).toBe(1)
    expect(seen.filter((s) => s.startsWith('dropPutBackChip')).length).toBe(1)
    expect(seen.filter((s) => s.startsWith('fitAnswered')).length).toBe(1)
    expect(seen.length).toBeGreaterThanOrEqual(4)
    expect(stray).toEqual([])
    /* a source walk: under v8 coverage (the desktop workflow's coverage job) this row
       took 709 ms in run 53035824599 and 1,680 ms in run 53039154253. The run varies
       about 2.2x between runners, so 30 s is about 17.9x the slower one */
  }, 30_000)
})
