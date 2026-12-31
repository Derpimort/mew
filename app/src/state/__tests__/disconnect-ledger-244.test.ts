import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReauthRequiredError, type SyncEntry } from '../../adapters/calendar/types'
import { DEFAULT_SETTINGS, type Settings } from '../../domain/types'
import type { MewState } from '../store'

const account = {
  failure: null as Error | null,
  deleted: [] as string[],
}

vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async () => {
      if (account.failure) throw account.failure
    },
    listCalendars: async () => [],
    listEvents: async () => [],
    createEvent: async () => EVENT_ID,
    updateEvent: async () => {},
    deleteEvent: async (_calId: string, eventId: string) => {
      account.deleted.push(eventId)
    },
  }),
}))

import { disconnectCalendar, type CalendarDeps } from '../calendarActions'

const CAL_ID = 'stand-in-calendar'
const EVENT_ID = 'stand-in-event'
const settings = (): Settings => ({
  ...DEFAULT_SETTINGS,
  googleClientId: 'stand-in-client',
  calendars: [
    {
      id: CAL_ID,
      name: 'Stand-in',
      who: 'me',
      provider: 'google',
      kind: 'live',
      readOnly: false,
    },
  ],
  matrix: {},
})
const ledgerRow = (): SyncEntry => ({
  id: `block:${CAL_ID}`,
  blockId: 'block',
  calId: CAL_ID,
  eventId: EVENT_ID,
  hash: 'pottery|2026-06-09|900|930',
})

let state: MewState
let ledger: Map<string, SyncEntry>
let said: string[]
let deps: CalendarDeps

beforeEach(() => {
  account.failure = null
  account.deleted = []
  ledger = new Map([[EVENT_ID, ledgerRow()]])
  said = []
  state = {
    settings: settings(),
    blocks: [],
    nowMs: new Date(2026, 5, 9, 9, 40).getTime(),
  } as unknown as MewState
  deps = {
    get: () => state,
    set: (patch) => Object.assign(state, patch),
    say: (body) => said.push(body),
    persistSettings: (next) => Object.assign(state.settings, next),
    persistBlocks: () => {},
    dismissedSet: () => new Set(),
    storage: {
      loadSyncMap: async () => [...ledger.values()],
      deleteSyncForCalendar: async (calId) => {
        for (const [key, row] of ledger) if (row.calId === calId) ledger.delete(key)
      },
    },
    seatHeld: async () => true,
  }
})

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('disconnect ledger safety (task 244)', () => {
  it('a network failure keeps the ledger and offers a way to try again', async () => {
    account.failure = new TypeError('fetch failed')
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect([...ledger.values()].map((row) => row.eventId)).toEqual([EVENT_ID])
    expect(account.deleted).toEqual([])
    expect(said).toEqual([
      "MEW's events stay on the calendar while sign-in cannot be checked. The record is kept on this device — connect it again and choose disconnect to try again.",
    ])
  })

  it("a true signed-out answer keeps today's cleanup and names the events left behind", async () => {
    account.failure = new ReauthRequiredError()
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(ledger).toHaveLength(0)
    expect(account.deleted).toEqual([])
    expect(said).toEqual(["Signed out — MEW's events stay on the calendar."])
  })

  it('a later successful disconnect removes the event and clears the kept ledger', async () => {
    account.failure = new TypeError('fetch failed')
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(ledger).toHaveLength(1)

    state.settings = settings()
    account.failure = null
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(account.deleted).toEqual([EVENT_ID])
    expect(ledger).toHaveLength(0)
  })
})
