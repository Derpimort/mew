/* Task 234 (the keys law at the three other doors), browser cases: a line that carries a key is
   held at every door that stores typed text outside the chat, as the chat's send holds it (task
   194). Each door answers on its own line, in the chat's words with the door's place named, and
   the same text entered again at that door goes in as typed. One case per door:
   (1) the command palette's quick capture: Enter files to the inbox, Shift+Enter places today;
       the answer is the palette's toast, and the line stays in the field;
   (2) the inbox's capture box: the answer is a status line under the box, and the line stays in
       the box;
   (3) a rule's text, edited in the memory console (Settings): the answer is a line under the
       edit field, and the edit stays open;
   (3b) the same rule saved again while the executors' chunk is still on its way (it is held, as
       executors-wait.spec.ts holds it): the save waits for that one load, and once it is in the
       rule is kept as typed, with no reload line.
   In each: a key-shaped line is held, and nothing stored holds it (every IndexedDB database and
   store read raw, and local and session storage), no inbox item or rule is added, no outbox row
   is marked, no request or console line carries it, and no text on screen shows it; the same
   text entered again is stored as typed; a Claude sign-in token is held with its own line; and
   prose that names a prefix goes straight through.

   The outbox read (brainDirty, counted) is a floor here: the web build keeps brain records off,
   so the outbox marks no row either way. What carries "no memory record" is the raw read of
   every store and the count of rules.

   FIXTURES: the strings below are made up for this spec. They are NOT keys and were never issued
   by any provider: a provider's prefix, the word e2eDoorKey or e2eDoorTok, and zeros, low-entropy
   on purpose, with no marker a secret scanner reads as live. They are built from parts at run
   time (as keys-held.spec.ts builds its own), so no literal key shape sits in the repo.

   The rule in (3) is one preference record put into IndexedDB after the first start, then read
   by a reload, as a rule the owner stated before (the console edits rules; it does not make
   them). Shifted Date by init script (Wednesday 2027-01-13, 09:40, running), keyless, every
   non-local host refused; 0 page errors, 0 console errors and 0 non-local requests asserted.
   Written while local runs were paused: CI's e2e job is its first run. */

import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test'
import { showSample } from './helpers'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday
const TODAY = '2027-01-13'
/* every request for the executors' chunk, the loader's fresh-URL retry included
   (executors-wait.spec.ts) */
const EXECUTORS_CHUNK = /\/assets\/executors-[\w-]+\.js/

/* FIXTURES (made up; not keys; built from parts at run time; see the header). The hold takes
   twenty or more characters after the prefix with a digit among them: each run has 42. */
const KEY_RUN = ['e2eDoorKey', '0'.repeat(32)].join('')
const TOKEN_RUN = ['e2eDoorTok', '0'.repeat(32)].join('')
const ANTHROPIC_SHAPE = ['sk', 'ant', KEY_RUN].join('-')
const OPENAI_SHAPE = ['sk', KEY_RUN].join('-')
const GBRAIN_SHAPE = ['gbrain', KEY_RUN].join('_')
/* a Claude sign-in token, as claude setup-token prints it (logger.ts SIGN_IN_PREFIX) */
const SIGN_IN_SHAPE = ['sk', 'ant', 'oat01', TOKEN_RUN].join('-')
/* what nothing may carry while a line is held: each fixture's middle, so a trace with its
   prefix cut off is caught too */
const KEY_TRACE = 'e2eDoorKey0000'
const TOKEN_TRACE = 'e2eDoorTok0000'

/* the door's line (store.ts keyKept and doorHold): the chat's words, the door's place named */
const AGAIN = 'Enter it again to save it as typed.'
const keyHeld = (place: string) =>
  `That looks like a key, so I kept it out of ${place} and your backups. ${AGAIN}`
const tokenHeld = (place: string) =>
  'That looks like a Claude sign-in token, which belongs to Claude Code, ' +
  `so I kept it out of ${place} and your backups. ${AGAIN}`

/* prose that names a prefix, one per door: each goes straight through */
const PALETTE_PROSE = 'read up on what the sk-ant- prefix means'
const INBOX_PROSE = 'look up what the sk- prefix at the start of a key means'
const RULE_PROSE = 'starts 9:00 unless the gbrain_ prefix talk runs over'

/* the rule (3) edits: stated before, kept on this device */
const MATCH = 'tile sketching'
const RULE = {
  kind: 'time-default',
  match: MATCH,
  value: 'starts 9:00',
  stated: `${MATCH} starts 9:00`,
  source: 'stated',
}

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
}
interface Row {
  [field: string]: unknown
}

