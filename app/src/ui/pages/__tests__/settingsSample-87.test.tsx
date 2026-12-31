/* Task 87 (the owner's decision): while the sample week is shown, Settings
   states its history as the sample's, never as the owner's. The rows that read
   it name what they read ("best hours", "kindest day"), the patterns card is
   "Patterns", and MEW's own line on it speaks of "the realistic best". Once the
   history is the owner's, each reads as theirs again. The page renders over the
   real sample, as the seed writes it. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS } from '../../../domain/types'
import { seed } from '../../../state/seed'
import { printWeek } from '../../../state/seedPrint'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* The page renders in the browser only. The server render here takes the client
   snapshot, the value the browser would read on its first paint. */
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

/* The store's own hook (zustand) answers a server render with its INITIAL state,
   which would hide every setState below. Here the hook reads the live state, as
   the browser's first paint does. */
vi.mock('../../../state/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../state/store')>()
  const live = <T,>(selector: (state: ReturnType<typeof real.useMew.getState>) => T) =>
    selector(real.useMew.getState())
  return { ...real, useMew: Object.assign(live, real.useMew) }
})

/* the web page: no desktop rows */
vi.mock('../../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/desktop')>()
  return { ...real, isTauri: () => false }
})

const AT = new Date(2026, 5, 10, 9, 40)
const sample = seed(AT)
const initial = useMew.getState()

afterEach(() => {
  useMew.setState(initial, true)
})

/** the page's words, tags gone */
const textOf = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')

/** the sample is shown: its blocks, its history, its print */
function shownPage() {
  useMew.setState({
    settings: { ...DEFAULT_SETTINGS, seedPrint: printWeek(sample.blocks) },
    blocks: sample.blocks,
    memory: sample.memory,
    nowMs: AT.getTime(),
  })
  return renderToStaticMarkup(<SettingsPage />)
}

/** the same weeks, lived by the owner: their blocks, their history */
function ownersPage() {
  useMew.setState({
    settings: DEFAULT_SETTINGS,
    blocks: sample.blocks.map(({ sample: _print, ...b }) => b),
    memory: sample.memory.map((e) => ({ ...e, id: e.id.replace(/^seed-/, 'lived-') })),
    nowMs: AT.getTime(),
  })
  return renderToStaticMarkup(<SettingsPage />)
}

const OWNERS_ROW = /\byour (best hours|kindest day|deep work|admin|health blocks)\b/i

describe('task 87: while the sample week is shown, Settings states its history as the sample’s', () => {
  it('the rhythm’s rows name what they read, "best hours" and "kindest day", never as the owner’s', () => {
    const text = textOf(shownPage())
    expect(text, 'the rows are read').toMatch(/\bbest hours\b/i)
    expect(text).toMatch(/\bkindest day\b/i)
    expect(text, 'none of them the owner’s').not.toMatch(OWNERS_ROW)
  })

  it('the patterns card is "Patterns", with its mark', () => {
    const html = shownPage()
    expect(html).toMatch(/<h2>Patterns<span class="sample-mark">sample<\/span><\/h2>/)
    expect(html).not.toMatch(/Your patterns/)
  })

  it('review n2: the patterns card counts the sample’s last four weeks, not a week’s', () => {
    const text = textOf(shownPage())
    expect(text).toMatch(/Planned hours by weekday in the sample(&#x27;|'|’)s last four weeks/)
    expect(text).not.toMatch(/the sample week(&#x27;|'|’)s last four weeks/)
  })

  it('MEW’s line on its history speaks of "the realistic best"', () => {
    const text = textOf(shownPage())
    expect(text).toMatch(/\bthe realistic best is about\b/i)
    expect(text).not.toMatch(/\byour realistic best\b/i)
  })

  it('an "about to ask" row on the sample says the history is the sample’s, and offers nothing to keep', () => {
    const text = textOf(shownPage())
    expect(text, 'the row is shown').toMatch(/about to ask/)
    expect(text).toMatch(/\bin the sample week, /i)
    expect(text, 'never what the owner did').not.toMatch(/\byou(&#x27;|'|’)ve been blocking\b/i)
    expect(text).not.toMatch(/yes, always|not a rule/)
  })

  it('guard: the owner’s own "about to ask" row says what they did, with both acts', () => {
    const text = textOf(ownersPage())
    expect(text).toMatch(/\byou(&#x27;|'|’)ve been blocking\b/i)
    expect(text).toMatch(/yes, always/)
    expect(text).toMatch(/not a rule/)
  })

  it('guard: once the history is the owner’s, each reads as theirs, with no mark', () => {
    const html = ownersPage()
    const text = textOf(html)
    expect(html).not.toContain('class="sample-mark"')
    expect(html).toMatch(/<h2>Your patterns<\/h2>/)
    expect(text).toMatch(/\byour best hours\b/i)
    expect(text).toMatch(/\byour kindest day\b/i)
    expect(text).toMatch(/\byour realistic best is about\b/i)
  })
})
