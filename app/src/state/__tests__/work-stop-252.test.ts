/* Task 252 through the REAL store, keyless: a work stop said in plain words ("I stop work at
   16:45", the time-default the keyless floor writes) is kept by MEW's own moves, as its
   documented form (the anchor the remember tool writes) already is. One row per caller family:
   a move to a named day (the scorer), a drop past the stop (the drag's ask), a drift that clears
   new work (the mover), a model's scenarios, and the week plan's habits.

   Each row runs the same steps twice from the same start, once with each form. The documented
   form's outcome is the precondition (it keeps the stop), and the claim is that the plain form's
   outcome is the same, so a red at a claim is the plain form alone. The fixture is the browser
   proof's (work-stop-own-moves.spec.ts): Wednesday 9:40, Team standup today 11:30-12:00, and
   Thursday the heavy day, held work 8:00-12:00 and 13:00-17:00. Neutral fixtures. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block, MemoryEvent, PrefPayload } from '../../domain/types'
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

import { makeExecutor, useMew } from '../store'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 10, 9, 40) // a Wednesday
const TODAY = '2026-06-10'
const THU = '2026-06-11'
const h = (hh: number, mm = 0) => hh * 60 + mm
const STOP = h(16, 45)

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

/* the two forms of the one stop */
const SAID = parseWorkStop('I stop work at 16:45')!
const DOCUMENTED: PrefPayload = {
  kind: 'anchor',
  match: 'work stop',
  value: 'starts 16:45',
  stated: 'work stop starts 16:45',
  spec: { t: 'anchor', atMin: STOP, toleranceMin: 0 },
}
const FORMS = { documented: DOCUMENTED, said: SAID }
type Form = keyof typeof FORMS
const ruleOf = (form: Form): MemoryEvent => ({
  id: `pref-${form}`,
  ts: AT.getTime() - 60_000,
  kind: 'preference',
  dayKey: TODAY,
  pref: { source: 'stated', ...FORMS[form] },
})

/* Thursday leaves a 30-min work block 12:00-13:00 and 17:00 on. The scorer ranks 12:30 first
   with the stop, and 17:30 with none (the browser proof's control). */
const WEEK = () => [
  block({ id: 'standup', title: 'Team standup', startMin: h(11, 30), endMin: h(12) }),
  block({ id: 'review', title: 'Spec review', dayKey: THU, startMin: h(8), endMin: h(12) }),
  block({
    id: 'deck',
    title: 'Q3 deck v2 — deep work',
    dayKey: THU,
    startMin: h(13),
    endMin: h(17),
  }),
]

