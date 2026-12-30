/* PERF 7: a calendar tap, a connect or a sync that found the calendar chunk
   cut off says so on the Settings calendar card, where the owner is looking:
   the line whole, with the "reload MEW" chip, live calendar or none. A sync's
   own hiccup stays on the status line. The store's side (nothing changed, the
   line settled when the chunk lands) is pinned in
   state/__tests__/lazy-calendar.test.ts. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import { NOT_LOADED } from '../../../state/firstUse'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* as settingsSwitchNames.test.tsx: the server render takes the client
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

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')

/** The calendar card's markup: from its title to the next card. */
function card(state: {
  settings?: Partial<Settings>
  calendarReload?: string | null
  syncError?: string | null
}) {
  useMew.setState({
    settings: { ...DEFAULT_SETTINGS, ...state.settings },
    calendarReload: state.calendarReload ?? null,
    syncError: state.syncError ?? null,
    lastSyncAt: 0,
    syncing: false,
    needsReconnect: false,
  })
  const html = renderToStaticMarkup(<SettingsPage />)
  const at = html.indexOf('Calendars &amp; what they see')
  expect(at).toBeGreaterThan(-1)
  const next = html.indexOf('class="set-card"', at)
  return html.slice(at, next < 0 ? undefined : next)
}

const initial = useMew.getState()
afterEach(() => {
  useMew.setState({
    settings: initial.settings,
    calendarReload: null,
    syncError: null,
  })
})

describe('PERF 7 — the calendar card says what a reload brings', () => {
  it('a settings tap cut off: the line whole and the chip, on the card', () => {
    const html = card({ settings: LIVE, calendarReload: NOT_LOADED.calendarSettings })
    expect(html).toMatch(/role="status"/)
    expect(text(html)).toContain(NOT_LOADED.calendarSettings)
    expect(text(html)).toMatch(/reload MEW/)
    expect(text(html)).not.toMatch(/sync hiccup/)
  })

  it('a connect cut off with no calendar yet: the sync line whole and the chip, on the card', () => {
    const html = card({ syncError: NOT_LOADED.calendarSync })
    expect(text(html)).toContain(NOT_LOADED.calendarSync)
    expect(text(html)).toMatch(/reload MEW/)
    expect(text(html)).not.toMatch(/sync hiccup/)
  })

  it('a sync cut off with a live calendar: the line on the card, the status line as it reads between syncs', () => {
    const html = card({ settings: LIVE, syncError: NOT_LOADED.calendarSync })
    expect(text(html)).toContain(NOT_LOADED.calendarSync)
    expect(text(html)).toMatch(/reload MEW/)
    expect(text(html)).toMatch(/sync pending…/)
    expect(text(html)).not.toMatch(/sync hiccup/)
  })

  it("a sync's own hiccup stays on the status line, with no reload chip", () => {
    const html = card({ settings: LIVE, syncError: 'HTTP 503 from the calendar' })
    expect(text(html)).toMatch(/sync hiccup: HTTP 503 from the calendar/)
    expect(html).not.toMatch(/data-calendar-reload/)
    expect(text(html)).not.toMatch(/reload MEW/)
  })

  it('with the chunk in, the card has no reload line', () => {
    const html = card({ settings: LIVE })
    expect(html).not.toMatch(/data-calendar-reload/)
  })
})
