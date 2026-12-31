/* Task 220, review Y2: the owner's own answer follows, whenever the preview
   began. The hold keeps a line MEW posts by itself below a resting option.
   A turn the owner started is not that: its rows are their answer. But the
   store adds a streamed reply's first row in the same update that sets
   `thinking` false (store.ts, streamedReply), so a follow that reads
   `thinking` sees no turn once the reply starts. Then only a line of the
   owner's after the preview's start counts, and a preview that begins after
   the owner's line holds the rest of the answer below the view.

   These rows run the real store's turn, in the store's own order, with a
   local model whose turn stays open after its first line until the row lets
   go. The follow is SessionLog's own: createLogFollow over followStore. The
   log is numbers, as in logFollow.test.ts: each line of a row is one row
   high, and the thinking row is one more while it shows. `frame` is the next
   frame's ResizeObserver, called once the store's work has run, as a browser
   calls it after the task; no scroll event is read here (logFollow.test.ts
   reads those).

   Neutral fixture: an afternoon. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { addGhost, previewOf } from '../../../domain/preview'
import type { Block, ChatMessage } from '../../../domain/types'
import {
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  storageMock,
} from '../../../state/__tests__/storeHarness'
import {
  clearOptionPreview,
  getShownPreview,
  showOptionPreview,
  subscribeOptionPreview,
} from '../../focus/optionPreview'

vi.mock('../../../adapters/storage', () => storageMock())
vi.mock('../../../adapters/desktop', () => desktopMock())
vi.mock('../../../adapters/notify', () => notifyMock())
vi.mock('../../../adapters/brain/gbrainHttp', () => brainMock())

/* a local model: its first line, then the turn stays open until `release`,
   then the rest of a six-line reply */
const gate = { release: () => {} }
const REST = '\n- 13:00 lunch\n- 14:00 the brief\n- 15:30 a walk\n- 16:00 calls\n- 17:00 wrap up'
vi.mock('../../../adapters/model/aiAdapter', () => ({
  createAiAdapter: (spec: { provider: string }) => ({
    id: spec.provider,
    async *converse() {
      yield 'Your afternoon:'
      await new Promise<void>((resolve) => {
        gate.release = resolve
      })
      yield REST
    },
  }),
}))

import { turnInFlightNow, useMew } from '../../../state/store'
import { createLogFollow, followStore } from '../logFollow'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 10, 12, 40)
const DAY = '2026-06-10'
const ASKED = 'how does my afternoon look?'
const ROW = 60
const VIEW_HEIGHT = 400
/* a block of the owner's, so the profile is not a first start's (no sample week) */
const PAPER: Block = {
  id: 'paper',
  title: 'Paperwork',
  tag: 'work',
  dayKey: DAY,
  startMin: 15 * 60,
  endMin: 16 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}
const PREVIEW = previewOf(DAY, [
  addGhost('Paperwork', 'work', { dayKey: DAY, startMin: 16 * 60, endMin: 17 * 60 }),
])

/** let pending promise work (and a zero-delay timer) run */
const flush = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve()
  await new Promise((r) => setTimeout(r, 0))
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

let n = 0
const filler = (): ChatMessage => ({
  id: `filler-${++n}`,
  role: n % 2 ? 'mew' : 'user',
  body: `an earlier line ${n}`,
  ts: AT.getTime() - 60_000 + n,
})

/** SessionLog's follow over a log of numbers, pinned to its end. */
function pinnedLog() {
  let top = 0
  const view = {
    scrollHeight: 0,
    clientHeight: VIEW_HEIGHT,
    get scrollTop() {
      return top
    },
    set scrollTop(value: number) {
      top = Math.max(0, Math.min(value, view.scrollHeight - VIEW_HEIGHT))
    },
  }
  const follow = createLogFollow(() => view, followStore())
  const height = () => {
    const s = useMew.getState()
    const rows = s.chat.reduce((sum, row) => sum + row.body.split('\n').length, 0)
    return (rows + (s.thinking ? 1 : 0)) * ROW
  }
  /* SessionLog: the ResizeObserver, while pinned (no row here scrolls away),
     when the log's height changed */
  const frame = () => {
    if (height() === view.scrollHeight) return
    view.scrollHeight = height()
    view.scrollTop = top
    follow.grew()
  }
  const stop = subscribeOptionPreview(() => follow.previewChanged(true))
  frame()
  return {
    view,
    frame,
    atEnd: () => top === view.scrollHeight - VIEW_HEIGHT,
    stop,
  }
}

let log: ReturnType<typeof pinnedLog>
beforeEach(async () => {
  gate.release = () => {}
  vi.setSystemTime(AT)
  await freshStore(useMew, {
    at: AT,
    blocks: [PAPER],
    settings: { sustenance: 'off', modelLocation: 'local' },
    pristine,
  })
  useMew.setState((s) => ({ chat: [...s.chat, ...Array.from({ length: 10 }, filler)] }))
  log = pinnedLog()
})
afterEach(async () => {
  gate.release()
  await flush()
  log.stop()
  clearOptionPreview()
})

describe('task 220, Y2: a preview that begins after the owner’s line does not hold their answer', () => {
  it('the store’s order: the reply’s first row lands with thinking false while the turn still runs', async () => {
    const turn = useMew.getState().speak(ASKED)
    await flush()
    log.frame()
    const s = useMew.getState()
    const mine = s.chat.findIndex((row) => row.role === 'user' && row.body === ASKED)
    expect(mine, 'the owner’s line').toBeGreaterThanOrEqual(0)
    expect(s.chat.at(-1)?.body, 'the reply’s first row, newest').toBe('Your afternoon:')
    expect(s.thinking, 'thinking went with that row').toBe(false)
    expect(turnInFlightNow(), 'the turn still runs').toBe(true)
    expect(log.atEnd(), 'so far the log follows').toBe(true)
    gate.release()
    await turn
  })

  it('the pointer comes to rest on an option mid-reply: the rest of the reply follows, to its last line', async () => {
    const turn = useMew.getState().speak(ASKED)
    await flush()
    log.frame()
    showOptionPreview('nudge-1:use', PREVIEW, 'pointer')
    expect(getShownPreview()?.key, 'the preview began after the owner’s line').toBe('nudge-1:use')
    /* the rest of the reply, and the turn's end, before the next frame */
    gate.release()
    await turn
    await flush()
    log.frame()
    expect(
      useMew.getState().chat.some((row) => row.body.endsWith('17:00 wrap up')),
      'the whole reply is in'
    ).toBe(true)
    expect(log.atEnd(), 'the owner’s answer shows, to its last line').toBe(true)
  })

  it('once the answer is in, a line MEW posts by itself under the same preview waits below the view', async () => {
    const turn = useMew.getState().speak(ASKED)
    await flush()
    log.frame()
    showOptionPreview('nudge-1:use', PREVIEW, 'pointer')
    gate.release()
    await turn
    await flush()
    log.frame()
    const answered = log.view.scrollTop
    useMew.setState((s) => ({
      chat: [
        ...s.chat,
        { id: 'tick-1', role: 'nudge', body: 'a tick’s nudge', ts: AT.getTime() + 60_000 },
      ],
    }))
    log.frame()
    expect(log.view.scrollTop, 'held: the view stays where the answer left it').toBe(answered)
    expect(log.atEnd(), 'the nudge waits below').toBe(false)
  })
})
