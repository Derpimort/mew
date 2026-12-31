/* PR #414 (task 90): the owner's-eye walk's first asks, typed in the chat of the built app,
   keyless. The PR's own browser case covers the onboarding box; this file takes the chat.

   Four tests, one per ask:
   (1) "tomorrow: paperwork 1h, fitness 40 min" lands paperwork (60 min) and fitness (40 min) on
       tomorrow, and one "undo that" takes back everything the line added. CLAIM 1a, 1b.
   (2) "tomorrow: what do I have?" is answered as chat and adds no block. CLAIM 2a, 2b.
   (3) "I've got to run, thanks!" adds no block and sets no day. CLAIM 3a, 3b.
   (4) with "lunch between 11:00 and 13:30 for 45-60 min" taught, "plan paperwork 1h tomorrow at
       12:00" says the block sits in the lunch window and where lunch still fits (11:00–12:00 on
       an empty Thursday, as walk-lists-90.test.ts reads it). CLAIM 4a, 4b.

   Expected: all green with #414 (b1c4993a). On the release branch without it (22e84ed), RED at
   CLAIM 1a (the line is one inbox capture; no block) and at CLAIMS 4a and 4b (the receipt says
   only "is held for paperwork"). CLAIM 1b is green there too, with nothing placed to take back,
   so it guards the fix and does not tell the heads apart; tests 2 and 3 are green on both
   (they guard review round 1: a question or a sign-off is never a list).

   The clock: Wednesday 2026-09-16 at 09:40 on a shifted Date set by an init script (no
   page.clock), so tomorrow is Thursday 2026-09-17. Thursday's sample blocks are taken out with
   MEW closed (a same-origin blank page), so it holds only what each test puts there. Every host
   but this one is refused. Each answer is the one new row that carries an answer's words. Claims
   are soft, so each is read; every premise is a SPEC line. A claim that nothing was added reads
   the store for 3 s after the answer and keeps the first change it sees. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const THU = '2026-09-17'
const LUNCH_RULE = 'lunch between 11:00 and 13:30 for 45-60 min'
/** the answers a line may get on either head: a set day with its tasks, a capture, a chat line,
    a placement. Each claim says which one it should be */
const ANSWER = new RegExp(
  [
    'takes all of it back in one step',
    'Captured "',
    'Anytime\\. Mewing away',
    'I can place that for you',
    'is set:',
    'already holds what your rules',
    'is held for',
  ].join('|')
)
/** every answer "undo that" can get */
const UNDONE = /Undone|undo reaches the change|something else changed since|the week is as it was/
/** a row that says a day was set */
const SET_LINE = /\bis set\b|already holds what your rules and meals ask of it/

interface Block {
  id: string
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
  setBy?: string
  placedBy?: string
}

const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
/** every host but this one is refused, and counted; /__blank is a same-origin page with no app */
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
  )
  return refused
}
/** Wednesday 2026-09-16 at 09:40 on a shifted Date (week-hour.spec.ts'): the clock runs on */
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 16, 9, 40, 0, 0)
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

/** page errors and console errors */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

/** the profile's settings row, as stored: the tour's answer is on disk */
const seenOnboarding = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<boolean>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            resolve(get.result?.value?.hasSeenOnboarding === true)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
/** every block, as stored */
const blocks = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Block[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('blocks', 'readonly').objectStore('blocks').getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as Block[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
/** with MEW closed (the blank page), every block of `days` taken out */
const clearDays = (p: Page, days: string[]) =>
  p.evaluate(
    (days) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('blocks', 'readwrite')
          const store = tx.objectStore('blocks')
          const all = store.getAll()
          all.onsuccess = () => {
            for (const b of all.result as { id: string; dayKey: string }[])
              if (days.includes(b.dayKey)) store.delete(b.id)
          }
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
        }
      }),
    days
  )

