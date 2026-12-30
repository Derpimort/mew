/* Task 213, case 10 (SWEEP 12): a restore during a brain pass stops that pass (#329, task 151).
   The unit rows' fake brain answers at once, so no row there has a pass in flight over a real
   fetch; here one hangs on the wire while the owner restores. Written by ui-tester-focus while
   local runs were paused: CI's e2e job is its first run.

   The brain is a stand-in on MEW's own origin (brain-chunk.spec.ts says why that path), grown into
   a small page store: it answers every MCP call the way gbrainHttp.ts reads as success (a JSON-RPC
   result without isError; get_page of a page it lacks answers page_not_found), keeps what it is
   sent and gives it back. It can hold one call unanswered until the test lets it go.

   The pass: on the web a gbrain of your own keeps memory on the device until the owner says yes
   (brainSync.ts brainRecordsWanted), and the yes starts the move (MEMORY S6), whose drain sends
   every page at once in one order (memorySync.ts drainPlan: rules before day logs). So the owner
   keeps a rule (in the backup), then the old week's memo is checked off (after it), then the brain
   comes on and the owner says yes. The ask's chips go inert once the owner types anything after it
   (domain/choices.ts), so the turns come first. The rule's page is held on the wire; today's log,
   with the memo on it, waits behind it in the same pass. The restore of the backup then starts:
   the pass must stop at its next step (brainOutbox.ts drainOnce's generation check), so the memo's
   page never goes, and what goes after is the backup's.

   The clock is one shifted Date for every load of the page, 09:40 today (two-tabs-delta.spec.ts).
   Every request to a host other than this machine is refused and counted. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

const BRAIN_PATH = '/brainstub'
const ASK = 'Shall your gbrain be where I keep my memory?'
/* a restore's line, in both its forms (store.ts restoreBackup): "Restored — the week, …" with
   the brain's records off, and "Restored. <where the brain's pages stand> The week, …" with
   them on, as here. Matched without case, and not anchored: a row starts with "mew ❯" */
const RESTORED = 'captures, chat, and memory are back'
/* the old week: a memo the backup lacks */
const MEMO = /investor[ -]memo/i
/* the rule the backup holds */
const RULE = /inbox triage/i
const WRITES = new Set(['put_page', 'add_timeline_entry', 'add_link', 'restore_page'])

const say = (...parts: unknown[]) => console.log('[213 case 10]', ...parts)

/** One clock for every load of the page: 09:40 today, running. Answers the same clock on this
    side (the stand-in dates its pages by it). */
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
  return () => Date.now() + shift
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

/** The stand-in brain: a page store behind gbrain's MCP calls, on MEW's own origin. A call it is
    told to hold gets its answer (and lands) only at release(). */
async function standInBrain(context: BrowserContext, now: () => number) {
  let pick: ((c: Call) => boolean) | null = null
  let gate: Promise<void> = Promise.resolve()
  let open = () => {}
  const brain = {
    calls: [] as Call[],
    pages: new Map<string, Stored>(),
    held: [] as Call[],
    health: 0,
    lost: 0,
    /** hold the next tool call `which` picks, unanswered, until release() */
    holdNext(which: (c: Call) => boolean) {
      pick = which
      gate = new Promise<void>((resolve) => {
        open = resolve
      })
    },
    release() {
      open()
    },
  }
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
    const call: Call = {
      seq: brain.calls.length + 1,
      tool,
      args,
      text: valuesOf(args).join('\n'),
      record: tool === 'put_page' && front(String(args.content ?? '')).tags.includes('mew-record'),
    }
    brain.calls.push(call)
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
    if (pick?.(call)) {
      pick = null
      brain.held.push(call)
      await gate
    }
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
  `${c.seq} ${c.tool} ${String(c.args.slug ?? c.args.from ?? c.args.query ?? '')}${c.record ? ' (record)' : ''}`
/** every write that carries the old week's memo */
const oldWeek = (calls: Call[]) => calls.filter((c) => WRITES.has(c.tool) && MEMO.test(c.text))
const carrying = (brain: Brain) => oldWeek(brain.calls)

function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}

interface Row {
  id: string
  kind?: string
  title?: string
  status?: string
  pref?: unknown
}
interface Backup {
  blocks: Row[]
  memory: Row[]
}

function table(p: Page, name: 'blocks' | 'memory'): Promise<Row[]> {
  return p.evaluate(
    (name) =>
      new Promise<Row[]>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const get = db.transaction(name, 'readonly').objectStore(name).getAll()
          get.onsuccess = () => {
            db.close()
            resolve(get.result as Row[])
          }
          get.onerror = () => {
            db.close()
            reject(get.error)
          }
        }
      }),
    name
  )
}
const holdsRule = (rows: Row[]) =>
  rows.some((e) => e.kind === 'preference' && RULE.test(JSON.stringify(e.pref ?? {})))

const line = (p: Page, text: string) => p.locator('.session-scroll [data-msg]', { hasText: text })
const chipIn = (r: Locator, label: string) => r.getByRole('button', { name: `choose ${label}` })

/** Settings' backup row, by its own title: with the brain on, the Serve key row's words
    ("backups never carry it") hold "Backup" too */
const backupRow = (page: Page) =>
  page.locator('.set-row', { has: page.locator('.rt', { hasText: /^Backup & restore$/ }) })
async function toSettings(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await expect(backupRow(page)).toBeVisible()
}
async function toWeek(page: Page) {
  await page.getByText('back to your week').first().click()
  await expect(backupRow(page)).toHaveCount(0)
}
/** the backup's download: its tables, and the file */
async function download(page: Page) {
  await toSettings(page)
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    backupRow(page)
      .getByRole('button', { name: /^download$/i })
      .click(),
  ])
  const buffer = await readFile(await dl.path())
  await toWeek(page)
  return { backup: JSON.parse(buffer.toString('utf8')) as Backup, buffer }
}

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

