/* Task 139 (#347), browser row 3: a command to a model, cut by a reload, a navigation away or a
   tab close before its reply. Chromium fails the in-flight fetch before pagehide; the morning's
   browser run saw the floor answer in its place, with "(the local model was busy — I retried,
   then handled it myself.)" after ONE request, and no offer at the next start (FAIL for F5 and a
   navigation away). The fix: beforeunload marks the page as leaving, the cut turn says nothing,
   and its ask stays for the journal, so the next start offers it, once, and never runs it alone.

   The model is a stand-in at the local model's own address (http://localhost:11434, which the
   shipped CSP lets the web build reach): every request to it is counted and held, never answered,
   so each close cuts a call in flight. One question is asked ("what should I focus on first?"),
   then the page goes, and the next start is read:
   - the stored week (IndexedDB blocks) is the week from before the question, row for row;
   - the stored chat, from the question on, holds no floor answer and no "busy" line, and the
     offer 'You asked "…" just before MEW closed.' once, with [ask it again] and [let it go];
   - the journal's key is gone, and no request goes to the model in the 6 s after the start;
   - the answer: [ask it again] sends exactly one request (after F5); [let it go] sends none, and
     the start after it offers nothing new (after the tab close).

   Shifted Date by init script (Wednesday 2027-01-13, 09:40, running, one clock for every page of
   the profile), every non-local host blocked, neutral names; 0 page errors, 0 console errors
   (the cut model call's own lines aside, by their URL), 0 dialogs and 0 non-local requests
   asserted. Written by ui-tester-view while local runs were paused: CI's e2e job is its first
   run. */

import { expect, test, type BrowserContext, type Page } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday
const MODEL = 'http://localhost:11434'
const ASK = 'what should I focus on first?'
const OFFER = `You asked "${ASK}" just before MEW closed.`
const JOURNAL_KEY = 'mew-close-journal'
/* what the cut turn must not say: the floor's answer and the busy lines (store.ts) */
const SAID_AT_THE_CUT = /busy|I retried|handled (it|this one) myself|I can place that for you/i

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
}
interface Row {
  [field: string]: unknown
}

/** One Date for every page of the profile: `startAt` from the first load on, real time after
    (morning-after.spec.ts, on the context). A page with no storage (about:blank) keeps its own. */
async function shiftedClock(context: BrowserContext, startAt: number) {
  await context.addInitScript(
    ({ key, at }) => {
      try {
        const Real = Date
        if (localStorage.getItem(key) == null) localStorage.setItem(key, String(at - Real.now()))
        const offset = () => Number(localStorage.getItem(key))
        class Shifted extends Real {
          constructor(...args: [] | [string | number | Date]) {
            if (args.length) super(...args)
            else super(Real.now() + offset())
          }
          static now() {
            return Real.now() + offset()
          }
        }
        window.Date = Shifted as DateConstructor
      } catch {
        /* about:blank has no storage: it keeps the real Date */
      }
    },
    { key: OFFSET_KEY, at: startAt }
  )
}

/** Every host but this machine is refused, and the stand-in model holds every request it is
    sent (counted, never answered), so a close always cuts a call in flight. The model's route
    is added last, so it is asked first. */
