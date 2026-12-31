/* Task 258: a nudge button's words, typed while that nudge is open, do what the button does. Its
   browser proof, keyless, on the built app. The store's rows (one per nudge family, the scenario
   row, the guard) are the coder's; this walks the two families the chip sweep gives (board result
   8650: N1, N2) and the guard, the way an owner types them.

   (a) The inbox offer open (store.ts:2812-2830, nudgeType 'inbox-offer', buttons "place it" and
       "not now"), "not now" typed: the offer is answered "not now", as its button answers it
       (store.ts:11408, the item keeps waiting), and nothing lands in the Inbox: it holds the one
       item it held, still open. On screen, the offer's buttons go.
   (b) A learn offer open (store.ts:2767-2781, nudgeType 'learn-offer', buttons "yes, always" and
       "not a rule"), "yes, always" typed: the offer is answered "yes, always"; the rule it offers
       is kept, a learned_rule row for its match (store.ts:11343); and no note "yes, always" is
       written. On screen, the offer's buttons go.
   (c) GUARD: with no nudge open that carries those words, each reads as today. "yes, always" is
       kept as a standing note in the owner's words (parse.ts:2433-2437: "always" makes it
       rule-shaped), and "not now" becomes an inbox item (parse.ts:2450-2452).

   Written UNRUN against the release tip 42db93b3 (v2026.12-rc2), where it reads RED at every
   claim of (a) and (b), and GREEN at (c). A typed line meets a chip only on the newest message
   that carries chips (domain/choices.ts:110-137, msg.choices), never a nudge's buttons
   (msg.actions), so the words go on to the keyless grammar: "not now" is captured into the Inbox
   ('Captured "not now".', executors.ts:3152), "yes, always" is kept as a note, each offer stays
   open, and no rule is kept.

   The profiles. (b) is Playwright's fresh context: the first start seeds the demo week, whose
   three earlier weeks hold fifteen "Deep work" mornings (state/seed.ts:73-90), so a tick after
   the start offers that rule (store.ts:7214-7242; detectTaskRules needs three). (a) and (c) start
   the same way; then, with MEW closed (a same-origin blank page), the profile is made the
   owner's own, as series-fill-line.spec.ts makes its profile: blocks, captures, memory and chat
   emptied, one block of the owner's put in (Paperwork, Friday 14:00-15:00), the settings kept
   but for the seed's print. Then MEW starts again. That profile has no history, so no learn offer
   and no week-scaffold offer ("not now") can come.
   The clock: Wednesday 2027-01-13 09:40, running, on a shifted Date set by an init script. That
   is outside quiet hours (18:30-8:30), so a tick (App.tsx:51, every 5 s) makes the offers. It is
   not a Monday morning, so the fresh-start and delegate nudges ("Not now", nudges/library.ts:
   521-576) stay away. The weekly review ("not now") is offered only after the evening's wrap
   time (nudges/review.ts:20). Every host but this machine is refused.

   Premises read SPEC and are hard; claims read CLAIM (APP), and the guard GUARD (APP); both are
   soft, so one run names every claim it misses. A typed line's effect is read from the store's
   tables once they have held still across a tick, so the proof does not lean on what a fix says
   in chat. Written while local runs were paused: CI's e2e job is its first run. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

const WED = '2027-01-13'
const FRI = '2027-01-15'
const NOT_NOW = 'not now'
const YES = 'yes, always'
/** (a): one thing of the owner's, captured on the Inbox page */
const ITEM = 'Water the plants'
/** the app's tick (App.tsx:51) */
const TICK_MS = 5_000
/** the kinds of row a history is made of: the ones the demo writes (state/seed.ts) */
const HISTORY_KINDS = ['completed', 'rolled', 'drift', 'rest_kept', 'rest_skipped']
/** (a), (c): the owner's one block, as the store writes a block (state/seed.ts slotBlock) */
const OWN = {
  id: 'own-paperwork',
  title: 'Paperwork',
  tag: 'work',
  dayKey: FRI,
  startMin: 14 * 60,
  endMin: 15 * 60,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
}

interface Row {
  id: string
  role: string
  body?: string
  ts: number
  nudgeType?: string
  actions?: { id: string; label: string }[]
  resolved?: string
  payload?: Record<string, string | number>
}
interface Capture {
  id: string
  title: string
  status: string
}
interface Memory {
  id: string
  kind: string
  rule?: { match?: string }
  pref?: { kind?: string; match?: string; value?: string; stated?: string }
}
type Table = 'chat' | 'captures' | 'memory' | 'blocks'

