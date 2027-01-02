/* PERF 6 G1: a Settings restore that waits for its way back is said on the
   Backup & restore row, where the file was picked: with the "reload MEW" chip
   when MEW's desktop side is out, and the waiting line when the disk took no
   copy. The store's side (nothing imported, the outcome) is pinned in
   state/__tests__/brain-putback.test.ts. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOT_LOADED } from '../../../state/firstUse'
import { RESTORE_WAITS, useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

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
vi.mock('../../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/desktop')>()
  return { ...real, isTauri: () => true }
})

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')

/* "download a copy"'s live region (CopyNote.tsx): on the desktop it is
   mounted empty before any note, so the note is heard when it comes. The rows
   below look at the restore line's own status, so they take it out. */
const EMPTY_COPY_SLOT = '<div class="copy-slot" role="status"></div>'

/** The Backup & restore row and what follows it, up to the next row's title,
    with the empty copy slot taken out. */
function restoreRow(wait: 'needs-reload' | 'copy-waits' | null) {
  useMew.setState({ restoreWait: wait })
  const html = renderToStaticMarkup(<SettingsPage />)
  const at = html.indexOf('Backup &amp; restore')
  expect(at).toBeGreaterThan(-1)
  const next = html.indexOf('Desktop auto-backup', at)
  const row = html.slice(at, next)
  expect(row.split(EMPTY_COPY_SLOT)).toHaveLength(2)
  return { html: row.replace(EMPTY_COPY_SLOT, ''), all: html }
}

afterEach(() => {
  useMew.setState({ restoreWait: null })
})

describe('PERF 6 G1 — the Settings restore row says what its restore waits for', () => {
  it('with the desktop side out: the reload line and its chip, on the row', () => {
    const { html } = restoreRow('needs-reload')
    expect(html).toMatch(/role="status"/)
    expect(text(html)).toContain(NOT_LOADED.desktop)
    expect(NOT_LOADED.desktop).not.toMatch(NEGATION)
    expect(text(html)).toMatch(/reload MEW/)
  })

  it('with the copy still to be written: the waiting line, on the row', () => {
    const { html } = restoreRow('copy-waits')
    expect(text(html)).toContain(RESTORE_WAITS)
    expect(RESTORE_WAITS).not.toMatch(NEGATION)
    expect(text(html)).not.toMatch(/reload MEW/)
  })

  it('a restore that went ahead (or none yet) leaves the row as it is', () => {
    const { html } = restoreRow(null)
    expect(html).not.toMatch(/role="status"/)
    expect(text(html)).not.toContain(NOT_LOADED.desktop)
    expect(text(html)).not.toContain(RESTORE_WAITS)
  })
})
