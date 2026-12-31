/* The records offer follows the effective brain, not the raw switch. A web
   address outside connect-src keeps the on-device floor without an ask that
   could wait forever; an offered address keeps the existing once-only ask. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aiAdapterMock,
  brainMock,
  desktopMock,
  freshStore,
  notifyMock,
  storageMock,
} from './storeHarness'

const shell = vi.hoisted(() => ({ desktop: false }))
vi.mock('../../adapters/storage', () => storageMock())
vi.mock('../../adapters/desktop', () => ({
  ...desktopMock(),
  isTauri: () => shell.desktop,
}))
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())

import { useMew } from '../store'

const pristine = useMew.getState()
const ASK = /Shall your gbrain be where I keep my memory\?/
const asks = () => useMew.getState().chat.filter((m) => ASK.test(m.body))

async function boot(brainUrl: string) {
  await freshStore(useMew, {
    at: new Date(2026, 5, 9, 9, 40),
    settings: {
      sustenance: 'off',
      brainEnabled: false,
      brainUrl,
      brainRecords: undefined,
      brainRecordsAsked: false,
    },
    pristine,
  })
  useMew.getState().updateSettings({ brainEnabled: true })
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('location', { origin: 'https://mew.example' })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  shell.desktop = false
})

describe('the brain records ask follows the effective brain', () => {
  it('web, a policy-blocked address: Brain on posts no ask and marks none asked', async () => {
    await boot('http://localhost:3131')
    expect(asks()).toEqual([])
    expect(useMew.getState().settings.brainRecordsAsked).toBe(false)
    expect(useMew.getState().settings.brainRecords).toBeUndefined()
  })

  it('web, an address on the app origin: the once-only ask is posted', async () => {
    await boot('https://mew.example/brainstub')
    expect(asks()).toHaveLength(1)
    expect(useMew.getState().settings.brainRecordsAsked).toBe(true)
  })

  it('desktop, the default local address: the once-only ask is posted', async () => {
    shell.desktop = true
    await boot('http://localhost:3131')
    expect(asks()).toHaveLength(1)
    expect(useMew.getState().settings.brainRecordsAsked).toBe(true)
  })
})
