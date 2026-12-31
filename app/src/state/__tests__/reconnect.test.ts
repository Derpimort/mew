/* The needsReconnect pause (#25), through the REAL store: an expired desktop
   sign-in pauses sync honestly — one kind chat line per episode (ticks keep
   retrying but never re-post), Settings gets an actionable state, and the ONLY
   exit is the deliberate reconnect click (interactive auth + catch-up sync).
   Adapters are faked at their seams like notify-actions.test.ts: in-memory
   storage, a scriptable Google account; no network, no keys, no jsdom. */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatMessage, Settings } from '../../domain/types'
import { chatOrder } from '../../adapters/storage-port'
import { dayKey } from '../../domain/time'
import type { SyncEntry } from '../../adapters/calendar/types'
import { ReauthRequiredError } from '../../adapters/calendar/types'

/* ── fakes ────────────────────────────────────────────────────────── */

const fakeDb = {
  blocks: new Map<string, unknown>(),
  captures: new Map<string, unknown>(),
  chat: new Map<string, unknown>(),
  memory: new Map<string, unknown>(),
  settings: null as Settings | null,
  sync: new Map<string, SyncEntry>(),
  forgetError: null as Error | null,
  seatLost: false,
  loseSeatOnForget: false,
  chatAsc(): ChatMessage[] {
    return ([...this.chat.values()] as ChatMessage[]).sort(chatOrder)
  },
  reset() {
    this.blocks.clear()
    this.captures.clear()
    this.chat.clear()
    this.memory.clear()
    this.sync.clear()
    this.settings = null
    this.forgetError = null
    this.seatLost = false
    this.loseSeatOnForget = false
  },
}

vi.mock('../../adapters/storage', () => ({
  createDexieStorage: () => ({
    load: async () => ({
      blocks: [...fakeDb.blocks.values()],
      captures: [...fakeDb.captures.values()],
      chat: fakeDb.chatAsc(),
      memory: [...fakeDb.memory.values()],
      settings: fakeDb.settings,
    }),
    putBlocks: async (bs: { id: string }[]) => bs.forEach((b) => fakeDb.blocks.set(b.id, b)),
    deleteBlocks: async (ids: string[]) => ids.forEach((i) => fakeDb.blocks.delete(i)),
    putCaptures: async (cs: { id: string }[]) => cs.forEach((c) => fakeDb.captures.set(c.id, c)),
    deleteCaptures: async (ids: string[]) => ids.forEach((i) => fakeDb.captures.delete(i)),
    putChat: async (ms: { id: string }[]) => ms.forEach((m) => fakeDb.chat.set(m.id, m)),
    countChat: async () => fakeDb.chat.size,
    loadChatBefore: async () => [],
    loadChatOlderThan: async () => [],
    deleteChat: async (ids: string[]) => ids.forEach((i) => fakeDb.chat.delete(i)),
    putMemory: async (es: { id: string }[]) => es.forEach((e) => fakeDb.memory.set(e.id, e)),
    deleteMemory: async (ids: string[]) => ids.forEach((i) => fakeDb.memory.delete(i)),
    putSettings: async (s: Settings) => {
      fakeDb.settings = s
    },
    loadSyncMap: async () => [...fakeDb.sync.values()],
    saveSyncMap: async (put: SyncEntry[], removeIds: string[]) => {
      put.forEach((e) => fakeDb.sync.set(e.id, e))
      removeIds.forEach((id) => fakeDb.sync.delete(id))
    },
    holds: async () => !fakeDb.seatLost,
    deleteSyncForCalendar: async (calId: string) => {
      if (fakeDb.forgetError) throw fakeDb.forgetError
      if (fakeDb.loseSeatOnForget) {
        fakeDb.seatLost = true
        return
      }
      for (const [id, row] of fakeDb.sync) if (row.calId === calId) fakeDb.sync.delete(id)
    },
    exportJson: async () => '{}',
    importJson: async () => {},
    getAuditLog: async () => [],
    wipe: async () => fakeDb.reset(),
  }),
}))

vi.mock('../../adapters/desktop', () => ({
  isTauri: () => false,
  readBackup: async () => null,
  latestBackupDate: async () => null,
  writeBackup: async () => {},
  registerCloseFlush: () => {},
  backupPath: () => '',
  openBackupFolder: async () => {},
  onUpdateReady: () => {},
  applyUpdate: async () => {},
  brainEndpoint: async () => null,
  brainStatus: async () => null,
  onBrainEndpoint: () => {},
  onBrainStatus: () => {},
  onShellTick: () => {},
  onTrayAction: () => {},
  updateTray: async () => {},
}))

vi.mock('../../adapters/notify', () => {
  const notifier = { mirror: () => {} }
  return { createNotifier: () => notifier, createBrowserNotifier: () => notifier }
})

