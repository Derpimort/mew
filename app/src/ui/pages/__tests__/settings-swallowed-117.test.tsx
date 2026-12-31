/* Task 117 in Settings: two answers MEW used to drop, each said on its row.
   (2, web) A browser that may clear MEW's copy under storage pressure: one
   line on the Backup & restore row offers a copy, with its chip. A browser
   that keeps it, and the desktop (Documents/MEW keeps its copies), show none.
   (4, desktop) A release of the OS-wide capture key that the OS refused: the
   row says the key is still MEW's, apart from the line for a key another app
   holds. The store's side is pinned in state/__tests__/swallowed-117.test.ts.
   Rows red first; the guards hold on the head. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useMew } from '../../../state/store'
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

const shell = vi.hoisted(() => ({ desktop: false }))
vi.mock('../../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/desktop')>()
  return { ...real, isTauri: () => shell.desktop }
})

const KEEP_LINE =
  "This browser keeps MEW's copy as space allows. A copy you download keeps your week, memory, and chat safe either way."
/* review m2: the line names the key, since after a refused rebind the
   field still shows the key the owner typed */
const KEY = 'CmdOrCtrl+Shift+C'
const HELD_LINE = `The OS kept ${KEY} with MEW. Tap the switch to release it again.`
const TAKEN_LINE = "that key's taken elsewhere — pick another and it's yours"

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')

/** Settings as text, with what the store says set first (by name: the rows
    came before the store held these) */
function settingsWith(state: Record<string, unknown>) {
  useMew.setState(state as never)
  return text(renderToStaticMarkup(<SettingsPage />))
}

/** the Global quick-capture row's words, up to the next row's title */
const hotkeyRow = (page: string) => {
  const at = page.indexOf('Global quick-capture')
  expect(at, 'SPEC: the row is there').toBeGreaterThan(-1)
  return page.slice(at, at + 200)
}

afterEach(() => {
  useMew.setState({ storageKept: null, hotkeyHeld: false, hotkeyCollision: false } as never)
  shell.desktop = false
})

describe('task 117 (2): a browser that may clear MEW’s copy', () => {
  it('the Backup & restore row offers a copy, in one line with its chip', () => {
    const page = settingsWith({ storageKept: false })
    const at = page.indexOf(KEEP_LINE)
    expect(at).toBeGreaterThan(page.indexOf('Backup & restore'))
    expect(page.indexOf(KEEP_LINE, at + 1), 'one line').toBe(-1)
    expect(page.slice(at, at + KEEP_LINE.length + 40)).toContain('download a copy')
    expect(KEEP_LINE).not.toMatch(NEGATION)
  })

  it('(guard) a browser that keeps it: no line', () => {
    expect(settingsWith({ storageKept: true })).not.toContain(KEEP_LINE)
  })

  it('(guard) the desktop: no line, its folder keeps the copies', () => {
    shell.desktop = true
    expect(settingsWith({ storageKept: false })).not.toContain(KEEP_LINE)
  })
})

describe('task 117 (4): a release of the capture key the OS refused', () => {
  it('the row says the key is still MEW’s, apart from a key another app holds', () => {
    shell.desktop = true
    const row = hotkeyRow(settingsWith({ hotkeyHeld: true, hotkeyCollision: false }))
    expect(row).toContain(HELD_LINE)
    expect(row).not.toContain(TAKEN_LINE)
    expect(HELD_LINE).not.toMatch(NEGATION)
  })

  /* review m1: the setting stays on the key MEW holds, so the switch is on
     and its tap is a release */
  it('(guard) with the key held, the switch is on, and its tap releases the key', () => {
    shell.desktop = true
    useMew.setState({ hotkeyHeld: true } as never)
    const html = renderToStaticMarkup(<SettingsPage />)
    expect(html).toMatch(/class="tg on"[^>]*title="Release the OS-wide key"/)
  })

  it('(guard) a rebind the OS refused says another app holds that key, as before', () => {
    shell.desktop = true
    const row = hotkeyRow(settingsWith({ hotkeyHeld: false, hotkeyCollision: true }))
    expect(row).toContain(TAKEN_LINE)
    expect(row).not.toContain(HELD_LINE)
  })
})
