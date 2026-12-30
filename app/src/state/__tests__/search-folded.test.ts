/* PERF 13: the store's searchAll folds what the palette searches once, and
   folds again only when the blocks, captures or chat change. A keystroke on
   the same week reuses it; a capture or a message added since is found. */

import { describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { dayKey } from '../../domain/time'

const TUE = new Date(2026, 5, 9, 9, 40)

async function store() {
  vi.resetModules()
  const { useMew } = await import('../store')
  const pristine = useMew.getState()
  vi.setSystemTime(TUE)
  fakeDb.reset()
  useMew.setState(
    { ...pristine, hydrated: true, lastTickDay: dayKey(TUE), nowMs: TUE.getTime() },
    true
  )
  /* the store's own copy of the module, from the registry it was loaded with */
  const searchModule = await import('../../domain/search')
  return { useMew, searchModule }
}

describe('PERF 13 — searchAll folds once per change of what it searches', () => {
  it('reuses the fold across keystrokes, and folds again when a capture or a message is added', async () => {
    const { useMew, searchModule } = await store()
    const folds = vi.spyOn(searchModule, 'searchIndex')
    useMew.setState({
      blocks: [
        {
          id: 'deck',
          title: 'Deck — draft',
          tag: 'work',
          dayKey: '2026-06-09',
          startMin: 600,
          endMin: 660,
          protected: false,
          status: 'open',
          calendarRefs: [],
          estimateSource: 'user',
        },
      ],
    })

    for (const q of ['d', 'de', 'dec', 'deck']) {
      expect(
        useMew
          .getState()
          .searchAll(q)
          .block.map((h) => h.id)
      ).toEqual(['deck'])
    }
    expect(folds).toHaveBeenCalledTimes(1)

    useMew.getState().quickCapture('Renew passport', false)
    expect(
      useMew
        .getState()
        .searchAll('passport')
        .capture.map((h) => h.title)
    ).toEqual(['Renew passport'])
    expect(folds).toHaveBeenCalledTimes(2)

    useMew.setState({
      chat: [
        ...useMew.getState().chat,
        { id: 'm1', role: 'user', body: 'the passport photo', ts: 1 },
      ],
    })
    expect(
      useMew
        .getState()
        .searchAll('photo')
        .chat.map((h) => h.id)
    ).toEqual(['m1'])
    expect(folds).toHaveBeenCalledTimes(3)
    folds.mockRestore()
  })

  it('a block renamed after the first fold is found by its new title, and only by it', async () => {
    const { useMew } = await store()
    const deck = {
      id: 'deck',
      title: 'Deck — draft',
      tag: 'work' as const,
      dayKey: '2026-06-09',
      startMin: 600,
      endMin: 660,
      protected: false,
      status: 'open' as const,
      calendarRefs: [],
      estimateSource: 'user' as const,
    }
    useMew.setState({ blocks: [deck] })
    const ids = (q: string) =>
      useMew
        .getState()
        .searchAll(q)
        .block.map((h) => h.id)
    expect(ids('deck')).toEqual(['deck'])

    /* the blocks change and the captures and chat stay: the fold reads the
       blocks as they are now */
    useMew.setState({ blocks: [{ ...deck, title: 'Pitch — final' }] })
    expect(ids('pitch')).toEqual(['deck'])
    expect(ids('deck')).toEqual([])
  })
})
