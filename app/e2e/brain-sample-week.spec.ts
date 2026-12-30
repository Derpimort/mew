/* Task 213, case 6 (SWEEP 12): the sample week never reaches the brain; the owner's first change
   does, and seed rows never do (task 108, #314, #328's print, round 284). Written by
   ui-tester-focus while local runs were paused: CI's e2e job is its first run.

   The brain is a stand-in on MEW's own origin (brain-chunk.spec.ts says why that path), grown into
   a small page store: it answers every MCP call the way gbrainHttp.ts reads as success (a JSON-RPC
   result without isError; get_page of a page it lacks answers page_not_found) and records each
   call's arguments. The brain is turned on before the owner says anything. Its records ask stays
   unanswered, so the outbox stays off (brainSync.ts brainRecordsWanted: a gbrain of your own on
   the web keeps memory on the device until you say yes). What reaches the brain then is the
   senses: pages, timeline entries, links and recall queries, which lazyBrain.ts holds back while
   the gate is shut (store.ts brainHears).

   The clock is one shifted Date for every load of the page, 09:40 today (two-tabs-delta.spec.ts),
   so the reload does not move it back. Every request to a host other than this machine is refused
   and counted. */

import { test, expect, type BrowserContext, type Page } from '@playwright/test'
import { boot } from './helpers'

const BRAIN_PATH = '/brainstub'
const ASK = 'Shall your gbrain be where I keep my memory?'
const MEMO = /investor[ -]memo/i
/* what carries the week (task 108's list: a page, a timeline entry, a link, a recall query) */
const CONTENT = new Set([
  'put_page',
  'add_timeline_entry',
  'add_link',
  'query',
  'search',
  'get_links',
])
const WRITES = new Set(['put_page', 'add_timeline_entry', 'add_link', 'restore_page'])
/* every title state/seed.ts gives a block or a history row at d1f9365, as the brain's pages name
   them (senses.ts blockEventPage keeps the part before '—'); 'Deep work', 'Inbox sweep' and
   'Q3 deck' are also the titles of the seed's history rows */
const SEED_TITLES = [
  'Q3 deck',
  'Team standup',
  'Lunch, away from screen',
  'Reply to Sam',
  'Walk',
  'Rest',
  'Spec review',
  'Q3 deck v2',
  'Stretch',
  'Roadmap draft',
  '1:1 with Dana',
  'Gym',
  'Inbox sweep',
  'Groceries',
  'Reading',
  'Sprint planning',
  'Feature work',
  'Code review',
  'Run',
  'Deep work',
]
const slugOf = (t: string) =>
  t
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
const escaped = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const SEED_MARKS = SEED_TITLES.flatMap((t) => [
  { name: t, re: new RegExp(`\\b${escaped(t)}\\b`) },
  { name: `task/${slugOf(t)}`, re: new RegExp(`task/${slugOf(t)}\\b`) },
])

const say = (...parts: unknown[]) => console.log('[213 case 6]', ...parts)

/** One clock for every load of the page: 09:40 today, running. Answers today's day key and the
    same clock on this side (the stand-in dates its pages by it). */
