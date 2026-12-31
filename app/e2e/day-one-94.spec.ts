/* Task 94 B2: every chip the keyless help reply offers runs and lands. The
   store's rows are day-one-94.test.ts's. This drives all five through the built
   app on a fresh profile, with every host but this one refused. Written while
   local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

interface Row {
  id: string
  role: string
  body?: string
  ts: number
}

function table<T>(p: Page, name: 'chat' | 'captures' | 'blocks' | 'memory'): Promise<T[]> {
  return p.evaluate(
    (name) =>
      new Promise<unknown[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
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

async function after(p: Page, text: string) {
  const rows = (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  return own
    ? rows
        .filter((m) => m.id !== own.id && m.ts >= own.ts)
        .map((m) => m.body ?? '')
        .filter((x) => x.trim().length > 0)
    : []
}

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

test('task 94: each keyless help chip runs and lands, and help itself captures nothing', async ({
  context,
  page,
}) => {
  test.setTimeout(120_000)
  const refused = await localOnly(context)
  const pageErrors: string[] = []
  const consoleErrors: string[] = []
  page.on('pageerror', (e) => pageErrors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text())
  })
  await boot(page, { at: '?t=09:40' })
  const inbox = (await table<{ id: string }>(page, 'captures')).length

  /* undo appears only with a change to name, and takes that change back */
  await say(page, 'fitness at 6pm')
  await expect
    .poll(
      async () =>
        (await table<{ title: string }>(page, 'blocks')).filter((b) => b.title === 'fitness')
          .length,
      {
        message: 'the placement is on the week before help opens',
      }
    )
    .toBe(1)
  await say(page, 'help')
  const undo = page.getByRole('button', { name: 'choose undo that', exact: true }).last()
  await expect(undo).toBeVisible()
  await undo.click()
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 20_000 })
  await expect
    .poll(async () => (await after(page, 'undo that')).some((x) => /^Undone/.test(x)), {
      message: 'undo takes back the block',
    })
    .toBe(true)
  expect(
    (await table<{ title: string }>(page, 'blocks')).filter((b) => b.title === 'fitness')
  ).toEqual([])

  const cases: [string, string, RegExp][] = [
    ['plan my day', 'plan my day', /^Today is set:/],
    ["what's on today?", "what's on today?", /^here's today:/],
    [
      'what are my rules?',
      'what are my rules?',
      /* task 107: the rules by kind, or the way to keep the first */
      /^(?:Your rules, by kind:|Your rulebook is ready for its first rule\.)/,
    ],
    [
      'keep a rule',
      'show me how to keep a rule',
      /^Tell me a rule like "remember that fitness takes 40 min" and I'll keep it\.$/,
    ],
  ]
  for (const [label, said, landing] of cases) {
    await say(page, 'help')
    const chip = page.getByRole('button', { name: `choose ${label}`, exact: true }).last()
    await expect(chip, `the newest help offers "${label}"`).toBeVisible()
    await chip.click()
    await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 20_000 })
    await expect
      .poll(async () => (await after(page, said)).some((x) => landing.test(x)), {
        message: `"${label}" landed ${landing}`,
        timeout: 20_000,
      })
      .toBe(true)
  }
  expect(
    (await table<{ kind: string }>(page, 'memory')).filter((e) => e.kind === 'preference'),
    'keep a rule shows the form without writing one'
  ).toEqual([])

  expect(
    (await table<{ id: string }>(page, 'captures')).length,
    'the inbox holds what it held'
  ).toBe(inbox)
  expect(pageErrors, 'page errors').toEqual([])
  expect(consoleErrors, 'console errors').toEqual([])
  expect(refused, 'requests to another host').toEqual([])
})
