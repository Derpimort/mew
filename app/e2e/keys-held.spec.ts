/* Task 194 (the keys law), browser rows: a line that holds a key-shaped token, pasted or typed
   into the chat box, is held before it is saved or sent. MEW says one line and offers two chips:
   [use it as my key] (Settings' own validate path, offer-then-confirm) and [send it as typed]
   (the line then goes as any line does). The held value lives in memory only.
   (1) a pasted key is held: no IndexedDB row on this origin holds it (every database, every
       store, read raw), nor local or session storage; the model stand-in is never sent it; a
       backup exported from Settings has no trace of it; no console line carries it;
   (2) [send it as typed] sends exactly that line once: one chat row, one model request that
       carries it once, and the chip settles;
   (3) [use it as my key] opens Settings for the provider the shape names (sk- is OpenAI's): the
       key setup at "Paste & test" with the key in its field, for the owner to test there; the
       tap saves nothing and sends nothing;
   (4) every key shape (sk-, sk-ant-, gbrain_) is held on the keyless floor too, where a line
       would otherwise become an inbox capture; after a reload the held value is gone, and a
       chip tapped then says so and sends nothing;
   (5) ordinary lines go through untouched: a long word (a commit hash), a URL, and prose that
       names the "sk-" prefix are each stored once and sent once, word for word, with no hold;
   (6) an offered key is a draft (review Y2): with the brain on My gbrain and a serve key stored,
       a gbrain_ key's [use it as my key] opens Settings' Serve key field with the key in it.
       Escape, closing Settings and a blank saved each keep the stored key, and write the
       offered one nowhere: no stored row, no brain call. Enter stores the offered key;
   (7) the same draft, left in its field by a click elsewhere, then the page left for another
       and MEW opened again: the stored key stays, and the offer left with the page;
   (8) with the brain off, the offer says where the key goes and that it waits until a reload
       (review Y1); a reload lets it go;
   (9) a Claude sign-in token (sk-ant-oat01-, sk-ant-oat02-) is held with its own line, which
       offers [send it as typed] alone.

   FIXTURES: the three tokens below are made up for this spec. They are NOT keys and were never
   issued by any provider: each is a provider's prefix, the word e2eFixture, and zeros, low-entropy
   on purpose, with no marker a secret scanner reads as live (no api03, no T3BlbkFJ). They are
   built from parts at run time (as the PR's own rows build theirs), so no literal key shape sits
   in the repo for a secret scanner to stop a push.

   The model is a stand-in at the local model's own address (http://localhost:11434, which the
   shipped CSP lets the web build reach; csp-model-turn.spec.ts's stand-in), answered here, and
   every request it is sent is kept for reading. The brain in (6) and (7) is
   sample-history-185.spec.ts's gbrain stand-in on MEW's own origin (/brainstub, which the
   shipped CSP's connect-src lets the web build reach as 'self'), and every call it gets is kept
   too, its Authorization header included.

   Seeds proved first: the seeded week is stored at the shifted clock; with the model on, an
   ordinary line reaches the stand-in and its answer shows before any key is pasted. Shifted Date
   by init script (Wednesday 2027-01-13, 09:40, running), every non-local host blocked, neutral
   names; 0 page errors, 0 console errors and 0 non-local requests asserted. Written by
   ui-tester-view while local runs were paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test'

const OFFSET_KEY = '__e2eClockOffset'
const WED_0940 = new Date(2027, 0, 13, 9, 40).getTime() // a Wednesday
const TODAY = '2027-01-13'
const MODEL = 'http://localhost:11434'
const ANSWER = 'Your morning is clear.'

/* FIXTURES (made up; not keys; built from parts at run time; see the header). The hold takes
   twenty or more characters after the prefix with a digit among them: this run has 42. */
const RUN = ['e2eFixture', '0'.repeat(32)].join('')
const OPENAI_SHAPE = ['sk', RUN].join('-')
const ANTHROPIC_SHAPE = ['sk', 'ant', RUN].join('-')
const GBRAIN_SHAPE = ['gbrain', RUN].join('_')
/* what no stored row, request, export or console line may carry while a line is held: the
   fixtures' common middle, so a trace with its prefix cut off is caught too */
const TRACE = 'e2eFixture0000'
/* a serve key already stored (made up, built from parts; it shares nothing with TRACE) */
const STORED_SERVE = ['gbrain', ['e2eStoredServe', '7'.repeat(28)].join('')].join('_')
/* Claude sign-in tokens, as claude setup-token prints them, both prefixes (logger.ts
   SIGN_IN_PREFIX); made up and built from parts like the rest */
const SIGN_IN_SHAPES = ['oat01', 'oat02'].map((v) => ['sk', 'ant', v, RUN].join('-'))

