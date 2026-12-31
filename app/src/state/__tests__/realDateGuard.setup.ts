/* Task 134: a store test never boots on the real date. A setup file of every
   test file (vitest.config.ts test.setupFiles).

   The store, wherever a test file imports it (a reset's fresh copy too), is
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

vi.mock('../store', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../store')>()
  const { noteRealDateBoot } = await import('./testClock')
  const hydrate = mod.useMew.getState().hydrate
  mod.useMew.setState({
    hydrate() {
      if (!vi.isFakeTimers() && vi.getMockedSystemTime() === null)
        noteRealDateBoot(expect.getState().currentTestName ?? 'a hook outside any test')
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
