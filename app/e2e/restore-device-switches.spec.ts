/* PR #361 (task 184): a restore keeps this device's own switches. Its browser walk: one old backup (the
   shape 2026.9.0 wrote, which holds none of the five switches) restored through Settings on a device
   set to the plan route (Claude plan, opus), web research off and the tool server off; then a put-back.
   And the PR's guard the other way: a new backup from a plan device, restored on a device on its key.
   The store's rows are storage.restore.test.ts's "task 184" block and restore-device-switches.test.ts;
   these drive the same through the built app, keyless, and read the profile's IndexedDB ("mew", the kv
   row 'settings').

   This device's switches are written to its kv row with the app closed (a same-origin blank page),
   since the web build offers no tool server row and no plan sign-in. The plan route stays idle here: it
   is a chat turn's model, and these cases type nothing. The clock: Wednesday 2026-09-16 at 09:40, on
   a shifted Date set by an init script. Every host but this one is refused. Written by
   ui-tester-putback while local runs were paused: CI's e2e job is its first run. */

import { readFile } from 'node:fs/promises'
import { test, expect, type BrowserContext, type Locator, type Page } from '@playwright/test'
import { boot } from './helpers'

/* the words, exact (store.ts at 9fb661d: restoreBackup, restoreAsideLine; the put-back's line) */
const RESTORED = 'Restored — the week, captures, chat, and memory are back.'
const KEEPS_ALL =
  'This device keeps its own model access, web research setting, tool server and keys.'
const KEEPS_ACCESS_AND_TOOLS = 'This device keeps its own model access, tool server and keys.'
const PUT_BACK = 'Put back: your data is as it was before the restore.'

/** this device: on its Claude plan with a plan model of its own, web research and the tool server off */
const PLAN_DEVICE = {
  modelAccess: 'plan',
  claudePlanModel: 'opus',
  chatgptPlanModel: 'gpt-5.4-mini',
  webResearch: 'off',
  mcpServer: false,
} as const
/** a device on its key, as DEFAULT_SETTINGS has it at 9fb661d */
const KEY_DEVICE = {
  modelAccess: 'key',
  claudePlanModel: 'sonnet',
  chatgptPlanModel: 'gpt-5.4',
  webResearch: 'on',
  mcpServer: true,
} as const
const SWITCHES = Object.keys(PLAN_DEVICE) as (keyof typeof PLAN_DEVICE)[]

/** 2026.9.0's DEFAULT_SETTINGS (types.ts at 36f1736, the v2026.9.0 release), as its backup wrote
    them: no modelAccess, plan models, webResearch or mcpServer, the secrets blank */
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
const WED = '2026-09-16'
const THU = '2026-09-17'
const H = (h: number, m = 0) => h * 60 + m
const ts = (day: string, h: number) =>
  new Date(`${day}T${String(h).padStart(2, '0')}:00:00`).getTime()
const block2026_9 = (id: string, title: string, day: string, start: number, end: number) => ({
  id,
  title,
  tag: 'work',
  dayKey: day,
  startMin: start,
  endMin: end,
  protected: false,
  status: 'open',
  calendarRefs: [],
  estimateSource: 'user',
})
/** one old backup: a profile of 2026.9.0's, named Mochi, used (onboarding seen), as its Settings →
    download wrote it (the five tables, pretty-printed) */
function oldBackup() {
  return {
    name: 'mew-backup-2026.9.0.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify(
        {
          blocks: [
            block2026_9('old-deep', 'Deep work', WED, H(9), H(11, 30)),
            block2026_9('old-paper', 'Paperwork', THU, H(14), H(15)),
          ],
          captures: [],
          chat: [{ id: 'old-hello', role: 'mew', body: 'Morning.', ts: ts(WED, 8) }],
          memory: [],
          settings: { ...SETTINGS_2026_9_0, mewName: 'Mochi', hasSeenOnboarding: true },
        },
        null,
        2
      )
    ),
  }
}

interface Row {
  id: string
  role: string
  body?: string
  ts: number
}
interface Block {
  id: string
  title: string
  dayKey: string
}
type Stored = Record<string, unknown>

