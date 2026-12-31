/* Task 255, through the built app, keyless: a meal time said once ("lunch is always at 11am") is
   the Lunch row's start in Settings. The row reads the time, keeps its own length (a said time
   holds none), says so in its line, and shows no window button. A shot of the row in Carbon and
   one in Pet white are attached to the run: the visual proof of the changed row.

   The clock: Monday 2026-09-14 at 09:40, on a shifted Date set by an init script, running from
   there (keyless-rules-86.spec.ts's own clock and boot). Fed and paced is on by default
   (domain/types.ts DEFAULT_SETTINGS), so the meal rows show (SettingsPage.tsx, `sustenance !==
   'off'`). Every host but this one is refused.

   Every line and label is the head's own:
   - the rule: domain/parse.ts's "<x> is always at <time>" (a time-default, "starts 11:00"); its
     receipt: state/executors.ts's "Remembered — …";
   - the row: SettingsPage.tsx's MealRow, found by its whole title (its .rt, "Lunch"); its line
     (its .rs) "When it starts, as you told me, and how long it holds. A tap on the time changes
     that rule."; its start, the button titled "click to cycle when it starts", reads "at 11:00"
     (domain/mealRule.ts taughtMealText); its length is the row's own (MealCycle lengthOnly, the
     button titled "cycles the duration", "<the Settings length> min", read from the stored
     settings); the window button (titled "cycles the window") is gone;
   - the theme: Appearance's "Carbon" and "Pet white" (keys-only-92.spec.ts presses them), and
     .sys--light on the app root while white.

   Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

const SAID = 'lunch is always at 11am'
const LINE =
  'When it starts, as you told me, and how long it holds. A tap on the time changes that rule.'

interface Row {
  id: string
  role: string
  body?: string
  ts: number
}
interface Memory {
  id: string
  kind: string
  pref?: { kind?: string; match?: string; value?: string; stated?: string }
}

/** a table of the profile's IndexedDB ("mew"), read-only, as stored */
function table<T>(p: Page, name: 'chat' | 'memory' | 'kv'): Promise<T[]> {
  return p.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onupgradeneeded = () => req.transaction?.abort()
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction(name, 'readonly').objectStore(name).getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    name
  ) as Promise<T[]>
}
/** the bodies stored after the owner's newest line `text` (a reply said in the same turn can carry
    the same ts) */
async function after(p: Page, text: string) {
  const rows = (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own ? rows.filter((m) => m.id !== own.id && m.ts >= own.ts).map((m) => m.body ?? '') : []
}
const settingsOf = async (p: Page) =>
  (await table<{ key: string; value?: Record<string, unknown> }>(p, 'kv')).find(
    (r) => r.key === 'settings'
  )?.value
async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  return refused
}
/** Monday 2026-09-14 09:40 in the page's own time zone when the test starts, and running */
const monday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 14, 9, 40, 0, 0)
  const now = () => Real.now() + (at.getTime() - t0)
  function OneClock(...a) {
    if (!new.target) return new Real(now()).toString()
    return a.length ? new Real(...a) : new Real(now())
  }
  OneClock.prototype = Real.prototype
  OneClock.now = now
  OneClock.parse = Real.parse
  OneClock.UTC = Real.UTC
  globalThis.Date = OneClock
})()`,
  })

test('task 255: a lunch time said once is the Lunch row’s start; the row keeps its own length', async ({
  context,
  page,
}) => {
  test.setTimeout(90_000)
  const refused = await localOnly(context)
  await monday(context)
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
  })
  await boot(page, { at: '' })
  expect(
    await page.evaluate(() => {
      const d = new Date()
      return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]
    }),
    "SPEC: the clock took: Monday 2026-09-14, 9 o'clock"
  ).toEqual([2026, 9, 14, 9])

  /* the rule, said once: its receipt, and the rule as stored */
  await say(page, SAID)
  await expect
    .poll(async () => (await after(page, SAID)).some((x) => /^Remembered — .*11:00/.test(x)), {
      message: `APP: "${SAID}" is answered by its receipt`,
      timeout: 15_000,
    })
    .toBe(true)
  const kept = (await table<Memory>(page, 'memory'))
    .filter((m) => m.kind === 'preference' && m.pref?.stated === SAID)
    .map((m) => [m.pref?.kind, m.pref?.match, m.pref?.value])
  expect(kept, 'APP: the rule is kept as a time, lunch "starts 11:00"').toEqual([
    ['time-default', 'lunch', 'starts 11:00'],
  ])

  /* Settings' Lunch row reads it */
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  const row = page.locator('.set-row').filter({ has: page.locator('.rt', { hasText: /^Lunch$/ }) })
  await expect(row, 'SPEC: one Lunch row (Fed and paced is on)').toHaveCount(1, {
    timeout: 15_000,
  })
  const settings = await settingsOf(page)
  const length = (settings?.sustenanceMeals as { lunch?: { durationMin?: number } } | undefined)
    ?.lunch?.durationMin
  expect(length, 'SPEC: the Settings length for lunch, as stored').toEqual(expect.any(Number))
  await expect.soft(row.locator('.rs'), 'APP: the row says a time is said').toHaveText(LINE)
  await expect
    .soft(
      row.getByTitle('click to cycle when it starts', { exact: true }),
      'APP: the start is the time'
    )
    .toHaveText('at 11:00')
  await expect
    .soft(
      row.getByTitle('cycles the duration', { exact: true }),
      "APP: the length is the row's own"
    )
    .toHaveText(`${length} min`)
  await expect
    .soft(row.getByTitle('cycles the window', { exact: true }), 'APP: no window button')
    .toHaveCount(0)

  /* the row, shot in each theme */
  for (const [label, white] of [
    ['Carbon', false],
    ['Pet white', true],
  ] as const) {
    await page.getByRole('button', { name: label, exact: true }).click()
    await expect(page.locator('.sys--light'), `SPEC: the page is in ${label}`).toHaveCount(
      white ? 1 : 0,
      { timeout: 5_000 }
    )
    await row.scrollIntoViewIfNeeded()
    await test.info().attach(`settings-lunch-time-${white ? 'white' : 'carbon'}.png`, {
      body: await row.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    })
  }

  expect(pageErrors, 'page errors').toEqual([])
  expect(consoleErrors, 'console errors').toEqual([])
  expect(refused, 'requests to another host').toEqual([])
})
