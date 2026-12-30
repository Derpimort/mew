/* Task 213, SWEEP 12 case 4 (SEC 2 #285, S0 #250): a backup downloaded on the web restores whole into
   a fresh browser profile, and the keys stay behind. The restore rows go through fakeDb and
   restoredSettings; this takes a real Blob download, then File.text(), onto a first-run profile with
   the sample laid, against the built app.

   Profile A: the brain on at this origin's /brainstub (a stand-in that answers MCP over JSON), with
   the serve key 'e2e-fixture-token', and the owner's "move-house list" today. Settings → download.
   The file carries no token (brainToken is ''), and does carry the brain's address and the week.
   Profile B: a new browser context (a fresh profile, the sample laid), Settings → restore… with that
   file. The Restored line says the keys stay per-device and that Settings holds the backup's brain
   address, ready for its token. Every row of the file is in B's tables. After a reload, the
   move-house list is on the Week, and the Brain row is switched off, waiting for its token (the
   address is stored; no token). B's brain is never called.

   The clock: Wednesday 2026-11-25 at 09:40, on a shifted Date set by an init script, in both
   profiles. Every host but this one is refused. Written by ui-tester-putback while local runs were
   paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Page, type Route } from '@playwright/test'
import { boot } from './helpers'

const TOKEN = 'e2e-fixture-token'
const BRAIN_PATH = '/brainstub'
const WED = '2026-11-25'
/* the words, exact (store.ts at 4b65e27: restoreBackup, restoreAsideLine) */
const RESTORED =
  'Restored — the week, captures, chat, and memory are back. Keys stay per-device; check Settings if the brain needs one.'
const READY = (host: string) =>
  ` Settings holds the backup's brain address, ${host}, ready to switch on with its token.`
const TABLES = ['blocks', 'captures', 'chat', 'memory'] as const
type Table = (typeof TABLES)[number]

interface Row {
  id: string
}
interface Block extends Row {
  title: string
  dayKey: string
  startMin: number
  endMin: number
  status: string
}
interface Message extends Row {
  role: string
  body?: string
  ts: number
}
interface Backup {
  blocks: Block[]
  captures: Row[]
  chat: Message[]
  memory: Row[]
  settings: Record<string, unknown>
}

/* ── the gbrain stand-in: MCP over JSON on this origin's /brainstub (the shipped CSP's connect-src
   lets the web build reach 'self'), pages by slug; every call is recorded ── */
interface BrainPage {
  content: string
  tags: string[]
  updatedAt: number
  deletedAt: number | null
}
function standInBrain() {
  const pages = new Map<string, BrainPage>()
  const calls: { path: string; auth: string | undefined }[] = []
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
    const path = new URL(req.url()).pathname
    calls.push({ path, auth: req.headers()['authorization'] })
    if (path.endsWith('/health')) return route.fulfill({ status: 200, body: 'ok' })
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

/** the profile's IndexedDB ("mew"), read-only: a table */
function table<T>(p: Page, name: Table): Promise<T[]> {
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
/** the profile's IndexedDB ("mew"), read-only: the kv row 'settings' */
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
const movingList = async (p: Page) =>
  (await table<Block>(p, 'blocks')).filter((b) => /move-house list/i.test(b.title))

function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
async function localOnly(context: BrowserContext, brain: (route: Route) => Promise<void>) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
  await context.route(`**${BRAIN_PATH}/**`, brain)
  return refused
}
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 10, 25, 9, 40, 0, 0)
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
const clock = (p: Page) =>
  p.evaluate(() => {
    const d = new Date()
    return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]
  })

async function say(page: Page, text: string) {
  const box = page.getByLabel('compose message to MEW')
  await box.click()
  await box.fill(text)
  await box.press('Enter')
  await expect(page.locator('.mew-thinking')).toHaveCount(0, { timeout: 15_000 })
}
const backupRow = (p: Page) =>
  p.locator('.set-row', { has: p.locator('.rt', { hasText: /^Backup & restore$/ }) })
async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
  await expect(backupRow(page)).toBeVisible()
}

