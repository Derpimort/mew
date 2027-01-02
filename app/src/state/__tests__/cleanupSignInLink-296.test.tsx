/* Task 296, review M1: the calendar cleanup card is a third door to Google's
   browser sign-in. On the desktop with no live token, "sign in and remove"
   (and "try again") opens the system browser through the loopback, so the
   card offers "copy the sign-in link" while its own tap waits. Through the
   REAL store, the real Google account and the real loopback, against a
   stand-in shell, a stand-in clipboard and made-up answers: no account, key
   or token is read, typed or stored. The chip's own rows are in
   ui/components/__tests__/SignInLinkChip.test.tsx. */

import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SyncEntry } from '../../adapters/calendar/types'
import type { ChatMessage } from '../../domain/types'
import { brainMock, desktopMock, freshStore, notifyMock, storageMock } from './storeHarness'

/* the sync ledger the cleanup reads and forgets, beside the shared fake db */
const ledger = vi.hoisted(() => new Map<string, SyncEntry>())
/* whether the Google account sees a desktop (the store boots as a browser) */
const desk = vi.hoisted(() => ({ on: false }))

vi.mock('../../adapters/storage', () => {
  const base = storageMock()
  return {
    createDexieStorage: () => ({
      ...base.createDexieStorage(),
      loadSyncMap: async () => [...ledger.values()],
      deleteSyncForCalendar: async (calId: string) => {
        for (const [id, row] of ledger) if (row.calId === calId) ledger.delete(id)
      },
    }),
  }
})
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../adapters/desktop')>()
  return {
    ...desktopMock(),
    isTauri: () => desk.on,
    /* the real loopback, at the window.__TAURI__ seam */
    OAUTH_PORTS: real.OAUTH_PORTS,
    oauthLoopback: real.oauthLoopback,
    desktopShellReady: real.desktopShellReady,
  }
})

import { OAUTH_PORTS, desktopShellReady } from '../../adapters/desktop'
import {
  CHATGPT_SIGN_IN,
  GOOGLE_SIGN_IN,
  copySignInLink,
  holdSignInDoor,
  publishSignInLink,
  signInLinkFor,
  signInLinks,
} from '../../adapters/signInLink'
import { fmtTime, minOfDay } from '../../domain/time'
import { LogLine } from '../../ui/components/SessionLog'
import { useMew } from '../store'

type Emit = (e: { payload: unknown }) => void

/** The shell at the window.__TAURI__ seam, as desktop.test.ts fakes it. */
function fakeShell() {
  const openedUrls: string[] = []
  const invokes: string[] = []
  const listeners = new Map<string, Emit>()
  const t = {
    opener: {
      openUrl: async (url: string) => {
        openedUrls.push(url)
      },
    },
    core: {
      invoke: async (cmd: string) => {
        invokes.push(cmd)
        return cmd === 'plugin:oauth|start' ? OAUTH_PORTS[0] : undefined
      },
    },
    event: {
      listen: async (name: string, cb: Emit) => {
        listeners.set(name, cb)
        return () => listeners.delete(name)
      },
    },
  }
  vi.stubGlobal('window', {
    __TAURI_INTERNALS__: {},
    __TAURI__: t,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  return {
    openedUrls,
    invokes,
    /** a hit on the loopback, as the plugin reports it */
    answer: (url: string) => listeners.get('oauth://url')!({ payload: url }),
  }
}

/** The clipboard the chip writes to. */
function fakeClipboard() {
  const lines: string[] = []
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        lines.push(text)
      },
    },
  })
  return lines
}

/** The Google Calendar calls, with the bearer each one carries. */
function googleCalls() {
  const calls: { method: string; url: string; bearer: string }[] = []
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({
      method: init?.method ?? 'GET',
      url,
      bearer: new Headers(init?.headers).get('Authorization') ?? '',
    })
    return new Response(null, { status: 204 })
  })
  return calls
}

const CAL = 'work@acme'
const CLIENT = 'client-296-cleanup-card'

const pristine = useMew.getState()
const st = () => useMew.getState()

/** A kept ledger row: an event MEW sent to the calendar, still there. */
const sent = (id: string, eventId: string) =>
  ledger.set(`block:${id}`, {
    id: `block:${id}`,
    blockId: id,
    calId: CAL,
    eventId,
    hash: 'Deep work|2027-01-01|540|600',
  })

/** The two cleanup cards: signed out ("sign in and remove"), and a removal
    that did not finish ("try again"). */
const cleanupCard = (id: string, signedOut = true): ChatMessage => ({
  id,
  role: 'nudge',
  body: signedOut
    ? 'Signed out — 2 events stay on the calendar. The record is kept on this device — "sign in and remove" deletes them; "leave them" forgets the record.'
    : '2 events stay on the calendar because removal did not finish. The record is kept on this device — "try again" removes it.',
  ts: new Date(2027, 0, 1, 12, 40).getTime(),
  nudgeType: 'storage',
  nudgeLabel: 'calendar cleanup',
  actions: signedOut
    ? [
        { id: 'retry-disconnect', label: 'sign in and remove', kind: 'primary' },
        { id: 'leave-disconnect', label: 'leave them', kind: 'secondary' },
      ]
    : [{ id: 'retry-disconnect', label: 'try again', kind: 'primary' }],
  payload: { calId: CAL },
})

