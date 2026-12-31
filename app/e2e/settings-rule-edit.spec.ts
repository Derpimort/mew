/* Task 253: a rule edited in Settings changes what the planner reads. Its browser proof, on the
   built app, keyless.

   The owner teaches two rules in chat, then edits each one's row in Settings' memory console:
   - the budget "about 3 sessions of fitness a week" (planPrefs.ts parseBudget; its row reads
     fitness, "about 3 sessions a week"), edited to "about 4 sessions a week";
   - the priorities "priorities: paperwork, reading" (paperwork's row reads "priority 1"), with
     paperwork's row edited to "priority 3".
   Then the planner is asked, in chat, what it now counts.

   The claims, named in each assertion's message, labelled APP (soft, so each one reads):
   CLAIM 1  the ledger counts the edited budget: "how am I doing on fitness this week?" is
            answered with the line for a 4-session target (ledger.ts ledgerText: "… your 4
            sessions target").
   CLAIM 2  the ranking follows the edited priority: "list my priorities" is answered "Your
            priorities, in order: 1 reading · 2 paperwork." A rank past the end of the list puts
            paperwork last (planPrefs.ts movedOrder), and the ranks are renumbered with no gap,
            so after the fix paperwork's row may read "priority 2": its words are noted, not
            claimed.

   The premises (SPEC, hard): the clock; no rule at first; each rule's receipt; the same planner
   read asked before the edits, in other words, giving the taught numbers (target 3; 1 paperwork
   · 2 reading); each row found once, with its words as taught and the edit field holding them;
   the budget row saving its new words (the row says 4, as the tip does too). With all of those
   green, a red at a claim is the saved rule's spec alone.

   Expected on the release tip f011f2a1: red at CLAIM 1 (it reads 3: the console's save keeps
   the old spec; MemoryConsole.tsx:421 → store.ts:12436 → executors.ts:3436) and at CLAIM 2 (it
   reads 1 paperwork · 2 reading: execRemember takes the rank from the old spec through rankOf,
   executors.ts:3447). Green after the fix.

   The clock: Tuesday 2027-01-12 at 20:00 in the page's own time zone, on a shifted Date set by
   an init script, running (keyless-rules-86.spec.ts monday()). That is inside the default quiet
   hours (18:30 to 8:30), so no tick posts a nudge while the rules are said. Every host but this
   machine is refused; 0 page errors and 0 console errors are asserted. The replies are read from
   the stored chat, after the owner's own line (keyless-rules-86.spec.ts after()). Written while
   local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'

/* the budget: said, its receipt (executors.ts execRemember), its row's words before and after */
const BUDGET_SAID = 'about 3 sessions of fitness a week'
const BUDGET_TAUGHT = /^Remembered — fitness about 3 sessions a week\./
const BUDGET_WAS = 'about 3 sessions a week'
const BUDGET_NOW = 'about 4 sessions a week'
/* two ways to ask for its ledger line (parse.ts parsePlannerAsk 'budgets'), one per read, so
   each reply is found after its own line */
const BUDGET_ASK_BEFORE = 'how is fitness this week?'
const BUDGET_ASK_AFTER = 'how am I doing on fitness this week?'
/* planningContext.ts budgetsReply: the ledger line, capitalised */
const LEDGER = /^Fitness: /
/* ledger.ts ledgerText: "… more reaches your N sessions target", or "your N sessions target is
   covered" when the week already holds them */
const TARGET = /\byour (\d+) sessions? target\b/