test.describe('SWEEP 12, case 4: a web backup into a fresh profile', () => {
  test('a downloaded backup restores whole into a fresh browser profile, without its key', async ({
    browser,
    baseURL,
    context,
    page,
  }) => {
    /* ── profile A: the brain on with its serve key, and the owner's block ── */
    const brainA = standInBrain()
    const refusedA = await localOnly(context, brainA.handler)
    await wednesday(context)
    const errsA = watch(page)
    await boot(page, { at: '' })
    expect(await clock(page), 'the clock took: Wednesday 2026-11-25, 9:xx').toEqual([
      2026, 11, 25, 9,
    ])
    const brainUrl = new URL(BRAIN_PATH, page.url()).href
    await page.evaluate(
      ({ url, token }) => {
        const patch = { brainEnabled: true, brainUrl: url, brainToken: token }
        window.__mewConfigure?.(patch)
      },
      { url: brainUrl, token: TOKEN }
    )
    /* the seed took: the key is in A's profile, so its absence from the file is the export's doing */
    await expect
      .poll(
        async () => {
          const s = await settings(page)
          return [s.brainEnabled, s.brainUrl, s.brainToken]
        },
        { message: "A's stored brain" }
      )
      .toEqual([true, brainUrl, TOKEN])
    await say(page, 'block 1h for the move-house list today at 15')
    await expect
      .poll(async () => (await movingList(page)).filter((b) => b.dayKey === WED).length, {
        message: "the move-house list is in A's blocks, today",
      })
      .toBe(1)
    const [own] = await movingList(page)

    /* Settings → download: a real Blob download, read as the file the owner keeps */
    await openSettings(page)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      backupRow(page)
        .getByRole('button', { name: /^download$/i })
        .click(),
    ])
    const buffer = await readFile(await download.path())
    const text = buffer.toString('utf8')
    expect(text.includes(TOKEN), 'the file carries no serve key').toBe(false)
    const file = JSON.parse(text) as Backup
    expect(file.settings.brainToken, "the file's brainToken").toBe('')
    expect(file.settings.anthropicKey, "the file's anthropicKey").toBe('')
    expect(file.settings.openaiKey, "the file's openaiKey").toBe('')
    expect(file.settings.brainEnabled, 'the file names a brain').toBe(true)
    expect(file.settings.brainUrl, "the file's brain address").toBe(brainUrl)
    expect(
      file.blocks.map((b) => b.id),
      'the file holds the move-house list'
    ).toContain(own.id)
    for (const name of ['blocks', 'chat', 'memory'] as const)
      expect(file[name].length, `the file's ${name} has rows`).toBeGreaterThan(0)
    expect(errsA.pageErrors, 'A: page errors').toEqual([])
    expect(errsA.consoleErrors, 'A: console errors').toEqual([])
    expect(refusedA, 'A: requests to another host').toEqual([])

    /* ── profile B: a fresh browser profile, the sample laid ── */
    const contextB = await browser.newContext({ baseURL, viewport: page.viewportSize() })
    try {
      const brainB = standInBrain()
      const refusedB = await localOnly(contextB, brainB.handler)
      await wednesday(contextB)
      const pageB = await contextB.newPage()
      const errsB = watch(pageB)
      await boot(pageB, { at: '' })
      expect(await clock(pageB), "B's clock").toEqual([2026, 11, 25, 9])
      const seeded = new Set((await table<Row>(pageB, 'blocks')).map((b) => b.id))
      expect(seeded.size, "B's sample week is stored").toBeGreaterThan(0)
      expect(
        file.blocks.filter((b) => seeded.has(b.id)).map((b) => b.id),
        "B's own week shares no block with the file (so the rows below are the restore's)"
      ).toEqual([])
      expect((await settings(pageB)).brainToken ?? '', 'B holds no serve key').toBe('')

      /* Settings → restore… with the downloaded file */
      await openSettings(pageB)
      await pageB
        .locator('input[type="file"][accept=".json,application/json"]')
        .setInputFiles({ name: download.suggestedFilename(), mimeType: 'application/json', buffer })
      await expect
        .poll(
          async () =>
            (await table<Message>(pageB, 'chat')).filter((m) => m.body?.startsWith('Restored'))
              .length,
          { message: 'the Restored line', timeout: 15_000 }
        )
        .toBe(1)
      const line = (await table<Message>(pageB, 'chat')).find((m) =>
        m.body?.startsWith('Restored')
      )!
      expect(line.body, 'the Restored line, word for word').toBe(
        `${RESTORED}${READY(new URL(brainUrl).host)}`
      )

      /* whole: every row of the file is in B's tables */
      for (const name of TABLES) {
        const here = new Set((await table<Row>(pageB, name)).map((r) => r.id))
        expect(
          file[name].map((r) => r.id).filter((id) => !here.has(id)),
          `the file's ${name} rows missing from B`
        ).toEqual([])
      }
      const [restored] = await movingList(pageB)
      expect(restored, 'the move-house list, as A had it').toMatchObject({
        id: own.id,
        title: own.title,
        dayKey: own.dayKey,
        startMin: own.startMin,
        endMin: own.endMin,
      })

      /* a reload: the move-house list is on the Week; the Brain row is off and waits for its token */
      await pageB.reload()
      await expect(pageB.getByRole('region', { name: 'Current time slot' })).toBeVisible({
        timeout: 15_000,
      })
      await expect(pageB.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
      await expect(
        pageB.locator('.ob-scrim'),
        'the restored profile has seen onboarding'
      ).toHaveCount(0)
      await pageB.locator('.seg2 button', { hasText: 'Week' }).click()
      await expect(pageB.locator('.nxb-blk').filter({ hasText: /move-house list/i })).toHaveCount(1)
      await openSettings(pageB)
      await expect(pageB.getByRole('switch', { name: 'Brain', exact: true })).toHaveAttribute(
        'aria-checked',
        'false'
      )
      const s = await settings(pageB)
      expect(
        [s.brainEnabled, s.brainUrl, s.brainToken],
        "B's stored brain: off, the backup's address, no token"
      ).toEqual([false, brainUrl, ''])
      expect(brainB.calls, "B's brain is never called").toEqual([])
      expect(errsB.pageErrors, 'B: page errors').toEqual([])
      expect(errsB.consoleErrors, 'B: console errors').toEqual([])
      expect(refusedB, 'B: requests to another host').toEqual([])
    } finally {
      await contextB.close()
    }
  })
})