async function profile(context: BrowserContext) {
  const refused: string[] = []
  const calls: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  await context.route(`${MODEL}/**`, (route) => {
    calls.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`)
    /* held: no answer comes, so the page's going cuts it */
  })
  await shiftedClock(context, WED_0940)
  return { refused, calls }
}

/** page errors, console errors (the cut model call's own aside) and dialogs, from the first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[], dialogs: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error' && !m.location().url.startsWith(MODEL)) w.consoleErrors.push(m.text())
  })
  /* a close is never held by a prompt: one would be listed, and let go so the close goes on */
  p.on('dialog', (d) => {
    w.dialogs.push(`${d.type()}: ${d.message()}`)
    void d.accept()
  })
  return w
}

/** a table of this profile's copy, read straight from IndexedDB (close-journal.spec.ts) */
const stored = (p: Page, table: string) =>
  p.evaluate(
    (t) =>
      new Promise<Row[]>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const all = db.transaction(t, 'readonly').objectStore(t).getAll()
          all.onerror = () => fail(all.error)
          all.onsuccess = () => {
            db.close()
            done(all.result as Row[])
          }
        }
      }),
    table
  )

/** the stored week, one line a row, in id order */
const week = async (p: Page) =>
  (await stored(p, 'blocks'))
    .map((b) => [b.id, b.dayKey, b.startMin, b.endMin, b.title, b.status ?? ''].join(' | '))
    .sort()

/** a start of this profile: the week is in and the store hydrated */
async function started(p: Page) {
  await expect(p.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await p.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}

/** The first start: past onboarding, the local model at the stand-in, quiet hours over the clock
    (no nudge posts between the question and the close), and those settings on disk. */
async function firstStart(p: Page) {
  await p.goto('/')
  await started(p)
  await expect(p.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await p.getByRole('button', { name: 'Skip all' }).click()
  await expect(p.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await p.evaluate(
    (url) =>
      (window as unknown as Hooks).__mewConfigure?.({
        modelLocation: 'local',
        ollamaUrl: url,
        ollamaModel: 'standin',
        quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
      }),
    MODEL
  )
  await expect
    .poll(
      async () => {
        const kv = await stored(p, 'kv')
        const s = kv.find((r) => r.key === 'settings')?.value as Row | undefined
        return s ? `${String(s.modelLocation)} ${String(s.ollamaUrl)}` : null
      },
      { message: '(precondition) the local model setting is on disk' }
    )
    .toBe(`local ${MODEL}`)
}

/** the question, sent; it is in flight once the stand-in holds its request */
async function askTheModel(p: Page, calls: string[]) {
  const box = p.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(ASK)
  await box.press('Enter')
  await expect
    .poll(() => calls.length, {
      message: '(precondition) the question went to the model',
      timeout: 15_000,
    })
    .toBe(1)
  await p.waitForTimeout(300) // the question's own chat row lands
}

/** What the next start says and keeps, read from the screen and the disk. */
async function readTheStart(p: Page, before: string[], calls: string[]) {
  const offer = p.locator('[data-msg]', { hasText: OFFER })
  await expect(offer, 'the next start offers the question once').toHaveCount(1, { timeout: 15_000 })
  await expect(offer.getByRole('button', { name: /ask it again/ })).toBeVisible()
  await expect(offer.getByRole('button', { name: /let it go/ })).toBeVisible()

  const chat = (await stored(p, 'chat')).sort((a, b) => Number(a.ts) - Number(b.ts))
  const askAt = chat.findIndex((m) => m.role === 'user' && m.body === ASK)
  expect(askAt, 'the question itself is kept in the chat').toBeGreaterThanOrEqual(0)
  const since = chat.slice(askAt + 1).map((m) => String(m.body ?? ''))
  expect(
    since.filter((b) => SAID_AT_THE_CUT.test(b)),
    'nothing was said at the cut: no floor answer, no busy line'
  ).toEqual([])
  expect(
    since.filter((b) => b.includes(OFFER)),
    'the offer is stored once'
  ).toHaveLength(1)

  await expect
    .poll(() => p.evaluate((k) => localStorage.getItem(k), JOURNAL_KEY), {
      message: 'the journal goes once it is laid',
    })
    .toBeNull()
  expect(await week(p), 'the stored week is the week from before the question').toEqual(before)

  const sent = calls.length
  await p.waitForTimeout(6_000)
  expect(calls.length, 'the start offers the question and never asks it alone').toBe(sent)
  expect(sent, 'only the cut call went to the model').toBe(1)
}

test.describe('task 139 row 3: a model call cut by the page going is offered at the next start (#347)', () => {
  test.describe.configure({ timeout: 120_000 })

  test('F5 with the question in flight: nothing said, the next start offers it, [ask it again] asks once', async ({
    context,
  }) => {
    const { refused, calls } = await profile(context)
    const page = await context.newPage()
    const errs = watch(page)
    await firstStart(page)
    const before = await week(page)
    await askTheModel(page, calls)

    await page.reload()
    await started(page)
    await readTheStart(page, before, calls)

    await page
      .locator('[data-msg]', { hasText: OFFER })
      .getByRole('button', { name: /ask it again/ })
      .click()
    await expect.poll(() => calls.length, { message: '[ask it again] asks the model once' }).toBe(2)
    await page.waitForTimeout(3_000)
    expect(calls.length, '[ask it again] asks once, no more').toBe(2)

    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(errs.dialogs).toEqual([])
    expect(refused).toEqual([])
  })

  test('a navigation away with the question in flight: nothing said, the next start offers it', async ({
    context,
  }) => {
    const { refused, calls } = await profile(context)
    const page = await context.newPage()
    const errs = watch(page)
    await firstStart(page)
    const before = await week(page)
    await askTheModel(page, calls)

    await page.goto('about:blank')
    await page.goto('/')
    await started(page)
    await readTheStart(page, before, calls)

    expect(errs.pageErrors).toEqual([])
    expect(errs.consoleErrors).toEqual([])
    expect(errs.dialogs).toEqual([])
    expect(refused).toEqual([])
  })

  test('the tab closed with the question in flight: a new tab offers it; [let it go] asks nothing, and is not offered again', async ({
    context,
  }) => {
    const { refused, calls } = await profile(context)
    const first = await context.newPage()
    const errsFirst = watch(first)
    await firstStart(first)
    const before = await week(first)
    await askTheModel(first, calls)

    /* a tab close as a person makes it: beforeunload, then pagehide */
    await Promise.all([first.waitForEvent('close'), first.close({ runBeforeUnload: true })])

    const next = await context.newPage()
    const errsNext = watch(next)
    await next.goto('/')
    await started(next)
    await expect(next.locator('.ob-scrim')).toHaveCount(0)
    await readTheStart(next, before, calls)

    await next
      .locator('[data-msg]', { hasText: OFFER })
      .getByRole('button', { name: /let it go/ })
      .click()
    await next.waitForTimeout(3_000)
    expect(calls.length, '[let it go] asks nothing').toBe(1)

    await next.reload()
    await started(next)
    await next.waitForTimeout(3_000)
    const offers = (await stored(next, 'chat')).filter((m) => String(m.body ?? '').includes(OFFER))
    expect(offers, 'after [let it go], the start after offers nothing new').toHaveLength(1)
    expect(calls.length, 'and asks nothing').toBe(1)
    expect(await week(next), 'the stored week is still the week from before the question').toEqual(
      before
    )

    for (const errs of [errsFirst, errsNext]) {
      expect(errs.pageErrors).toEqual([])
      expect(errs.consoleErrors).toEqual([])
      expect(errs.dialogs).toEqual([])
    }
    expect(refused).toEqual([])
  })
})
