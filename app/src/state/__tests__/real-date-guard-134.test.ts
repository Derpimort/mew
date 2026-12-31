/* Task 134: a store test never boots on the real date. realDateGuard.setup.ts
   (a setup file of every test file) notes a store boot (hydrate) made while
   the clock is the real one, and fails the test that made it; a fake clock
   (vi.useFakeTimers, which starts at the suite clock) or a set date
   (vi.setSystemTime) is a pinned one. These rows take the record themselves,
   so the boot they make on the real date fails nothing here. */

import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'
import { takeRealDateBoots } from './testClock'

vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => desktopMock())
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const settings = { sustenance: 'off' as const }

afterEach(() => {
  vi.useRealTimers()
  takeRealDateBoots()
})

describe('task 134: the guard names a store booted on the real date', () => {
  it('a boot on a fake clock is not noted', async () => {
    vi.useFakeTimers()
    await freshStore(useMew, { at: new Date(), settings, pristine })
    expect(takeRealDateBoots()).toEqual([])
  })

  it('a boot on real timers with a date set is not noted', async () => {
    const at = new Date(2026, 5, 10, 9, 40)
    vi.setSystemTime(at)
    await freshStore(useMew, { at, settings, pristine })
    expect(takeRealDateBoots()).toEqual([])
  })

  it('a boot on real timers, with no date set, is noted for its test', async () => {
    expect(vi.isFakeTimers(), 'SPEC: real timers').toBe(false)
    expect(vi.getMockedSystemTime(), 'SPEC: no date set').toBeNull()
    await freshStore(useMew, { at: new Date(), settings, pristine })
    expect(takeRealDateBoots(), 'the guard notes this boot, by its test').toEqual([
      expect.getState().currentTestName,
    ])
  })
})
