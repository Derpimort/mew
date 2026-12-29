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
import { applyGhosts, scenarioPreview } from '../../domain/preview'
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
    expect(model.choices![1].preview!.ghosts).toEqual([]) // leaves the week as it is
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
    expect(leave.preview!.ghosts).toEqual([])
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

/* ── the source pin: one door for options into a chat message ─────────── */

const STORE = fileURLToPath(new URL('../store.ts', import.meta.url))

describe('PLANNER slice 0 — store.ts gives a message options only through the two builders', () => {
  it('every `choices:` / `scenarios:` written into an object sits in choicesMsg / scenariosMsg, or marks a pick', () => {
    const sf = ts.createSourceFile(STORE, readFileSync(STORE, 'utf8'), ts.ScriptTarget.Latest, true)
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
        if (where !== 'choicesMsg' && where !== 'scenariosMsg' && !marksAPick) stray.push(text)
      }
      n.forEachChild(walk)
    }
    walk(sf)
    /* anti-vacuous: the reader found both builders and both pick marks */
    expect(seen.filter((s) => s.startsWith('choicesMsg')).length).toBe(1)
    expect(seen.filter((s) => s.startsWith('scenariosMsg')).length).toBe(1)
    expect(seen.length).toBeGreaterThanOrEqual(4)
    expect(stray).toEqual([])
  })
})
