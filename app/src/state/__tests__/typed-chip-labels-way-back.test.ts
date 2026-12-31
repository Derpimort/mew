/* Task 257, the typed-chip-labels family's way back: "put it back" typed
   takes the newest way back on screen. After a restore (its way back lasts
   through the chat), a drag of a block over a meeting offers its own "put it
   back"; typed, those words took the older restore's way back, which asks to
   set the drag aside, instead of the drag's. The restore and the put-back run
   through the real store on the shared harness: storage lays a backup's
   tables on import and copies them on export, as storage.ts does, and the
   desktop is a plain browser (the restore's copy kept in the tab). Fixtures
   are neutral; nothing touches the network. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import { choicesActive } from '../../domain/choices'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  settle,
  storageMock,
} from './storeHarness'

/* the harness's storage, with an export that copies the tables and an import
   that lays a backup's tables as they came (storage.ts: each table cleared,
   then its rows put as given) */
vi.mock('../../adapters/storage', () => {
  const base = storageMock()
  const TABLES = ['blocks', 'captures', 'chat', 'memory'] as const
  return {
    ...base,
    createDexieStorage: () => ({
      ...base.createDexieStorage(),
      exportJson: async () =>
        JSON.stringify({
          blocks: [...fakeDb.blocks.values()],
          captures: [...fakeDb.captures.values()],
          chat: fakeDb.chatAsc(),
          memory: [...fakeDb.memory.values()],
        }),
      importJson: async (json: string) => {
        const b = JSON.parse(json) as Partial<Record<(typeof TABLES)[number], { id: string }[]>>
        for (const t of TABLES) {
          fakeDb[t].clear()
          for (const row of b[t] ?? []) fakeDb[t].set(row.id, row)
        }
      },
    }),
  }
})
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

const NOW = new Date(2026, 5, 9, 8, 0) // Tuesday, June 9
const TODAY = '2026-06-09'

type Store = Awaited<typeof import('../store')>['useMew']
let useMew: Store
const chat = () => useMew.getState().chat
const flush = async () => {
  for (let i = 0; i < 10; i++) await settle((ms) => vi.advanceTimersByTime(ms))
}
const say = async (t: string) => {
  await useMew.getState().speak(t)
  await flush()
}
const at = (id: string) => {
  const b = useMew.getState().blocks.find((x) => x.id === id)
  return b ? [b.dayKey, b.startMin, b.endMin] : null
}

function block(over: Partial<Block> & { id: string; title: string }): Block {
  return {
    tag: 'work',
    dayKey: TODAY,
    startMin: 9 * 60,
    endMin: 10 * 60,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
    ...over,
  }
}
const MEETING = () =>
  block({
    id: 'standup',
    title: 'Team standup',
    startMin: 11 * 60 + 30,
    endMin: 12 * 60,
    protected: true,
  })
const SAM = () =>
  block({ id: 'sam', title: 'Reply to Sam', startMin: 14 * 60 + 30, endMin: 15 * 60 })
const ARCHIVE = () =>
  block({ id: 'archive', title: 'Archive sort', startMin: 15 * 60, endMin: 16 * 60 })
const restoreLine = () => chat().findLast((m) => m.body.startsWith('Restored'))

/** the store's modules fresh, and this device's week: the meeting and Reply
    to Sam. A chat that grows past any row's need fails the row where it
    posted, rather than taking the worker down with it */
async function boot() {
  vi.setSystemTime(NOW)
  vi.resetModules()
  ;({ useMew } = await import('../store'))
  await freshStore(useMew, {
    at: NOW,
    blocks: [MEETING(), SAM()],
    settings: { sustenance: 'off' },
    pristine: useMew.getState(),
  })
  useMew.subscribe((s) => {
    if (s.chat.length > 300) throw new Error(`the chat ran past 300 lines: ${s.chat.at(-1)?.body}`)
  })
  await flush()
}

/** a restore of a backup that adds Archive sort, as Settings restores a
    picked file: its line keeps a lasting "put it back" */
async function restoredWeek() {
  await boot()
  const backup = JSON.stringify({
    blocks: [MEETING(), SAM(), ARCHIVE()],
    captures: [],
    chat: [],
    memory: [],
  })
  expect(await useMew.getState().importData(backup), '(premise) the restore lands').toBe('restored')
  await flush()
  const snap = useMew.getState().restoreSnapshot?.id
  expect(
    restoreLine()?.choices?.map((c) => [c.id, c.label, c.lasting]),
    "(premise) the restore's lasting way back"
  ).toEqual([[`put-back-${snap}`, 'put it back', true]])
  expect(at('archive'), "(premise) the restore's own block").toEqual([TODAY, 15 * 60, 16 * 60])
  return { lineId: restoreLine()!.id, snap }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('task 257 — typed "put it back" takes the newest way back on screen', () => {
  it("after a restore, a drag over a meeting, then 'put it back': the block is back, the restored week stays", async () => {
    const { lineId, snap } = await restoredWeek()
    /* the drag, over the meeting: its line offers its own way back */
    expect(useMew.getState().dragMove('sam', TODAY, 11 * 60 + 30)).toBe('moved')
    await flush()
    expect(at('sam'), '(premise) the drop shares time with Team standup').toEqual([
      TODAY,
      11 * 60 + 30,
      12 * 60,
    ])
    const dragWay = chat().filter((m) =>
      m.choices?.some((c) => c.id === 'back' && c.label === 'put it back')
    )
    expect(dragWay, "(premise) one line offers the drag's way back").toHaveLength(1)
    expect(choicesActive(chat(), dragWay[0]), "(premise) the drag's way back is live").toBe(true)
    const restored = () => chat().find((m) => m.id === lineId)!
    expect(choicesActive(chat(), restored()), "(premise) the restore's is live too").toBe(true)

    await say('put it back')
    expect(at('sam'), 'CLAIM 1: Reply to Sam is back at 14:30').toEqual([
      TODAY,
      14 * 60 + 30,
      15 * 60,
    ])
    expect(at('archive'), "CLAIM 2: the restore's own block stays").toEqual([
      TODAY,
      15 * 60,
      16 * 60,
    ])
    expect(useMew.getState().restoreSnapshot?.id, "CLAIM 2: the restore's copy is still held").toBe(
      snap
    )
    expect(
      chat()
        .filter((m) => /^(Putting it back|Put back:)/.test(m.body))
        .map((m) => m.body),
      "CLAIM 2: the restore's way back did not run (no ask, no Put back line)"
    ).toEqual([])
    expect(choicesActive(chat(), restored()), "CLAIM 3: the restore's way back is still live").toBe(
      true
    )
  })

  it("GUARD (MEMORY S6b): with the restore's way back the newest on screen, 'put it back' typed is its tap, also after other words", async () => {
    await restoredWeek()
    await say('hello there')
    /* the words since the restore are what it sets aside, so it asks first */
    await say('put it back')
    expect(chat().at(-1)?.body).toMatch(
      /^Putting it back sets aside what changed here since the restore: /
    )
    expect(at('archive'), 'the ask changes nothing yet').toEqual([TODAY, 15 * 60, 16 * 60])
    /* and the same words again answer the ask, as its chip does */
    await say('put it back')
    expect(chat().filter((m) => /^Put back:/.test(m.body))).toHaveLength(1)
    expect(at('archive'), 'the week from before the restore').toBeNull()
    expect(at('sam')).toEqual([TODAY, 14 * 60 + 30, 15 * 60])
  })
})
