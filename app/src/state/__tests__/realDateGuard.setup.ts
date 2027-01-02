/* Task 134: a store test never boots on the real date. A setup file of every
   test file (vitest.config.ts test.setupFiles).

   Each store a test file makes (a reset's fresh copy too) is the real one
   with its hydrate watched: a boot made while Date is the real one (no fake
   clock that covers Date, no date set) is noted for the test running, and
   the test fails when it ends, naming how to pin it. A fake clock that
   leaves Date out (toFake: ['setTimeout']) reads the real date, and is
   noted too (review m1). A fake clock starts at the suite clock
   (testClock.ts); a suite on real timers pins with vi.setSystemTime, or
   with vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })
   where its dates must move.

   Before this, four store suites hydrated on the real date and hour, and one
   reset of the fake clock (task 128) took eight tests there: they failed in
   CI only between 08:30 and 18:30 UTC, hours after the change that broke
   them. A file that mocks the store itself boots no real store, and is left
   as it mocks it. */

import { afterEach, expect, vi } from 'vitest'

/** The real Date, taken before the test file's own code runs: a fake clock
    that covers Date, or a date set on real timers, puts another in its
    place. Hoisted with the mock below, which reads it. */
const RealDate = vi.hoisted(() => globalThis.Date)

/** Suites that boot on the real date on purpose, each with why (hoisted
    with the mock below, which reads it). */
const REAL_DATE = vi.hoisted<Record<string, string>>(() => ({
  'src/state/__tests__/brain-rehearsal-live.test.ts':
    "a live gbrain stamps its pages with the real clock, and the move weighs those stamps against the backup's rows; it runs only through the rehearsal script and asserts the rehearsal's outcome, nothing that rests on the day or hour",
}))

/* Every store a test file makes is watched, through zustand's create (the
   store alone calls it). A mock of the store itself would outlive
   vi.resetModules(): vitest keeps mocked modules, so each fresh copy a
   suite asks for would be the first one again. create keeps no state, so
   one serves every copy; each copy's hydrate is noted as it boots. */
vi.mock('zustand', async (importOriginal) => {
  const real = await importOriginal<typeof import('zustand')>()
  const { noteRealDateBoot } = await import('./testClock')
  type Init = (...a: unknown[]) => Record<string, unknown>
  type Hydrate = (...a: unknown[]) => unknown
  const watched =
    (init: Init): Init =>
    (...a) => {
      const state = init(...a)
      const hydrate = state.hydrate as Hydrate | undefined
      if (typeof hydrate === 'function')
        state.hydrate = function (this: unknown, ...args: unknown[]) {
          const { currentTestName, testPath = '' } = expect.getState()
          const onPurpose = Object.keys(REAL_DATE).some((file) => testPath.endsWith(file))
          if (!onPurpose && globalThis.Date === RealDate)
            noteRealDateBoot(currentTestName ?? 'a hook outside any test')
          return hydrate.apply(this, args)
        }
      return state
    }
  const create = (init?: Init): unknown =>
    init ? real.create(watched(init) as never) : (later: Init) => create(later)
  return { ...real, create }
})

afterEach(async () => {
  const { takeRealDateBoots } = await import('./testClock')
  const boots = takeRealDateBoots()
  if (boots.length)
    throw new Error(
      `the store booted on the real date (${boots.join('; ')}): pin this suite's clock ` +
        'before hydrate, with vi.useFakeTimers() (it starts at the suite clock, testClock.ts; ' +
        "a toFake list must hold 'Date') " +
        "or vi.setSystemTime(…); on real timers whose dates must move, vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })"
    )
})
