/* PERF 10 (task 123): the Week, the dial and Settings render with the tick's
   clock, every 5 seconds, and each folded the history again for it. They read
   the day's one fold: a clock move inside the day renders them with no fold;
   a new day or a new history folds again; and what they show equals what a
   fold made fresh shows. One synthetic year (domain/__tests__/perfYear.ts),
   FOLDED. */

import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { perfYear, YEAR_NOW } from '../../../domain/__tests__/perfYear'
import { addDaysKey } from '../../../domain/time'
import { useMew, usePixie } from '../../../state/store'
import { SettingsPage } from '../../pages/SettingsPage'
import { WeekColumns } from '../WeekColumns'

/* the folds, counted where the views call them */
const calls = vi.hoisted(() => ({ aggregates: 0, insights: 0 }))
vi.mock('../../../domain/memory', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../domain/memory')>()
  return {
    ...real,
    aggregates: (...args: Parameters<typeof real.aggregates>) => {
      calls.aggregates++
      return real.aggregates(...args)
    },
  }
})
vi.mock('../../../domain/insights', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../domain/insights')>()
  return {
    ...real,
    computeInsights: (...args: Parameters<typeof real.computeInsights>) => {
      calls.insights++
      return real.computeInsights(...args)
    },
  }
})
/* as settingsConsoleReload.test.tsx: the server render takes the client
   snapshot, and the store's hook reads the live state. The store's own
   hooks (usePixie) read the store's first state under a server render. */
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

const YEAR = perfYear('folded')
const AT = YEAR_NOW.getTime()

function Dial() {
  return <i data-dial={JSON.stringify(usePixie())} />
}
const week = () =>
  renderToStaticMarkup(
    <>
      <WeekColumns />
      <Dial />
    </>
  )
const settings = () => renderToStaticMarkup(<SettingsPage />)

beforeEach(() => {
  useMew.setState({ memory: YEAR.memory, blocks: YEAR.blocks, nowMs: AT })
  calls.aggregates = calls.insights = 0
})

describe('PERF 10: the views read the day’s one fold', () => {
  it('a clock move inside the day renders the Week and the dial with no fold', () => {
    week()
    useMew.setState({ nowMs: AT + 5_000 })
    const was = calls.aggregates
    week()
    expect.soft(calls.aggregates - was).toBe(0)
  })

  it('a clock move inside the day renders Settings with no fold', () => {
    settings()
    useMew.setState({ nowMs: AT + 5_000 })
    const was = { ...calls }
    settings()
    expect.soft(calls.aggregates - was.aggregates).toBe(0)
    expect.soft(calls.insights - was.insights).toBe(0)
  })

  it('a new day, or a new history, folds again, and shows what a fresh fold shows', () => {
    const tomorrow = new Date(`${addDaysKey(YEAR.days.at(-1)!, 1)}T10:00:00`).getTime()
    for (const change of [
      () => useMew.setState({ nowMs: tomorrow }),
      () =>
        useMew.setState({
          memory: YEAR.memory.filter((e) => e.kind !== 'completed' || e.dayKey < YEAR.days[350]),
        }),
    ]) {
      week()
      settings()
      change()
      const was = { ...calls }
      const shown = [week(), settings()]
      expect.soft(calls.aggregates - was.aggregates).toBeGreaterThan(0)
      expect.soft(calls.insights - was.insights).toBeGreaterThan(0)
      /* the same history in a new array: a fold made fresh */
      useMew.setState({ memory: [...useMew.getState().memory] })
      expect.soft([week(), settings()]).toEqual(shown)
    }
  })
})