async function nineForty(context: BrowserContext) {
  const t0 = Date.now()
  const at = new Date(t0)
  at.setHours(9, 40, 0, 0)
  const shift = at.getTime() - t0
  await context.addInitScript({
    content: `(() => {
  const Real = Date
  const now = () => Real.now() + ${shift}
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
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    today: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`,
    now: () => Date.now() + shift,
  }
}

/** every request to a host other than this machine, refused */
async function blockOtherHosts(context: BrowserContext) {
  const refused: string[] = []
  await context.route(/^https?:\/\/(?!localhost[:/]|127\.0\.0\.1[:/])/, (route) => {
    refused.push(route.request().url())
    return route.abort('blockedbyclient')
  })
  return refused
}

interface Call {
  seq: number
  /** 'initialize', 'notifications/initialized', or the tool's name */
  tool: string
  args: Record<string, unknown>
  /** the arguments' string values, one per line: what the checks read */
  text: string
}
interface Stored {
  content: string
  tags: string[]
  type?: string
  updatedAt: string
  deletedAt: string | null
}

const valuesOf = (v: unknown): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.flatMap(valuesOf)
      : v && typeof v === 'object'
        ? Object.values(v).flatMap(valuesOf)
        : v == null
          ? []
          : [String(v)]

/** a page's frontmatter: a record's tags are JSON strings, a sense's bare words */
function front(content: string): { tags: string[]; type?: string } {
  const head = /^---\n([\s\S]*?)\n---/.exec(content)?.[1] ?? ''
  const bare = (s: string) => s.trim().replace(/^"(.*)"$/, '$1')
  const tags = /^tags:\s*\[(.*)\]\s*$/m.exec(head)?.[1] ?? ''
  const type = /^type:\s*(.+)$/m.exec(head)?.[1]
  return {
    tags: tags.split(',').map(bare).filter(Boolean),
    type: type ? bare(type) : undefined,
  }
}

/** The stand-in brain: a page store behind gbrain's MCP calls, on MEW's own origin. */
async function standInBrain(context: BrowserContext, now: () => number) {
  const brain = { calls: [] as Call[], pages: new Map<string, Stored>(), health: 0, lost: 0 }
  let last = 0
  const stamp = () => new Date((last = Math.max(last + 1, now()))).toISOString()
  const text = (body: string, isError = false) => ({
    content: [{ type: 'text', text: body }],
    ...(isError ? { isError: true } : {}),
  })
  const missing = (slug: string) =>
    text(JSON.stringify({ error: 'page_not_found', message: `page not found: ${slug}` }), true)
  const answer = (tool: string, a: Record<string, unknown>) => {
    const slug = typeof a.slug === 'string' ? a.slug : ''
    switch (tool) {
      case 'put_page': {
        const content = String(a.content ?? '')
        brain.pages.set(slug, { content, ...front(content), updatedAt: stamp(), deletedAt: null })
        return text(JSON.stringify({ slug, status: 'ok' }))
      }
      case 'get_page': {
        const p = brain.pages.get(slug)
        if (!p || p.deletedAt) return missing(slug)
        return text(
          JSON.stringify({
            slug,
            type: p.type,
            tags: p.tags,
            content: p.content,
            updated_at: p.updatedAt,
            deleted_at: null,
          })
        )
      }
      case 'list_pages': {
        const tag = typeof a.tag === 'string' ? a.tag : null
        const after = typeof a.updated_after === 'string' ? a.updated_after : null
        const limit = typeof a.limit === 'number' ? a.limit : 100
        const rows = [...brain.pages.entries()]
          .filter(
            ([, p]) =>
              (!tag || p.tags.includes(tag)) &&
              (!after || p.updatedAt > after) &&
              (a.include_deleted === true || !p.deletedAt)
          )
          .sort(([, x], [, y]) => x.updatedAt.localeCompare(y.updatedAt))
          .slice(0, limit)
          .map(([s, p]) => ({
            slug: s,
            type: p.type,
            updated_at: p.updatedAt,
            deleted_at: p.deletedAt,
          }))
        return text(JSON.stringify(rows))
      }
      case 'restore_page': {
        const p = brain.pages.get(slug)
        if (!p) return missing(slug)
        p.deletedAt = null
        return text(JSON.stringify({ slug, status: 'ok' }))
      }
      case 'query':
      case 'search':
      case 'get_links':
        return text('[]')
      default:
        return text(JSON.stringify({ status: 'ok' }))
    }
  }
  await context.route(`**${BRAIN_PATH}/**`, async (route) => {
    const req = route.request()
    const path = new URL(req.url()).pathname
    if (path === `${BRAIN_PATH}/health`) {
      brain.health++
      return route.fulfill({ status: 200, body: 'ok' })
    }
    if (path !== `${BRAIN_PATH}/mcp` || req.method() !== 'POST')
      return route.fulfill({ status: 404, body: '' })
    let rpc: {
      id?: number
      method?: string
      params?: { name?: string; arguments?: Record<string, unknown> }
    } = {}
    try {
      rpc = req.postDataJSON() ?? {}
    } catch {
      /* not JSON: recorded as a call with no tool */
    }
    const args = rpc.params?.arguments ?? {}
    const tool = rpc.method === 'tools/call' ? (rpc.params?.name ?? '') : (rpc.method ?? '')
    brain.calls.push({ seq: brain.calls.length + 1, tool, args, text: valuesOf(args).join('\n') })
    if (rpc.method === 'initialize')
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json', 'mcp-session-id': 'e2e-brain' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: rpc.id,
          result: {
            protocolVersion: '2025-03-26',
            capabilities: { tools: {} },
            serverInfo: { name: 'e2e-brain', version: '0' },
          },
        }),
      })
    if (rpc.method !== 'tools/call') return route.fulfill({ status: 202, body: '' })
    try {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ jsonrpc: '2.0', id: rpc.id, result: answer(tool, args) }),
      })
    } catch {
      brain.lost++ // the page gave up on the call before its answer
    }
  })
  return brain
}

