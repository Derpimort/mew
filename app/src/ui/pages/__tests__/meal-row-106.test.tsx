/* Task 106 (item 2, from task 90 item 5): Settings' meal row shows what the
   owner taught. Where a lunch or dinner rule holds (the rule the day planner
   places the meal by), the row reads its window and length from that rule
   and says "you told me"; elsewhere it keeps its own knobs. The row's tap
   writing the same rule, and the chat reading the edit back, are pinned
   through the store in state/__tests__/rule-fit-106.test.ts. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type MemoryEvent, type PrefPayload } from '../../../domain/types'
import { RULE_FIT, useMew, type RuleFitHere } from '../../../state/store'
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

const initial = {
  memory: useMew.getState().memory,
  settings: useMew.getState().settings,
  ruleFitHere: useMew.getState().ruleFitHere,
}
afterEach(() => {
  useMew.setState(initial)
})

/** Settings as markup, with `memory` kept and a count in place, if any */
function page(memory: MemoryEvent[], ruleFitHere: RuleFitHere | null = null): string {
  useMew.setState({ memory, settings: { ...DEFAULT_SETTINGS, sustenance: 'on' }, ruleFitHere })
  return renderToStaticMarkup(<SettingsPage />)
}

/** the Settings row titled `title`, as text, with `memory` kept */
function row(title: string, memory: MemoryEvent[], here: RuleFitHere | null = null): string {
  const html = page(memory, here)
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

  /* task 255: a taught time is the row's start (the one reader every meal
     placer reads); it holds no length, so the row's own length stays */
  it('a lunch time: the row reads the time, and keeps its own length', () => {
    const TIME: PrefPayload = {
      kind: 'time-default',
      match: 'lunch',
      value: 'starts 11:00',
      stated: 'lunch is always at 11am',
      source: 'stated',
    }
    const lunch = row('Lunch', [said(TIME, 0)])
    expect(lunch).toContain('at 11:00')
    expect(lunch).toContain('45 min')
    expect(lunch).toMatch(/you told me/i)
    expect(lunch).not.toContain('12:00 – 14:00')
    expect(lunch).not.toMatch(NEGATION)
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

/* review M2: the count in place, under the row the rule changed from */
describe('task 106: the count of the blocks outside a changed rule, in place', () => {
  const here = (place: RuleFitHere['place']): RuleFitHere => ({
    match: 'lunch',
    place,
    body: '5 lunches this week sit outside that.',
    choices: [
      { id: `${RULE_FIT}|lunch`, label: 'fit them to it', reply: 'fit lunch to its rule' },
      { id: 'keep', label: 'leave them', reply: 'ok, keep it as it is' },
    ],
  })
  /** the console's rule for `match`, as text: to the next row's data-claim */
  const consoleRule = (html: string, match: string) => {
    const at = html.indexOf(`data-match="${match}"`)
    expect(at, `a console rule for ${match}`).toBeGreaterThan(-1)
    const next = html.indexOf('data-claim=', at)
    return text(html.slice(at, next < 0 ? undefined : next))
  }

  it("from the meal row: the count and its two taps under Lunch, positive; the console's rule stays as it is", () => {
    const lunch = row('Lunch', [said(LUNCH, 0)], here('meal'))
    expect(lunch).toContain('5 lunches this week sit outside that.')
    expect(lunch).toContain('fit them to it')
    expect(lunch).toContain('leave them')
    expect(lunch).not.toMatch(NEGATION)
    expect(row('Dinner', [said(LUNCH, 0)], here('meal'))).not.toContain('sit outside that')
    expect(consoleRule(page([said(LUNCH, 0)], here('meal')), 'lunch')).not.toContain(
      'sit outside that'
    )
  })

  it('from the console: the count and its two taps under that rule; the Lunch row stays as it is', () => {
    const html = page([said(LUNCH, 0)], here('console'))
    const rule = consoleRule(html, 'lunch')
    expect(rule).toContain('5 lunches this week sit outside that.')
    expect(rule).toContain('fit them to it')
    expect(rule).toContain('leave them')
    expect(row('Lunch', [said(LUNCH, 0)], here('console'))).not.toContain('sit outside that')
  })
})