/** The page's Date, `startAt` from the first load on, real time after (keys-held.spec.ts). */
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
        /* a page with no storage keeps the real Date */
      }
    },
    { key: OFFSET_KEY, at: startAt }
  )
}

/** Every host but this machine is refused; every request the page makes is kept, with its body,
    for reading; page errors and every console line (errors kept apart), from the first load. */
async function profile(context: BrowserContext, page: Page) {
  const refused: string[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  await shiftedClock(context, WED_0940)
  const seen = {
    refused,
    requests: [] as string[],
    pageErrors: [] as string[],
    consoleErrors: [] as string[],
    console: [] as string[],
  }
  page.on('request', (r) => seen.requests.push(`${r.url()} ${r.postData() ?? ''}`))
  page.on('pageerror', (e) => seen.pageErrors.push(e.message))
  page.on('console', (m) => {
    seen.console.push(m.text())
    if (m.type() === 'error') seen.consoleErrors.push(m.text())
  })
  return seen
}
type Seen = Awaited<ReturnType<typeof profile>>

/** a table of this profile's copy, read straight from IndexedDB (keys-held.spec.ts) */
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

/** Where on this origin `part` is stored: every IndexedDB database and store, read raw (keys
    and values), then local and session storage (keys-held.spec.ts). */
const storedTraces = (p: Page, part: string) =>
  p.evaluate(async (needle) => {
    const hits: string[] = []
    const read = (name: string) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open(name)
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const names = Array.from(db.objectStoreNames)
          if (!names.length) {
            db.close()
            return done()
          }
          const tx = db.transaction(names, 'readonly')
          for (const s of names) {
            const store = tx.objectStore(s)
            const keys = store.getAllKeys()
            keys.onsuccess = () => {
              if (JSON.stringify(keys.result).includes(needle)) hits.push(`${name}/${s} (a key)`)
            }
            const values = store.getAll()
            values.onsuccess = () => {
              if (JSON.stringify(values.result).includes(needle)) hits.push(`${name}/${s}`)
            }
          }
          tx.oncomplete = () => {
            db.close()
            done()
          }
          tx.onerror = () => fail(tx.error)
        }
      })
    for (const d of await indexedDB.databases()) if (d.name) await read(d.name)
    for (const [label, area] of [
      ['localStorage', localStorage],
      ['sessionStorage', sessionStorage],
    ] as const)
      for (let i = 0; i < area.length; i++) {
        const k = area.key(i) ?? ''
        if (k.includes(needle) || (area.getItem(k) ?? '').includes(needle))
          hits.push(`${label}:${k}`)
      }
    return hits
  }, part)

/** how many inbox items, rules and outbox rows are stored */
async function counts(page: Page) {
  const memory = await stored(page, 'memory')
  const rules = memory.filter((m) => m.kind === 'preference')
  return {
    captures: (await stored(page, 'captures')).length,
    rules: rules.length,
    outbox: (await stored(page, 'brainDirty')).length,
  }
}
type Counts = Awaited<ReturnType<typeof counts>>

/** how many inbox items are stored with exactly this title */
async function capturesTitled(page: Page, title: string) {
  const rows = await stored(page, 'captures')
  return rows.filter((c) => c.title === title).length
}

/** the values the rule (3) has had, oldest first, as stored */
async function ruleValues(page: Page) {
  const values: string[] = []
  for (const m of await stored(page, 'memory')) {
    const pref = m.pref as Row | undefined
    if (m.kind === 'preference' && pref && pref.match === MATCH) values.push(String(pref.value))
  }
  return values
}

/** a start of this profile: the week is in and the store hydrated */
async function started(p: Page) {
  await expect(p.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await p.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}

/** the built app's first start at the shifted clock, past onboarding, quiet hours over the
    clock, keyless; the seeded week is stored at that clock, and nothing holds a fixture */
async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await showSample(page) // task 87: "Skip all" leaves an empty week; this spec works in the sample
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  const quiet = { quietHours: { startMin: 9 * 60, endMin: 23 * 60 } }
  await page.evaluate((patch) => (window as unknown as Hooks).__mewConfigure?.(patch), quiet)
  await expect
    .poll(
      async () =>
        (await stored(page, 'blocks')).some(
          (b) =>
            b.title === 'Q3 deck — deep work' &&
            b.dayKey === TODAY &&
            b.startMin === 540 &&
            b.endMin === 690
        ),
      { message: '(precondition) the seeded week is stored, Q3 deck 09:00–11:30 today' }
    )
    .toBe(true)
  for (const trace of [KEY_TRACE, TOKEN_TRACE])
    expect(await storedTraces(page, trace), '(precondition) no fixture is stored').toEqual([])
}

