/* PR #358 (task 185): the sample history 2026.9.0 started a profile with stays on this device. Its
   browser walk: a profile shaped as 2026.9.0 left it opens on the RC with a brain connected; the owner
   answers the once-only ask ("keep it in my brain"); the move sends the owner's history and none of
   the sample's; one line says so, with its one tap. A second start says nothing new; the tap sends
   them too. The store's rows are sample-history-185.test.ts and sampleHistory.test.ts; these drive the
   same through the built app, keyless, with a gbrain stand-in that records every page MEW writes.

   The profile: the RC boots once (the tables at its schema), then, with MEW closed (a same-origin
   blank page), the tables are given 2026.9.0's content:
   - memory: the 54 rows 2026.9.0's seed wrote for a first run on Monday 2026-09-21 at 08:50, made
     here by that seed's own code (state/seed.ts at 36f1736: the three earlier weeks; a Monday morning
     first run writes nothing for its own week), with its plain ids; and 4 rows of the owner's own,
     "Grant draft" checked off at their own moments after the first run;
   - the audit trail: 2026.9.0's first-load row ('migrate', schema v3), 5 ms before the first run;
   - settings: 2026.9.0's DEFAULT_SETTINGS (36f1736) with onboarding seen and a brain connected (the
     stand-in at this origin's /brainstub; 2026.9.0 had no brainRecords, so the RC asks once).
   The blocks and chat stay as the RC's boot left them. The clock: Wednesday 2026-09-30 09:40, on a
   shifted Date set by an init script, so the connect's 30-day backfill reaches the sample's last
   week. Every host but this one is refused. Written by ui-tester-putback while local runs were
   paused: CI's e2e job is its first run. */

import {
  test,
  expect,
  type BrowserContext,
  type Locator,
  type Page,
  type Route,
} from '@playwright/test'
import { boot } from './helpers'

const FIRST_RUN = { y: 2026, m: 9, d: 21, h: 8, min: 50 } // a Monday
const SAMPLE_COUNT = 54
/* the words, exact (domain/sampleHistory.ts at 1bce570: keptLine, sendChoice, sentLine; store.ts:
   the once-only ask's chip) */
const KEPT_LINE = `${SAMPLE_COUNT} sample entries an earlier MEW started you with stay on this device, so your brain holds your own history.`
const SENT_LINE = `Done: the ${SAMPLE_COUNT} sample entries go to your brain too.`
const SEND = 'send them too'
const YES = 'keep it in my brain'
const ASK = /^Shall your gbrain be where I keep my memory\?/
/* the days the sample alone fills (the seed's three earlier weeks, Monday to Friday) */
const SAMPLE_DAYS = ['2026-08-31', '2026-09-07', '2026-09-14'].flatMap((mon) =>
  [0, 1, 2, 3, 4].map((i) => {
    const d = new Date(`${mon}T12:00:00`)
    d.setDate(d.getDate() + i)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  })
)
const OWN_DAYS = ['2026-09-21', '2026-09-22', '2026-09-24', '2026-09-28']

/** 2026.9.0's DEFAULT_SETTINGS (types.ts at 36f1736), secrets blank */
const SETTINGS_2026_9_0 = {
  calendars: [],
  matrix: {},
  pet: 'cat',
  themeMode: 'carbon',
  uiFont: 'hanken',
  browserMirror: true,
  quietHours: { startMin: 18 * 60 + 30, endMin: 8 * 60 + 30 },
  plannableHours: { startMin: 8 * 60, endMin: 22 * 60 + 30 },
  briefMin: 8 * 60 + 30,
  wrapMin: 17 * 60 + 30,
  weeklyRitualMin: 17 * 60,
  sustenance: 'on',
  sustenanceMeals: {
    lunch: { startMin: 12 * 60, endMin: 14 * 60, durationMin: 45 },
    dinner: { startMin: 18 * 60 + 30, endMin: 20 * 60 + 30, durationMin: 60 },
  },
  showScience: true,
  showReasoning: false,
  modelLocation: 'remote',
  remoteProvider: 'anthropic',
  anthropicKey: '',
  anthropicModel: 'claude-sonnet-5',
  openaiKey: '',
  openaiModel: 'gpt-5.4-mini',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'llama3.2',
  googleClientId: '',
  overnightConsolidation: true,
  mewName: 'Pixie',
  brainEnabled: false,
  brainUrl: 'http://localhost:3131',
  brainToken: '',
  brainMode: 'endpoint',
  brainScope: 'mew',
  quickCaptureMode: 'open',
  globalCaptureHotkey: 'CmdOrCtrl+Shift+C',
  planMode: 'auto',
  hasSeenOnboarding: false,
  meetingBufferMin: 0,
  energyFit: 'on',
  estimateAutosize: 'off',
}