vi.mock('../../adapters/brain/gbrainHttp', () => ({
  createGbrainHttp: () => ({
    ingest: async () => {},
    recall: async () => [],
    health: async () => false,
    listPrefs: async () => [],
    links: async () => [],
  }),
}))

/* the scriptable account — `expired` mirrors the desktop shell with a dead
   in-memory token: silent authorize pauses, interactive succeeds */
const account = {
  expired: false,
  authError: null as Error | null,
  deleteError: null as Error | null,
  deleted: [] as string[],
  authCalls: [] as boolean[],
  reset() {
    this.expired = false
    this.authError = null
    this.deleteError = null
    this.deleted = []
    this.authCalls = []
  },
}
vi.mock('../../adapters/calendar/google', () => ({
  googleAccount: () => ({
    authorize: async (interactive: boolean) => {
      account.authCalls.push(interactive)
      if (interactive && account.authError) throw account.authError
      if (account.expired && !interactive) throw new ReauthRequiredError()
      if (interactive) account.expired = false
    },
    listCalendars: async () => [],
    listEvents: async () => [],
    createEvent: async () => 'g-1',
    updateEvent: async () => {},
    deleteEvent: async (_calId: string, eventId: string) => {
      if (account.deleteError) throw account.deleteError
      account.deleted.push(eventId)
    },
  }),
}))

import { useMew } from '../store'

/* ── harness ──────────────────────────────────────────────────────── */

const pristine = useMew.getState()
const CAL = 'work@acme'

async function boot() {
  fakeDb.reset()
  account.reset()
  /* one stored block keeps hydrate on the loaded path — an empty db would
     take the fresh-seed branch and replace these settings with seed defaults */
  fakeDb.blocks.set('anchor', {
    id: 'anchor',
    title: 'Deep work',
    tag: 'work',
    dayKey: '2026-06-09',
    startMin: 540,
    endMin: 600,
    protected: false,
    status: 'open',
    calendarRefs: [],
    estimateSource: 'user',
  })
  fakeDb.settings = {
    ...pristine.settings,
    googleClientId: 'cid-123',
    calendars: [
      {
        id: CAL,
        name: 'Google · Work',
        who: 'me',
        provider: 'google',
        kind: 'live',
        defaultTag: 'work',
      },
    ],
    matrix: { [CAL]: { work: 'details', private: 'hidden', health: 'hidden' } },
  }
  useMew.setState({ ...pristine }, true)
  await useMew.getState().hydrate()
  /* hydrate can auto-sync; settle to a clean, healthy baseline */
  useMew.setState({ chat: [], needsReconnect: false, syncError: null, lastSyncAt: 0 })
  account.authCalls = []
}

const st = () => useMew.getState()
const pauseLines = () => st().chat.filter((m) => /calendar sync is paused/i.test(m.body))
const settle = () => new Promise((r) => setTimeout(r, 0))
const seedSent = (id: string, eventId: string) =>
  fakeDb.sync.set(`block:${id}`, {
    id: `block:${id}`,
    blockId: id,
    calId: CAL,
    eventId,
    hash: `Deep work|${dayKey(new Date(st().nowMs))}|540|600`,
  })
const standInDisconnectOffer = (): ChatMessage => ({
  id: 'stand-in-disconnect-offer',
  role: 'nudge',
  body: 'stand-in signed-out cleanup',
  ts: st().nowMs,
  nudgeType: 'storage',
  nudgeLabel: 'calendar cleanup',
  actions: [
    { id: 'retry-disconnect', label: 'sign in and remove', kind: 'primary' },
    { id: 'leave-disconnect', label: 'leave them', kind: 'secondary' },
  ],
  payload: { calId: CAL },
})