/** Another storage card, which starts no sign-in. */
const otherCard = (id: string): ChatMessage => ({
  id,
  role: 'nudge',
  body: 'The copy on this device is older than the one in Documents.',
  ts: new Date(2027, 0, 1, 12, 41).getTime(),
  nudgeType: 'storage',
  actions: [{ id: 'reload', label: 'reload', kind: 'primary' }],
})

const CHIP = '<button type="button" class="vis-chip det link-chip">copy the sign-in link</button>'
const card = (m: ChatMessage) => renderToStaticMarkup(<LogLine msg={m} />)
const chipOn = (m: ChatMessage) => card(m).includes(CHIP)

/* the shell's calls are in, as hydrate has them at a desktop boot */
beforeAll(async () => {
  fakeShell()
  expect(await desktopShellReady()).toBe(true)
  vi.unstubAllGlobals()
})

beforeEach(async () => {
  ledger.clear()
  desk.on = false
  /* the store boots on this suite's date; timers stay real, for the
     loopback's own waits and vi.waitFor */
  vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
  vi.setSystemTime(new Date(2027, 0, 1, 12, 40))
  await freshStore(useMew, {
    at: new Date(2027, 0, 1, 12, 40),
    /* one stored block keeps hydrate on the loaded path */
    blocks: [
      {
        id: 'anchor',
        title: 'Deep work',
        tag: 'work',
        dayKey: '2027-01-01',
        startMin: 540,
        endMin: 600,
        protected: false,
        status: 'open',
        calendarRefs: [],
        estimateSource: 'user',
      },
    ],
    /* the calendar is already disconnected: its record is what the card keeps */
    settings: { googleClientId: CLIENT, calendars: [], matrix: {} },
    pristine,
  })
  useMew.setState({ chat: [] })
})