/* MEW's line for a held key, its two chips, and its line for a chip tapped after a reload
   (store.ts keyKept, KEY_GONE; matched without case, as the log may set a card in lower case) */
const HELD_LINE = /that looks like a key, so i kept it out of chat and your backups\./i
const KEY_GONE = /that key left with the reload; paste it again whenever you like\./i
const USE_AS_KEY = /use it as my key/i
const SEND_AS_TYPED = /send it as typed/i
/* MEW's line for a held Claude sign-in token (store.ts keyKept, its sign-in words) */
const SIGN_IN_LINE = new RegExp(
  'that looks like a claude sign-in token, which belongs to claude code, ' +
    'so i kept it out of chat and your backups\\.',
  'i'
)
/* the Serve key row's line while that row is out of view (keyOffer.ts BRAIN_KEY_WAITS) */
const BRAIN_KEY_WAITS =
  'This key goes in Serve key, which shows once Brain is on with My gbrain or Supabase. It waits here until you reload.'

/* ordinary lines that must go through untouched */
const PROVE_LINE = 'how does my morning look?'
const LONG_WORD = 'what changed in commit 9f86d081884c7d659a2feaa0c55ad015a3bf4f1b?'
const URL_LINE =
  'is https://example.com/guide/getting-started?step=2 worth reading before the review?'
const PREFIX_PROSE = 'what does the sk- prefix at the start of a key mean?'

/** the in-page hooks this spec uses; typed here, so global.d.ts stays as is */
interface Hooks {
  __mewHydrated?: () => boolean
  __mewConfigure?: (patch: Record<string, unknown>) => void
}
interface Row {
  [field: string]: unknown
}
interface Sent {
  method: string
  url: string
  body: string
}

/** The page's Date, `startAt` from the first load on, real time after (morning-after.spec.ts). */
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

/** Every host but this machine is refused; the stand-in model answers every chat call with
    ANSWER and keeps what it was sent. Its route is added last, so it is asked first. */
async function profile(context: BrowserContext) {
  const refused: string[] = []
  const sent: Sent[] = []
  await context.route('**/*', (route) => {
    const { hostname } = new URL(route.request().url())
    if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]')
      return route.continue()
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  const cors = {
    'access-control-allow-origin': '*',
    'access-control-allow-headers': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
  }
  const sse = (o: unknown) => `data: ${JSON.stringify(o)}\n\n`
  const chunk = (delta: object, finish: string | null) => ({
    id: 'c1',
    object: 'chat.completion.chunk',
    created: 1,
    model: 'standin',
    choices: [{ index: 0, delta, finish_reason: finish }],
  })
  await context.route(`${MODEL}/**`, (route) => {
    const req = route.request()
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors })
    sent.push({ method: req.method(), url: req.url(), body: req.postData() ?? '' })
    if (/chat\/completions/.test(req.url()))
      return route.fulfill({
        status: 200,
        headers: { ...cors, 'content-type': 'text/event-stream' },
        body:
          sse(chunk({ role: 'assistant', content: ANSWER }, null)) +
          sse(chunk({}, 'stop')) +
          'data: [DONE]\n\n',
      })
    return route.fulfill({
      status: 200,
      headers: { ...cors, 'content-type': 'application/json' },
      body: JSON.stringify({ models: [{ name: 'standin' }], data: [{ id: 'standin' }] }),
    })
  })
  await shiftedClock(context, WED_0940)
  return { refused, sent }
}

/* ── the gbrain stand-in, as sample-history-185.spec.ts has it: MCP over JSON on this origin's
   /brainstub, pages by slug; here every call is kept, with its Authorization header ── */
