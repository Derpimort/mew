/* PERF 25 (task 204), Y3: a rule saved or brought back from the memory
   console while the executors' chunk stayed out is said on the console, where
   the tap was, with the "reload MEW" chip; the chat stays as it is. The
   store's side (the line set, memory and chat as they were, the same tap
   acting once the chunk is in) is pinned in
   state/__tests__/lazy-executors.test.ts. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NOT_LOADED } from '../../../state/firstUse'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* as settingsRestoreWait.test.tsx: the server render takes the client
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

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')

/** the console's live region and what it holds */
function consoleLine(line: string | null) {
  useMew.setState({ consoleReload: line })
  const html = renderToStaticMarkup(<SettingsPage />)
  const at = html.indexOf('data-console-reload')
  return { html, line: at < 0 ? null : text(html.slice(at, html.indexOf('</div>', at))) }
}

afterEach(() => {
  useMew.setState({ consoleReload: null })
})

describe('PERF 25 Y3: the memory console says its reload line where the tap was', () => {
  it('with the chunk out: the reload line and its chip, on the console', () => {
    const { line } = consoleLine(NOT_LOADED.executorsTap)
    expect(line).toContain(NOT_LOADED.executorsTap)
    expect(line).toMatch(/reload MEW/)
    expect(NOT_LOADED.executorsTap).not.toMatch(NEGATION)
  })

  it('with nothing to say: the live region stays, empty', () => {
    const { html, line } = consoleLine(null)
    expect(line).toBeNull()
    expect(text(html)).not.toContain(NOT_LOADED.executorsTap)
  })
})