const boot = async (form: Form, blocks: Block[]) => {
  clearTimersKeepClock()
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks,
    memory: [ruleOf(form)],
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
const byId = (id: string) => st().blocks.find((b) => b.id === id)!
const at = (b: Block) => ({ dayKey: b.dayKey, startMin: b.startMin, endMin: b.endMin })
const saidSince = (from: number) =>
  st()
    .chat.slice(from)
    .filter((m) => m.role === 'mew')
/* "One shape fits — …: Budget review today 12:30–13:00." names its places in prose */
const proseEnds = (line: string) =>
  [...line.matchAll(/(?:today|tomorrow|[a-z]+day) \d{1,2}:\d{2}–(\d{1,2}):(\d{2})/gi)].map((m) =>
    h(Number(m[1]), Number(m[2]))
  )

/** the same steps with each form, from the same start */
async function both<T>(blocks: () => Block[], steps: () => Promise<T>) {
  await boot('documented', blocks())
  const documented = await steps()
  await boot('said', blocks())
  const said = await steps()
  return { documented, said }
}

beforeEach(() => {
  vi.useFakeTimers()
  scriptedModel.reset()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 252: MEW’s own moves keep a work stop said in plain words, as the documented form does', () => {
  it('a move to a named day lands where the documented form lands it, ending by 16:45', async () => {
    const { documented, said } = await both(WEEK, async () => {
      await say('move team standup to thursday')
      return at(byId('standup'))
    })
    expect(documented.dayKey, '(precondition) the documented form moves it to Thursday').toBe(THU)
    expect(documented.endMin, '(precondition) and it ends by 16:45').toBeLessThanOrEqual(STOP)
    expect(said, 'the plain form lands it at the same time').toEqual(documented)
  })

  it('a drop past the stop asks about it, with the documented form’s words and chips', async () => {
    const { documented, said } = await both(WEEK, async () => {
      const from = st().chat.length
      /* the deep work dropped 15 min later: 13:15 to 17:15 */
      st().dragMove('deck', THU, h(13, 15))
      await flush()
      return saidSince(from).map((m) => ({
        body: m.body,
        chips: (m.choices ?? []).map((c) => c.label),
      }))
    })
    expect(
      documented.some((m) => /work stops at 16:45/i.test(m.body)),
      '(precondition) the documented form asks about the stop'
    ).toBe(true)
    expect(said, 'the plain form asks the same, with the same chips').toEqual(documented)
  })

  it('a drift that clears new work keeps the moved work inside the stop', async () => {
    /* today: three hours of deep work from 13:00; an hour of report is put at 13:00, so the deep
       work's next room today (14:00-17:00) runs past the stop */
    const today = () => [
      block({ id: 'deck', title: 'Q3 deck v2 — deep work', startMin: h(13), endMin: h(16) }),
    ]
    const { documented, said } = await both(today, async () => {
      await say('block 1h for report today at 13:00')
      return at(byId('deck'))
    })
    expect(
      documented.dayKey !== TODAY || documented.startMin !== h(13),
      '(precondition) the documented form drifts it'
    ).toBe(true)
    expect(documented.endMin, '(precondition) to a time that ends by 16:45').toBeLessThanOrEqual(
      STOP
    )
    expect(said, 'the plain form drifts it to the same place').toEqual(documented)
  })

  it('a model’s scenarios place work where the documented form places it', async () => {
    /* today is Thursday's shape: free 12:00-13:00 and from 17:00; the work is due by 18:30, so
       its places are today's */
    const today = () => [
      block({ id: 'review', title: 'Spec review', startMin: h(8), endMin: h(12) }),
      block({ id: 'deck', title: 'Q3 deck v2 — deep work', startMin: h(13), endMin: h(17) }),
    ]
    const { documented, said } = await both(today, async () => {
      const exec = await makeExecutor()
      const reply = exec.proposeScenarios({
        prompt: '',
        tasks: [{ title: 'Budget review', tag: 'work', durationMin: 30, due: h(18, 30) }],
      })
      await flush()
      const msg = st().chat.findLast((m) => m.scenarios?.length)
      const places = (msg?.scenarios ?? []).map((s) =>
        s.places.map((p) => ({ title: p.title, day: p.dayOffset, at: p.startMin }))
      )
      /* a picker's places, or the one shape's, said in prose */
      const ends = places.length
        ? places.flat().map((p) => p.at + 30)
        : proseEnds(reply.startsWith('One shape fits') ? reply : '')
      return { reply: msg ? '' : reply, places, ends }
    })
    expect(documented.ends.length, '(precondition) the documented form places it').toBeGreaterThan(
      0
    )
    expect(
      documented.ends.every((end) => end <= STOP),
      '(precondition) each place ends by 16:45'
    ).toBe(true)
    expect(said, 'the plain form places it the same').toEqual(documented)
  })

  it('"plan my week" offers no block named for the stop', async () => {
    const { documented, said } = await both(WEEK, async () => {
      const from = st().chat.length
      await say('plan my week')
      const lines = st().chat.slice(from)
      const titles = lines.flatMap((m) =>
        (m.scenarios ?? []).flatMap((s) => s.places.map((p) => p.title))
      )
      /* the one shape's prose: "Work stop today 9:00–9:30" */
      const prose = lines.map((m) => m.body).filter((b) => /One shape fits/.test(b))
      return {
        offered: titles.length + prose.length,
        named:
          titles.some((t) => /^work stop$/i.test(t.trim())) ||
          prose.some((b) => /\bwork stop (today|tomorrow|[a-z]+day) \d/i.test(b)),
      }
    })
    expect(documented.offered, '(precondition) the week plan offers places').toBeGreaterThan(0)
    expect(documented.named, '(precondition) the documented form is no habit').toBe(false)
    expect(said.named, 'the plain form is no habit either').toBe(false)
  })
})

describe('task 252, review m3: "just today" keeps the drop and changes no rule', () => {
  it('with the stop in plain words, the tap leaves the deep work at 13:15-17:15 and the rulebook as it was', async () => {
    await boot('said', WEEK())
    const rules = () =>
      st().memory.filter((e) => e.kind === 'preference' || e.kind === 'forgotten_pref')
    const before = rules()
    st().dragMove('deck', THU, h(13, 15))
    await flush()
    const ask = st().chat.findLast((m) => m.choices?.some((c) => c.label === 'just today'))
    expect(ask?.body, '(precondition) the drop asks about the stop').toMatch(
      /Work stops at 16:45: keep it at 13:15 on Thursday\?$/
    )
    const keep = ask!.choices!.find((c) => c.label === 'just today')!
    await st().pickChoice(ask!.id, keep.id)
    await flush()
    expect(at(byId('deck')), 'the deep work stays where it was dropped').toEqual({
      dayKey: THU,
      startMin: h(13, 15),
      endMin: h(17, 15),
    })
    expect(rules(), 'no rule is written or let go').toEqual(before)
  })
})