interface BrainPage {
  content: string
  tags: string[]
  updatedAt: number
  deletedAt: number | null
}
interface BrainCall {
  path: string
  auth: string
  body: string
}
function standInBrain() {
  const pages = new Map<string, BrainPage>()
  const calls: BrainCall[] = []
  let clock = 0
  const stamp = () => (clock = Math.max(clock + 1000, Date.now()))
  const iso = (ms: number) => new Date(ms).toISOString()
  const text = (t: string) => ({ content: [{ type: 'text', text: t }] })
  const notFound = (slug: string) => ({
    isError: true,
    content: [{ type: 'text', text: JSON.stringify({ error: 'page_not_found', message: slug }) }],
  })
  const tagsOf = (content: string) => {
    const line = content.match(/^---\n[\s\S]*?^tags:\s*\[([^\]]*)\]/m)
    return line
      ? line[1]
          .split(',')
          .map((t) => t.trim().replace(/^"|"$/g, ''))
          .filter(Boolean)
      : []
  }
  const json = (route: Route, id: unknown, result: unknown, headers: Record<string, string> = {}) =>
    route.fulfill({
      status: 200,
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ jsonrpc: '2.0', id, result }),
    })
  async function handler(route: Route) {
    const req = route.request()
    calls.push({
      path: new URL(req.url()).pathname,
      auth: req.headers()['authorization'] ?? '',
      body: req.postData() ?? '',
    })
    if (new URL(req.url()).pathname.endsWith('/health'))
      return route.fulfill({ status: 200, body: 'ok' })
    const rpc = JSON.parse(req.postData() ?? '{}') as {
      id?: unknown
      method?: string
      params?: { name?: string; arguments?: Record<string, unknown> }
    }
    if (rpc.method === 'initialize') return json(route, rpc.id, {}, { 'mcp-session-id': 'e2e' })
    if (rpc.id == null) return route.fulfill({ status: 202, body: '' })
    const name = rpc.params?.name
    const a = rpc.params?.arguments ?? {}
    const slug = String(a.slug ?? '')
    if (name === 'put_page') {
      const content = String(a.content ?? '')
      pages.set(slug, { content, tags: tagsOf(content), updatedAt: stamp(), deletedAt: null })
      return json(route, rpc.id, text(JSON.stringify({ slug, status: 'ok' })))
    }
    if (name === 'get_page') {
      const p = pages.get(slug)
      if (!p) return json(route, rpc.id, notFound(slug))
      const body = p.content.replace(/^---\n[\s\S]*?\n---\n?/, '')
      return json(
        route,
        rpc.id,
        text(
          JSON.stringify({
            slug,
            tags: p.tags,
            compiled_truth: body,
            updated_at: iso(p.updatedAt),
            deleted_at: p.deletedAt == null ? null : iso(p.deletedAt),
          })
        )
      )
    }
    if (name === 'list_pages') {
      const after = typeof a.updated_after === 'string' ? Date.parse(a.updated_after) : -Infinity
      const rows = [...pages.entries()]
        .filter(([, p]) => !a.tag || p.tags.includes(String(a.tag)))
        .filter(([, p]) => a.include_deleted || p.deletedAt == null)
        .filter(([, p]) => p.updatedAt > after)
        .sort(([, x], [, y]) => x.updatedAt - y.updatedAt)
        .slice(0, Number(a.limit ?? 100))
        .map(([s, p]) => ({
          slug: s,
          updated_at: iso(p.updatedAt),
          deleted_at: p.deletedAt == null ? null : iso(p.deletedAt),
          tags: p.tags,
        }))
      return json(
        route,
        rpc.id,
        text(JSON.stringify(a.tag === 'preference' ? rows.map((r) => r.slug) : rows))
      )
    }
    if (name === 'restore_page') {
      const p = pages.get(slug)
      if (!p) return json(route, rpc.id, notFound(slug))
      p.deletedAt = null
      p.updatedAt = stamp()
      return json(route, rpc.id, text(JSON.stringify({ slug, status: 'restored' })))
    }
    return json(route, rpc.id, text('[]'))
  }
  return { calls, handler }
}

/** the chat calls the stand-in was sent */
const turns = (sent: Sent[]) =>
  sent.filter((s) => s.method === 'POST' && /chat\/completions/.test(s.url))

/** the texts of a chat call's user messages, oldest first */
function userTexts(call: Sent): string[] {
  const body = JSON.parse(call.body || '{}') as {
    messages?: { role: string; content: string | { type?: string; text?: string }[] }[]
  }
  return (body.messages ?? [])
    .filter((m) => m.role === 'user')
    .map((m) =>
      typeof m.content === 'string' ? m.content : m.content.map((p) => p.text ?? '').join('')
    )
}
/** the text of a chat call's last user message */
const lastAsk = (call: Sent) => userTexts(call).slice(-1)[0] ?? ''

/** how many times `part` occurs in `text` */
const times = (text: string, part: string) => text.split(part).length - 1

/** page errors and every console line (errors kept apart), from the first load */
function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[], console: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    w.console.push(m.text())
    if (m.type() === 'error') w.consoleErrors.push(m.text())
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

/** Where on this origin `part` is stored: every IndexedDB database and store, read raw (keys
    and values), then local and session storage. Each hit is "<db>/<store>" or "<storage>:<key>". */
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

