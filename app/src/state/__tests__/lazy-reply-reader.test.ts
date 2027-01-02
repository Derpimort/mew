/* PLANNER slice 0, the bundle budget: the chip reply reader
   (domain/replyPreview.ts) loads in its own chunk once the week is on screen.
   A chip posted before it arrives carries an `unresolved` preview (MEW works
   the change out at the pick) and is read the moment the reader lands, so the
   claim "every option carries a preview" holds from the first chip on. Its own
   file, so the store module here has never loaded the reader. Neutral fixture:
   paperwork. */

import { describe, expect, it, vi } from 'vitest'
import type { Block } from '../../domain/types'
import { aiAdapterMock, brainMock, desktopMock, notifyMock, storageMock } from './storeHarness'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { makeExecutor, useMew } from '../store'

const WED = new Date(2026, 5, 10, 9, 40)
const PAPER: Block = {
  id: 'paper',
  title: 'Paperwork',
  tag: 'private',
  dayKey: '2026-06-10',
  startMin: 14 * 60,
  endMin: 15 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

describe('PLANNER slice 0 — the chip reply reader loads after first paint', () => {
  it('a chip posted before the reader lands reads unresolved, then is read once it arrives', async () => {
    vi.setSystemTime(WED)
    /* no hydrate: nothing has asked for the reader yet */
    useMew.setState({ blocks: [PAPER], nowMs: WED.getTime() })
    ;(await makeExecutor()).offerChoices({
      prompt: 'where should the paperwork go?',
      options: [
        { label: '17:00', reply: 'move the paperwork to 17:00' },
        { label: 'leave it', reply: 'ok, leave it as it is' },
      ],
    })
    const chips = () => useMew.getState().chat.find((m) => m.choices?.length)?.choices
    await vi.waitFor(() => expect(chips()).toBeDefined())
    const [move, keep] = chips()!
    expect(move.preview).toMatchObject({ ghosts: [], unresolved: true })
    expect(keep.preview).toMatchObject({ ghosts: [], unresolved: true })

    await vi.waitFor(() => expect(chips()![0].preview!.ghosts).toHaveLength(1))
    const [moveRead, keepRead] = chips()!
    expect(moveRead.preview!.ghosts[0]).toMatchObject({
      kind: 'move',
      blockId: 'paper',
      startMin: 17 * 60,
    })
    expect(moveRead.preview!.unresolved).toBeUndefined()
    expect(keepRead.preview).toEqual({ v: 1, todayKey: '2026-06-10', ghosts: [], notes: [] })
  })
})