/* the priorities: said, the receipt (executors.ts reorderCore), the edited row's words */
const RANK_SAID = 'priorities: paperwork, reading'
const RANK_TAUGHT = /^Priorities set — 1 paperwork · 2 reading\./
const RANK_WAS = 'priority 1'
const RANK_NOW = 'priority 3'
/* two ways to ask for the ranking (parse.ts parsePlannerAsk 'priorities' op show) */
const RANK_ASK_BEFORE = 'what are my priorities?'
const RANK_ASK_AFTER = 'list my priorities'
/* adapters/model/rules.ts runIntent 'priorities': the ranking, as the planner reads it */
const RANKING = /^Your priorities, in order: /
const RANKED_TAUGHT = 'Your priorities, in order: 1 paperwork · 2 reading.'
const RANKED_EDITED = 'Your priorities, in order: 1 reading · 2 paperwork.'

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewMemoryKinds?: () => { kind: string; dayKey: string }[]
}
interface Row {
  id: string
  role: string
  body?: string
  ts: number
}

/** Tuesday 2027-01-12 20:00 in the page's own time zone when the test starts, and running */
const tuesdayEvening = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2027, 0, 12, 20, 0, 0, 0)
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

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
/** every host but this machine is refused; what was asked for is kept */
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

/** page errors and console errors, from the first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

/** what the test notes for the reader of its report, beside the assertions */
const note = (type: string, description: string) =>
  test.info().annotations.push({ type, description })

/* ── the start ──────────────────────────────────────────────────────────── */

/** the first start: the tour skipped, the store hydrated, the clock read back */
async function start(page: Page) {
  await page.goto('/')
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim'), '(SPEC premise) a first start').toBeVisible({
    timeout: 15_000,
  })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await expect(page.getByLabel('compose message to MEW')).toBeVisible({ timeout: 15_000 })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  const clock = await page.evaluate(() => {
    const d = new Date()
    return {
      at: [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()],
      lagMs: d.getTime() - new Date(2027, 0, 12, 20, 0).getTime(),
    }
  })
  expect(clock.at, '(SPEC premise) the clock: Tuesday 2027-01-12, 20:00').toEqual([2027, 1, 12, 20])
  expect(
    clock.lagMs >= 0 && clock.lagMs < 60_000,
    `(SPEC premise) ... set under a minute ago (lag ${clock.lagMs} ms)`
  ).toBe(true)
}

/** how many standing rules the store holds (preference events in its memory) */
const ruleCount = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as Hooks).__mewMemoryKinds?.().filter((e) => e.kind === 'preference')
        .length ?? -1
  )

/* ── the chat ───────────────────────────────────────────────────────────── */

/** a table of the profile's IndexedDB ("mew"), read-only, as stored; a missing database is never
    made (keyless-rules-86.spec.ts table) */