/** a start of this profile: the week is in and the store hydrated */
async function started(p: Page) {
  await expect(p.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await p.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
}

/** the built app's first start at the shifted clock, past onboarding, quiet hours over the clock;
    with `model`, the stand-in is MEW's model, and the setting is on disk */
async function open(page: Page, model: boolean) {
  await page.goto('/')
  await expect(page.locator('.nx-stage')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: 'Skip all' }).click()
  await expect(page.locator('.ob-scrim')).toHaveCount(0, { timeout: 5_000 })
  await page.waitForFunction(() => (window as unknown as Hooks).__mewHydrated?.() === true)
  await page.evaluate(
    ({ url, model }) =>
      (window as unknown as Hooks).__mewConfigure?.({
        quietHours: { startMin: 9 * 60, endMin: 23 * 60 },
        ...(model ? { modelLocation: 'local', ollamaUrl: url, ollamaModel: 'standin' } : {}),
      }),
    { url: MODEL, model }
  )
  if (model)
    await expect
      .poll(
        async () => {
          const kv = (await stored(page, 'kv')).find((r) => r.key === 'settings')
          const s = (kv?.value ?? {}) as Row
          return `${s.modelLocation} ${s.ollamaUrl}`
        },
        { message: '(precondition) the stand-in is the model, on disk' }
      )
      .toBe(`local ${MODEL}`)
}

/** the seed, proved: the seeded week is stored at the shifted clock, and nothing holds a fixture */
async function seedProved(page: Page) {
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
  expect(await storedTraces(page, TRACE), '(precondition) nothing stored holds a fixture').toEqual(
    []
  )
}

const box = (page: Page) => page.getByLabel('compose message to MEW')
const log = (page: Page) => page.locator('.session-scroll .log')
const held = (page: Page) => log(page).locator('[data-msg]', { hasText: HELD_LINE })
const liveChip = (page: Page, name: RegExp) => page.getByRole('button', { name, disabled: false })

/** a line typed and sent */
async function say(page: Page, line: string) {
  await box(page).click()
  await box(page).fill(line)
  await box(page).press('Enter')
}

/** a line pasted from the clipboard and sent */
async function paste(page: Page, line: string) {
  await box(page).click()
  await box(page).fill('')
  await page.evaluate((t) => navigator.clipboard.writeText(t), line)
  await page.keyboard.press('ControlOrMeta+V')
  await expect(box(page), '(precondition) the paste landed in the chat box').toHaveValue(line)
  await box(page).press('Enter')
}

/** with the model on, an ordinary line reaches the stand-in and its answer shows */
async function modelProved(page: Page, sent: Sent[]) {
  await say(page, PROVE_LINE)
  await expect(
    log(page).locator('[data-msg]').last(),
    '(precondition) the stand-in answers'
  ).toContainText(ANSWER, { timeout: 15_000 })
  expect(turns(sent).length, '(precondition) one chat call so far').toBe(1)
  expect(lastAsk(turns(sent)[0] ?? { method: '', url: '', body: '{}' })).toContain(PROVE_LINE)
}

/** what a held line leaves: MEW's line once with both chips, and no trace anywhere */
async function heldWithoutTrace(page: Page, w: ReturnType<typeof watch>, sent: Sent[], at: string) {
  await expect(held(page), `${at}: MEW says the held line once`).toHaveCount(1, { timeout: 10_000 })
  await expect(box(page), `${at}: the composer is clear`).toHaveValue('')
  await expect(liveChip(page, USE_AS_KEY), `${at}: [use it as my key]`).toHaveCount(1)
  await expect(liveChip(page, SEND_AS_TYPED), `${at}: [send it as typed]`).toHaveCount(1)
  await page.waitForTimeout(2_000) // a write or a call would have gone by now
  expect(await storedTraces(page, TRACE), `${at}: no stored row holds it`).toEqual([])
  expect(
    sent.filter((s) => s.body.includes(TRACE) || s.url.includes(TRACE)).map((s) => s.url),
    `${at}: the model is never sent it`
  ).toEqual([])
  expect(
    w.console.filter((l) => l.includes(TRACE)),
    `${at}: no console line carries it`
  ).toEqual([])
  await expect(
    log(page).getByText(TRACE),
    `${at}: the chat shows no line that holds it`
  ).toHaveCount(0)
}

function clean(at: string, w: ReturnType<typeof watch>, refused: string[]) {
  expect(w.pageErrors, `${at}: page errors`).toEqual([])
  expect(w.consoleErrors, `${at}: console errors`).toEqual([])
  expect(refused, 'requests to any host but this machine').toEqual([])
}

/* ── (6) to (8): the offer in Settings, and the serve key as it is stored ── */

/** the settings as stored on disk (the kv row 'settings') */
const storedSettings = async (p: Page) =>
  ((await stored(p, 'kv')).find((r) => r.key === 'settings')?.value ?? {}) as Row

const toSettings = (p: Page) => p.getByRole('button', { name: 'settings', exact: true }).click()
const backToTheWeek = (p: Page) => p.getByRole('button', { name: /back to your week/ })
/* the row titled Serve key: the field while a key is offered, else the stored key, masked */
const serveRow = (p: Page) =>
  p.locator('.set-row', { has: p.locator('.rt', { hasText: /^Serve key$/ }) })