const held: Array<() => void> = []
afterEach(() => {
  while (held.length) held.pop()!()
  desk.on = false
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the calendar cleanup card: a Google sign-in from chat (task 296, review M1)', () => {
  it('"sign in and remove" offers its link on the card; an answer made from the copied link alone finishes the removal', async () => {
    sent('first', 'stand-in-one')
    sent('second', 'stand-in-two')
    const offer = cleanupCard('cleanup-card')
    useMew.setState({ chat: [offer] })
    const shell = fakeShell()
    const clip = fakeClipboard()
    const calls = googleCalls()
    desk.on = true

    /* the tap: no live token, so the system browser opens through the loopback */
    await st().nudgeAction(offer.id, 'retry-disconnect')
    await vi.waitFor(() => expect(shell.openedUrls).toHaveLength(1))
    const tapped = st().chat.find((m) => m.id === offer.id)!
    const link = signInLinkFor(GOOGLE_SIGN_IN)
    expect(link, 'a waiting Google sign-in offers its link').not.toBeNull()

    /* the card offers the chip, after its answered line, with the time its
       loopback stops listening */
    const html = card(tapped)
    expect(html, 'the card offers "copy the sign-in link"').toContain(CHIP)
    expect(html.indexOf(CHIP)).toBeGreaterThan(html.indexOf('class="ok"'))
    expect(html).toContain(
      `Works in any browser on this computer until ${fmtTime(minOfDay(new Date(link!.until)))}.`
    )

    /* the copied link is the link opened */
    expect(await copySignInLink(link!.url)).toBe(true)
    expect(clip).toEqual([shell.openedUrls[0]])

    /* a second browser has the pasted line and nothing else MEW holds */
    const pasted = new URL(clip[0])
    shell.answer(
      `${pasted.searchParams.get('redirect_uri')}/?access_token=tok-card&token_type=Bearer&expires_in=3599&state=${pasted.searchParams.get('state')}`
    )
    await vi.waitFor(() => expect(ledger.size).toBe(0))
    const events = `/calendars/${encodeURIComponent(CAL)}/events/`
    expect(
      calls.map((c) => [c.method, c.url.slice(c.url.indexOf('/calendars/')), c.bearer])
    ).toEqual([
      ['DELETE', `${events}stand-in-one`, 'Bearer tok-card'],
      ['DELETE', `${events}stand-in-two`, 'Bearer tok-card'],
    ])
    /* through the same loopback, which then closed; the chip let go */
    expect(shell.invokes).toEqual([
      'plugin:oauth|start',
      'focus_main_window',
      'plugin:oauth|cancel',
    ])
    expect(signInLinks()).toEqual([])
    expect(chipOn(st().chat.find((m) => m.id === offer.id)!)).toBe(false)
  })

  it('no card shows the chip for a sign-in no card started', () => {
    /* a Settings tap's Google sign-in waits */
    held.push(publishSignInLink('https://accounts.google.com/o/oauth2/v2/auth?state=settings', 1))
    expect(chipOn(cleanupCard('signed-out'))).toBe(false)
    expect(chipOn(cleanupCard('not-finished', false))).toBe(false)
    expect(chipOn(otherCard('other'))).toBe(false)
  })

  it('the card whose tap waits shows the chip, "try again" too; another card, or a ChatGPT link, shows none', () => {
    const signedOut = cleanupCard('signed-out')
    const notFinished = cleanupCard('not-finished', false)
    const other = otherCard('other')
    held.push(publishSignInLink('https://auth.openai.com/api/accounts/authorize?state=c', 1))
    held.push(holdSignInDoor(signedOut.id))
    expect(chipOn(signedOut), 'a ChatGPT link is no Google sign-in').toBe(false)

    held.push(publishSignInLink('https://accounts.google.com/o/oauth2/v2/auth?state=g', 2))
    expect(chipOn(signedOut), 'the card whose tap waits').toBe(true)
    expect(chipOn(notFinished)).toBe(false)
    held.push(holdSignInDoor(notFinished.id))
    expect(chipOn(notFinished), '"try again" is the same door').toBe(true)
    held.push(holdSignInDoor(other.id))
    expect(chipOn(other), 'a card that starts no sign-in').toBe(false)
    expect(signInLinkFor(CHATGPT_SIGN_IN)).not.toBeNull()
  })

  /* review round 2, m1: two doors reach one Google account. Last in this file: a second
     sign-in left waiting would be a Google link on offer for the rows after it. */
  it("Settings' connect while the card's sign-in waits shares it: one link, and one answer opens the picker and finishes the removal", async () => {
    sent('first', 'stand-in-one')
    sent('second', 'stand-in-two')
    const offer = cleanupCard('cleanup-card')
    useMew.setState({ chat: [offer] })
    /* its own client id, so its own account: the first row's answer left a live token on
       the suite's account, and a tap with a live token opens no browser */
    useMew.setState((s) => ({
      settings: { ...s.settings, googleClientId: 'client-296-two-doors' },
    }))
    const shell = fakeShell()
    const clip = fakeClipboard()
    /* the Calendar API: the account's calendars for the picker, then the deletes */
    const calls: { method: string; path: string; bearer: string }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname
      calls.push({
        method: init?.method ?? 'GET',
        path,
        bearer: new Headers(init?.headers).get('Authorization') ?? '',
      })
      return path.endsWith('/users/me/calendarList')
        ? new Response(
            JSON.stringify({ items: [{ id: CAL, summary: 'Work', accessRole: 'owner' }] }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            }
          )
        : new Response(null, { status: 204 })
    })
    desk.on = true

    /* the card's tap opens the browser; Settings' "+ connect a calendar" comes while it waits */
    await st().nudgeAction(offer.id, 'retry-disconnect')
    await vi.waitFor(() => expect(shell.openedUrls).toHaveLength(1))
    const connecting = st().connectGoogle()
    expect(st().connecting).toBe(true)
    /* time enough for a sign-in of its own to open, at the real clock */
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 10))
    expect(shell.openedUrls, 'one browser sign-in for both doors').toHaveLength(1)
    expect(
      signInLinks().map((l) => l.host),
      'one Google link on offer'
    ).toEqual([GOOGLE_SIGN_IN])
    expect(chipOn(st().chat.find((m) => m.id === offer.id)!), 'the card offers it').toBe(true)

    /* the copied link is the link opened; one answer from the pasted line alone settles both */
    expect(await copySignInLink(signInLinkFor(GOOGLE_SIGN_IN)!.url)).toBe(true)
    expect(clip).toEqual([shell.openedUrls[0]])
    const pasted = new URL(clip[0])
    shell.answer(
      `${pasted.searchParams.get('redirect_uri')}/?access_token=tok-both&token_type=Bearer&expires_in=3599&state=${pasted.searchParams.get('state')}`
    )
    await connecting
    await vi.waitFor(() => expect(ledger.size).toBe(0))
    expect(
      st().googlePicker?.map((c) => c.id),
      'the picker opens'
    ).toEqual([CAL])
    expect(st().syncError).toBeNull()
    expect(st().connecting).toBe(false)
    const events = `/calendar/v3/calendars/${encodeURIComponent(CAL)}/events/`
    expect(calls.map((c) => [c.method, c.path, c.bearer])).toEqual(
      expect.arrayContaining([
        ['GET', '/calendar/v3/users/me/calendarList', 'Bearer tok-both'],
        ['DELETE', `${events}stand-in-one`, 'Bearer tok-both'],
        ['DELETE', `${events}stand-in-two`, 'Bearer tok-both'],
      ])
    )
    expect(calls).toHaveLength(3)
    /* one loopback, which then closed; the chip let go */
    expect(shell.invokes.filter((c) => c === 'plugin:oauth|start')).toHaveLength(1)
    expect(shell.invokes).toContain('plugin:oauth|cancel')
    expect(signInLinks()).toEqual([])
  })
})
