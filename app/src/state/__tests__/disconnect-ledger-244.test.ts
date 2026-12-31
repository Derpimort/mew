import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ReauthRequiredError, type SyncEntry } from '../../adapters/calendar/types'
import { DEFAULT_SETTINGS, type Settings } from '../../domain/types'
import type { MewState } from '../store'

const account = {
  failure: null as Error | null,
  deleteFailure: null as Error | null,
  authorized: [] as boolean[],
  deleted: [] as string[],
}

vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async (interactive: boolean) => {
      account.authorized.push(interactive)
      if (account.failure && !interactive) throw account.failure
      if (interactive) account.failure = null
    },
    listCalendars: async () => [],
    listEvents: async () => [],
    createEvent: async () => EVENT_ID,
    updateEvent: async () => {},
    deleteEvent: async (_calId: string, eventId: string) => {
      if (account.deleteFailure) throw account.deleteFailure
      account.deleted.push(eventId)
    },
  }),
}))

import { disconnectCalendar, leaveCalendarDisconnect, type CalendarDeps } from '../calendarActions'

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
let offered: { body: string; calId: string; signedOut?: boolean }[]
let forgot: string[]
let deps: CalendarDeps

beforeEach(() => {
  account.failure = null
  account.deleteFailure = null
  account.authorized = []
  account.deleted = []
  ledger = new Map([[EVENT_ID, ledgerRow()]])
  said = []
  offered = []
  forgot = []
  state = {
    settings: settings(),
    blocks: [],
    nowMs: new Date(2026, 5, 9, 9, 40).getTime(),
  } as unknown as MewState
  deps = {
    get: () => state,
    set: (patch: Partial<MewState>) => Object.assign(state, patch),
    say: (body: string) => said.push(body),
    persistSettings: (next: Settings) => Object.assign(state.settings, next),
    persistBlocks: () => {},
    dismissedSet: () => new Set(),
    storage: {
      loadSyncMap: async () => [...ledger.values()],
      deleteSyncForCalendar: async (calId: string) => {
        forgot.push(calId)
        for (const [key, row] of ledger) if (row.calId === calId) ledger.delete(key)
      },
    },
    seatHeld: async () => true,
  } as unknown as CalendarDeps
  ;(
    deps as {
      offer: (body: string, calId: string, signedOut?: boolean) => void
    }
  ).offer = (body, calId, signedOut) => {
    offered.push({ body, calId, signedOut })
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
    expect(offered).toEqual([
      {
        calId: CAL_ID,
        body: '1 event stays on the calendar because sign-in cannot be checked. The record is kept on this device — "try again" removes it.',
      },
    ])
  })

  it('a failed event delete keeps the record and offers the retry', async () => {
    account.deleteFailure = new TypeError('fetch failed')
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(ledger).toHaveLength(1)
    expect(offered).toHaveLength(1)
    expect(offered[0].body).toContain('1 event stays on the calendar')
    expect(offered[0].body).toContain('removal did not finish')
  })

  it('losing the writer seat keeps every row and offers the retry', async () => {
    deps.seatHeld = async () => false
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(ledger).toHaveLength(1)
    expect(offered).toHaveLength(1)
    expect(offered[0].body).toContain('MEW is open in another tab')
    expect(account.deleted).toEqual([])
  })

  it('an empty ledger skips sign-in and both messages', async () => {
    ledger.clear()
    account.failure = new ReauthRequiredError()
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(account.authorized).toEqual([])
    expect(said).toEqual([])
    expect(offered).toEqual([])
    expect(forgot).toEqual([CAL_ID])
  })

  it('a failed ledger read keeps the rows and names the record, not sign-in', async () => {
    deps.storage.loadSyncMap = async () => {
      throw new TypeError('offline')
    }
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(ledger).toHaveLength(1)
    expect(offered).toEqual([
      {
        calId: CAL_ID,
        body: 'Any events MEW sent there stay on the calendar because the calendar record could not be read. The record is kept on this device — "try again" removes it.',
      },
    ])
  })

  it('a true signed-out answer keeps the record and offers both choices', async () => {
    account.failure = new ReauthRequiredError()
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(ledger).toHaveLength(1)
    expect(account.deleted).toEqual([])
    expect(said).toEqual([])
    expect(offered).toEqual([
      {
        calId: CAL_ID,
        body: 'Signed out — 1 event stays on the calendar. The record is kept on this device — "sign in and remove" deletes it; "leave them" forgets the record.',
        signedOut: true,
      },
    ])
  })

  it('leave them with the seat moved keeps the record and names the other tab', async () => {
    account.failure = new ReauthRequiredError()
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(ledger).toHaveLength(1)
    deps.seatHeld = async () => false
    await leaveCalendarDisconnect(deps, CAL_ID)
    expect(ledger).toHaveLength(1)
    expect(forgot).toEqual([])
    expect(said).toEqual(['The record is kept on this device because MEW is open in another tab.'])
  })

  it('a seat lost during the forget keeps the record and names the other tab', async () => {
    account.failure = new ReauthRequiredError()
    disconnectCalendar(deps, CAL_ID)
    await settle()
    expect(ledger).toHaveLength(1)
    let held = true
    deps.seatHeld = async () => held
    deps.storage.deleteSyncForCalendar = async () => {
      held = false
    }
    await leaveCalendarDisconnect(deps, CAL_ID)
    expect(ledger).toHaveLength(1)
    expect(said).toEqual(['The record is kept on this device because MEW is open in another tab.'])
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
