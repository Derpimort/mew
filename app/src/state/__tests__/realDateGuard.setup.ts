/* Task 134: a store test never boots on the real date. A setup file of every
   test file (vitest.config.ts test.setupFiles).

   A fake clock keeps a date it already holds (below). The store, wherever a test file imports it (a reset's fresh copy too), is
   the real module with its hydrate noted: a boot made while the clock is the
   real one (no fake timers, no date set) is noted for the test running, and
   the test fails when it ends, naming how to pin it. A fake clock starts at
   the suite clock (testClock.ts); a suite on real timers pins with
   vi.setSystemTime, or with vi.useFakeTimers({ toFake: ['Date'],
   shouldAdvanceTime: true }) where its dates must move.

   Before this, four store suites hydrated on the real date and hour, and one
   reset of the fake clock (task 128) took eight tests there: they failed in
   CI only between 08:30 and 18:30 UTC, hours after the change that broke
   them. A file that mocks the store itself boots no real store, and is left
   as it mocks it. */

import { afterEach, expect, vi } from 'vitest'

/* The suite clock is for a fake clock with no date of its own. Once the
   config sets fakeTimers.now, vitest installs every fake clock there, even
   over a date the test set first (vi.setSystemTime on real timers) or the
   fake clock's own now (a second vi.useFakeTimers): suites that set their
   day, then fake timers, would wake on the suite clock's. So an install
   keeps a date the clock already holds, as it did before the config set a
   now; a test's own `now` still wins. Marked on the function, so a worker
   that runs this file again does not wrap it twice. */
type Install = typeof vi.useFakeTimers & { keepsHeldDate?: true }
if (!(vi.useFakeTimers as Install).keepsHeldDate) {
  const install = vi.useFakeTimers.bind(vi)
  const keeping: Install = (config) => {
    const held = vi.getMockedSystemTime()
    return install(held && config?.now === undefined ? { ...config, now: held } : config)
  }
  keeping.keepsHeldDate = true
  vi.useFakeTimers = keeping
}

/** Suites that boot on the real date on purpose, each with why (hoisted
    with the mock below, which reads it). */
const REAL_DATE = vi.hoisted<Record<string, string>>(() => ({
  'src/state/__tests__/brain-rehearsal-live.test.ts':
    "a live gbrain stamps its pages with the real clock, and the move weighs those stamps against the backup's rows; it runs only through the rehearsal script and asserts the rehearsal's outcome, nothing that rests on the day or hour",
}))

vi.mock('../store', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../store')>()
  const { noteRealDateBoot } = await import('./testClock')
  const hydrate = mod.useMew.getState().hydrate
  mod.useMew.setState({
    hydrate() {
      const { currentTestName, testPath = '' } = expect.getState()
      const onPurpose = Object.keys(REAL_DATE).some((file) => testPath.endsWith(file))
      if (!onPurpose && !vi.isFakeTimers() && vi.getMockedSystemTime() === null)
        noteRealDateBoot(currentTestName ?? 'a hook outside any test')
      return hydrate()
    },
  })
  return mod
})

afterEach(async () => {
  const { takeRealDateBoots } = await import('./testClock')
  const boots = takeRealDateBoots()
  if (boots.length)
    throw new Error(
      `the store booted on the real date (${boots.join('; ')}): pin this suite's clock ` +
        'before hydrate, with vi.useFakeTimers() (it starts at the suite clock, testClock.ts) ' +
        "or vi.setSystemTime(…); on real timers whose dates must move, vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true })"
    )
})