/** the profile's IndexedDB ("mew"), read-only: a table, or the kv row 'settings' */
function table<T>(p: Page, name: 'chat' | 'blocks'): Promise<T[]> {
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
  ) as Promise<Stored>
/** the five switches and the profile's name, as stored */
const switches = async (p: Page) => {
  const s = await settings(p)
  return Object.fromEntries([...SWITCHES, 'mewName'].map((k) => [k, s[k]]))
}
const chat = async (p: Page) => (await table<Row>(p, 'chat')).sort((a, b) => a.ts - b.ts)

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
  /* a same-origin page with no app on it: the tables are written there with MEW closed */
  await context.route('**/__blank', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title>' })
  )
  return refused
}
const wednesday = (context: BrowserContext) =>
  context.addInitScript({
    content: `(() => {
  const Real = Date
  const t0 = ${Date.now()}
  const at = new Real(2026, 8, 16, 9, 40, 0, 0)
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

/** this device's switches, written to its kv row with MEW closed, then MEW opened again */
async function setDevice(page: Page, patch: Stored) {
  /* the skipped onboarding is on disk before MEW closes */
  await expect.poll(async () => (await settings(page)).hasSeenOnboarding).toBe(true)
  await page.goto('/__blank')
  await page.evaluate(
    (patch) =>
      new Promise<void>((resolve, reject) => {
        const req = indexedDB.open('mew')
        req.onerror = () => reject(req.error)
        req.onsuccess = () => {
          const db = req.result
          const tx = db.transaction('kv', 'readwrite')
          const kv = tx.objectStore('kv')
          const get = kv.get('settings')
          get.onsuccess = () => {
            const row = get.result as { key: string; value: Record<string, unknown> }
            kv.put({ ...row, value: { ...row.value, ...patch } })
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
    patch
  )
  await page.goto('/')
  await expect(page.locator('.nx-count')).toBeVisible({ timeout: 15_000 })
  await expect(page.locator('[aria-label="MEW loading"]')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.ob-scrim')).toHaveCount(0)
}

const row = (p: Page, id: string): Locator => p.locator(`.session-scroll [data-msg="${id}"]`)
const chipIn = (r: Locator, label: string) => r.getByRole('button', { name: `choose ${label}` })
async function openSettings(page: Page) {
  await page.getByRole('button', { name: 'settings', exact: true }).click()
}
/** Settings → restore… with `file`, back to the week: the Restored line's id and body */
async function restore(page: Page, file: { name: string; mimeType: string; buffer: Buffer }) {
  const before = (await chat(page)).filter((m) => m.body?.startsWith('Restored')).length
  await openSettings(page)
  await page.locator('input[type="file"][accept=".json,application/json"]').setInputFiles(file)
  await expect
    .poll(async () => (await chat(page)).filter((m) => m.body?.startsWith('Restored')).length, {
      message: 'the Restored line',
      timeout: 15_000,
    })
    .toBeGreaterThan(before)
  return (await chat(page)).filter((m) => m.body?.startsWith('Restored')).at(-1)!
}
/** the Restored line's [put it back]; with something changed since, its ask's [put it back] too */
async function putBack(page: Page, restoredId: string) {
  await chipIn(row(page, restoredId), 'put it back').click()
  const ask = page.locator('.session-scroll [data-msg]', { hasText: 'Putting it back sets aside' })
  const line = page.locator('.session-scroll [data-msg]', { hasText: PUT_BACK })
  await expect(ask.or(line).first()).toBeVisible({ timeout: 15_000 })
  if (!(await line.count())) await chipIn(ask.last(), 'put it back').click()
  await expect(line.last()).toBeVisible({ timeout: 15_000 })
}
/** what Settings shows for the switches the web build has (model access, web research), retried */
async function shows(page: Page, want: { plan: boolean; research: boolean }) {
  await expect(
    page
      .getByRole('group', { name: 'Model access', exact: true })
      .getByRole('button', { name: 'My plan', exact: true }),
    'Settings: model access'
  ).toHaveAttribute('aria-pressed', String(want.plan))
  await expect(
    page.getByRole('switch', { name: 'Web research', exact: true }),
    'Settings: web research'
  ).toHaveAttribute('aria-checked', String(want.research))
}

test.describe("#361: a restore keeps this device's own switches (the browser walk)", () => {
  test.describe.configure({ timeout: 120_000 })
  let errs: ReturnType<typeof watch>
  let refused: string[]
  test.beforeEach(async ({ context, page }) => {
    refused = await localOnly(context)
    await wednesday(context)
    errs = watch(page)
    await boot(page, { at: '' })
  })
  test.afterEach(() => {
    expect(errs.pageErrors, 'page errors').toEqual([])
    expect(errs.consoleErrors, 'console errors').toEqual([])
    expect(refused, 'requests to another host').toEqual([])
  })

  test("an old backup (2026.9.0) on a plan/opus/web-off/tool-off device: the switches stay as they were, the line names each one kept, and a put-back takes its copy's values", async ({
    page,
  }) => {
    await setDevice(page, PLAN_DEVICE)
    const here = await switches(page)
    expect(here, 'the device took its switches').toEqual({ ...PLAN_DEVICE, mewName: 'Pixie' })

    const line = await restore(page, oldBackup())
    /* the switches, as the PR's list says: model access and the tool server are this device's; web
       research, which the old backup does not carry, stays as this device has it */
    await expect
      .poll(() => switches(page), { message: 'the switches after the restore' })
      .toEqual({ ...PLAN_DEVICE, mewName: 'Mochi' })
    await shows(page, { plan: true, research: false })
    /* the line names each switch it kept */
    expect(line.body).toContain(RESTORED)
    expect(line.body).toContain(KEEPS_ALL)
    const restored = (await table<Block>(page, 'blocks')).map((b) => b.id)
    expect(restored, "the backup's week").toEqual(expect.arrayContaining(['old-deep', 'old-paper']))
    expect(
      (await table<Block>(page, 'blocks')).some((b) => b.title === 'Q3 deck — deep work'),
      "the device's week is set aside"
    ).toBe(false)

    /* a switch changed between the restore and the put-back: web research on, in Settings */
    await page.getByRole('switch', { name: 'Web research', exact: true }).click()
    await expect.poll(async () => (await settings(page)).webResearch).toBe('on')
    await page.getByText('back to your week').first().click()

    /* the put-back takes its copy's values: this device's own from before the restore */
    await putBack(page, line.id)
    await expect
      .poll(() => switches(page), { message: 'the switches after the put-back' })
      .toEqual({ ...PLAN_DEVICE, mewName: 'Pixie' })
    expect(
      (await table<Block>(page, 'blocks')).some((b) => b.title === 'Q3 deck — deep work'),
      "the device's own week is back"
    ).toBe(true)
    await openSettings(page)
    await shows(page, { plan: true, research: false })
  })

  test("the guard the other way: a new backup from a plan device, restored on a device on its key, keeps this device's access and tool server, takes the backup's web research off, and the line names only what stayed", async ({
    page,
  }) => {
    await expect
      .poll(() => switches(page), { message: 'a device on its key' })
      .toEqual({ ...KEY_DEVICE, mewName: 'Pixie' })
    /* this device's own backup, as Settings → download writes it, made into a plan device's */
    await openSettings(page)
    const backupRow = page.locator('.set-row', { hasText: 'Backup' })
    const [dl] = await Promise.all([
      page.waitForEvent('download'),
      backupRow.getByRole('button', { name: /^download$/i }).click(),
    ])
    const made = JSON.parse(await readFile((await dl.path())!, 'utf8')) as { settings: Stored }
    made.settings = { ...made.settings, ...PLAN_DEVICE, mewName: 'Mochi' }
    await page.getByText('back to your week').first().click()

    const line = await restore(page, {
      name: 'mew-backup-plan-device.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(made)),
    })
    await expect
      .poll(() => switches(page), { message: 'the switches after the restore' })
      .toEqual({ ...KEY_DEVICE, webResearch: 'off', mewName: 'Mochi' })
    await shows(page, { plan: false, research: false })
    expect(line.body).toContain(RESTORED)
    expect(line.body).toContain(KEEPS_ACCESS_AND_TOOLS)
    expect(line.body).not.toContain('web research setting')
  })
})