interface Row {
  id: string
  role: string
  body?: string
  ts: number
}
interface MemoryRow {
  id: string
  kind: string
  dayKey: string
  ts: number
  sample?: boolean
}

/* ── the gbrain stand-in: MCP over JSON on this origin's /brainstub (the shipped CSP's connect-src
   lets the web build reach 'self'), pages by slug, every page put recorded ── */
interface BrainPage {
  content: string
  tags: string[]
  updatedAt: number
  deletedAt: number | null
}
function standInBrain() {
  const pages = new Map<string, BrainPage>()
  const puts: { slug: string; content: string }[] = []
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
      puts.push({ slug, content })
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
  return { pages, puts, handler }
}

/** the profile's IndexedDB ("mew"), read-only: a table, or the kv row 'settings' */
function table<T>(p: Page, name: 'chat' | 'memory'): Promise<T[]> {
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
const settings = (p: Page) =>
  p.evaluate(
    () =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            resolve((get.result?.value ?? {}) as Record<string, unknown>)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
const chat = async (p: Page) => (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)
const said = async (p: Page, body: string | RegExp) =>
  (await chat(p)).filter((m) =>
    typeof body === 'string' ? m.body === body : body.test(m.body ?? '')
  )

function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
async function localOnly(context: BrowserContext, brain: ReturnType<typeof standInBrain>) {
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
  await context.route('**/brainstub/**', brain.handler)
  return refused
}
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 30, 9, 40, 0, 0)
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

/** With MEW closed: the profile as 2026.9.0 left it (see the head of this file). The sample ids and
    the owner's ids. */
async function make2026_9Profile(page: Page, brainUrl: string) {
  await expect.poll(async () => (await settings(page)).hasSeenOnboarding).toBe(true)
  await page.goto('/__blank')
  const ids = await page.evaluate(
    ({ first, base, brainUrl, ownDays }) =>
      new Promise<{ sample: string[]; own: string[] }>((resolve, reject) => {
        /* 2026.9.0's helpers (domain/time.ts at 36f1736), local time */
        const pad = (n: number) => String(n).padStart(2, '0')
        const keyOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
        const fromKey = (k: string) => {
          const [y, m, d] = k.split('-').map(Number)
          return new Date(y, m - 1, d)
        }
        const addDays = (k: string, n: number) => {
          const d = fromKey(k)
          d.setDate(d.getDate() + n)
          return keyOf(d)
        }
        const uid = () =>
          Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
        const H = (h: number) => Math.round(h * 60)
        const tsAt = (k: string, hour: number) => {
          const d = fromKey(k)
          d.setHours(hour, 0, 0, 0)
          return d.getTime()
        }
        const tsAtMin = (k: string, min: number) => {
          const d = fromKey(k)
          d.setHours(0, min, 0, 0)
          return d.getTime()
        }
        /* state/seed.ts at 36f1736, its memory rows for a first run on a Monday at 08:50: the week's
           own part writes none (no earlier day this week, no block of today ended yet), so these are
           its "three earlier weeks of history", as written there */
        const firstRun = new Date(first.y, first.m - 1, first.d, first.h, first.min, 0, 0)
        const week0 = keyOf(firstRun)
        const memory: Record<string, unknown>[] = []
        const deepHours = [5, 5.5, 6, 5.5, 5]
        for (let w = 1; w <= 3; w++) {
          const mon = addDays(week0, -7 * w)
          for (let d = 0; d < 5; d++) {
            const key = addDays(mon, d)
            const deepStart = 9 * 60
            const deepEnd = deepStart + H(deepHours[d])
            memory.push({
              id: uid(),
              ts: tsAtMin(key, deepEnd + 20),
              kind: 'completed',
              dayKey: key,
              tag: 'work',
              plannedMin: H(deepHours[d]),
              deep: true,
              title: 'Deep work',
              startMin: deepStart,
              endMin: deepEnd,
            })
            const lateHolds = d <= 1
            memory.push({
              id: uid(),
              ts: tsAtMin(key, lateHolds ? 16 * 60 + 15 : 18 * 60),
              kind: lateHolds ? 'completed' : 'rolled',
              dayKey: key,
              tag: 'work',
              plannedMin: 45,
              deep: false,
              title: d === 4 ? 'Q3 deck — polish' : 'Inbox sweep',
              startMin: 15 * 60 + 30,
              endMin: 16 * 60 + 15,
            })
            if (d >= 2) {
              memory.push({ id: uid(), ts: tsAtMin(key, 15 * 60 + 40), kind: 'drift', dayKey: key })
            }
            memory.push({
              id: uid(),
              ts: tsAt(key, 21),
              kind: d === 2 && w === 1 ? 'rest_skipped' : 'rest_kept',
              dayKey: key,
            })
          }
        }
        const sample = memory.map((e) => String(e.id))
        /* the owner's own: a block checked off at their own moments */
        const own = ownDays.map((key) => {
          const at = fromKey(key)
          at.setHours(11, 7, 41, 309)
          return {
            id: uid(),
            ts: at.getTime(),
            kind: 'completed',
            dayKey: key,
            tag: 'work',
            plannedMin: 60,
            deep: true,
            title: 'Grant draft',
            startMin: 10 * 60,
            endMin: 11 * 60,
          }
        })
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction(['memory', 'auditLog', 'kv'], 'readwrite')
          const mem = tx.objectStore('memory')
          mem.clear()
          for (const e of [...memory, ...own]) mem.put(e)
          /* 2026.9.0's first load: its audit row, just before the seed ran */
          tx.objectStore('auditLog').put({
            id: `${firstRun.getTime() - 5}-v3first`,
            version: 3,
            timestamp: firstRun.getTime() - 5,
            action: 'migrate',
            details: 'schema now at v3 (first run on this version)',
          })
          tx.objectStore('kv').put({
            key: 'settings',
            value: {
              ...base,
              hasSeenOnboarding: true,
              brainEnabled: true,
              brainUrl,
              brainToken: 'e2e-synthetic-token',
            },
          })
          tx.oncomplete = () => {
            db.close()
            resolve({ sample, own: own.map((e) => e.id) })
          }
          tx.onerror = () => {
            db.close()
            reject(tx.error)
          }
        }
      }),
    { first: FIRST_RUN, base: SETTINGS_2026_9_0, brainUrl, ownDays: OWN_DAYS }
  )
  expect(ids.sample, "2026.9.0's seed on a Monday morning first run").toHaveLength(SAMPLE_COUNT)
  return ids
}
async function open(page: Page) {
  await page.goto('/')
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
}
const marked = async (p: Page) =>
  (await table<MemoryRow>(p, 'memory'))
    .filter((e) => e.sample)
    .map((e) => e.id)
    .sort()
