/* PR #372 (task 197): a second restore keeps the first way back. The store's rows are
   brain-putback.test.ts's "task 197" block; these drive the same through the built app, keyless,
   and read the profile's IndexedDB ("mew") and, on the desktop, the shell's disk.

   The owner's week before the first restore: the sample week plus their own "lease renewal" block.
   Three backups are made from this device's own Settings download, edited in Node: A, B and C each
   hold one block (Archive sort, Bike service, Curtain fitting), one chat note and one memory row of
   their own, and nothing of the owner's. Each is restored through Settings → restore….
   - Restore A, then restore B: B's line says where the copy from before both is, with its own chip,
     "put back the earlier copy". That chip (and its confirm) lands the week from before A, whole.
   - Three in a row: C's line offers the copy from before A (the same chip as B's), the middle copy's
     chip is in no row any more, and C's earlier chip lands the week from before A, whole.
   - A copy goes when its offer does: once the earlier copy's put-back has landed, the next restore
     offers its own chip alone; on the web, a reload lets both copies go with the tab (the stored row
     keeps its chips), and the next restore offers its own chip alone, its line saying where the
     earlier way back was kept and what "put it back" brings here (review m1, reworded in round 2).
   - Putting back the newer copy leaves the older offer standing, and its tap still lands the week
     from before A. That tap asks nothing and keeps no copy: the week is as A's restore left it, so
     nothing changed since that restore.
   - On the desktop (a stand-in shell at window.__TAURI__): the earlier copy is its own file,
     byte for byte the first restore's copy, the line names it, and its chip lands the week from
     before A. The desktop turns brain records on when the setting is unset, so this case says no
     to them first, as the file's premise is the brain off.

   The clock: Wednesday 2026-11-25 at 09:40, on a shifted Date set by an init script. Every host but
   this one is refused. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

/* the words, exact (store.ts, backupCare.ts and backupLines.ts at 4186dd2; earlierReplaced as
   6e4d29b rewords it) */
const RESTORED =
  'Restored — the week, captures, chat, and memory are back. Keys stay per-device; check Settings if the brain needs one.'
const EARLIER_WEB =
  ' What you had before these restores is kept in the tab where you restored them, until that tab is reloaded or closed, and "put back the earlier copy" there brings it back.'
const EARLIER_FILE = 'Documents/MEW/mew-backup-before-earlier-restore.json'
const EARLIER_DESKTOP = ` What you had before these restores stays in ${EARLIER_FILE}, and "put back the earlier copy" brings it back.`
/* backupLines.earlierReplaced: on the web, a restore in a tab that holds no copy of a way back
   the chat still offers (review m1): where that way back was kept, and what this tab offers */
const EARLIER_REPLACED =
  ' The earlier restore\'s way back was kept in the tab where you made it; here, "put it back" brings back what you had just before this restore.'
const PUT_BACK = 'Put back: your data is as it was before the restore.'
const KEPT_IN_TAB =
  ' What changed since is kept until this tab is reloaded or closed, and one tap brings it back.'
const KEPT_ON_DISK =
  ' What changed since is kept in Documents/MEW/mew-backup-before-put-back.json, and one tap brings it back.'
const ASK = 'Putting it back sets aside what changed here since the restore'
const PUT_IT_BACK = 'put it back'
const EARLIER = 'put back the earlier copy'
const CHIP = 'put-back-'
/* the shell's files, on the desktop */
const LAST_COPY = 'MEW/mew-backup-before-restore.json'
const EARLIER_COPY = 'MEW/mew-backup-before-earlier-restore.json'

const MARKS = { A: 'Archive sort', B: 'Bike service', C: 'Curtain fitting' } as const
type Mark = keyof typeof MARKS
const OWN = /lease renewal/i

type Json = Record<string, unknown>
interface Row {
  id: string
}
interface Message extends Row {
  role: string
  body?: string
  ts: number
  choices?: { id: string; label: string }[]
}
interface Backup {
  blocks: (Json & Row & { title: string })[]
  captures: (Json & Row)[]
  chat: (Json & Message)[]
  memory: (Json & Row)[]
  settings: Json
}
const TABLES = ['blocks', 'captures', 'chat', 'memory'] as const
type Table = (typeof TABLES)[number]
type Tables = Record<Table, (Json & Row)[]>
type FilePayload = { name: string; mimeType: string; buffer: Buffer }