test.describe('task 213 case 10: a restore during a brain pass (#329)', () => {
  test.describe.configure({ timeout: 60_000 })

  test('a restore while a brain call hangs: nothing of the old week goes after it', async ({
    context,
    page,
  }) => {
    const started = performance.now()
    const refused = await blockOtherHosts(context)
    const now = await nineForty(context)
    const brain = await standInBrain(context, now)
    const errs = watch(page)
    await boot(page, { at: '' })

    /* a rule, then the backup (it holds the rule, not the memo) */
    await tell(page, 'remember that inbox triage takes 30 minutes', /Remembered — inbox triage/i)
    const { backup, buffer } = await download(page)
    expect(holdsRule(backup.memory), 'SPEC: the backup holds the rule').toBe(true)
    expect(MEMO.test(JSON.stringify(backup)), 'SPEC: the backup is from before the memo').toBe(
      false
    )

    /* the old week: the memo, checked off (a row on today's log) */
    await tell(page, 'block 1h for the investor memo today', /held for .*investor memo/i)
    await tell(page, 'done with the investor memo', /Marked investor memo done/i)
    expect(
      (await table(page, 'memory')).some((e) => e.kind === 'completed' && MEMO.test(e.title ?? '')),
      "SPEC: the memo's done is a memory row"
    ).toBe(true)

    /* the brain on: what it missed goes now (the rule's older page, the memo's done), and all of
       it before the pass, so nothing of it is read as the pass's */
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
    await expect
      .poll(() => carrying(brain).length, {
        message:
          "SPEC (fixture): the memo's done reached the brain as it came on (the backfill; APP if it never goes, case 7 reads the same send)",
        timeout: 10_000,
      })
      .toBeGreaterThan(0)
    await settled(page, () => brain.calls.length, 1_000, 10_000)
    say("the brain before the yes (the rule's older page is the replay's, if it went):", [
      ...brain.pages.keys(),
    ])

    /* the pass: the owner's yes starts the move; its first record put hangs */
    brain.holdNext((c) => c.record)
    await chipIn(ask, 'keep it in my brain').click()
    await expect
      .poll(() => brain.held.length, {
        message: 'SPEC: a record put hangs, so the pass is in flight (APP if the move sends none)',
        timeout: 10_000,
      })
      .toBe(1)
    const heldAt = performance.now()
    say('held:', brief(brain.held[0]))
    expect(
      MEMO.test(brain.held[0].text),
      "SPEC: the held page is ahead of the memo's, so the pass still has the old week to send"
    ).toBe(false)
    expect(
      brain.calls.filter((c) => c.record && MEMO.test(c.text)).map(brief),
      "SPEC: the memo's page has not gone yet"
    ).toEqual([])

    /* the restore, while the call hangs; then the call answers */
    const tap = brain.calls.length
    await toSettings(page)
    await backupRow(page)
      .locator('input[type="file"]')
      .setInputFiles({ name: 'mew-backup.json', mimeType: 'application/json', buffer })
    await page.waitForTimeout(1_000)
    const restored = line(page, RESTORED)
    say(
      'Restored lines while the call hangs (the restore waits for the pass):',
      await restored.count()
    )
    say('the call hung for', Math.round(performance.now() - heldAt), 'ms')
    brain.release()
    await toWeek(page)
    await expect(restored, 'APP: the restore lands once the call has answered').toHaveCount(1, {
      timeout: 20_000,
    })
    const lineAt = brain.calls.length
    await settled(page, () => brain.calls.length, 2_000, 10_000)

    const afterTap = brain.calls.slice(tap)
    say('after the tap:', afterTap.map(brief), '; the Restored line came after call', lineAt)
    expect(
      brain.lost,
      'SPEC: the held call was answered before the port gave up on it (10 s)'
    ).toBe(0)
    expect(
      oldWeek(brain.calls.slice(lineAt)).map(brief),
      'APP: a write after the Restored line carries the old week'
    ).toEqual([])
    expect(
      oldWeek(afterTap).map(brief),
      "APP (#329): a write sent after the restore's tap carries the old week: the pass went on after the restore began"
    ).toEqual([])
    expect(
      afterTap.some((c) => c.record),
      'SPEC: the outbox sent after the restore (the window read above is not empty)'
    ).toBe(true)
    expect(
      [...brain.pages.entries()]
        .filter(([, p]) => p.tags.includes('mew-record') && MEMO.test(p.content))
        .map(([slug]) => slug),
      'APP: a record page in the brain holds the old week'
    ).toEqual([])

    /* the restore stands on the device */
    const blocks = await table(page, 'blocks')
    const memory = await table(page, 'memory')
    expect(
      blocks.filter((b) => b.status !== 'removed' && MEMO.test(b.title ?? '')).length,
      'APP: the memo block is back after the restore'
    ).toBe(0)
    expect(
      memory.filter((e) => MEMO.test(e.title ?? '')).length,
      "APP: the memo's row is back after the restore (merged from the brain, or kept by the pass)"
    ).toBe(0)
    expect(holdsRule(memory), "APP: the backup's rule is on the device").toBe(true)

    say('console errors (read, not asserted):', errs.consoleErrors)
    expect(errs.pageErrors, 'APP: page errors').toEqual([])
    expect(refused, 'SPEC: no request left this machine').toEqual([])
    say('elapsed', Math.round(performance.now() - started), 'ms')
  })
})
