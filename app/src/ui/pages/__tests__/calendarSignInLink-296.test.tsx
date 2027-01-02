/* Task 296: the Settings calendar card offers "copy the sign-in link" beside
   the tap that opened the system browser for Google, while that sign-in
   waits: "+ connect a calendar", or "reconnect" when sync paused for a fresh
   sign-in. The chip's own rows are in
   ui/components/__tests__/SignInLinkChip.test.tsx. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { publishSignInLink } from '../../../adapters/signInLink'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* as calendarCardReload.test.tsx: the server render takes the client
   snapshot, and the store's hook reads the live state */
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useSyncExternalStore: <T,>(
      subscribe: Parameters<typeof react.useSyncExternalStore<T>>[0],
      getSnapshot: () => T
    ) => react.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
  }
})
vi.mock('../../../state/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../state/store')>()
  const live = <T,>(selector: (state: ReturnType<typeof real.useMew.getState>) => T) =>
    selector(real.useMew.getState())
  return { ...real, useMew: Object.assign(live, real.useMew) }
})

const LIVE: Partial<Settings> = {
  googleClientId: 'client-id',
  calendars: [
    {
      id: 'team@example.com',
      name: 'Google · Team',
      who: 'me',
      provider: 'google',
      kind: 'live',
      defaultTag: 'work',
    },
  ],
  matrix: { 'team@example.com': { work: 'details', private: 'hidden', health: 'hidden' } },
}

const UNTIL = new Date(2027, 0, 1, 12, 47, 30).getTime()
const GOOGLE_LINK = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=c&state=s-google'

const held: Array<() => void> = []
const initial = useMew.getState()
afterEach(() => {
  while (held.length) held.pop()!()
  useMew.setState({
    settings: initial.settings,
    connecting: false,
    needsReconnect: false,
    syncing: false,
  })
})

/** The owner's settings, with a Google sign-in on its way. */
function signingIn(settings: Partial<Settings>, needsReconnect = false) {
  useMew.setState({
    settings: { ...DEFAULT_SETTINGS, ...settings },
    calendarReload: null,
    calendarLanding: false,
    syncError: null,
    lastSyncAt: 0,
    syncing: false,
    needsReconnect,
    connecting: true,
  })
}

/** The calendar card's markup: from its title to the next card. */
function card() {
  const html = renderToStaticMarkup(<SettingsPage />)
  const at = html.indexOf('Calendars &amp; what they see')
  expect(at).toBeGreaterThan(-1)
  const next = html.indexOf('class="set-card"', at)
  return html.slice(at, next < 0 ? undefined : next)
}

const CHIP = /<button[^>]*>copy the sign-in link<\/button>/g
const TAP = 'opening google sign-in…</button>'

/** the chip comes right after the tap: no other control, no text between */
function chipRightAfter(html: string, tapAt: number) {
  const rest = html.slice(tapAt + TAP.length)
  expect(rest, 'the chip, next').toMatch(/^(<[^b][^>]*>)*<button[^>]*>copy the sign-in link</)
}

describe('the calendar card offers the sign-in link while Google sign-in waits', () => {
  it('beside "+ connect a calendar"', () => {
    signingIn({ googleClientId: 'client-id' })
    held.push(publishSignInLink(GOOGLE_LINK, UNTIL))
    const html = card()
    expect(html.match(CHIP) ?? [], 'one chip').toHaveLength(1)
    chipRightAfter(html, html.indexOf(TAP))
  })

  it('beside "reconnect", when sync paused for a fresh sign-in', () => {
    signingIn(LIVE, true)
    held.push(publishSignInLink(GOOGLE_LINK, UNTIL))
    const html = card()
    expect(html.match(CHIP) ?? [], 'one chip').toHaveLength(1)
    /* both taps read "opening google sign-in…"; reconnect is the later one */
    chipRightAfter(html, html.lastIndexOf(TAP))
  })

  it('no chip with no sign-in waiting, or with only a ChatGPT one', () => {
    signingIn({ googleClientId: 'client-id' })
    expect(card()).not.toContain('copy the sign-in link')
    held.push(publishSignInLink('https://auth.openai.com/a?state=c', UNTIL))
    expect(card()).not.toContain('copy the sign-in link')
  })
})