/* the row's field (aria-label "Serve key" since e223ac4), found by its row, as before it */
const serveField = (p: Page) => serveRow(p).locator('input')
const storedShown = (p: Page) => serveRow(p).locator('button.keyfield')
/** how Settings shows a stored serve key: eight dots and its last four */
const masked = (key: string) => `••••••••${key.slice(-4)}`

/** the brain on, My gbrain at the stand-in, with a serve key already stored, on disk */
async function brainOn(page: Page, brainUrl: string) {
  await page.evaluate((patch) => (window as unknown as Hooks).__mewConfigure?.(patch), {
    brainEnabled: true,
    brainMode: 'endpoint',
    brainUrl,
    brainToken: STORED_SERVE,
  })
  await expect
    .poll(
      async () => {
        const s = await storedSettings(page)
        return `${s.brainEnabled} ${s.brainMode} ${s.brainUrl} ${s.brainToken === STORED_SERVE}`
      },
      { message: '(precondition) the brain is on, My gbrain at the stand-in, a serve key stored' }
    )
    .toBe(`true endpoint ${brainUrl} true`)
}

/** a fresh offer: from the chat box, the gbrain_ key pasted and held (the `n`th held line),
    its [use it as my key] tapped, and Settings' Serve key field open with the key as its draft */
async function offerServeKey(page: Page, n: number, at: string) {
  if (await backToTheWeek(page).count()) await backToTheWeek(page).click()
  await expect(box(page), `${at}: (precondition) the chat box is on screen`).toBeVisible()
  await paste(page, GBRAIN_SHAPE)
  await expect(held(page), `${at}: the key is held`).toHaveCount(n, { timeout: 10_000 })
  await expect(liveChip(page, USE_AS_KEY), `${at}: its line offers it`).toHaveCount(1)
  await liveChip(page, USE_AS_KEY).click()
  await expect(
    serveField(page),
    `${at}: Settings opens the Serve key field with the key as its draft`
  ).toHaveValue(GBRAIN_SHAPE, { timeout: 10_000 })
}

/** a decline wrote nothing: the stored serve key is the one from before, no stored row holds
    the offered key, and no brain call carried it */
async function storedKeyStays(page: Page, calls: BrainCall[], at: string) {
  await page.waitForTimeout(1_500) // a write would have landed by now
  expect((await storedSettings(page)).brainToken, `${at}: the stored serve key stays`).toBe(
    STORED_SERVE
  )
  expect(await storedTraces(page, TRACE), `${at}: no stored row holds the offered key`).toEqual([])
  expect(
    calls.filter((c) => c.auth.includes(TRACE) || c.body.includes(TRACE)).map((c) => c.path),
    `${at}: no brain call carries the offered key`
  ).toEqual([])
}

