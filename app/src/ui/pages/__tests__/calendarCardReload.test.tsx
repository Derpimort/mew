/* PERF 7: a calendar tap, a connect or a sync that found the calendar chunk
   cut off says so on the Settings calendar card, where the owner is looking:
   the line whole, with the "reload MEW" chip, live calendar or none. A sync's
   own hiccup stays on the status line. Each state comes from the store's own
   action with the chunk cut off (round 2: a hand-set state hid that a cut-off
   sync read as "synced"). The store's side (nothing changed, the line settled
   when the chunk lands) is pinned in state/__tests__/lazy-calendar.test.ts. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
/* the calendar chunk: cut off until a test lets it through; let through,
   its sync answers with the calendar's own hiccup */
const chunk = vi.hoisted(() => ({ out: true }))
vi.mock('../../../state/calendarChunk', async (importOriginal) => {
  if (chunk.out) throw new Error('chunk load failed')
  const real = await importOriginal<typeof import('../../../state/calendarChunk')>()
  return {
    ...real,
    runSync: async () => {
      throw new Error('HTTP 503 from the calendar')
    },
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

const AT = new Date(2026, 5, 9, 9, 40) // Tuesday, June 9
/** the sync that last ran, at 9:00 */
const SYNCED = new Date(2026, 5, 9, 9, 0).getTime()

/** The owner's settings and the last sync that ran, before the action. */
function start(settings: Partial<Settings>, lastSyncAt = 0) {
  useMew.setState({
    settings: { ...DEFAULT_SETTINGS, ...settings },
    calendarReload: null,
    calendarLanding: false,
    syncError: null,
    lastSyncAt,
    syncing: false,
    needsReconnect: false,
    connecting: false,
  })
}

/** The calendar card's markup, as the store left it: from its title to the
    next card. */
function card() {
  const html = renderToStaticMarkup(<SettingsPage />)
  const at = html.indexOf('Calendars &amp; what they see')
  expect(at).toBeGreaterThan(-1)
  const next = html.indexOf('class="set-card"', at)
  return html.slice(at, next < 0 ? undefined : next)
}

const initial = useMew.getState()
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(AT)
})
afterEach(() => {
  useMew.setState({
    settings: initial.settings,
    calendarReload: null,
    syncError: null,
    lastSyncAt: 0,
  })
  vi.useRealTimers()
})

describe('PERF 7 — the calendar card says what a reload brings', () => {
  it('a settings tap cut off: the line whole and the chip, on the card', async () => {
    start(LIVE)
    await useMew
      .getState()
      .addGoogleCalendar({ id: 'home@example.com', summary: 'Home', readOnly: false })
    const html = card()
    expect(html).toMatch(/role="status"/)
    expect(text(html)).toContain(NOT_LOADED.calendarSettings)
    expect(text(html)).toMatch(/reload MEW/)
    expect(text(html)).not.toMatch(/sync hiccup/)
  })

  it('while a tap waits for the chunk, the card holds its chunk controls: pressed, a second tap starts nothing', async () => {
    start(LIVE)
    const chips = (html: string) => html.match(/<button[^>]*class="vis-chip [^"]*"[^>]*>/g) ?? []
    expect(chips(card())).toHaveLength(3)
    expect(card()).not.toMatch(/aria-busy/)

    const tap = useMew.getState().cycleVisibility('team@example.com', 'work')
    const held = chips(card())
    expect(held).toHaveLength(3)
    for (const chip of held) {
      expect(chip).toContain('aria-disabled="true"')
      expect(chip).toContain('aria-busy="true"')
      /* held, still focusable: `disabled` would drop keyboard focus from the
         control just pressed (review round 3, Y1) */
      expect(chip).not.toMatch(/\sdisabled=/)
    }
    await tap
    /* the tap answered (here with the line): the controls are free */
    expect(card()).not.toMatch(/aria-busy|aria-disabled/)
  })

  it('a connect cut off with no calendar yet: the sync line whole and the chip, on the card', async () => {
    start({ googleClientId: 'client-id' })
    await useMew.getState().connectGoogle()
    const html = card()
    expect(text(html)).toContain(NOT_LOADED.calendarSync)
    expect(text(html)).toMatch(/reload MEW/)
    expect(text(html)).not.toMatch(/sync hiccup/)
  })

  it('a sync cut off with a live calendar: the line on the card, and the status reads the last sync that ran', async () => {
    start(LIVE, SYNCED)
    await useMew.getState().syncNow()
    const html = card()
    expect(text(html)).toContain(NOT_LOADED.calendarSync)
    expect(text(html)).toMatch(/reload MEW/)
    /* no sync ran at 9:40: the status keeps 9:00 */
    expect(text(html)).toMatch(/synced 9:00/)
    expect(text(html)).not.toMatch(/synced 9:40|sync hiccup/)
  })

  it('a first sync cut off: the status reads as it does before any sync', async () => {
    start(LIVE)
    await useMew.getState().syncNow()
    const html = card()
    expect(text(html)).toContain(NOT_LOADED.calendarSync)
    expect(text(html)).toMatch(/sync pending…/)
    expect(text(html)).not.toMatch(/synced/)
  })

  it("with the chunk in, a sync's own hiccup stays on the status line, with no reload chip", async () => {
    chunk.out = false
    start(LIVE, SYNCED)
    await useMew.getState().syncNow()
    const html = card()
    expect(text(html)).toMatch(/sync hiccup: HTTP 503 from the calendar/)
    expect(html).not.toMatch(/data-calendar-reload/)
    /* the live region stays mounted, empty, so a line that arrives is read */
    expect(html).toContain('<div role="status"></div>')
    expect(text(html)).not.toMatch(/reload MEW/)
  })
})