describe('the reconnect pause (#25)', () => {
  beforeEach(boot)

  it('an expired sign-in pauses once: flag up, ONE chat line across repeated ticks', async () => {
    account.expired = true
    await st().syncNow()
    expect(st().needsReconnect).toBe(true)
    expect(st().syncError).toBeNull() // paused is its own honest state, not a hiccup
    expect(pauseLines()).toHaveLength(1)

    await st().syncNow() // the 5-min tick retrying must not re-post
    expect(pauseLines()).toHaveLength(1)
    expect(account.authCalls.every((i) => i === false)).toBe(true) // nothing interactive happened
  })

  it('reconnect is the deliberate exit: interactive auth, flag cleared, catch-up sync', async () => {
    account.expired = true
    await st().syncNow()
    expect(st().needsReconnect).toBe(true)

    account.authCalls = []
    await st().reconnectGoogle()
    await settle() // the kicked catch-up sync is fire-and-forget

    expect(account.authCalls[0]).toBe(true) // the click IS the consent
    expect(st().needsReconnect).toBe(false)
    expect(st().lastSyncAt).toBeGreaterThan(0) // the week caught up
    expect(pauseLines()).toHaveLength(1) // no new episode line
  })

  it('disconnecting the last live google calendar ends the pause with it', async () => {
    account.expired = true
    await st().syncNow()
    expect(st().needsReconnect).toBe(true)

    st().disconnectCalendar(CAL)
    expect(st().needsReconnect).toBe(false)
  })

  it('a signed-out disconnect keeps both sent rows and offers both choices', async () => {
    seedSent('first', 'stand-in-one')
    seedSent('second', 'stand-in-two')
    account.expired = true
    await st().disconnectCalendar(CAL)
    await settle()
    expect(fakeDb.sync).toHaveLength(2)
    expect(account.deleted).toEqual([])
    const offer = st().chat.findLast((m) => m.nudgeType === 'storage')
    expect(offer?.body).toBe(
      'Signed out — 2 events stay on the calendar. The record is kept on this device — "sign in and remove" deletes them; "leave them" forgets the record.'
    )
    expect(offer?.actions).toEqual([
      { id: 'retry-disconnect', label: 'sign in and remove', kind: 'primary' },
      { id: 'leave-disconnect', label: 'leave them', kind: 'secondary' },
    ])
  })

  it('sign in and remove deletes the kept events and clears the record', async () => {
    seedSent('first', 'stand-in-one')
    seedSent('second', 'stand-in-two')
    useMew.setState((s) => ({ chat: [...s.chat, standInDisconnectOffer()] }))
    account.expired = true
    await st().disconnectCalendar(CAL)
    const offer = st().chat.findLast((m) => m.nudgeType === 'storage')
    await st().nudgeAction(offer?.id ?? 'stand-in-disconnect-offer', 'retry-disconnect')
    await settle()
    expect(account.authCalls.at(-1)).toBe(true)
    expect(account.deleted).toEqual(['stand-in-one', 'stand-in-two'])
    expect(fakeDb.sync).toHaveLength(0)
  })

  it('leave them forgets the record and says the events stay', async () => {
    seedSent('first', 'stand-in-one')
    useMew.setState((s) => ({
      chat: [...s.chat, standInDisconnectOffer()],
      settings: { ...s.settings, calendars: s.settings.calendars.filter((c) => c.id !== CAL) },
    }))
    await st().nudgeAction('stand-in-disconnect-offer', 'leave-disconnect')
    await settle()
    expect(fakeDb.sync).toHaveLength(0)
    expect(account.deleted).toEqual([])
    expect(st().chat.map((m) => m.body)).toContain(
      'The events MEW sent stay on the calendar, as you chose. Their record on this device is forgotten.'
    )
  })

  it('a failed sign-in-and-remove keeps leave them available', async () => {
    seedSent('first', 'stand-in-one')
    account.expired = true
    await st().disconnectCalendar(CAL)
    await settle()
    const first = st().chat.findLast((m) => m.nudgeType === 'storage')!
    account.authError = new Error('sign-in cancelled')
    await st().nudgeAction(first.id, 'retry-disconnect')
    await settle()
    expect(fakeDb.sync).toHaveLength(1)
    const next = st().chat.findLast((m) => m.nudgeType === 'storage' && !m.resolved)
    expect(next?.actions?.map((a) => a.id)).toEqual(['retry-disconnect', 'leave-disconnect'])
    await st().nudgeAction(next!.id, 'leave-disconnect')
    await settle()
    expect(fakeDb.sync).toHaveLength(0)
  })

  it('a failed leave keeps the record and says why without rejecting', async () => {
    seedSent('first', 'stand-in-one')
    useMew.setState((s) => ({
      chat: [...s.chat, standInDisconnectOffer()],
      settings: { ...s.settings, calendars: s.settings.calendars.filter((c) => c.id !== CAL) },
    }))
    fakeDb.seatLost = true
    await expect(
      st().nudgeAction('stand-in-disconnect-offer', 'leave-disconnect')
    ).resolves.toBeUndefined()
    expect(fakeDb.sync).toHaveLength(1)
    expect(st().chat.map((m) => m.body)).toContain(
      'The record is kept on this device because MEW is open in another tab.'
    )
  })

  it('a seat lost during the forget keeps the record and names the other tab', async () => {
    seedSent('first', 'stand-in-one')
    useMew.setState((s) => ({
      chat: [...s.chat, standInDisconnectOffer()],
      settings: { ...s.settings, calendars: s.settings.calendars.filter((c) => c.id !== CAL) },
    }))
    fakeDb.loseSeatOnForget = true
    await expect(
      st().nudgeAction('stand-in-disconnect-offer', 'leave-disconnect')
    ).resolves.toBeUndefined()
    expect(fakeDb.sync).toHaveLength(1)
    expect(st().chat.map((m) => m.body)).toContain(
      'The record is kept on this device because MEW is open in another tab.'
    )
  })

  it('a plain storage failure keeps the record and says so without rejecting', async () => {
    seedSent('first', 'stand-in-one')
    useMew.setState((s) => ({
      chat: [...s.chat, standInDisconnectOffer()],
      settings: { ...s.settings, calendars: s.settings.calendars.filter((c) => c.id !== CAL) },
    }))
    fakeDb.forgetError = new TypeError('record write failed')
    await expect(
      st().nudgeAction('stand-in-disconnect-offer', 'leave-disconnect')
    ).resolves.toBeUndefined()
    expect(fakeDb.sync).toHaveLength(1)
    expect(st().chat.map((m) => m.body)).toContain(
      'The record is kept on this device because it could not be forgotten.'
    )
  })

  it('leave them on a calendar connected again keeps the live record', async () => {
    seedSent('first', 'stand-in-one')
    useMew.setState((s) => ({ chat: [...s.chat, standInDisconnectOffer()] }))
    await st().nudgeAction('stand-in-disconnect-offer', 'leave-disconnect')
    await settle()
    expect(fakeDb.sync).toHaveLength(1)
    expect(st().chat.map((m) => m.body)).toContain(
      'This calendar is connected again, so its sync holds the record. Nothing is forgotten.'
    )
  })

  it('a failed delete offers a retry that removes the kept event on the tap', async () => {
    fakeDb.sync.set('block:work@acme', {
      id: 'block:work@acme',
      blockId: 'block',
      calId: CAL,
      eventId: 'stand-in-event',
      hash: `Deep work|${dayKey(new Date(st().nowMs))}|540|600`,
    })
    account.deleteError = new TypeError('fetch failed')
    await st().disconnectCalendar(CAL)
    await settle()
    expect(fakeDb.sync).toHaveLength(1)
    const offer = st().chat.findLast((m) => m.nudgeType === 'storage')!
    expect(offer.body).toContain('1 event stays on the calendar')
    expect(offer.actions).toEqual([{ id: 'retry-disconnect', label: 'try again', kind: 'primary' }])

    account.deleteError = null
    account.expired = true
    await st().nudgeAction(offer.id, 'retry-disconnect')
    await settle()
    expect(account.authCalls.at(-1)).toBe(true)
    expect(account.deleted).toEqual(['stand-in-event'])
    expect(fakeDb.sync).toHaveLength(0)
  })

  it('an interactive retry that meets ReauthRequiredError keeps the record and offers again', async () => {
    fakeDb.sync.set('block:work@acme', {
      id: 'block:work@acme',
      blockId: 'block',
      calId: CAL,
      eventId: 'stand-in-event',
      hash: `Deep work|${dayKey(new Date(st().nowMs))}|540|600`,
    })
    account.deleteError = new TypeError('fetch failed')
    await st().disconnectCalendar(CAL)
    await settle()
    expect(fakeDb.sync).toHaveLength(1)

    account.deleteError = new ReauthRequiredError()
    await st().nudgeAction(
      st().chat.findLast((m) => m.nudgeType === 'storage')!.id,
      'retry-disconnect'
    )
    await settle()
    expect(fakeDb.sync).toHaveLength(1)
    const offers = st().chat.filter(
      (m) =>
        m.nudgeType === 'storage' &&
        !m.resolved &&
        m.actions?.some((a) => a.id === 'retry-disconnect')
    )
    expect(offers).toHaveLength(1)
    expect(st().chat.some((m) => /^Signed out/.test(m.body))).toBe(false)
  })

  it('an old retry chip does not disconnect a calendar connected again', async () => {
    fakeDb.sync.set('block:work@acme', {
      id: 'block:work@acme',
      blockId: 'block',
      calId: CAL,
      eventId: 'stand-in-event',
      hash: `Deep work|${dayKey(new Date(st().nowMs))}|540|600`,
    })
    account.deleteError = new TypeError('fetch failed')
    await st().disconnectCalendar(CAL)
    await settle()
    const offer = st().chat.findLast((m) => m.nudgeType === 'storage')!
    useMew.setState((s) => ({
      settings: {
        ...s.settings,
        calendars: [
          {
            id: CAL,
            name: 'Google · Work',
            who: 'me',
            provider: 'google',
            kind: 'live',
            defaultTag: 'work',
          },
        ],
      },
    }))
    account.deleteError = null
    await st().nudgeAction(offer.id, 'retry-disconnect')
    await settle()
    expect(st().settings.calendars.map((c) => c.id)).toEqual([CAL])
    expect(fakeDb.sync).toHaveLength(1)
    expect(account.deleted).toEqual([])
  })
})