/** what a held line leaves: nothing stored, nothing added, nothing sent, logged or shown */
async function leftNoTrace(page: Page, seen: Seen, trace: string, before: Counts, at: string) {
  await page.waitForTimeout(2_000) // a write or a request would have gone by now
  expect(await storedTraces(page, trace), `${at}: no stored row holds it`).toEqual([])
  expect(await counts(page), `${at}: no inbox item, rule or outbox row is added`).toEqual(before)
  expect(
    seen.requests.filter((r) => r.includes(trace)),
    `${at}: no request carries it`
  ).toEqual([])
  expect(
    seen.console.filter((l) => l.includes(trace)),
    `${at}: no console line carries it`
  ).toEqual([])
  await expect(page.getByText(trace), `${at}: no text on screen shows it`).toHaveCount(0)
}

function clean(at: string, seen: Seen) {
  expect(seen.pageErrors, `${at}: page errors`).toEqual([])
  expect(seen.consoleErrors, `${at}: console errors`).toEqual([])
  expect(seen.refused, 'requests to any host but this machine').toEqual([])
}

/* ── (1) the palette ── */
const palette = (page: Page) => page.getByRole('dialog', { name: 'Command palette' })
const paletteField = (page: Page) => palette(page).locator('.cmdk-input')
/* the toast where it paints; it starts with MEW's mark (★), so it is matched by part, and the
   screen-reader copy of it is never read. It leaves after 3 s, so each read follows its key */
const toast = (page: Page) => palette(page).locator('.cmdk-toast')

/* ── (2) the inbox ── */
const inboxLink = (page: Page) => page.getByRole('button', { name: /^inbox(?: · \d+)?$/ })
const inboxField = (page: Page) => page.getByLabel('Capture an intent')
/* the box's own line: the page's other .inbox-sub (its header) has no role */
const inboxNote = (page: Page) => page.locator('.inbox-page > p.inbox-sub[role="status"]')
/* an item's title, whole: the item's meta line is its own span */
const inboxTitle = (page: Page, title: string) =>
  page.locator('.inbox-list').getByText(title, { exact: true })

/* ── (3) the memory console ── */
const ruleRow = (page: Page) =>
  page.locator(`[data-card="memory"] .set-row[data-claim="stated"][data-match="${MATCH}"]`)

/** the rule, stated before: one preference record put into IndexedDB, at the page's clock */
async function seedRule(page: Page) {
  await page.evaluate(
    ({ pref, dayKey }) =>
      new Promise<void>((done, fail) => {
        const open = indexedDB.open('mew')
        open.onerror = () => fail(open.error)
        open.onsuccess = () => {
          const db = open.result
          const tx = db.transaction('memory', 'readwrite')
          tx.objectStore('memory').put({
            id: 'e2e-rule-234',
            ts: Date.now() - 60_000,
            kind: 'preference',
            dayKey,
            pref,
          })
          tx.oncomplete = () => {
            db.close()
            done()
          }
          tx.onerror = () => fail(tx.error)
        }
      }),
    { pref: RULE, dayKey: TODAY }
  )
}