test.describe('task 194: a key typed or pasted into the chat box is held (the keys law)', () => {
  test.setTimeout(120_000)

  test('a pasted key is held: no stored row, no model call, no backup and no console line holds it', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { refused, sent } = await profile(context)
    const w = watch(page)
    await open(page, true)
    await seedProved(page)
    await modelProved(page, sent)

    await paste(page, OPENAI_SHAPE)
    await heldWithoutTrace(page, w, sent, 'the paste')
    expect(turns(sent).length, 'no chat call for the held line').toBe(1)

    /* a backup exported from Settings has no trace of it */
    await page.getByRole('button', { name: 'settings', exact: true }).click()
    const backup = page.locator('.set-row', { hasText: 'Backup' })
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      backup.getByRole('button', { name: /^download$/i }).click(),
    ])
    const exported = (await readFile(await file.path())).toString('utf8')
    expect(exported, '(precondition) the backup holds the chat').toContain(PROVE_LINE)
    expect(times(exported, TRACE), 'the backup has no trace of the key').toBe(0)
    clean('the paste', w, refused)
  })

  test('[send it as typed] sends exactly that line once', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { refused, sent } = await profile(context)
    const w = watch(page)
    await open(page, true)
    await seedProved(page)
    await modelProved(page, sent)
    await paste(page, OPENAI_SHAPE)
    await heldWithoutTrace(page, w, sent, 'the paste')

    await liveChip(page, SEND_AS_TYPED).click()
    await expect(log(page).locator('[data-msg]').last(), 'the line is answered').toContainText(
      ANSWER,
      {
        timeout: 15_000,
      }
    )
    await page.waitForTimeout(2_000) // a second send would have gone by now
    const calls = turns(sent)
    expect(calls.length, 'one chat call for the line').toBe(2)
    const call = calls[1] ?? { method: '', url: '', body: '{}' }
    expect(lastAsk(call), 'the call asks the line, as typed').toContain(OPENAI_SHAPE)
    expect(
      userTexts(call).reduce((n, t) => n + times(t, OPENAI_SHAPE), 0),
      "the call's user messages carry it once"
    ).toBe(1)
    test.info().annotations.push({
      type: 'the line in the whole call',
      description: `${times(call.body, OPENAI_SHAPE)} time(s), system and context included`,
    })
    const rows = (await stored(page, 'chat')).filter(
      (m) => m.role === 'user' && m.body === OPENAI_SHAPE
    )
    expect(rows, 'the chat stores the line once, as typed').toHaveLength(1)
    await expect(liveChip(page, SEND_AS_TYPED), 'the chip settles after its one tap').toHaveCount(0)
    await expect(liveChip(page, USE_AS_KEY), 'and so does its sibling').toHaveCount(0)

    /* the tap lets that one line through once: the same key sent again is held again */
    await paste(page, OPENAI_SHAPE)
    await expect(held(page), 'the next such line is held again').toHaveCount(2, { timeout: 10_000 })
    await page.waitForTimeout(2_000)
    expect(turns(sent).length, 'and it reaches no model').toBe(2)
    expect(
      (await stored(page, 'chat')).filter((m) => m.role === 'user' && m.body === OPENAI_SHAPE),
      'and no second chat row'
    ).toHaveLength(1)
    clean('the send as typed', w, refused)
  })

  test('[use it as my key] opens the key setup for the provider the shape names, with the key in its field; the tap saves nothing and sends nothing', async ({
    page,
    context,
  }) => {
    const { refused, sent } = await profile(context)
    const w = watch(page)
    await open(page, false)
    await seedProved(page)
    await say(page, OPENAI_SHAPE)
    await heldWithoutTrace(page, w, sent, 'the typed key')

    await liveChip(page, USE_AS_KEY).click()
    /* Settings, the key setup for the provider the shape names (sk- is OpenAI's), at its own
       test step with the key in its field; the owner tests and saves it there */
    await expect(
      page.getByText('Paste & test').first(),
      'the key setup opens at its test step'
    ).toBeVisible({
      timeout: 10_000,
    })
    /* every field labelled for OpenAI's key, read: the setup's field holds the key */
    await expect
      .poll(
        () =>
          page
            .locator('input[aria-label="OpenAI API key"]')
            .evaluateAll((els) => els.map((e) => (e as HTMLInputElement).value)),
        { message: "the key is in OpenAI's field" }
      )
      .toContain(OPENAI_SHAPE)
    await expect(
      page.getByRole('button', { name: /test key/i }).first(),
      "the test is the owner's tap"
    ).toBeVisible()
    const setup = page.getByRole('dialog', { name: 'Set up AI', exact: true })
    await setup.locator('input[aria-label="OpenAI API key"]').press('Escape')
    await expect(setup, 'Escape closes the key setup').toHaveCount(0)
    await expect(
      backToTheWeek(page),
      'Settings, which mounted around the dialog, stays open'
    ).toBeVisible()
    await page.waitForTimeout(2_000)
    expect(await storedTraces(page, TRACE), 'the tap saves nothing').toEqual([])
    expect(sent, 'nothing goes to a model').toEqual([])
    expect(
      w.console.filter((l) => l.includes(TRACE)),
      'no console line carries it'
    ).toEqual([])
    clean('the use as key', w, refused)
  })

  test('every key shape is held on the keyless floor too, with no inbox capture; after a reload the held value is gone', async ({
    page,
    context,
  }) => {
    const { refused, sent } = await profile(context)
    const w = watch(page)
    await open(page, false)
    await seedProved(page)
    const captures = (await stored(page, 'captures')).length

    for (const [i, shape] of [OPENAI_SHAPE, ANTHROPIC_SHAPE, GBRAIN_SHAPE].entries()) {
      await say(page, shape)
      await expect(
        log(page).locator('[data-msg]').last(),
        `shape ${i + 1}: MEW answers with the held line`
      ).toContainText(HELD_LINE, { timeout: 10_000 })
      await expect(liveChip(page, SEND_AS_TYPED).last(), `shape ${i + 1}: its chip`).toBeVisible()
    }
    await page.waitForTimeout(2_000)
    expect(await storedTraces(page, TRACE), 'no stored row holds any of them').toEqual([])
    expect((await stored(page, 'captures')).length, 'no inbox capture is made').toBe(captures)
    expect(sent, 'nothing goes to a model').toEqual([])

    /* a reload: the held values are gone, and nothing can send them */
    await page.reload()
    await started(page)
    await page.waitForTimeout(1_000)
    expect(await storedTraces(page, TRACE), 'after the reload, nothing stored holds them').toEqual(
      []
    )
    await expect(page.getByText(TRACE), 'nothing on screen holds them').toHaveCount(0)

    /* a chip tapped after the reload says the key left with it, and sends nothing */
    await expect(held(page), '(precondition) the held lines are still in the chat').toHaveCount(3)
    await liveChip(page, SEND_AS_TYPED).last().click()
    await expect(
      log(page).locator('[data-msg]').last(),
      'MEW says the key left with the reload'
    ).toContainText(KEY_GONE, { timeout: 10_000 })
    await page.waitForTimeout(1_500)
    expect(await storedTraces(page, TRACE), 'the tap sends and stores nothing').toEqual([])
    expect(sent, 'nothing goes to a model').toEqual([])
    expect(
      w.console.filter((l) => l.includes(TRACE)),
      'no console line carries them'
    ).toEqual([])
    clean('the keyless floor', w, refused)
  })

  test('ordinary lines go through untouched: a long word, a URL and prose that names the sk- prefix', async ({
    page,
    context,
  }) => {
    const { refused, sent } = await profile(context)
    const w = watch(page)
    await open(page, true)
    await seedProved(page)
    await modelProved(page, sent)

    for (const [i, line] of [LONG_WORD, URL_LINE, PREFIX_PROSE].entries()) {
      await say(page, line)
      await expect
        .poll(() => turns(sent).length, { timeout: 15_000, message: `"${line}" reaches the model` })
        .toBe(i + 2)
      await expect(log(page).locator('[data-msg]').last()).toContainText(ANSWER, {
        timeout: 15_000,
      })
      const call = turns(sent)[i + 1] ?? { method: '', url: '', body: '{}' }
      expect(lastAsk(call), `"${line}" is sent word for word`).toContain(line)
    }
    await page.waitForTimeout(1_500)
    expect(turns(sent).length, 'one call a line').toBe(4)
    await expect(held(page), 'no line is held').toHaveCount(0)
    const chat = await stored(page, 'chat')
    for (const line of [LONG_WORD, URL_LINE, PREFIX_PROSE])
      expect(
        chat.filter((m) => m.role === 'user' && m.body === line),
        `"${line}" is stored once, word for word`
      ).toHaveLength(1)
    clean('the ordinary lines', w, refused)
  })

  test('an offered serve key is a draft: Escape, closing Settings and a blank saved keep the stored key; Enter stores it', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { refused, sent } = await profile(context)
    const brain = standInBrain()
    await context.route('**/brainstub/**', brain.handler)
    const w = watch(page)
    await open(page, false)
    await seedProved(page)
    await brainOn(page, `${new URL(page.url()).origin}/brainstub`)

    /* (a) Escape in the field */
    await offerServeKey(page, 1, '(a)')
    await expect
      .poll(() => brain.calls.some((c) => c.path.endsWith('/health')), {
        message: '(precondition) Settings probes the stand-in brain',
      })
      .toBe(true)
    await serveField(page).press('Escape')
    await expect(serveField(page), '(a) Escape settles the offer').toHaveCount(0)
    await expect(storedShown(page), '(a) the row shows the stored key').toHaveText(
      masked(STORED_SERVE)
    )
    await expect(storedShown(page), '(a) focus returns to the stored key').toBeFocused()
    await storedKeyStays(page, brain.calls, '(a) Escape')

    /* (c) closing Settings, the draft in its field */
    await offerServeKey(page, 2, '(c)')
    await backToTheWeek(page).click()
    await expect(box(page), '(c) Settings is closed').toBeVisible()
    await storedKeyStays(page, brain.calls, '(c) closing Settings')

    /* (d) the field cleared, then "save" */
    await offerServeKey(page, 3, '(d)')
    await serveField(page).fill('')
    await serveRow(page).getByRole('button', { name: 'save', exact: true }).click()
    await expect(serveField(page), '(d) the blank saved settles the offer').toHaveCount(0)
    await expect(storedShown(page), '(d) the row shows the stored key').toHaveText(
      masked(STORED_SERVE)
    )
    await storedKeyStays(page, brain.calls, '(d) a blank saved')

    /* (e) Enter in the field: the field's own save act stores the offered key */
    await offerServeKey(page, 4, '(e)')
    await serveField(page).press('Enter')
    await expect
      .poll(async () => (await storedSettings(page)).brainToken, {
        message: '(e) Enter stores the offered key',
      })
      .toBe(GBRAIN_SHAPE)
    await expect(serveField(page), '(e) the offer settles').toHaveCount(0)
    await expect(storedShown(page), '(e) the row shows the offered key, stored').toHaveText(
      masked(GBRAIN_SHAPE)
    )
    expect(sent, 'nothing goes to a model').toEqual([])
    clean('the serve key offer', w, refused)
  })

  test('an offered serve key left in its field: the page left and MEW opened again keeps the stored key', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { refused, sent } = await profile(context)
    const brain = standInBrain()
    await context.route('**/brainstub/**', brain.handler)
    /* another page on this origin, for the owner to go to */
    await context.route('**/__elsewhere', (route) =>
      route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>elsewhere</title>' })
    )
    const w = watch(page)
    await open(page, false)
    await seedProved(page)
    await brainOn(page, `${new URL(page.url()).origin}/brainstub`)

    /* (b) a click elsewhere: the field loses focus, its draft stays, and nothing is written */
    await offerServeKey(page, 1, '(b)')
    await serveRow(page).locator('.rt').click()
    await expect(page.locator('input:focus'), '(b) the field has lost focus').toHaveCount(0)
    await storedKeyStays(page, brain.calls, '(b) a click elsewhere')
    await expect(serveField(page), '(b) the draft stays on screen').toHaveValue(GBRAIN_SHAPE)

    /* then another page, then MEW again */
    await page.goto('/__elsewhere')
    await expect(page, '(precondition) the other page is open').toHaveTitle('elsewhere')
    await page.goto('/')
    await started(page)
    await storedKeyStays(page, brain.calls, '(b) the page left and MEW opened again')
    await toSettings(page)
    await expect(storedShown(page), '(b) the row shows the stored key').toHaveText(
      masked(STORED_SERVE)
    )
    await expect(serveField(page), '(b) the offer left with the page').toHaveCount(0)
    expect(sent, 'nothing goes to a model').toEqual([])
    clean('the draft left in its field', w, refused)
  })

  test("with the brain off, a brain key's offer says where it goes and that it waits until a reload", async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { refused, sent } = await profile(context)
    const w = watch(page)
    await open(page, false)
    await seedProved(page)
    const before = await storedSettings(page)
    expect(before.brainEnabled, '(precondition) the brain is off').toBe(false)

    await paste(page, GBRAIN_SHAPE)
    await expect(held(page), 'the key is held').toHaveCount(1, { timeout: 10_000 })
    await liveChip(page, USE_AS_KEY).click()
    await expect(
      serveRow(page).locator('.rs'),
      'the Serve key row says where the key goes, and that it waits'
    ).toHaveText(BRAIN_KEY_WAITS, { timeout: 10_000 })
    await expect(serveField(page), 'and holds no field while the brain is off').toHaveCount(0)
    await page.waitForTimeout(1_500) // a write would have landed by now
    expect((await storedSettings(page)).brainToken, 'the stored serve key is as it was').toBe(
      before.brainToken
    )
    expect(await storedTraces(page, TRACE), 'no stored row holds the offered key').toEqual([])

    /* a reload lets it go */
    await page.reload()
    await started(page)
    await toSettings(page)
    await expect(
      page.locator('.rt', { hasText: /^Brain$/ }),
      '(precondition) Settings is open'
    ).toBeVisible()
    await expect(serveRow(page), 'after the reload, no Serve key row waits').toHaveCount(0)
    expect(await storedTraces(page, TRACE), 'nothing stored holds it').toEqual([])
    expect(sent, 'nothing goes to a model').toEqual([])
    clean('the offer with the brain off', w, refused)
  })

  test('a Claude sign-in token is held with its own line, which offers [send it as typed] alone', async ({
    page,
    context,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const { refused, sent } = await profile(context)
    const w = watch(page)
    await open(page, true)
    await seedProved(page)
    await modelProved(page, sent)

    const signIns = log(page).locator('[data-msg]', { hasText: SIGN_IN_LINE })
    for (const [i, token] of SIGN_IN_SHAPES.entries()) {
      await paste(page, token)
      await expect(signIns, `token ${i + 1}: MEW says the sign-in token's line`).toHaveCount(
        i + 1,
        { timeout: 10_000 }
      )
      const row = signIns.nth(i)
      await expect(
        row.getByRole('button', { name: SEND_AS_TYPED, disabled: false }),
        `token ${i + 1}: its line offers [send it as typed]`
      ).toHaveCount(1)
      await expect(
        row.getByRole('button', { name: USE_AS_KEY }),
        `token ${i + 1}: and no [use it as my key]`
      ).toHaveCount(0)
      await expect(box(page), `token ${i + 1}: the composer is clear`).toHaveValue('')
    }
    await expect(held(page), "neither is said as a key of MEW's own").toHaveCount(0)
    await page.waitForTimeout(2_000) // a write or a call would have gone by now
    expect(await storedTraces(page, TRACE), 'no stored row holds either').toEqual([])
    expect(turns(sent).length, 'no chat call for either').toBe(1)
    expect(
      sent.filter((s) => s.body.includes(TRACE) || s.url.includes(TRACE)).map((s) => s.url),
      'the model is never sent either'
    ).toEqual([])
    expect(
      w.console.filter((l) => l.includes(TRACE)),
      'no console line carries either'
    ).toEqual([])
    await expect(log(page).getByText(TRACE), 'the chat shows neither').toHaveCount(0)
    clean('the sign-in tokens', w, refused)
  })
})
