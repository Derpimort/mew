/* Task 213, case 7 (SWEEP 12): the brain outbox sends each record once across a reload (S3 #252,
   PERF 9 #311). Its unit suites hand the outbox a ledger of their own; here it is the real one in
   IndexedDB (brainSync.ts: 'IndexedDB unless a test hands in another'), read again by a new load
   of the page. Written by ui-tester-focus while local runs were paused: CI's e2e job is its first
   run.

   The brain is a stand-in on MEW's own origin (brain-chunk.spec.ts says why that path), grown into
   a small page store: it answers every MCP call the way gbrainHttp.ts reads as success (a JSON-RPC
   result without isError; get_page of a page it lacks answers page_not_found), keeps what it is
   sent and gives it back, so the move (MEMORY S6) can read every page back and write mew/meta.
   Each call is recorded, with whether the brain already had it byte for byte.

   On the web a gbrain of your own keeps memory on the device until the owner says yes
   (brainSync.ts brainRecordsWanted), so the owner taps "keep it in my brain". The ask's chips go
   inert once the owner types anything after it (domain/choices.ts), so the memo is told and
   checked off first and the brain comes on after: the backfill sends the memo's done, and the
   move sends today's log with the memo on it.

   The clock is one shifted Date for every load of the page, 09:40 today (two-tabs-delta.spec.ts),
   so the reload does not move it back. Every request to a host other than this machine is refused
   and counted. */

import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const BRAIN_PATH = '/brainstub'
const META = 'mew/meta'
const ASK = 'Shall your gbrain be where I keep my memory?'
const MOVED = 'Your memory now lives in your brain'
const MEMO = /investor[ -]memo/i
const WRITES = new Set(['put_page', 'add_timeline_entry', 'add_link', 'restore_page'])

const say = (...parts: unknown[]) => console.log('[213 case 7]', ...parts)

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
  /** a put of a page tagged mew-record: the outbox's, not the senses' */
  record: boolean
  /** a write the brain already had, byte for byte: a page as it holds it, an entry or a link it
      took before */
  repeat: boolean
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
  const taken = new Set<string>()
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
  /** whether the brain already has this write, byte for byte (read as it arrives) */
  const repeatOf = (tool: string, a: Record<string, unknown>) => {
    const p = typeof a.slug === 'string' ? brain.pages.get(a.slug) : undefined
    if (tool === 'put_page') return !!p && !p.deletedAt && p.content === a.content
    if (tool === 'restore_page') return !!p && !p.deletedAt
    if (tool !== 'add_timeline_entry' && tool !== 'add_link') return false
    const key = `${tool}\u0000${valuesOf(a).join('\u0000')}`
    const had = taken.has(key)
    taken.add(key)
    return had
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
    brain.calls.push({
      seq: brain.calls.length + 1,
      tool,
      args,
      text: valuesOf(args).join('\n'),
      record: tool === 'put_page' && front(String(args.content ?? '')).tags.includes('mew-record'),
      repeat: repeatOf(tool, args),
    })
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
type Brain = Awaited<ReturnType<typeof standInBrain>>

const brief = (c: Call) =>
  `${c.seq} ${c.tool} ${String(c.args.slug ?? c.args.from ?? c.args.query ?? '')}${c.repeat ? ' (repeat)' : ''}`
/** every write that carries the memo: its record, and the senses' page, timeline entry and link */
const carrying = (brain: Brain) =>
  brain.calls.filter((c) => WRITES.has(c.tool) && MEMO.test(c.text))
/** record pages in the brain that hold a row of the sample week's (DS-1: its ids start seed-) */
const seedRowsIn = (brain: Brain) =>
  [...brain.pages.entries()]
    .filter(([, p]) => p.tags.includes('mew-record') && p.content.includes('"id":"seed-'))
    .map(([slug]) => slug)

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

/** the settings row, read from IndexedDB */
function settingsOf(p: Page): Promise<{ brainEnabled?: boolean; brainRecords?: boolean }> {
  return p.evaluate(
    () =>
      new Promise<{ brainEnabled?: boolean; brainRecords?: boolean }>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction('kv', 'readonly').objectStore('kv').get('settings')
          get.onsuccess = () => {
            db.close()
            resolve(get.result?.value ?? {})
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      })
  )
}