function table<T>(p: Page, name: 'chat'): Promise<T[]> {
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

/** MEW's bodies stored after the owner's newest line `text`, in order (the stamps are monotone) */
async function after(p: Page, text: string): Promise<string[]> {
  const rows = (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  if (!own) return []
  return rows
    .filter((m) => m.id !== own.id && m.ts >= own.ts && m.role !== 'user')
    .map((m) => m.body ?? '')
}

/** `text` sent in chat; the first line of MEW's after it that has `shape`; the turn's end */
async function ask(page: Page, text: string, shape: RegExp, premise: string): Promise<string> {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  let line = ''
  await expect
    .poll(
      async () => {
        line = (await after(page, text)).find((b) => shape.test(b)) ?? ''
        return line !== ''
      },
      { message: `(SPEC premise) ${premise}`, timeout: 15_000 }
    )
    .toBe(true)
  const thinking = page.locator('.mew-thinking')
  await expect(thinking, '(SPEC premise) ... the turn ends').toHaveCount(0, { timeout: 15_000 })
  return line
}

/* ── the memory console ─────────────────────────────────────────────────── */

const card = (page: Page) => page.locator('[data-card="memory"]')
/** a standing rule's row, by its name: told by the owner (a brain's row is "brain") */
const ruleRow = (page: Page, match: string) =>
  card(page).locator(`.set-row[data-claim="stated"][data-match="${match}"]`)

/** the row's words `was` edited to `now`, and saved */
async function editRow(page: Page, match: string, was: string, now: string) {
  const row = ruleRow(page, match)
  await expect(row, `(SPEC premise) one console row for ${match}`).toHaveCount(1)
  await expect(row.locator('.rs'), `(SPEC premise) ${match}'s row reads "${was}"`).toHaveText(was)
  await row.getByRole('button', { name: 'edit', exact: true }).click()
  const field = row.locator('input')
  await expect(field, `(SPEC premise) the edit holds "${was}"`).toHaveValue(was)
  await field.fill(now)
  await row.getByRole('button', { name: 'save', exact: true }).click()
  await expect(field, `(SPEC premise) ${match}'s edit closes on save`).toHaveCount(0, {
    timeout: 10_000,
  })
}

/** each told rule's name and words, in the console's order */
const rowsSaid = async (page: Page) =>
  (
    await card(page)
      .locator('.set-row[data-claim="stated"]')
      .evaluateAll((rows) =>
        rows.map((r) => `${r.getAttribute('data-match')}: ${r.querySelector('.rs')?.textContent}`)
      )
  ).join(' / ')

test.describe('task 253: a rule edited in Settings changes what the planner reads', () => {
  test('a budget edited 3 → 4 is counted at 4; a priority edited 1 → 3 moves down', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000)
    const refused = await localOnly(context)
    await tuesdayEvening(context)
    const w = watch(page)
    await start(page)
    expect(await ruleCount(page), '(SPEC premise) no rule yet').toBe(0)

    /* the two rules, taught in chat, and the planner's read of each as taught */
    await ask(page, BUDGET_SAID, BUDGET_TAUGHT, `"${BUDGET_SAID}" is kept as the budget`)
    await ask(page, RANK_SAID, RANK_TAUGHT, `"${RANK_SAID}" sets the ranking`)
    const taught = await ask(page, BUDGET_ASK_BEFORE, LEDGER, 'the ledger line is said')
    note('the ledger, as taught', taught)
    expect(TARGET.exec(taught)?.[1], '(SPEC premise) the ledger counts the taught 3').toBe('3')
    const ranked = await ask(page, RANK_ASK_BEFORE, RANKING, 'the ranking is said')
    expect(ranked, '(SPEC premise) the ranking as taught').toBe(RANKED_TAUGHT)

    /* Settings: each row edited, as an owner edits it */
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    await expect(card(page), '(SPEC premise) Settings shows its memory console').toHaveCount(1, {
      timeout: 15_000,
    })
    note('the rows before the edits', await rowsSaid(page))
    await editRow(page, 'fitness', BUDGET_WAS, BUDGET_NOW)
    await expect(
      ruleRow(page, 'fitness').locator('.rs'),
      '(SPEC premise) the budget row says the new words'
    ).toHaveText(BUDGET_NOW, { timeout: 10_000 })
    await editRow(page, 'paperwork', RANK_WAS, RANK_NOW)
    note('the rows after the edits', await rowsSaid(page))
    await page.getByRole('button', { name: /back to your week/ }).click()
    await expect(
      page.getByLabel('compose message to MEW'),
      '(SPEC premise) back on the week, the chat is there'
    ).toBeVisible({ timeout: 15_000 })

    /* what the planner reads now (each claim soft, so every one reads) */
    const counted = await ask(page, BUDGET_ASK_AFTER, LEDGER, 'the ledger line is said again')
    note('the ledger, after the edit', counted)
    expect
      .soft(
        TARGET.exec(counted)?.[1],
        `CLAIM 1 (APP): the ledger counts the edited budget, 4 sessions (read: "${counted}")`
      )
      .toBe('4')
    const moved = await ask(page, RANK_ASK_AFTER, RANKING, 'the ranking is said again')
    expect
      .soft(moved, 'CLAIM 2 (APP): the edited priority moves paperwork below reading')
      .toBe(RANKED_EDITED)

    expect(w.pageErrors, 'page errors').toEqual([])
    expect(w.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to any host but this machine').toEqual([])
  })
})