test.describe('task 234: a key is held at the three other doors (the keys law)', () => {
  test.setTimeout(120_000)

  test('door 1, quick capture in the palette: held, then as typed', async ({ page, context }) => {
    const seen = await profile(context, page)
    await open(page)
    const before = await counts(page)

    await page.locator('.prompt-row textarea').focus()
    await page.keyboard.press('ControlOrMeta+Shift+c')
    await expect(
      palette(page).getByRole('tab', { name: 'capture' }),
      '(precondition) the palette opens on its capture pane'
    ).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 })

    /* a key: held, the toast says so in the chat's words, and the line stays in the field */
    const line = `call the bank about ${ANTHROPIC_SHAPE}`
    await paletteField(page).fill(line)
    await paletteField(page).press('Enter')
    await expect(toast(page), 'the toast says the key is held').toContainText(keyHeld('your inbox'))
    await expect(paletteField(page), 'the line stays in the field').toHaveValue(line)
    await leftNoTrace(page, seen, KEY_TRACE, before, 'the key')

    /* the same text entered again: filed as typed, once */
    await paletteField(page).press('Enter')
    await expect(toast(page), 'the toast says it is captured').toContainText(`Captured: ${line}`)
    await expect(paletteField(page), 'the field clears').toHaveValue('')
    await expect
      .poll(() => capturesTitled(page, line), { message: 'one inbox item holds it, as typed' })
      .toBe(1)

    /* a sign-in token, placing today (Shift+Enter): held with its own line, no block made */
    const afterKey = await counts(page)
    const tokenLine = `call the bank about ${SIGN_IN_SHAPE}`
    await paletteField(page).fill(tokenLine)
    await paletteField(page).press('Shift+Enter')
    await expect(toast(page), 'the toast says the token is held').toContainText(
      tokenHeld('your inbox')
    )
    await expect(paletteField(page), 'the token line stays in the field').toHaveValue(tokenLine)
    await leftNoTrace(page, seen, TOKEN_TRACE, afterKey, 'the token')

    /* prose that names a prefix goes straight in */
    await paletteField(page).fill(PALETTE_PROSE)
    await paletteField(page).press('Enter')
    await expect(toast(page), 'the prose is captured').toContainText(`Captured: ${PALETTE_PROSE}`)
    await expect
      .poll(() => capturesTitled(page, PALETTE_PROSE), { message: 'one inbox item holds it' })
      .toBe(1)
    clean('the palette', seen)
  })

  test('door 2, the inbox box: held, then as typed', async ({ page, context }) => {
    const seen = await profile(context, page)
    await open(page)
    const before = await counts(page)

    await inboxLink(page).click()
    await expect(inboxField(page), '(precondition) the inbox page is open').toBeVisible()
    await expect(inboxNote(page), '(precondition) the box has no line yet').toHaveText('')

    /* a key: held, the line under the box says so, and the line stays in the box */
    const line = `call the bank about ${OPENAI_SHAPE}`
    await inboxField(page).fill(line)
    await inboxField(page).press('Enter')
    await expect(inboxNote(page), 'the line under the box says the key is held').toHaveText(
      keyHeld('your inbox')
    )
    await expect(inboxField(page), 'the line stays in the box').toHaveValue(line)
    await leftNoTrace(page, seen, KEY_TRACE, before, 'the key')

    /* the same text entered again: stored as typed, once, and listed */
    await inboxField(page).press('Enter')
    await expect(inboxNote(page), 'the held line goes').toHaveText('')
    await expect(inboxField(page), 'the box clears').toHaveValue('')
    await expect
      .poll(() => capturesTitled(page, line), { message: 'one inbox item holds it, as typed' })
      .toBe(1)
    await expect(inboxTitle(page, line), 'the inbox lists it').toHaveCount(1)

    /* a sign-in token: held with its own line */
    const afterKey = await counts(page)
    const tokenLine = `call the bank about ${SIGN_IN_SHAPE}`
    await inboxField(page).fill(tokenLine)
    await inboxField(page).press('Enter')
    await expect(inboxNote(page), 'the line under the box says the token is held').toHaveText(
      tokenHeld('your inbox')
    )
    await expect(inboxField(page), 'the token line stays in the box').toHaveValue(tokenLine)
    await leftNoTrace(page, seen, TOKEN_TRACE, afterKey, 'the token')

    /* prose that names a prefix goes straight in */
    await inboxField(page).fill(INBOX_PROSE)
    await inboxField(page).press('Enter')
    await expect(inboxNote(page), 'no held line for the prose').toHaveText('')
    await expect
      .poll(() => capturesTitled(page, INBOX_PROSE), { message: 'one inbox item holds it' })
      .toBe(1)
    await expect(inboxTitle(page, INBOX_PROSE), 'the inbox lists it').toHaveCount(1)
    clean('the inbox', seen)
  })

  test('door 3, a rule in the memory console: held, then as typed', async ({ page, context }) => {
    const seen = await profile(context, page)
    await open(page)
    await seedRule(page)
    await page.reload()
    await started(page)

    await page.getByRole('button', { name: 'settings', exact: true }).click()
    await expect(ruleRow(page), '(precondition) the console lists the rule').toBeVisible({
      timeout: 10_000,
    })
    await expect(ruleRow(page).locator('.rs'), '(precondition) as stated').toHaveText('starts 9:00')
    const before = await counts(page)
    expect(before.rules, '(precondition) the rule is stored').toBeGreaterThan(0)
    const field = ruleRow(page).locator('input')
    const save = ruleRow(page).getByRole('button', { name: 'save', exact: true })
    const note = ruleRow(page).locator('[role="status"]')

    /* a key: held, the line under the field says so, and the edit stays open with it */
    const value = `starts 9:00 ${GBRAIN_SHAPE}`
    await ruleRow(page).getByRole('button', { name: 'edit', exact: true }).click()
    await field.fill(value)
    await save.click()
    await expect(note, 'the line under the field says the key is held').toHaveText(
      keyHeld('your rules')
    )
    await expect(field, 'the edit stays open with the text').toHaveValue(value)
    await leftNoTrace(page, seen, KEY_TRACE, before, 'the key')

    /* the same text saved again: stored as typed, and the edit closes on it */
    await save.click()
    await expect(note, 'the held line goes').toHaveText('')
    await expect(field, 'the edit closes').toHaveCount(0)
    await expect(ruleRow(page).locator('.rs'), 'the rule reads as typed').toHaveText(value)
    await expect
      .poll(() => ruleValues(page), { message: 'a rule record holds it, as typed' })
      .toContain(value)

    /* a sign-in token: held with its own line */
    const afterKey = await counts(page)
    const tokenValue = `starts 9:00 ${SIGN_IN_SHAPE}`
    await ruleRow(page).getByRole('button', { name: 'edit', exact: true }).click()
    await field.fill(tokenValue)
    await save.click()
    await expect(note, 'the line under the field says the token is held').toHaveText(
      tokenHeld('your rules')
    )
    await expect(field, 'the edit stays open with the token').toHaveValue(tokenValue)
    await leftNoTrace(page, seen, TOKEN_TRACE, afterKey, 'the token')

    /* cancel takes the held line with its edit: the next edit opens with none */
    await ruleRow(page).getByRole('button', { name: 'cancel', exact: true }).click()
    await expect(field, 'cancel closes the edit').toHaveCount(0)
    await ruleRow(page).getByRole('button', { name: 'edit', exact: true }).click()
    await expect(note, 'the next edit opens with no held line').toHaveText('')

    /* prose that names a prefix, saved from that edit: it goes straight through */
    await field.fill(RULE_PROSE)
    await save.click()
    await expect(note, 'no held line for the prose').toHaveText('')
    await expect(field, 'the edit closes').toHaveCount(0)
    await expect(ruleRow(page).locator('.rs'), 'the rule reads as said').toHaveText(RULE_PROSE)
    await expect
      .poll(() => ruleValues(page), { message: 'a rule record holds the prose' })
      .toContain(RULE_PROSE)
    clean('the console', seen)
  })

  test('door 3, saved again while the executors load: kept as typed', async ({ page, context }) => {
    const seen = await profile(context, page)
    await open(page)
    await seedRule(page)
    /* the next start's idle load of the executors is held, and answered only at the release */
    const gate = { hold: true, asked: 0, held: [] as Route[] }
    await page.route(EXECUTORS_CHUNK, (route) => {
      gate.asked++
      if (!gate.hold) return route.continue()
      gate.held.push(route)
    })
    await page.reload()
    await started(page)
    await expect
      .poll(() => gate.asked, { message: '(precondition) the start asks for the executors' })
      .toBeGreaterThan(0)

    await page.getByRole('button', { name: 'settings', exact: true }).click()
    await expect(ruleRow(page), '(precondition) the console lists the rule').toBeVisible({
      timeout: 10_000,
    })
    const before = await counts(page)
    const field = ruleRow(page).locator('input')
    const save = ruleRow(page).getByRole('button', { name: 'save', exact: true })
    const note = ruleRow(page).locator('[role="status"]')

    /* a key: held at once, with the executors still on their way */
    const value = `starts 9:00 ${ANTHROPIC_SHAPE}`
    await ruleRow(page).getByRole('button', { name: 'edit', exact: true }).click()
    await field.fill(value)
    await save.click()
    await expect(note, 'the line under the field says the key is held').toHaveText(
      keyHeld('your rules')
    )
    await leftNoTrace(page, seen, KEY_TRACE, before, 'the key')

    /* the same text saved again: the save waits for the executors' one load */
    expect(gate.held.length, '(precondition) the executors are still held').toBeGreaterThan(0)
    await save.click()
    await expect(field, 'the edit closes').toHaveCount(0)
    await page.waitForTimeout(1_000)
    expect(await ruleValues(page), '(precondition) the save waits for them').not.toContain(value)

    /* the executors come in: the rule is kept as typed, once, and no reload line shows */
    gate.hold = false
    for (const route of gate.held.splice(0)) await route.continue()
    await expect
      .poll(() => ruleValues(page), { message: 'once they are in, a rule record holds it' })
      .toContain(value)
    await expect(ruleRow(page).locator('.rs'), 'the rule reads as typed').toHaveText(value)
    await expect(page.locator('[data-console-reload]'), 'no reload line').toHaveCount(0)
    clean('the console, the executors held', seen)
  })
})
