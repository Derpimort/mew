/* Task 106 (item 2, from task 90 item 5): Settings' meal row shows what the
   owner taught. Where a lunch or dinner rule holds (the rule the day planner
   places the meal by), the row reads its window and length from that rule
   and says "you told me"; elsewhere it keeps its own knobs. The row's tap
   writing the same rule, and the chat reading the edit back, are pinned
   through the store in state/__tests__/rule-fit-106.test.ts. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type MemoryEvent, type PrefPayload } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* the positive-voice ratchet's negation pattern (positive-voice.test.ts) */
const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/i

/* as settingsConsoleReload.test.tsx: the server render takes the client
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
    .trim()

const said = (p: PrefPayload, i: number): MemoryEvent => ({
  id: `pref-${i}`,
  ts: 1_000 + i,
  kind: 'preference',
  dayKey: '2026-12-30',
  pref: p,
})
const LUNCH: PrefPayload = {
  kind: 'flex',
  match: 'lunch',
  value: '30 min, starting between 12:00 and 13:00',
  stated: 'lunch between 12:00 and 13:00 for 30 min',
  spec: { t: 'flex', minMin: 30, maxMin: 30, earliestStartMin: 12 * 60, latestStartMin: 13 * 60 },
  source: 'stated',
}
const DINNER: PrefPayload = {
  kind: 'anchor',
  match: 'dinner',
  value: 'at 19:00 for 1h, give or take 15 min',
  stated: 'dinner at 19:00 for an hour',
  spec: { t: 'anchor', atMin: 19 * 60, toleranceMin: 15, durationMin: 60 },
  source: 'stated',
}

const initial = { memory: useMew.getState().memory, settings: useMew.getState().settings }
afterEach(() => {
  useMew.setState(initial)
})

/** the Settings row titled `title`, as text, with `memory` kept */
function row(title: string, memory: MemoryEvent[]): string {
  useMew.setState({ memory, settings: { ...DEFAULT_SETTINGS, sustenance: 'on' } })
  const html = renderToStaticMarkup(<SettingsPage />)
  const at = html.indexOf(`>${title}</div>`)
  expect(at, `a row titled ${title}`).toBeGreaterThan(-1)
  const next = html.indexOf('class="set-row', at)
  return text(html.slice(at + 1, next < 0 ? undefined : next))
}

describe("task 106: Settings' meal row shows what was taught", () => {
  it('a lunch rule: the row reads its window and length, and says you told me', () => {
    const lunch = row('Lunch', [said(LUNCH, 0)])
    expect(lunch).toContain('starts 12:00 – 13:00')
    expect(lunch).toContain('30 min')
    expect(lunch).toMatch(/you told me/i)
    expect(lunch).not.toContain('12:00 – 14:00')
    /* the dinner row keeps its own knobs */
    expect(row('Dinner', [said(LUNCH, 0)])).not.toMatch(/you told me/i)
  })

  it('a dinner rule with a time and a length: the row reads them', () => {
    const dinner = row('Dinner', [said(DINNER, 0)])
    expect(dinner).toContain('at 19:00')
    expect(dinner).toContain('60 min')
    expect(dinner).toMatch(/you told me/i)
  })

  it('nothing taught: the row keeps the Settings window and length', () => {
    const lunch = row('Lunch', [])
    expect(lunch).toContain('12:00 – 14:00')
    expect(lunch).toContain('45 min')
    expect(lunch).not.toMatch(/you told me/i)
  })

  it("the taught row's words are positive", () => {
    const lunch = row('Lunch', [said(LUNCH, 0)])
    expect(lunch).not.toMatch(NEGATION)
  })
})
