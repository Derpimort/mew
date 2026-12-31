/* Task 254 through the REAL store, keyless: "gym is always at 9am" and "remember that gym takes
   60 min", as the keyless floor keeps them (a time-default and a duration-default, no spec), are
   read by each place a capture is offered a time, as a typed "add gym tomorrow" reads them:
   - the Inbox's offer, and its "place at", which lands where the offer said;
   - the when-and-where card after a capture made in chat, and its tap;
   - the rail's "place";
   and the card for a work capture keeps a work stop said in plain words, as the Inbox does
   (#436's named limit), read through the one reader for both stored shapes (#441).
   At Tuesday 9:40 the 9:00 has gone by, so each lands on Wednesday 9:00-10:00. With no rule
   read, each takes today's first free half hour. A capture no rule names keeps the offer it
   has with no rules at all (the guard). Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, ChatMessage, MemoryEvent, PrefPayload } from '../../domain/types'
import { parseCommand } from '../../domain/parse'
import { parseWorkStop } from '../../domain/plainRules'
import {
  aiAdapterMock,
  brainMock,
  clearTimersKeepClock,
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
const AT = new Date(2026, 5, 9, 9, 40) // a Tuesday
const TODAY = '2026-06-09'
const WED = '2026-06-10'
const h = (hh: number, mm = 0) => hh * 60 + mm
/* the standing time and length: Wednesday 9:00-10:00 */
const GYM = { dayKey: WED, startMin: h(9), endMin: h(10) }

/* the two rules, as the keyless floor reads them */
const ruleSaid = (text: string): PrefPayload => {
  const line = parseCommand(text, AT)
  if (line.kind !== 'remember' || !line.pref) throw new Error(`"${text}" is no rule`)
  return line.pref
}
const RULES = [ruleSaid('gym is always at 9am'), ruleSaid('remember that gym takes 60 min')]
const memoryOf = (prefs: PrefPayload[]): MemoryEvent[] =>
  prefs.map((p, n) => ({
    id: `pref-${n}`,
    ts: AT.getTime() - 60_000 + n,
    kind: 'preference',
    dayKey: TODAY,
    pref: { source: 'stated', ...p },
  }))

/* a block from yesterday, so no boot is a first start (a profile with no block and no record
   is laid the sample week) */
const LIVED: Block = {
  id: 'lived',
  title: 'Tidy the desk',
  tag: 'private',
  dayKey: '2026-06-08',
  startMin: h(17),
  endMin: h(17, 30),
  protected: false,
  status: 'done',
  calendarRefs: [],
  estimateSource: 'user',
}

