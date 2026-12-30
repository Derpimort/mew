/* VIEW 5, the ghost chunk's cold path (lazy-load rule 1, 5 and 7): the drawing
   of an option's picture (ghostDrawing.ts) loads on the first hover or focus
   on an option. Each test starts with a fresh module registry, so the chunk is
   cold while the store and the handlers are in; every case awaits the load
   itself, none waits by time. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  notifyMock,
  storageMock,
} from '../../../state/__tests__/storeHarness'
import { addGhost, previewOf } from '../../../domain/preview'

vi.mock('../../../adapters/storage', () => storageMock())
vi.mock('../../../adapters/desktop', () => desktopMock())
vi.mock('../../../adapters/notify', () => notifyMock())
vi.mock('../../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../../adapters/model/aiAdapter', () => aiAdapterMock())

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

const DAY = '2026-09-16'
const NOW = new Date(2026, 8, 16, 8, 0)
const PREVIEW = previewOf(DAY, [
  addGhost('Lunch', 'private', { dayKey: DAY, startMin: 12 * 60, endMin: 13 * 60 }),
])
const mouse = { pointerType: 'mouse' }

/* the chunk, counted: held until the test lets it through, or failing its
   next load the way a browser fails to fetch a chunk while offline */
const chunk = { loads: 0, failNext: false, held: null as Promise<void> | null }

async function cold() {
  vi.resetModules()
  chunk.loads = 0
  chunk.failNext = false
  chunk.held = null
  vi.doMock('../ghostDrawing', async (importOriginal) => {
    chunk.loads++
    if (chunk.held) await chunk.held
    if (chunk.failNext) {
      chunk.failNext = false
      throw new Error('Failed to fetch dynamically imported module')
    }
    return importOriginal()
  })
  const { useMew } = await import('../../../state/store')
  vi.setSystemTime(NOW)
  fakeDb.reset()
  useMew.setState({ hydrated: true, nowMs: NOW.getTime(), chat: [] })
  const option = await import('../optionPreview')
  const load = await import('../ghostLoad')
  const chip = (id: string) => option.optionPreviewHandlers(option.optionKey('m1', id), PREVIEW)
  const said = () => useMew.getState().chat.map((m) => m.body)
  return { useMew, option, load, chip, said }
}

beforeEach(() => vi.doUnmock('../ghostDrawing'))

describe('VIEW 5: the drawing loads on the first hover', () => {
  it('the first hover asks for it once; it draws once in, and later hovers ask nothing more', async () => {
    const { load, chip } = await cold()
    expect(load.ghostDrawing.ready()).toBeNull()
    expect(chunk.loads).toBe(0) // the first load carries none of it
    chip('c1').onPointerEnter!(mouse)
    chip('c2').onFocus!()
    const landed = await load.ghostDrawing.load() // the hover's own load, awaited
    expect(chunk.loads).toBe(1)
    expect(landed?.DialGhostLayer).toBeTypeOf('function')
    expect(load.ghostDrawing.ready()).toBe(landed)
    chip('c1').onPointerLeave!()
    chip('c1').onPointerEnter!(mouse)
    await vi.dynamicImportSettled()
    expect(chunk.loads).toBe(1)
  })

  it('hovers while it loads make one load; the readers hear once, when it lands', async () => {
    const { load, chip, option } = await cold()
    let release!: () => void
    chunk.held = new Promise((resolve) => (release = resolve))
    const told = vi.fn(() => expect(load.ghostDrawing.ready()).not.toBeNull())
    const unsubscribe = load.subscribeGhostDrawing(told) // as useGhostDrawing takes it
    chip('c1').onPointerEnter!(mouse)
    chip('c1').onPointerLeave!()
    chip('c2').onPointerEnter!(mouse)
    const loading = load.ghostDrawing.load()
    await vi.waitFor(() => expect(chunk.loads).toBe(1)) // the chunk is asked for, and held
    expect(load.ghostDrawing.ready()).toBeNull()
    expect(told).not.toHaveBeenCalled()
    expect(option.getShownPreview()?.key).toBe('m1:c2') // the picture waits, published
    release()
    await loading
    expect(told).toHaveBeenCalledOnce()
    expect(chunk.loads).toBe(1)
    unsubscribe()
  })

  it('a drawing that did not arrive says once that a reload brings it; the next hover loads it', async () => {
    const { load, chip, said } = await cold()
    chunk.failNext = true
    chip('c1').onPointerEnter!(mouse)
    chip('c2').onFocus!()
    expect(await load.ghostDrawing.load()).toBeNull() // the hover's own load, awaited
    expect(chunk.loads).toBe(1)
    expect(load.ghostDrawing.ready()).toBeNull()
    expect(said()).toEqual([load.GHOSTS_NOT_LOADED])
    expect(load.GHOSTS_NOT_LOADED).not.toMatch(NEGATION)
    expect(load.GHOSTS_NOT_LOADED).toMatch(/one reload away: reloading MEW brings it/)

    chip('c1').onPointerLeave!()
    chip('c1').onPointerEnter!(mouse)
    await load.ghostDrawing.load()
    expect(chunk.loads).toBe(2)
    expect(load.ghostDrawing.ready()).not.toBeNull()
    expect(said()).toEqual([load.GHOSTS_NOT_LOADED]) // said once
  })

  it('a touch acts on its first tap: it asks for nothing', async () => {
    const { load, chip } = await cold()
    chip('c1').onPointerEnter!({ pointerType: 'touch' })
    await vi.dynamicImportSettled()
    expect(chunk.loads).toBe(0)
    expect(load.ghostDrawing.ready()).toBeNull()
  })
})
