/* Task 128: a store test's relaunch keeps the test's own clock. vitest's
   vi.clearAllTimers() also puts the fake clock back to the moment fake timers
   were installed (the real now), so a launch right after it hydrated on the
   real date; once CI's real clock (UTC) passed the morning brief's 08:30, the
   boot tick posted a brief stamped with it and eight tests failed. Store tests
   drop timers mid-test through clearTimersKeepClock (storeHarness.ts); a raw
   vi.clearAllTimers() is kept to the after-hooks, where no launch follows. */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dayKey } from '../../domain/time'
import { clearTimersKeepClock } from './storeHarness'
import { TEST_NOW } from './testClock'

const SRC = path.resolve(__dirname, '../..')

function testFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) return testFiles(full)
    return /\.test\.tsx?$/.test(name) && full !== __filename ? [full] : []
  })
}

/** The source with its comments blanked, line for line. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' ')).replace(/\/\/.*$/gm, '')

/* the line that opens the block a statement sits in: a test hook, a test, a
   describe, or a function / arrow of its own */
const OPENER =
  /^\s*(afterEach|afterAll|beforeEach|beforeAll|it|test|describe)(\.\w+)*\(|^\s*(export\s+)?(async\s+)?function\b|=>\s*\{\s*$/

/** Each raw vi.clearAllTimers() with the block it sits in. */
function clearSites(): { at: string; opener: string }[] {
  return testFiles(SRC).flatMap((file) => {
    const lines = code(readFileSync(file, 'utf8')).split('\n')
    return lines.flatMap((line, i) => {
      if (!/\bvi\.clearAllTimers\(\)/.test(line)) return []
      let j = i - 1
      while (j >= 0 && !OPENER.test(lines[j])) j--
      return [{ at: `${path.relative(SRC, file)}:${i + 1}`, opener: j >= 0 ? lines[j].trim() : '' }]
    })
  })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('task 128 — a relaunch in a store test keeps the test clock', () => {
  it('clearTimersKeepClock drops every pending timer and leaves the clock where the test set it', async () => {
    vi.useFakeTimers()
    const at = new Date(2026, 5, 10, 9, 40).getTime()
    vi.setSystemTime(at)
    const fired = vi.fn()
    setTimeout(fired, 1_000)
    setInterval(fired, 1_000)
    clearTimersKeepClock()
    expect(Date.now()).toBe(at)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(fired).not.toHaveBeenCalled()
    expect(Date.now()).toBe(at + 5_000)
  })

  it('a raw vi.clearAllTimers() in a test file sits in an after-hook, where no launch follows', () => {
    const sites = clearSites()
    /* the guard reads something: the after-hooks that clear today */
    expect(sites.length).toBeGreaterThan(0)
    const outside = sites.filter((s) => !/^(afterEach|afterAll)\(/.test(s.opener))
    expect(outside, 'use clearTimersKeepClock() from storeHarness for a mid-test clear').toEqual([])
  })
})

describe('task 134 — a fake clock starts at the suite clock, in every zone and at every hour', () => {
  it("vi.useFakeTimers() with no time of its own starts at TEST_NOW, the config's fakeTimers.now", () => {
    vi.useFakeTimers()
    expect(new Date().toISOString(), 'vitest.config.ts test.fakeTimers.now').toBe(
      TEST_NOW.toISOString()
    )
  })

  it("a raw reset (vi.clearAllTimers) moves a test's day to the suite clock's, so it fails loudly at any hour", () => {
    vi.useFakeTimers()
    const at = new Date(2026, 5, 10, 9, 40)
    vi.setSystemTime(at)
    expect(dayKey(new Date()), 'SPEC: the test set its own day').toBe(dayKey(at))
    vi.clearAllTimers()
    expect(dayKey(new Date()), "the reset lands on the suite clock's day").toBe(dayKey(TEST_NOW))
    expect(dayKey(TEST_NOW), "a day other than the test's").not.toBe(dayKey(at))
  })

  it('a date the test set before it fakes timers stays the date (realDateGuard.setup.ts)', () => {
    const at = new Date(2026, 5, 10, 9, 40)
    vi.setSystemTime(at)
    vi.useFakeTimers()
    expect(new Date().toISOString(), 'not the suite clock').toBe(at.toISOString())
  })

  it("a second vi.useFakeTimers() keeps the fake clock's own now", () => {
    vi.useFakeTimers()
    const at = new Date(2026, 5, 10, 9, 40)
    vi.setSystemTime(at)
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout'] })
    expect(new Date().toISOString(), 'not the suite clock').toBe(at.toISOString())
  })

  it('a test that gives its own now starts there', () => {
    vi.setSystemTime(new Date(2026, 5, 10, 9, 40))
    const own = new Date(2026, 5, 12, 8, 0)
    vi.useFakeTimers({ now: own })
    expect(new Date().toISOString()).toBe(own.toISOString())
  })
})