const brief = (c: Call) =>
  `${c.seq} ${c.tool} ${String(c.args.slug ?? c.args.from ?? c.args.query ?? '')}`.trim()
const seedIn = (c: Call) =>
  SEED_MARKS.filter((m) => m.re.test(c.text)).map((m) => `${brief(c)}: ${m.name}`)
const daysBefore = (c: Call, today: string) =>
  (c.text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [])
    .filter((d) => d < today)
    .map((d) => `${brief(c)}: ${d}`)

function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

const ready = async (p: Page) => {
  await expect(p.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(p.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(p.locator('.ob-scrim')).toHaveCount(0)
}

/** one IndexedDB read of a table or of the settings row */
function idb<T>(p: Page, store: 'chat' | 'kv', key?: string): Promise<T> {
  return p.evaluate(
    ([store, key]) =>
      new Promise<T>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const os = db.transaction(store, 'readonly').objectStore(store)
          const get = key ? os.get(key) : os.getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as T)
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    [store, key] as const
  )
}
interface SettingsRow {
  value?: { brainEnabled?: boolean; brainUrl?: string; brainRecords?: boolean; seedPrint?: string }
}
const settingsOf = async (p: Page) => (await idb<SettingsRow>(p, 'kv', 'settings'))?.value ?? {}
const userLines = async (p: Page) =>
  (await idb<{ role?: string }[]>(p, 'chat')).filter((m) => m.role === 'user').length

/** a turn told in the composer, and MEW's answer to it on screen */
async function tell(p: Page, words: string, answer: RegExp) {
  const box = p.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(words)
  await box.press('Enter')
  await expect(
    p.locator('.session-scroll .log').getByText(answer).first(),
    `SPEC: MEW answers "${words}" keyless`
  ).toBeVisible({ timeout: 10_000 })
}

/** wait until `count` has held still for `quietMs`; answers the count */
async function settled(p: Page, count: () => number, quietMs: number, timeoutMs: number) {
  const until = performance.now() + timeoutMs
  let seen = count()
  let since = performance.now()
  while (performance.now() < until) {
    await p.waitForTimeout(200)
    const n = count()
    if (n !== seen) {
      seen = n
      since = performance.now()
    } else if (performance.now() - since >= quietMs) return n
  }
  throw new Error(`SPEC: the brain's calls never held still for ${quietMs} ms`)
}

test.describe('task 213 case 6: the sample week and the brain (task 108)', () => {
  test.describe.configure({ timeout: 60_000 })

  test("the sample week sends nothing to the brain, before or after a reload; the owner's block does", async ({
    context,
    page,
  }) => {
    const started = performance.now()
    const refused = await blockOtherHosts(context)
    const { today, now } = await nineForty(context)
    const brain = await standInBrain(context, now)
    const errs = watch(page)
    await boot(page, { at: '' })
    const brainUrl = new URL(BRAIN_PATH, page.url()).href
    await page.evaluate(
      (url) => window.__mewConfigure?.({ brainEnabled: true, brainUrl: url }),
      brainUrl
    )

    /* the seed: the brain on and answering, the week the untouched sample */
    await expect(
      page.locator('.session-scroll [data-msg]', { hasText: ASK }),
      'SPEC: the brain is on (MEW asks once about its records)'
    ).toHaveCount(1, { timeout: 15_000 })
    await expect
      .poll(() => brain.calls.filter((c) => c.tool === 'list_pages').length, {
        message: "SPEC: the stand-in answers the brain (the rules' read reached it)",
        timeout: 10_000,
      })
      .toBeGreaterThan(0)
    const first = await settingsOf(page)
    expect(first.brainEnabled, 'SPEC: the brain is on in storage').toBe(true)
    expect(first.brainUrl, 'SPEC: at the stand-in').toBe(brainUrl)
    expect(first.brainRecords, 'SPEC: the records ask is unanswered').toBeUndefined()
    expect(first.seedPrint, 'SPEC: the sample week is untouched (its print is kept)').toBeTruthy()
    expect(await userLines(page), 'SPEC: the owner has said nothing yet').toBe(0)

    /* wait, reload, wait: the print read back from IndexedDB keeps the gate shut */
    await page.waitForTimeout(3_000)
    const beforeReload = brain.calls.length
    await page.reload()
    await ready(page)
    await expect
      .poll(() => brain.calls.slice(beforeReload).filter((c) => c.tool === 'list_pages').length, {
        message: 'SPEC: after the reload the brain is still on and asked',
        timeout: 10_000,
      })
      .toBeGreaterThan(0)
    expect((await settingsOf(page)).seedPrint, 'SPEC: the print came back from IndexedDB').toBe(
      first.seedPrint
    )
    await page.waitForTimeout(3_000)

    const sample = [...brain.calls]
    say('the sample week, before and after the reload:', sample.map(brief))
    expect(
      sample.filter((c) => CONTENT.has(c.tool)).map(brief),
      "APP: a page, timeline entry, link or recall query reached the brain from the sample week (task 108's gate)"
    ).toEqual([])
    expect(sample.flatMap(seedIn), 'APP: a seed title reached the brain').toEqual([])

    /* the owner's first change makes the week theirs: the gate opens */
    const mark = brain.calls.length
    await tell(page, 'block 1h for the investor memo today', /held for .*investor memo/i)
    await expect
      .poll(() => brain.calls.slice(mark).filter((c) => MEMO.test(c.text)).length, {
        message: "APP: the owner's block reached the brain (the gate opened at their change)",
        timeout: 10_000,
      })
      .toBeGreaterThan(0)
    await tell(page, 'done with the investor memo', /Marked investor memo done/i)
    await expect
      .poll(
        () => brain.calls.slice(mark).filter((c) => WRITES.has(c.tool) && MEMO.test(c.text)).length,
        { message: "APP: the memo's done reached the brain as a page", timeout: 10_000 }
      )
      .toBeGreaterThan(0)
    await settled(page, () => brain.calls.length, 2_000, 10_000)

    const owned = brain.calls.slice(mark)
    const writes = owned.filter((c) => WRITES.has(c.tool))
    say("after the owner's change:", owned.map(brief))
    /* the turn's own recall query names today's blocks (store.ts, the turn's recall): once the
       owner has spoken, the week is theirs, so the queries are logged, and the writes asserted */
    say(
      'the recall queries (by design they may name the week the owner now holds):',
      owned.filter((c) => c.tool === 'query' || c.tool === 'search').flatMap(seedIn)
    )
    expect(
      writes.flatMap(seedIn),
      "APP: a write after the owner's change carries the sample week (round 284: seed rows never go)"
    ).toEqual([])
    expect(
      writes.flatMap((c) => daysBefore(c, today)),
      "APP: a write names a day before today: the seed's history went (the backfill's seed filter)"
    ).toEqual([])

    say('console errors (read, not asserted):', errs.consoleErrors)
    expect(errs.pageErrors, 'APP: page errors').toEqual([])
    expect(brain.lost, 'SPEC: every call got its answer').toBe(0)
    expect(refused, 'SPEC: no request left this machine').toEqual([])
    say('elapsed', Math.round(performance.now() - started), 'ms')
  })
})