/** the chat row whose body (its paragraph: the row's text starts with "mew ❯") holds `text` */
const lineWith = (p: Page, text: string | RegExp): Locator =>
  p.locator('.session-scroll [data-msg]', { has: p.locator('p', { hasText: text }) }).last()
const chipIn = (r: Locator, label: string) => r.getByRole('button', { name: `choose ${label}` })

/** what the brain was sent: the slugs, and which of `ids` any page carries */
const carried = (puts: { content: string }[], ids: string[]) =>
  ids.filter((id) => puts.some((p) => p.content.includes(id)))
const slugs = (brain: ReturnType<typeof standInBrain>) => [
  ...new Set(brain.puts.map((p) => p.slug)),
]

test.describe('#358: the sample history 2026.9.0 started a profile with stays on this device (the browser walk)', () => {
  test.describe.configure({ timeout: 150_000 })
  let errs: ReturnType<typeof watch>
  let refused: string[]
  let brain: ReturnType<typeof standInBrain>
  let ids: { sample: string[]; own: string[] }
  test.beforeEach(async ({ context, page }) => {
    brain = standInBrain()
    refused = await localOnly(context, brain)
    await wednesday(context)
    errs = watch(page)
    await boot(page, { at: '' })
    const brainUrl = `${new URL(page.url()).origin}/brainstub`
    ids = await make2026_9Profile(page, brainUrl)
    await open(page)

    /* the start's pass marks the 54 on this device, and only them */
    await expect
      .poll(() => marked(page), { message: 'the sample rows are marked on disk', timeout: 20_000 })
      .toEqual([...ids.sample].sort())
    expect((await table<MemoryRow>(page, 'memory')).length, 'every row stays').toBe(
      SAMPLE_COUNT + ids.own.length
    )

    /* the once-only ask (2026.9.0 had no brainRecords), and the owner's yes */
    await expect(lineWith(page, ASK)).toBeVisible({ timeout: 15_000 })
    await chipIn(lineWith(page, ASK), YES).click()
    await expect
      .poll(() => brain.pages.has('mew/meta'), { message: 'the move is done', timeout: 30_000 })
      .toBe(true)
    await expect
      .poll(async () => (await said(page, KEPT_LINE)).length, {
        message: 'the line',
        timeout: 15_000,
      })
      .toBe(1)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })

  test("the move sends the owner's history and none of the sample's; one line says so, with its one tap; a second start says nothing new", async ({
    page,
  }) => {
    /* the owner's rows went, each on its own day's page */
    await expect
      .poll(() => carried(brain.puts, ids.own), { message: "the owner's rows on the brain" })
      .toEqual(ids.own)
    /* none of the sample's, and no page for a day the sample alone fills, nor for its titles */
    expect(carried(brain.puts, ids.sample), 'no sample row on any page').toEqual([])
    expect(
      slugs(brain).filter((s) => SAMPLE_DAYS.some((d) => s.includes(d))),
      'no page for a sample-only day'
    ).toEqual([])
    expect(
      slugs(brain).filter((s) => /(^|\/)(deep-work|inbox-sweep|q3-deck-polish)$/.test(s)),
      "no page for the sample's titles (the connect's backfill)"
    ).toEqual([])
    expect(
      OWN_DAYS.filter((d) => !slugs(brain).some((s) => s.startsWith(`mew/log/${d}-`))),
      "a page for each of the owner's days"
    ).toEqual([])

    /* the line: once, positive, its one tap */
    const line = lineWith(page, KEPT_LINE)
    await expect(line).toBeVisible()
    await expect(line.locator('.chip-choices button'), 'one tap').toHaveCount(1)
    await expect(chipIn(line, SEND)).toBeEnabled()
    expect(await marked(page), 'the sample rows stay here, marked').toEqual([...ids.sample].sort())

    /* a second start: nothing new is said, the rows stay here, and none goes */
    const sent = brain.puts.length
    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await page.waitForTimeout(5_000)
    expect(await said(page, KEPT_LINE), 'one line, still').toHaveLength(1)
    expect(await said(page, ASK), 'the ask, once').toHaveLength(1)
    expect(await marked(page)).toEqual([...ids.sample].sort())
    expect(carried(brain.puts.slice(sent), ids.sample), 'none after the second start').toEqual([])
    expect(carried(brain.puts, ids.sample)).toEqual([])
  })

  test('the one tap, "send them too", sends them as the owner\'s, once, and a later start leaves them so', async ({
    page,
  }) => {
    /* the start and the move (up to about 80 s), the send's minute below, a reload */
    test.setTimeout(240_000)
    await chipIn(lineWith(page, KEPT_LINE), SEND).click()
    await expect.poll(async () => (await said(page, SENT_LINE)).length).toBe(1)
    await expect.poll(() => marked(page), { message: 'the marks let go' }).toEqual([])
    await expect.poll(async () => (await settings(page)).sampleSent).toBe(true)
    /* a day's page is a log page: the outbox holds it a minute from its first mark before the
       drain sends it (memorySync.ts LOG_DEBOUNCE_MS = 60_000; brainOutbox.ts arms a timer at the
       row's dueAt), so the first put comes about 60 s after the tap, plus the drain */
    await expect
      .poll(() => carried(brain.puts, ids.sample).length, {
        message: 'every sample row reaches the brain',
        timeout: 120_000,
      })
      .toBe(SAMPLE_COUNT)

    await page.reload()
    await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await page.waitForTimeout(5_000)
    expect(await marked(page), 'a later start marks nothing again').toEqual([])
    expect(await said(page, KEPT_LINE), 'and says nothing again').toHaveLength(1)
    expect(await said(page, SENT_LINE)).toHaveLength(1)
  })
})