const line = (p: Page, text: string) => p.locator('.session-scroll [data-msg]', { hasText: text })
const chipIn = (r: Locator, label: string) => r.getByRole('button', { name: `choose ${label}` })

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
  throw new Error(`SPEC: the count never held still for ${quietMs} ms`)
}

test.describe('task 213 case 7: the brain outbox across a reload (S3, PERF 9)', () => {
  test.describe.configure({ timeout: 60_000 })

  test('a reload sends nothing the brain already has', async ({ context, page }) => {
    const started = performance.now()
    const refused = await blockOtherHosts(context)
    const { today, now } = await nineForty(context)
    const brain = await standInBrain(context, now)
    const errs = watch(page)
    await boot(page, { at: '' })

    /* the owner's memo, checked off; then the brain on, and its records ask answered yes */
    await tell(page, 'block 1h for the investor memo today', /held for .*investor memo/i)
    await tell(page, 'done with the investor memo', /Marked investor memo done/i)
    const brainUrl = new URL(BRAIN_PATH, page.url()).href
    await page.evaluate(
      (url) => window.__mewConfigure?.({ brainEnabled: true, brainUrl: url }),
      brainUrl
    )
    const ask = line(page, ASK)
    await expect(ask, 'APP: with the brain on, MEW asks once where it keeps memory').toHaveCount(
      1,
      { timeout: 15_000 }
    )
    await chipIn(ask, 'keep it in my brain').click()
    await expect(
      line(page, MOVED),
      'APP: the move ends with its one line (every page read back, then mew/meta)'
    ).toHaveCount(1, { timeout: 15_000 })

    /* the seed: the records are on and in the brain, the memo's among them */
    say('the brain holds:', [...brain.pages.keys()])
    expect((await settingsOf(page)).brainRecords, 'APP: the answer is kept on the device').toBe(
      true
    )
    expect(brain.pages.has(META), 'APP: mew/meta is in the brain').toBe(true)
    expect(
      [...brain.pages.entries()]
        .filter(([slug, p]) => slug.startsWith(`mew/log/${today}-`) && MEMO.test(p.content))
        .map(([slug]) => slug),
      "APP: today's log page carries the memo (SPEC first if the slugs above name another day)"
    ).toHaveLength(1)
    expect(
      seedRowsIn(brain),
      'APP (round 284): a record page carries a row of the sample week'
    ).toEqual([])
    const n = await settled(page, () => carrying(brain).length, 2_000, 10_000)
    say('N, the writes carrying the memo:', n, carrying(brain).map(brief))
    expect(
      carrying(brain).filter((c) => c.record).length,
      'SPEC: N counts the record put'
    ).toBeGreaterThan(0)
    expect(
      brain.calls.filter((c) => WRITES.has(c.tool) && c.repeat).map(brief),
      'APP: before the reload, a write repeated one the brain already had'
    ).toEqual([])

    /* a reload with no change; the outbox boots again on the ledger it kept */
    const before = brain.calls.length
    await page.reload()
    await ready(page)
    const readyAt = performance.now()
    await expect
      .poll(
        () => brain.calls.slice(before).some((c) => c.tool === 'get_page' && c.args.slug === META),
        {
          message:
            "APP: after the reload the outbox reads the brain again (its boot's reconcile reads mew/meta)",
          timeout: 10_000,
        }
      )
      .toBe(true)
    await page.waitForTimeout(Math.max(2_000, 5_000 - (performance.now() - readyAt)))

    const after = brain.calls.slice(before)
    say('after the reload:', after.map(brief))
    expect(
      after.filter((c) => WRITES.has(c.tool) && c.repeat).map(brief),
      'APP: a write after the reload repeats one the brain already has (the ledger or the backfill mark lost across the reload)'
    ).toEqual([])
    expect(carrying(brain).length, 'APP: the writes carrying the memo are still N').toBe(n)

    say('console errors (read, not asserted):', errs.consoleErrors)
    expect(errs.pageErrors, 'APP: page errors').toEqual([])
    expect(brain.lost, 'SPEC: every call got its answer').toBe(0)
    expect(refused, 'SPEC: no request left this machine').toEqual([])
    say('elapsed', Math.round(performance.now() - started), 'ms')
  })
})