const boot = async (prefs: PrefPayload[], blocks: Block[] = []) => {
  clearTimersKeepClock()
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks: [LIVED, ...blocks],
    memory: memoryOf(prefs),
    settings: { sustenance: 'off', energyFit: 'off' },
    pristine,
  })
}
const flush = () => settle((ms) => vi.advanceTimersByTime(ms))
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const st = () => useMew.getState()
const at = (b: Pick<Block, 'dayKey' | 'startMin' | 'endMin'>) => ({
  dayKey: b.dayKey,
  startMin: b.startMin,
  endMin: b.endMin,
})
const captureOf = (title: string) => st().captures.find((c) => c.title === title)
const idOf = (title: string) => captureOf(title)?.id ?? ''
const blockOf = (title: string) => {
  const id = captureOf(title)?.placedBlockId
  return id ? st().blocks.find((b) => b.id === id) : undefined
}
const card = (): ChatMessage | undefined => st().chat.findLast((m) => m.nudgeType === 'when-where')

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 254: a capture is offered the standing time and length said in plain words', () => {
  it('(precondition) the keyless floor keeps both rules plain: a time and a length, no spec', () => {
    expect(RULES.map((p) => [p.kind, p.match, p.value, p.spec])).toEqual([
      ['time-default', 'gym', 'starts 09:00', undefined],
      ['duration-default', 'gym', '60m', undefined],
    ])
  })

  it('the Inbox: "place at" lands at the standing time and length, where the offer said', async () => {
    await boot(RULES)
    expect(st().capture('gym').kind, '(precondition) the capture waits in the Inbox').toBe('open')
    const offer = st()
      .inboxOffers()
      .find((o) => o.itemId === idOf('gym'))
    expect(offer, '(precondition) the Inbox has an offer for it').toBeDefined()
    st().placeFromInbox(offer!.itemId, {
      dayKey: offer!.dayKey,
      startMin: offer!.startMin,
      durationMin: offer!.durationMin,
    })
    await flush()
    const block = blockOf('gym')
    expect(block && at(block), 'it lands Wednesday 9:00-10:00').toEqual(GYM)
    expect(at(block!), 'where the offer said').toEqual({
      dayKey: offer!.dayKey,
      startMin: offer!.startMin,
      endMin: offer!.startMin + offer!.durationMin,
    })
    expect(offer!.reason, 'the offer’s line says why, in the typed ask’s words').toContain(
      'your standing rule'
    )
  })

  it('the when-and-where card after a capture made in chat offers it, and its tap lands there', async () => {
    await boot(RULES)
    await say('add gym to my list')
    expect(captureOf('gym')?.status, '(precondition) the chat captured it').toBe('open')
    const msg = card()
    expect(msg, '(precondition) the card is posted').toBeDefined()
    expect(msg!.payload, 'the card offers Wednesday 9:00 for 60 min').toMatchObject({
      dayKey: WED,
      startMin: h(9),
      durationMin: 60,
    })
    expect(msg!.body, 'its line says why, in the typed ask’s words').toContain('your standing rule')
    await st().nudgeAction(msg!.id, 'placecap')
    await flush()
    const block = blockOf('gym')
    expect(block && at(block), 'the tap lands it Wednesday 9:00-10:00').toEqual(GYM)
  })

  it('the rail’s "place" lands it at the standing time and length', async () => {
    await boot(RULES)
    st().capture('gym')
    st().placeCapture(idOf('gym'))
    await flush()
    const block = blockOf('gym')
    expect(block && at(block), 'it lands Wednesday 9:00-10:00').toEqual(GYM)
  })

  it('the card for a work capture keeps the work stop, offering it where the Inbox does', async () => {
    /* #436's named limit: a workshop until 16:30 and "I stop work at 16:45"; the free time
       today is 16:30 on, past the stop */
    const STOP = h(16, 45)
    const workshop: Block = {
      id: 'workshop',
      title: 'Workshop',
      tag: 'work',
      dayKey: TODAY,
      startMin: h(10),
      endMin: h(16, 30),
      protected: false,
      status: 'open',
      calendarRefs: [],
      estimateSource: 'user',
    }
    await boot([parseWorkStop('I stop work at 16:45')!], [workshop])
    await say('add draft the report to my list')
    const offer = st()
      .inboxOffers()
      .find((o) => o.itemId === idOf('draft the report'))
    expect(offer, '(precondition) the Inbox offers it').toBeDefined()
    expect(
      offer!.dayKey !== TODAY || offer!.startMin + offer!.durationMin <= STOP,
      '(precondition) the Inbox’s offer keeps the stop'
    ).toBe(true)
    const p = card()?.payload
    expect(p, '(precondition) the card is posted').toBeDefined()
    expect(
      { dayKey: p!.dayKey, startMin: p!.startMin },
      'the card offers where the Inbox does'
    ).toEqual({ dayKey: offer!.dayKey, startMin: offer!.startMin })
  })

  it('(guard) a capture no rule names is offered, carded and placed as with no rules at all', async () => {
    const run = async (prefs: PrefPayload[]) => {
      await boot(prefs)
      await say('add call the bank to my list')
      const msg = card()
      const offer = st()
        .inboxOffers()
        .find((o) => o.itemId === idOf('call the bank'))
      st().placeCapture(idOf('call the bank'))
      await flush()
      const block = blockOf('call the bank')
      return {
        card: msg && { body: msg.body, payload: { ...msg.payload, captureId: undefined } },
        offer: offer && { ...offer, itemId: undefined },
        placed: block && at(block),
      }
    }
    const none = await run([])
    expect(none.card, '(precondition) with no rules, a card is posted').toBeDefined()
    expect(none.placed, '(precondition) with no rules, the rail places it').toBeDefined()
    expect(await run(RULES), 'the gym rules leave it as it was').toEqual(none)
  })
})
