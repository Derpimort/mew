/* Task 134: the suite clock, and the record of stores booted on the real date.

   vitest.config.ts starts a fake clock with no date of its own at TEST_NOW
   (test.fakeTimers.now: the same instant, written there as a number;
   clock-guard.test.ts holds the two together). So a test that fakes timers
   without setting a time, and a raw reset to the install time
   (vi.clearAllTimers, task 128), land on this instant in every zone and at
   every hour, where before they landed on the real now. A date the clock
   already holds (set before the install, or a second install's own now)
   stays: realDateGuard.setup.ts. It is a Wednesday that no store test sets, inside the morning
   brief's hours in UTC (CI) and in US Eastern, away from a DST change and from
   a month's edge: a reset there moves a test's day, which fails loudly.

   realDateGuard.setup.ts (a setup file of every test file) notes each store
   boot (hydrate) made while the clock is the real one, and fails the test
   that made it. The record lives on globalThis, so the setup file and a test
   that reads it share one, whatever module copies a reset makes. */

export const TEST_NOW = new Date(Date.UTC(2026, 10, 18, 15, 0))

const record = globalThis as { __mewRealDateBoots?: string[] }

/** a store boot made on the real date, by the test (or hook) named */
export function noteRealDateBoot(where: string): void {
  ;(record.__mewRealDateBoots ??= []).push(where)
}

/** the boots noted since the last take, and the record cleared */
export function takeRealDateBoots(): string[] {
  const boots = record.__mewRealDateBoots ?? []
  record.__mewRealDateBoots = []
  return boots
}