/** the profile's IndexedDB ("mew"), read-only: a table */
function table<T>(p: Page, name: Table | 'kv'): Promise<T[]> {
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
const chat = (p: Page) => table<Message>(p, 'chat')
async function tables(p: Page): Promise<Tables> {
  const out = {} as Tables
  for (const name of TABLES) out[name] = await table<Json & Row>(p, name)
  return out
}
const byId = <T extends Row>(rows: T[]) =>
  [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
const chipIds = (m: Message | undefined) => (m?.choices ?? []).map((c) => c.id)

function watch(p: Page) {
  const w = { pageErrors: [] as string[], consoleErrors: [] as string[] }
  p.on('pageerror', (e) => w.pageErrors.push(e.message))
  p.on('console', (m) => {
    if (m.type() === 'error') w.consoleErrors.push(m.text())
  })
  return w
}
const LOCAL = new Set(['localhost', '127.0.0.1', '[::1]'])
async function localOnly(context: BrowserContext) {
  const refused: string[] = []
  await context.route(
    (url) => !LOCAL.has(url.hostname),
    (route) => {
      refused.push(route.request().url())
      return route.abort('blockedbyclient')
    }
  )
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

/** The shell at its window.__TAURI__ seam, before the first script runs (restore-offer-chunk.spec's
    stubShell, with an empty disk), its files Map on window.__disk. A copy the owner asks for is
    written the way the real shell writes it (save_backup_copy, mew_agent::save_copy): a day's
    name only, into Downloads, a taken name becoming "(2)" and on; "show in folder"
    (reveal_saved_copy) answers for a copy this run saved and refuses any other. */
function stubShell() {
  const files = new Map<string, string>()
  const saved: string[] = []
  const DOWNLOADS = '/stand-in/Downloads'
  const w = window as unknown as Record<string, unknown>
  w.__disk = files
  w.__TAURI_INTERNALS__ = {}
  w.__TAURI__ = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (p: string, text: string) => void files.set(p, text),
      readTextFile: async (p: string) => {
        const text = files.get(p)
        if (text === undefined) throw new Error(`ENOENT: ${p}`)
        return text
      },
      readDir: async (dir: string) =>
        [...files.keys()]
          .filter((p) => p.startsWith(`${dir}/`))
          .map((p) => ({ name: p.slice(dir.length + 1) })),
      remove: async (p: string) => void files.delete(p),
      /* #291 (m2): each copy is written to a temp file, then renamed into place */
      rename: async (from: string, to: string) => {
        const text = files.get(from)
        if (text === undefined) throw new Error(`ENOENT: ${from}`)
        files.delete(from)
        files.set(to, text)
      },
    },
    path: {
      BaseDirectory: { Document: 6 },
      documentDir: async () => '/home/user/Documents',
      join: async (...parts: string[]) => parts.join('/'),
    },
    opener: { openPath: async () => {}, openUrl: async () => {} },
    window: { getCurrentWindow: () => ({ onCloseRequested: async () => () => {} }) },
    core: {
      invoke: async (cmd: string, args: Record<string, string> = {}) => {
        if (cmd === 'brain_status') return ''
        if (cmd === 'save_backup_copy') {
          const day = /^mew-backup-(\d{4}-\d{2}-\d{2})\.json$/.exec(args.name)?.[1]
          if (!day) throw 'MEW names its copies by their day'
          let n = 1
          const nameOf = (i: number) =>
            i === 1 ? `mew-backup-${day}.json` : `mew-backup-${day} (${i}).json`
          while (files.has(`${DOWNLOADS}/${nameOf(n)}`)) n++
          const file = nameOf(n)
          files.set(`${DOWNLOADS}/${file}`, args.json)
          saved.push(file)
          return { file, folder: 'Downloads', path: `${DOWNLOADS}/${file}` }
        }
        if (cmd === 'reveal_saved_copy') {
          if (!saved.includes(args.file)) throw 'saved before MEW started'
          return null
        }
        return null
      },
    },
    event: { listen: async () => () => {} },
  }
}
/** the stub's disk, by path */
const disk = (p: Page) =>
  p.evaluate(() =>
    Object.fromEntries((window as unknown as { __disk: Map<string, string> }).__disk)
  ) as Promise<Record<string, string>>
const copyId = (json: string | undefined) =>
  json ? (JSON.parse(json) as { restoreSnapshot?: { id?: string } }).restoreSnapshot?.id : undefined

/** Brain records off on this device, proved stored. The desktop turns them on when the setting is
    unset (brainSync.ts brainRecordsWanted: "on with the desktop's built-in brain"), and a restore
    keeps this device's own answer (storage-port.ts restoredSettings), so the desktop case walks
    the file's premise, the brain off, with RESTORED and PUT_BACK as they read there. */
async function recordsOff(page: Page) {
  await page.evaluate(() =>
    (
      window as unknown as { __mewConfigure?: (patch: Record<string, unknown>) => void }
    ).__mewConfigure?.({ brainRecords: false })
  )
  await expect
    .poll(
      async () =>
        (await table<{ key: string; value?: Json }>(page, 'kv')).find((r) => r.key === 'settings')
          ?.value?.brainRecords,
      { message: 'brain records off, stored' }
    )
    .toBe(false)
}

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
const backToWeek = (page: Page) => page.getByText('back to your week').first().click()
const row = (p: Page, id: string): Locator => p.locator(`.session-scroll [data-msg="${id}"]`)
const chipIn = (r: Locator, label: string) =>
  r.getByRole('button', { name: `choose ${label}`, exact: true })

/** the owner's week before any restore: the sample plus their own block, and this device's own
    download of it, from which A, B and C are made */
async function ownersWeek(page: Page): Promise<Backup> {
  await say(page, 'block 1h for the lease renewal today')
  await expect
    .poll(
      async () =>
        (await table<Backup['blocks'][number]>(page, 'blocks')).some((b) => OWN.test(b.title)),
      {
        message: 'the lease renewal is stored',
      }
    )
    .toBe(true)
  await openSettings(page)
  const downloadButton = backupRow(page).getByRole('button', { name: /^download$/i })
  let base: Backup
  if (await page.evaluate(() => '__TAURI_INTERNALS__' in window)) {
    /* the desktop: the shell writes the copy (task 307) and the note under the row says where;
       the copy is read from the stand-in's Downloads, where the shell put it */
    const before = new Set(Object.keys(await disk(page)))
    await downloadButton.click()
    const note = page.locator('.copy-note[data-copy="saved"]')
    await expect(note, 'the note says where the copy was saved').toContainText(
      /^Saved mew-backup-2026-11-25\.json in Downloads:/
    )
    const copies = Object.keys(await disk(page)).filter(
      (p) => !before.has(p) && p.startsWith('/stand-in/Downloads/')
    )
    expect(copies, 'one copy, in Downloads').toEqual([
      '/stand-in/Downloads/mew-backup-2026-11-25.json',
    ])
    base = JSON.parse((await disk(page))[copies[0]]) as Backup
  } else {
    const [download] = await Promise.all([page.waitForEvent('download'), downloadButton.click()])
    base = JSON.parse(await readFile(await download.path(), 'utf8')) as Backup
  }
  await backToWeek(page)
  expect(
    base.blocks.filter((b) => OWN.test(b.title)),
    'the download holds the lease renewal'
  ).toHaveLength(1)
  expect(base.chat.length, "the download's chat").toBeGreaterThan(0)
  expect(base.memory.length, "the download's memory").toBeGreaterThan(0)
  return base
}
/** backup `mark`, made from this device's download: one block, one chat note and one memory row
    of its own, nothing of the owner's */
function made(base: Backup, mark: Mark): FilePayload {
  const own = base.blocks.find((b) => OWN.test(b.title))!
  const last = Math.max(...base.chat.map((m) => m.ts))
  const file: Backup = {
    ...base,
    blocks: [
      { ...own, id: `e2e-${mark}-block`, title: MARKS[mark], startMin: 15 * 60, endMin: 16 * 60 },
    ],
    captures: [],
    chat: [
      {
        id: `e2e-${mark}-note`,
        role: 'mew',
        body: `${MARKS[mark]} is on the list.`,
        ts: last - 60_000,
      },
    ],
    memory: [{ ...base.memory[0], id: `e2e-${mark}-memory` }],
  }
  expect(
    file.blocks.some((b) => OWN.test(b.title)),
    `${mark} holds nothing of the owner's`
  ).toBe(false)
  return {
    name: `mew-backup-${mark}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file, null, 2)),
  }
}

/** Settings → restore… with `file`, back to the week: the new Restored line, once it is stored,
    after the backup's own block is proved in the week */
async function restore(page: Page, file: FilePayload, mark: Mark): Promise<Message> {
  const known = new Set(
    (await chat(page)).filter((m) => m.body?.startsWith('Restored')).map((m) => m.id)
  )
  await openSettings(page)
  await page.locator('input[type="file"][accept=".json,application/json"]').setInputFiles(file)
  await expect
    .poll(
      async () =>
        (await chat(page)).filter((m) => m.body?.startsWith('Restored') && !known.has(m.id)).length,
      { message: `the Restored line for ${mark}`, timeout: 15_000 }
    )
    .toBe(1)
  await backToWeek(page)
  const titles = (await table<Backup['blocks'][number]>(page, 'blocks')).map((b) => b.title)
  expect(titles, `${mark}'s week is in`).toContain(MARKS[mark])
  expect(
    titles.filter((t) => OWN.test(t)),
    `${mark}'s week holds no lease renewal`
  ).toEqual([])
  return (await chat(page)).find((m) => m.body?.startsWith('Restored') && !known.has(m.id))!
}

/** a way back's chip on `lineId`; with something changed since that restore, its ask's
    "put it back" too: the new Put back line, once it is stored */
async function putBack(page: Page, lineId: string, label: string): Promise<Message> {
  const seen = new Set(
    (await chat(page))
      .filter((m) => m.body?.startsWith(ASK) || m.body?.startsWith(PUT_BACK))
      .map((m) => m.id)
  )
  const fresh = async (lead: string) =>
    (await chat(page)).find((m) => m.body?.startsWith(lead) && !seen.has(m.id))
  await chipIn(row(page, lineId), label).click()
  await expect
    .poll(async () => !!(await fresh(ASK)) || !!(await fresh(PUT_BACK)), {
      message: `the ask or the Put back line, after "${label}"`,
      timeout: 15_000,
    })
    .toBe(true)
  const ask = await fresh(ASK)
  if (ask && !(await fresh(PUT_BACK))) await chipIn(row(page, ask.id), PUT_IT_BACK).click()
  await expect
    .poll(async () => !!(await fresh(PUT_BACK)), { message: 'the Put back line', timeout: 15_000 })
    .toBe(true)
  return (await fresh(PUT_BACK))!
}

/** the week from before A, whole: blocks, captures and memory row for row, every chat row it had,
    and nothing of A's, B's or C's (no restore line either) */
async function landedBeforeA(page: Page, before: Tables) {
  const now = await tables(page)
  expect(byId(now.blocks), 'blocks: as before A').toEqual(byId(before.blocks))
  expect(byId(now.captures), 'captures: as before A').toEqual(byId(before.captures))
  expect(byId(now.memory), 'memory: as before A').toEqual(byId(before.memory))
  const bodies = new Map(now.chat.map((m) => [m.id, (m as Json).body]))
  expect(
    before.chat.map((m) => [m.id, bodies.get(m.id)]),
    'chat: every row from before A, as it was'
  ).toEqual(before.chat.map((m) => [m.id, (m as Json).body]))
  for (const name of TABLES)
    expect(
      now[name].filter((r) => r.id.startsWith('e2e-')).map((r) => r.id),
      `${name}: nothing of A's, B's or C's`
    ).toEqual([])
  expect(
    (await chat(page)).filter((m) => m.body?.startsWith('Restored')).map((m) => m.id),
    'no restore line: the chat is the one from before A'
  ).toEqual([])
  await expect(
    page.locator('.focus-row-hit', { hasText: OWN }),
    'the lease renewal on Focus'
  ).toHaveCount(1)
}

test.describe('#372: a second restore keeps the first way back (the browser walk)', () => {
  test.describe.configure({ timeout: 60_000 })
  let errs: ReturnType<typeof watch>
  let refused: string[]
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context)
    await wednesday(context)
    errs = watch(page)
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })
  async function start(page: Page, opts: { recordsOff?: boolean } = {}) {
    await boot(page, { at: '' })
    expect(await clock(page), 'the clock took: Wednesday 2026-11-25, 9:xx').toEqual([
      2026, 11, 25, 9,
    ])
    if (opts.recordsOff) await recordsOff(page)
    return ownersWeek(page)
  }

  test('restore A, then restore B: the way back to before A is still offered, and it lands whole', async ({
    page,
  }) => {
    const base = await start(page)
    const before = await tables(page)
    const a = await restore(page, made(base, 'A'), 'A')
    expect(a.body, "A's line: no earlier copy to name").toBe(RESTORED)
    expect(chipIds(a), "A's chip").toHaveLength(1)

    const b = await restore(page, made(base, 'B'), 'B')
    expect(b.body, "B's line names where the copy from before both is").toBe(
      `${RESTORED}${EARLIER_WEB}`
    )
    expect(chipIds(b), "B's chips: its own, then A's").toEqual([
      expect.stringMatching(new RegExp(`^${CHIP}`)),
      chipIds(a)[0],
    ])
    await expect(chipIn(row(page, b.id), PUT_IT_BACK)).toBeVisible()
    await expect(chipIn(row(page, b.id), EARLIER)).toBeVisible()

    const line = await putBack(page, b.id, EARLIER)
    expect(line.body, 'the Put back line').toBe(`${PUT_BACK}${KEPT_IN_TAB}`)
    await landedBeforeA(page, before)
  })

  test('three in a row: the copy from before the first stays one tap away, and the middle copy goes with the third', async ({
    page,
  }) => {
    const base = await start(page)
    const before = await tables(page)
    const a = await restore(page, made(base, 'A'), 'A')
    const b = await restore(page, made(base, 'B'), 'B')
    const middle = chipIds(b)[0]
    expect(chipIds(b)[1], "B's earlier chip is A's").toBe(chipIds(a)[0])

    const c = await restore(page, made(base, 'C'), 'C')
    expect(c.body, "C's line names the copy from before A").toBe(`${RESTORED}${EARLIER_WEB}`)
    expect(chipIds(c), "C's chips: its own, then the copy from before A").toEqual([
      expect.stringMatching(new RegExp(`^${CHIP}`)),
      chipIds(a)[0],
    ])
    expect(chipIds(c)[0], "C's own copy is not B's").not.toBe(middle)
    /* the middle copy's offer left the chat with C's import: no row offers it */
    expect(
      (await chat(page)).filter((m) => chipIds(m).includes(middle)).map((m) => m.id),
      'rows that still offer the middle copy'
    ).toEqual([])
    await expect(row(page, b.id)).toHaveCount(0)

    const line = await putBack(page, c.id, EARLIER)
    expect(line.body, 'the Put back line').toBe(`${PUT_BACK}${KEPT_IN_TAB}`)
    await landedBeforeA(page, before)
  })

  test('a copy goes when its put-back lands: after the earlier copy is put back, the next restore offers its own chip alone', async ({
    page,
  }) => {
    const base = await start(page)
    const before = await tables(page)
    await restore(page, made(base, 'A'), 'A')
    const b = await restore(page, made(base, 'B'), 'B')
    await putBack(page, b.id, EARLIER)
    await landedBeforeA(page, before)
    expect(
      (await chat(page))
        .filter((m) => chipIds(m).some((id) => id.startsWith(CHIP)))
        .map((m) => m.id),
      'after the put-back, no row offers a restore copy'
    ).toEqual([])

    const c = await restore(page, made(base, 'C'), 'C')
    expect(c.body, "C's line names no earlier copy").toBe(RESTORED)
    expect(chipIds(c), "C's chip alone").toHaveLength(1)
    await expect(chipIn(row(page, c.id), PUT_IT_BACK)).toBeVisible()
    await expect(chipIn(row(page, c.id), EARLIER)).toHaveCount(0)
  })

  test('on the web, a copy goes with the tab: after a reload the stored row keeps its chips, and the next restore offers its own chip alone and says where the earlier way back was kept and what its own brings back', async ({
    page,
  }) => {
    const base = await start(page)
    const a = await restore(page, made(base, 'A'), 'A')
    const b = await restore(page, made(base, 'B'), 'B')
    expect(chipIds(b)[1], "B's earlier chip is A's").toBe(chipIds(a)[0])

    await page.reload()
    await expect(page.getByRole('region', { name: 'Current time slot' })).toBeVisible({
      timeout: 15_000,
    })
    await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
    await expect(page.locator('.ob-scrim')).toHaveCount(0)
    expect(
      chipIds((await chat(page)).find((m) => m.id === b.id)),
      "B's stored row keeps its chips"
    ).toEqual(chipIds(b))
    /* this tab holds neither copy now: the row offers no tap here */
    await expect(row(page, b.id)).toHaveCount(1)
    await expect(chipIn(row(page, b.id), PUT_IT_BACK)).toHaveCount(0)
    await expect(chipIn(row(page, b.id), EARLIER)).toHaveCount(0)

    /* B's stored row still offers both ways back, and this tab holds neither copy: C's line says
       the earlier way back was kept in the tab that made it, and that "put it back" here brings
       back what was there just before C (review m1, round 2's words), and offers C's own chip alone */
    const c = await restore(page, made(base, 'C'), 'C')
    expect(c.body, "C's line: where the earlier way back was kept, and what C's own brings").toBe(
      `${RESTORED}${EARLIER_REPLACED}`
    )
    expect(chipIds(c), "C's chip alone").toHaveLength(1)
    await expect(chipIn(row(page, c.id), EARLIER)).toHaveCount(0)
  })

  test('putting back the newer copy leaves the older offer standing, and its tap lands the week from before A', async ({
    page,
  }) => {
    const base = await start(page)
    const before = await tables(page)
    const a = await restore(page, made(base, 'A'), 'A')
    const b = await restore(page, made(base, 'B'), 'B')

    /* B's own "put it back": the week as A left it, with A's line and its chip */
    const first = await putBack(page, b.id, PUT_IT_BACK)
    expect(first.body?.startsWith(PUT_BACK), 'the newer Put back line').toBe(true)
    const titles = (await table<Backup['blocks'][number]>(page, 'blocks')).map((t) => t.title)
    expect(titles, 'the week as A left it').toContain(MARKS.A)
    expect(titles).not.toContain(MARKS.B)
    expect(
      chipIds((await chat(page)).find((m) => m.id === a.id)),
      "A's line is back, with its chip"
    ).toEqual(chipIds(a))
    await expect(chipIn(row(page, a.id), PUT_IT_BACK)).toBeVisible()

    /* A's "put it back" now: the week is as A's restore left it, so nothing changed since that
       restore (store.ts keepPutBackCopy: MEW's own put-back lines are no change). No ask comes, no
       copy is kept, and the line is the Put back line alone, with no kept-where sentence */
    const seen = new Set((await chat(page)).map((m) => m.id))
    await chipIn(row(page, a.id), PUT_IT_BACK).click()
    await expect
      .poll(
        async () => (await chat(page)).some((m) => !seen.has(m.id) && m.body?.startsWith(PUT_BACK)),
        { message: "A's Put back line, with no ask before it", timeout: 15_000 }
      )
      .toBe(true)
    const fresh = (await chat(page)).filter((m) => !seen.has(m.id))
    expect(
      fresh.filter((m) => m.body?.startsWith(ASK)).map((m) => m.id),
      'no ask: nothing changed since A'
    ).toEqual([])
    expect(
      fresh.filter((m) => m.body?.startsWith(PUT_BACK)).map((m) => m.body),
      'the Put back line, alone: nothing was set aside'
    ).toEqual([PUT_BACK])
    await landedBeforeA(page, before)
  })

  test('on the desktop: the earlier copy is its own file, byte for byte the first restore’s copy, the line names it, and its chip lands the week from before A', async ({
    page,
  }) => {
    await page.addInitScript(stubShell)
    const base = await start(page, { recordsOff: true })
    const before = await tables(page)
    expect(Object.keys(await disk(page)), 'no way back on disk yet').not.toContain(LAST_COPY)

    const a = await restore(page, made(base, 'A'), 'A')
    const idA = chipIds(a)[0].slice(CHIP.length)
    /* A's copy is on disk once its second write (with the line's moment) is in */
    await expect
      .poll(
        async () => {
          const text = (await disk(page))[LAST_COPY]
          if (!text) return false
          const kept = (JSON.parse(text) as { restoreSnapshot?: { id?: string; since?: unknown } })
            .restoreSnapshot
          return kept?.id === idA && kept.since !== undefined
        },
        { message: "A's copy on disk" }
      )
      .toBe(true)
    const copyA = (await disk(page))[LAST_COPY]

    const b = await restore(page, made(base, 'B'), 'B')
    expect(b.body, "B's line names the earlier copy's file").toBe(`${RESTORED}${EARLIER_DESKTOP}`)
    expect(chipIds(b)[1], "B's earlier chip is A's").toBe(chipIds(a)[0])
    const after = await disk(page)
    expect(after[EARLIER_COPY] === copyA, "the earlier file is A's copy, byte for byte").toBe(true)
    expect(copyId(after[LAST_COPY]), "the last copy is B's own").toBe(
      chipIds(b)[0].slice(CHIP.length)
    )

    const line = await putBack(page, b.id, EARLIER)
    expect(line.body, 'the Put back line').toBe(`${PUT_BACK}${KEPT_ON_DISK}`)
    await landedBeforeA(page, before)
  })
})
