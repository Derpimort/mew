/* Task 117, through the store: two answers MEW used to drop.
   (2, web) A start reads the browser's answer to "keep MEW's copy": a "no"
   is the store's to show in Settings; the desktop keeps its own copies in
   Documents/MEW, so it shows none.
   (4, desktop) A release of the OS-wide capture key that the OS refused
   leaves the key with MEW, and the store says so apart from a rebind the
   OS refused (another app holds that key).
   Neutral fixtures. Rows red first; the guards hold on the head. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  fakeDb,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'
import type { Settings } from '../../domain/types'

/* the desktop shell: off unless `shell.tauri`. Its capture key answers
   'held' while `shell.keepsRelease` (the OS refused to release the key it
   holds, on a release or the first step of a rebind), and 'taken' for a
   rebind while `shell.refusesBind` (review m2: the shell names the step) */
const shell = vi.hoisted(() => ({ tauri: false, keepsRelease: false, refusesBind: false }))
/* the browser's answer to "keep MEW's copy" */
const keep = vi.hoisted(() => ({ answer: null as boolean | null }))

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => shell.tauri,
  setCaptureHotkey: async (accel: string | null) =>
    shell.keepsRelease
      ? ('held' as const)
      : accel !== null && shell.refusesBind
        ? ('taken' as const)
        : (true as const),
}))
vi.mock('../../adapters/persistAnswer', () => ({
  askToKeep: () => {},
  keptAnswer: async () => keep.answer,
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const AT = new Date(2026, 5, 9, 9, 0) // a Tuesday, 09:00
const st = () => useMew.getState()
/* what the store says of the two answers, read by name (the rows came
   first, before the store held them) */
const said = () => st() as unknown as { storageKept?: boolean | null; hotkeyHeld?: boolean }

const start = async () => {
  vi.setSystemTime(AT)
  await freshStore(useMew, { at: AT, pristine })
  await vi.dynamicImportSettled()
}

beforeEach(() => {
  vi.useFakeTimers()
  shell.tauri = false
  shell.keepsRelease = false
  shell.refusesBind = false
  keep.answer = null
})
/* the row's own loads land on the row's clock, and the timers they arm go
   with the row (backup-rate.test.ts, task 227) */
afterEach(async () => {
  await vi.dynamicImportSettled()
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('task 117 (2): a web start keeps the browser’s answer', () => {
  it('a browser that says no: the store holds the "no" for Settings', async () => {
    keep.answer = false
    await start()
    expect(said().storageKept).toBe(false)
  })

  it('(guard) a browser that says yes: the store holds no "no"', async () => {
    keep.answer = true
    await start()
    expect(said().storageKept).not.toBe(false)
  })

  it('(guard) on the desktop the store holds no "no": Documents/MEW keeps its copies', async () => {
    shell.tauri = true
    keep.answer = false
    await start()
    expect(said().storageKept).not.toBe(false)
  })
})

describe('task 117 (4): a release of the capture key the OS refused', () => {
  const KEY = 'CmdOrCtrl+Shift+C'

  it('keeps the key with MEW, and says so apart from a key another app holds', async () => {
    shell.tauri = true
    await start()
    expect(st().settings.globalCaptureHotkey, 'SPEC: the key is bound').toBe(KEY)
    shell.keepsRelease = true
    expect(await st().applyCaptureHotkey(null)).toBe(false)
    expect(st().settings.globalCaptureHotkey).toBe(KEY)
    expect(st().hotkeyCollision).toBe(false)
    expect(said().hotkeyHeld).toBe(true)
  })

  it('(guard) a rebind the OS refused is a key another app holds, as before', async () => {
    shell.tauri = true
    await start()
    shell.refusesBind = true
    expect(await st().applyCaptureHotkey('CmdOrCtrl+Shift+K')).toBe(false)
    expect(st().settings.globalCaptureHotkey).toBe(KEY)
    expect(st().hotkeyCollision).toBe(true)
    expect(said().hotkeyHeld).toBeFalsy()
  })

  /* review m2: a rebind first releases the key MEW holds; the OS refused
     that step, so the old key is still MEW's, and no other app holds the
     new one */
  it('a rebind whose release the OS refused keeps the old key with MEW, apart from a key another app holds', async () => {
    shell.tauri = true
    await start()
    shell.keepsRelease = true
    expect(await st().applyCaptureHotkey('CmdOrCtrl+Shift+K')).toBe(false)
    expect(st().settings.globalCaptureHotkey).toBe(KEY)
    expect(st().hotkeyCollision).toBe(false)
    expect(said().hotkeyHeld).toBe(true)
  })

  /* review m1: a restore re-hydrates, and a backup whose key is off asks the
     shell to release the key it holds; the OS refused, so the setting stays
     on that key: the switch is on, and a tap on it releases */
  it('a restore whose settings turn the key off, with the release refused, keeps the setting on the key MEW holds', async () => {
    shell.tauri = true
    await start()
    shell.keepsRelease = true
    fakeDb.settings = { ...(fakeDb.settings as Settings), globalCaptureHotkey: null }
    await st().hydrate()
    await vi.dynamicImportSettled()
    expect(said().hotkeyHeld, 'SPEC: the release was refused').toBe(true)
    expect(st().settings.globalCaptureHotkey).toBe(KEY)
    expect((fakeDb.settings as Settings).globalCaptureHotkey).toBe(KEY)
  })

  it('(guard) a release the OS took leaves no key, and no line', async () => {
    shell.tauri = true
    await start()
    expect(await st().applyCaptureHotkey(null)).toBe(true)
    expect(st().settings.globalCaptureHotkey).toBeNull()
    expect(st().hotkeyCollision).toBe(false)
    expect(said().hotkeyHeld).toBeFalsy()
  })
})