const fmt = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`
const span = (b: { startMin: number; endMin: number }) => `${fmt(b.startMin)}–${fmt(b.endMin)}`
const label = (b: Block) => `${b.title} ${b.dayKey} ${span(b)}`
const ids = async (p: Page) => new Set((await blocks(p)).map((b) => b.id))
/** the blocks stored now that were not there before */
const addedSince = async (p: Page, before: Set<string>) =>
  (await blocks(p)).filter((b) => !before.has(b.id))
/** reads `read` every 250 ms for up to `ms`: the first value `done` takes, else the last */
async function settle<T>(read: () => Promise<T>, done: (v: T) => boolean, ms: number) {
  const end = Date.now() + ms
  let v = await read()
  while (!done(v) && Date.now() < end) {
    await new Promise((r) => setTimeout(r, 250))
    v = await read()
  }
  return v
}

/** a line said in the chat */
async function say(p: Page, text: string) {
  const box = p.getByLabel('compose message to MEW')
  await box.fill(text)
  await box.press('Enter')
}
/** a line said, and the first new row that answers it: the rows carrying `answer`, one more */
async function sayFor(p: Page, text: string, answer: RegExp): Promise<Locator> {
  const answers = p.locator('.session-scroll [data-msg]').filter({ hasText: answer })
  const n = await answers.count()
  await say(p, text)
  await expect
    .poll(() => answers.count(), { message: `SPEC: "${text}" is answered`, timeout: 15_000 })
    .toBeGreaterThan(n)
  return answers.nth(n)
}

/** MEW on Wednesday at 09:40, with Thursday empty */
async function start(page: Page, context: BrowserContext) {
  test.setTimeout(90_000)
  const refused = await localOnly(context)
  await wednesday(context)
  const errs = watch(page)
  await boot(page, { at: '' })
  await expect.poll(() => seenOnboarding(page), { message: 'SPEC: the tour is saved' }).toBe(true)
  await page.goto('/__blank')
  await clearDays(page, [THU])
  await page.goto('/')
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim'), 'SPEC: a returning profile, no tour').toHaveCount(0)
  expect(
    (await blocks(page)).filter((b) => b.dayKey === THU),
    'SPEC: Thursday holds nothing'
  ).toEqual([])
  return { refused, errs }
}
/** the run stayed clean: no page error, no console error, no request left this machine */
function clean(run: Awaited<ReturnType<typeof start>>) {
  expect(run.errs.pageErrors, 'SPEC: no page error').toEqual([])
  expect(run.errs.consoleErrors, 'SPEC: no console error').toEqual([])
  expect(run.refused, 'SPEC: no request left this machine').toEqual([])
}

test('a list led by its day lands each task on that day at its length, and one undo takes it all back', async ({
  page,
  context,
}) => {
  const run = await start(page, context)
  const before = await ids(page)
  /* the owner's two tasks the line added, wherever they landed */
  const tasks = async () =>
    (await addedSince(page, before))
      .filter((b) => b.status === 'open' && /^(?:paperwork|fitness)$/i.test(b.title))
      .map((b) => `${b.title.toLowerCase()} on ${b.dayKey}, ${b.endMin - b.startMin} min`)
      .sort()

  const said = await sayFor(page, 'tomorrow: paperwork 1h, fitness 40 min', ANSWER)
  const landed = await settle(tasks, (v) => v.length >= 2, 10_000)
  test.info().annotations.push({ type: 'answer', description: await said.innerText() })
  expect
    .soft(landed, 'CLAIM 1a: both on tomorrow, each at the length it was given')
    .toEqual([`fitness on ${THU}, 40 min`, `paperwork on ${THU}, 60 min`])

  await sayFor(page, 'undo that', UNDONE)
  const left = await settle(
    () => addedSince(page, before),
    (v) => v.length === 0,
    10_000
  )
  expect.soft(left.map(label), 'CLAIM 1b: one undo takes back all the line added').toEqual([])

  clean(run)
})

test('a question led by its day is answered as chat and adds no block', async ({
  page,
  context,
}) => {
  const run = await start(page, context)
  const before = await ids(page)

  const said = await sayFor(page, 'tomorrow: what do I have?', ANSWER)
  const added = await settle(
    () => addedSince(page, before),
    (v) => v.length > 0,
    3_000
  )
  expect
    .soft(await said.innerText(), "CLAIM 2a: answered with the keyless floor's chat line")
    .toMatch(/I can place that for you/)
  expect.soft(added.map(label), 'CLAIM 2b: no block added').toEqual([])

  clean(run)
})

test('a sign-off adds no block and sets no day', async ({ page, context }) => {
  const run = await start(page, context)
  const before = await ids(page)
  const markedBefore = new Set(
    (await blocks(page)).filter((b) => b.setBy === 'shape').map((b) => b.id)
  )
  const setRows = page.locator('.session-scroll [data-msg]').filter({ hasText: SET_LINE })
  const setBefore = await setRows.count()

  const said = await sayFor(page, "I've got to run, thanks!", ANSWER)
  const added = await settle(
    () => addedSince(page, before),
    (v) => v.length > 0,
    3_000
  )
  test.info().annotations.push({ type: 'answer', description: await said.innerText() })
  expect.soft(added.map(label), 'CLAIM 3a: no block added').toEqual([])
  const marked = (await blocks(page))
    .filter((b) => b.setBy === 'shape' && !markedBefore.has(b.id))
    .map(label)
  expect
    .soft(
      { rows: (await setRows.count()) - setBefore, marked },
      'CLAIM 3b: no day set (no row says one is, no piece carries a shape mark)'
    )
    .toEqual({ rows: 0, marked: [] })

  clean(run)
})

test('a block placed in the taught lunch window says so, and where lunch still fits', async ({
  page,
  context,
}) => {
  const run = await start(page, context)
  await sayFor(page, LUNCH_RULE, /Remembered — lunch/)
  expect(
    (await blocks(page)).filter((b) => b.dayKey === THU && /lunch/i.test(b.title)),
    'SPEC: Thursday holds no lunch'
  ).toEqual([])

  const said = await sayFor(page, 'plan paperwork 1h tomorrow at 12:00', ANSWER)
  await expect
    .poll(
      async () =>
        (await blocks(page))
          .filter(
            (b) => b.dayKey === THU && b.status === 'open' && b.title.toLowerCase() === 'paperwork'
          )
          .map(span),
      { message: 'SPEC: paperwork is held on Thursday 12:00–13:00', timeout: 15_000 }
    )
    .toEqual(['12:00–13:00'])
  const text = await said.innerText()
  expect
    .soft(text, 'CLAIM 4a: it says the block sits in the lunch window taught')
    .toContain('it sits in your 11:00–13:30 window for lunch')
  expect
    .soft(text, 'CLAIM 4b: and where lunch still fits that day')
    .toContain('lunch still fits there at 11:00–12:00')

  clean(run)
})