/* ── the house: hosts, errors, the clock ───────────────────────────────── */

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
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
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

/** Wednesday 2027-01-13 09:40 in the page's own time zone when the test starts, and running */
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2027, 0, 13, 9, 40, 0, 0)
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

/** the page's day and minute: Wednesday, after 09:40 and within the hour (no quiet hours) */
async function clockSet(page: Page) {
  const at = await page.evaluate(() => {
    const d = new Date()
    const p = (n: number) => String(n).padStart(2, '0')
    return {
      day: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`,
      min: d.getHours() * 60 + d.getMinutes(),
    }
  })
  expect(at.day, "SPEC: the page's clock is Wednesday 2027-01-13").toBe(WED)
  expect(
    at.min >= 9 * 60 + 40 && at.min < 10 * 60 + 40,
    `SPEC: ... between 09:40 and 10:40 (it is minute ${at.min})`
  ).toBe(true)
}

/* ── the store's tables, read-only ─────────────────────────────────────── */

/** a table of the profile's IndexedDB ("mew"), as stored; a missing database is never made */
function table<T>(p: Page, name: Table): Promise<T[]> {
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
const chat = async (p: Page) => (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
/** the open nudges whose buttons read `label` (any case) */
const openWith = async (p: Page, label: string) =>
  (await chat(p)).filter(
    (m) =>
      m.role === 'nudge' &&
      !m.resolved &&
      (m.actions ?? []).some((a) => a.label.toLowerCase() === label.toLowerCase())
  )
/** the captures, as "title (status)" */
const inbox = async (p: Page) =>
  (await table<Capture>(p, 'captures')).map((c) => `${c.title} (${c.status})`).sort()
/** the notes and rules in memory that say `words` */
const notesSaying = async (p: Page, words: string) =>
  (await table<Memory>(p, 'memory')).filter(
    (e) =>
      e.kind === 'preference' &&
      [e.pref?.match, e.pref?.value, e.pref?.stated].some(
        (s) => (s ?? '').trim().toLowerCase() === words
      )
  )
/** MEW's bodies stored after the owner's newest line `text`, if that line is stored */
async function after(p: Page, text: string): Promise<string> {
  const rows = await chat(p)
  const own = rows.filter((m) => m.role === 'user' && m.body === text).at(-1)
  if (!own) return 'the owner’s line is not stored'
  const said = rows.filter((m) => m.id !== own.id && m.ts >= own.ts && m.role !== 'user')
  return said.map((m) => `${m.role}: ${(m.body ?? '').replace(/\s+/g, ' ')}`).join(' / ') || 'none'
}

/** what a typed line can change, in one print: each chat row and its answer, each capture and its
    state, each memory row */
const print = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<string>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onupgradeneeded = () => req.transaction?.abort()
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction(['chat', 'captures', 'memory'], 'readonly')
          const out: Record<string, unknown[]> = {}
          for (const name of ['chat', 'captures', 'memory']) {
            const get = tx.objectStore(name).getAll()
            get.onsuccess = () => {
              out[name] = (get.result as Record<string, unknown>[])
                .map((r) => `${r.id}:${String(r.resolved ?? r.status ?? '')}`)
                .sort()
            }
          }
          tx.oncomplete = () => {
            db.close()
            resolve(JSON.stringify(out))
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
        }
      })
  )
/** the tables hold still: the same print twice, a tick and a second apart */
async function settled(p: Page, what: string) {
  let was = ''
  await expect
    .poll(
      async () => {
        const now = await print(p)
        const same = now === was
        was = now
        return same
      },
      {
        message: `SPEC: ${what}: the tables hold still across a tick`,
        intervals: [TICK_MS + 1_000],
        timeout: 45_000,
      }
    )
    .toBe(true)
}

/* ── the owner's moves ─────────────────────────────────────────────────── */

/** `text` typed in chat and sent; MEW's turn ends; the tables settle */
async function say(page: Page, text: string) {
  const thinking = page.locator('.mew-thinking')
  await expect(thinking, 'SPEC: MEW is not mid-turn').toHaveCount(0, { timeout: 15_000 })
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(box, `SPEC: "${text}" is sent (the box empties)`).toHaveValue('', { timeout: 5_000 })
  await expect(thinking, `SPEC: the turn after "${text}" ends`).toHaveCount(0, { timeout: 15_000 })
  await settled(page, `after "${text}"`)
  note(`MEW's lines after "${text}"`, await after(page, text))
}

/** a nudge's card in chat, by its stored id */
const cardOf = (page: Page, id: string) =>
  page.locator(`.session-scroll .tui-nudge[data-msg="${id}"]`)
/** a note for the report's reader, beside the assertions */
const note = (type: string, description: string) =>
  test.info().annotations.push({ type, description })

/** MEW is up: Focus's now panel paints, the loader is gone and no tour is open */
async function started(page: Page) {
  await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
}

/** (a), (c): the first start (the tour skipped), then with MEW closed the profile made the owner's
    own: no demo, no history, no chat; one block of theirs; their settings but the seed's print */
async function ownProfile(page: Page) {
  await boot(page, { at: '' })
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            new Promise<boolean>((resolve) => {
              const req = indexedDB.open('mew')
              req.onerror = () => resolve(false)
              req.onsuccess = () => {
                const db = req.result
                const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
                get.onsuccess = () => {
                  db.close()
                  resolve(get.result?.value?.hasSeenOnboarding === true)
                }
                get.onerror = () => {
                  db.close()
                  resolve(false)
                }
              }
            })
        ),
      { message: 'SPEC: the first start saved the tour as seen' }
    )
    .toBe(true)
  await page.goto('/__blank')
  await page.evaluate(
    (own) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction(['blocks', 'captures', 'memory', 'chat', 'kv'], 'readwrite')
          for (const name of ['blocks', 'captures', 'memory', 'chat']) tx.objectStore(name).clear()
          tx.objectStore('blocks').put(own)
          const kv = tx.objectStore('kv')
          const get = kv.get('settings')
          get.onsuccess = () => {
            const value = { ...((get.result?.value ?? {}) as Record<string, unknown>) }
            delete value.seedPrint
            kv.put({ key: 'settings', value })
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
    OWN
  )
  await page.goto('/')
  await started(page)
  expect(
    (await table<{ id: string }>(page, 'blocks')).map((b) => b.id),
    "SPEC: the week is the owner's one block"
  ).toEqual([OWN.id])
  expect(
    (await table<Memory>(page, 'memory')).filter((e) => HISTORY_KINDS.includes(e.kind)).length,
    'SPEC: memory holds no history'
  ).toBe(0)
}

test.describe('task 258: a nudge button’s words, typed while it is open, do what the button does', () => {
  test.describe.configure({ timeout: 150_000 })
  let refused: string[] = []
  let errs: ReturnType<typeof watch>
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context)
    await wednesday(context)
    errs = watch(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'SPEC: no page error').toEqual([])
    expect(errs.consoleErrors, 'SPEC: no console error').toEqual([])
    expect(refused, 'SPEC: no request left this machine (read the URL)').toEqual([])
  })

  test(`(a) the inbox offer open: "${NOT_NOW}" typed answers it, and nothing lands in the Inbox`, async ({
    page,
  }) => {
    await ownProfile(page)
    await clockSet(page)

    /* one thing of the owner's, on the Inbox page; a tick offers it a slot */
    await page.getByRole('button', { name: /^inbox\b/ }).click()
    const field = page.getByLabel('Capture an intent')
    await field.fill(ITEM)
    await field.press('Enter')
    await expect
      .poll(() => inbox(page), { message: `SPEC: "${ITEM}" waits in the Inbox`, timeout: 10_000 })
      .toEqual([`${ITEM} (open)`])
    const item = (await table<Capture>(page, 'captures'))[0]
    await page.getByRole('button', { name: 'back to the week', exact: true }).click()
    let offer: Row | undefined
    await expect
      .poll(
        async () => {
          offer = (await chat(page)).find(
            (m) => m.nudgeType === 'inbox-offer' && m.payload?.captureId === item.id && !m.resolved
          )
          return offer != null
        },
        { message: `SPEC: a tick offers "${ITEM}" a slot (the inbox offer, open)`, timeout: 30_000 }
      )
      .toBe(true)
    const id = offer!.id
    note('the inbox offer', offer!.body ?? '')
    expect(
      (offer!.actions ?? []).map((a) => a.label),
      "SPEC: the offer's buttons"
    ).toEqual(['place it', NOT_NOW])
    await expect(
      cardOf(page, id)
        .locator('.tui-acts button')
        .filter({ hasText: /^not now$/ }),
      `SPEC: the offer is on screen with its "${NOT_NOW}" button`
    ).toBeVisible({ timeout: 10_000 })
    expect(
      (await openWith(page, NOT_NOW)).map((m) => m.nudgeType),
      `SPEC: it is the one open nudge with a "${NOT_NOW}" button`
    ).toEqual(['inbox-offer'])

    await say(page, NOT_NOW)

    const now = (await chat(page)).find((m) => m.id === id)
    expect
      .soft(
        now?.resolved,
        `CLAIM 1 (APP): typed, "${NOT_NOW}" answers the offer, as its button does`
      )
      .toBe(NOT_NOW)
    await expect
      .soft(
        cardOf(page, id).locator('.tui-acts button'),
        "CLAIM 1 (APP): ... and on screen, the offer's buttons go"
      )
      .toHaveCount(0)
    expect
      .soft(
        await inbox(page),
        `CLAIM 2 (APP): nothing lands in the Inbox: "${ITEM}" alone, still waiting`
      )
      .toEqual([`${ITEM} (open)`])
  })

  test(`(b) a learn offer open: "${YES}" typed keeps its rule, and writes no note "${YES}"`, async ({
    page,
  }) => {
    await boot(page, { at: '' })
    await clockSet(page)
    let offer: Row | undefined
    await expect
      .poll(
        async () => {
          offer = (await openWith(page, YES)).find((m) => m.nudgeType === 'learn-offer')
          return offer != null
        },
        { message: `SPEC: a tick makes a learn offer (open, with "${YES}")`, timeout: 30_000 }
      )
      .toBe(true)
    const id = offer!.id
    const match = String(offer!.payload?.match ?? '')
    note('the learn offer', `${offer!.body} (match "${match}")`)
    expect(match, 'SPEC: the offer names the rule it keeps').not.toBe('')
    expect(
      (offer!.actions ?? []).map((a) => a.label),
      "SPEC: the offer's buttons"
    ).toEqual([YES, 'not a rule'])
    await expect(
      cardOf(page, id)
        .locator('.tui-acts button')
        .filter({ hasText: /^yes, always$/ }),
      `SPEC: the offer is on screen with its "${YES}" button`
    ).toBeVisible({ timeout: 10_000 })
    expect(
      (await openWith(page, YES)).map((m) => m.id),
      `SPEC: it is the one open nudge with a "${YES}" button`
    ).toEqual([id])
    const kept = async () =>
      (await table<Memory>(page, 'memory')).filter(
        (e) => e.kind === 'learned_rule' && e.rule?.match === match
      ).length
    expect(await kept(), `SPEC: no rule for "${match}" is kept yet`).toBe(0)
    expect((await notesSaying(page, YES)).length, `SPEC: no note "${YES}" yet`).toBe(0)

    await say(page, YES)

    const now = (await chat(page)).find((m) => m.id === id)
    expect
      .soft(now?.resolved, `CLAIM 1 (APP): typed, "${YES}" answers the offer, as its button does`)
      .toBe(YES)
    await expect
      .soft(
        cardOf(page, id).locator('.tui-acts button'),
        "CLAIM 1 (APP): ... and on screen, the offer's buttons go"
      )
      .toHaveCount(0)
    expect.soft(await kept(), `CLAIM 2 (APP): the rule it offers, "${match}", is kept`).toBe(1)
    expect
      .soft(
        (await notesSaying(page, YES)).map((e) => e.pref),
        `CLAIM 3 (APP): no note "${YES}" is written`
      )
      .toEqual([])
  })

  test('(c) GUARD: with no nudge open that carries them, the same words read as today', async ({
    page,
  }) => {
    await ownProfile(page)
    await clockSet(page)
    expect(
      (await openWith(page, YES)).map((m) => m.nudgeType),
      `SPEC: no open nudge has a "${YES}" button`
    ).toEqual([])
    expect(
      (await openWith(page, NOT_NOW)).map((m) => m.nudgeType),
      `SPEC: no open nudge has a "${NOT_NOW}" button`
    ).toEqual([])
    expect(await inbox(page), 'SPEC: the Inbox is empty').toEqual([])

    await say(page, YES)
    expect
      .soft(
        (await notesSaying(page, YES)).map((e) => e.pref?.kind),
        `GUARD (APP): "${YES}" is kept as a standing note in the owner's words, as today`
      )
      .toEqual(['fact'])
    expect
      .soft(await inbox(page), `GUARD (APP): ... and "${YES}" lands nothing in the Inbox`)
      .toEqual([])

    expect(
      (await openWith(page, NOT_NOW)).map((m) => m.nudgeType),
      `SPEC: still no open nudge has a "${NOT_NOW}" button`
    ).toEqual([])
    await say(page, NOT_NOW)
    expect
      .soft(await inbox(page), `GUARD (APP): "${NOT_NOW}" becomes an Inbox item, as today`)
      .toEqual([`${NOT_NOW} (open)`])
  })
})
