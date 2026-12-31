/* #291 J7, the backup chunk, cold (lazy-load-rule.md §5). The backup side
   MEW needs only now and then (state/backupCare.ts: what it says about this
   device's copy and its backups, the restore picker, a held backup's dated
   copy) loads once the week is on screen: hydrate starts it in its one wait,
   and every use waits on that load. Each test starts with a fresh module
   registry, so the chunk is cold when the store first asks for it. Every
   case awaits the action it drives (hydrate, the restore picker); none waits
   by time. Fixtures are neutral. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiAdapterMock, brainMock, fakeDb, notifyMock, storageMock } from './storeHarness'

/* a desktop whose Documents/MEW holds a backup from an earlier install;
   `tables`: an export and an import that read and write the tables (task
   197's row: a restore reads the chat for the way back it still offers) */
const disk = vi.hoisted(() => ({ backup: null as string | null, tables: false }))

vi.mock('../../adapters/storage', () => {
  const real = storageMock()
  const tables = ['blocks', 'captures', 'chat', 'memory'] as const
  return {
    ...real,
    createDexieStorage: () => {
      const base = real.createDexieStorage()
      return {
        ...base,
        exportJson: async () =>
          disk.tables
            ? JSON.stringify({
                blocks: [...fakeDb.blocks.values()],
                captures: [...fakeDb.captures.values()],
                chat: fakeDb.chatAsc(),
                memory: [...fakeDb.memory.values()],
                settings: fakeDb.settings,
              })
            : base.exportJson(),
        importJson: async (json: string) => {
          if (!disk.tables) return base.importJson()
          const state = JSON.parse(json) as Record<(typeof tables)[number], { id: string }[]>
          for (const t of tables) {
            fakeDb[t].clear()
            for (const row of state[t] ?? []) fakeDb[t].set(row.id, row)
          }
        },
      }
    },
  }
})
vi.mock('../../adapters/notify', () => notifyMock())
vi.mock('../../adapters/brain/gbrainHttp', () => brainMock())
vi.mock('../../adapters/model/aiAdapter', () => aiAdapterMock())
vi.mock('../../adapters/desktop', async () => {
  const { desktopMock } = await import('./storeHarness')
  return {
    ...desktopMock(),
    isTauri: () => true,
    readBackup: async () => disk.backup,
    hasBackup: async () => disk.backup !== null,
    latestBackupDate: async () => 'Tuesday',
    backupPath: (file = 'mew-backup.json') => `Documents/MEW/${file}`,
  }
})

import { NOT_LOADED } from '../firstUse'

/* the chunk, counted, with a switch that makes its next load fail the way a
   browser fails to fetch a chunk while offline. Registered per test (doMock,
   after resetModules), so each test's first import runs it afresh. */
const chunk = { loads: 0, failNext: false, failAll: false }
const countedChunk = async (importOriginal: () => Promise<unknown>) => {
  chunk.loads++
  if (chunk.failNext || chunk.failAll) {
    chunk.failNext = false
    throw new TypeError('Failed to fetch dynamically imported module')
  }
  return importOriginal()
}

type Store = typeof import('../store')
let useMew: Store['useMew']
const st = () => useMew.getState()

const OFFER = `found a backup from Tuesday in Documents/MEW — want me to bring it back?`
const UNOPENED =
  'That file was out of reach just now, so your week stays as it is. Pick it again, or another copy.'
const UNREAD = 'That file reads as something other than a MEW backup, so your week stays as it is.'

beforeEach(async () => {
  vi.setSystemTime(new Date(2026, 5, 9, 9, 40))
  vi.resetModules()
  vi.doMock('../backupCare', countedChunk)
  chunk.loads = 0
  chunk.failNext = false
  chunk.failAll = false
  fakeDb.reset()
  disk.backup = JSON.stringify({ blocks: [], captures: [], chat: [], memory: [] })
  disk.tables = false
  ;({ useMew } = await import('../store'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('#291 J7 — the backup chunk, cold', () => {
  it("a desktop's first start finds a backup: hydrate resolves with the offer said from the chunk it loaded", async () => {
    expect(chunk.loads).toBe(0)
    await st().hydrate()
    expect(chunk.loads).toBe(1)
    const offer = st().chat.find((m) => m.nudgeType === 'restore')
    expect(offer?.body).toBe(OFFER)
    expect(offer?.actions?.map((a) => a.id)).toEqual(['accept', 'decline'])
  })

  it('asks that arrive while the chunk loads are answered after it, on one load', async () => {
    const asks = [st().restoreFile(null), st().hydrate(), st().restoreFile('{"half": ')]
    expect(st().chat.some((m) => m.body === OFFER)).toBe(false)
    const [unopened, , unread] = await Promise.all(asks)
    expect(chunk.loads).toBe(1)
    expect(unopened).toBe(UNOPENED)
    expect(unread).toBe(UNREAD)
    expect(st().chat.filter((m) => m.body === OFFER)).toHaveLength(1)
  })

  it('a failed load says a reload brings it, with the chip, in place of the offer; the loader still retries on the next ask', async () => {
    chunk.failNext = true
    await st().hydrate()
    expect(st().hydrated).toBe(true)
    expect(st().chat.some((m) => m.body === OFFER)).toBe(false)
    const reload = st().chat.filter((m) => m.body === NOT_LOADED.backupLines)
    expect(reload).toHaveLength(1)
    expect(reload[0]).toMatchObject({ role: 'nudge', nudgeType: 'reload' })
    expect(reload[0].actions).toEqual([{ id: 'reload', label: 'reload MEW', kind: 'primary' }])
    /* the offer's backup is held as it was: the hold stays on the file */
    expect(st().settings.backupHold).toBe('offer')

    /* the picker, a status line, says the same in its own place */
    chunk.failNext = true
    expect(await st().restoreFile(null)).toBe(NOT_LOADED.backupLines)

    /* the loader itself still retries: the next ask loads the chunk */
    expect(await st().restoreFile(null)).toBe(UNOPENED)
    expect(chunk.loads).toBe(3)
  })

  /* task 77 (H8, ruling 08:39): the words a web tab shows for a way back
     whose copy another tab holds ride this chunk; the chip filter stays in
     main. Driven as the view function a row calls, with a web tab's copies */
  it('a way back held elsewhere: cold, the row keeps its own words and no chip; a failed load says the reload line once; the next ask brings the words', async () => {
    const { wayBackHere, wayBackWords } = await import('../store')
    const row = {
      id: 'restored',
      role: 'mew' as const,
      body: 'Restored your backup from Tuesday. One tap puts it back.',
      ts: 1,
      choices: [{ id: 'put-back-r1', label: 'put it back', reply: 'put it back' }],
    }
    const elsewhere = { web: true, restore: null, putBack: null }
    /* m3: cold, a row keeps its own words less what they say of a copy in
       this tab and of its tap: each kind of way back */
    const cold = 'Restored your backup from Tuesday.'
    expect(wayBackHere(row, elsewhere), 'cold: its own words, no chip').toEqual({
      id: 'restored',
      role: 'mew',
      body: cold,
      ts: 1,
    })
    const putBackRow = {
      ...row,
      body: 'Put back: your data is as it was before the restore. What changed since is kept until this tab is reloaded or closed, and one tap brings it back.',
      choices: [{ id: 'bring-back-p1', label: 'bring it back', reply: 'bring it back' }],
    }
    expect(wayBackHere(putBackRow, elsewhere).body).toBe(
      'Put back: your data is as it was before the restore.'
    )
    const askRow = {
      ...row,
      body: 'Putting it back sets aside what changed here since the restore. I keep a copy of that first, until this tab is reloaded or closed, and one tap brings it back.',
      choices: [{ id: 'set-aside-r1', label: 'put it back', reply: 'put it back' }],
    }
    expect(wayBackHere(askRow, elsewhere).body).toBe(
      'Putting it back sets aside what changed here since the restore. I keep a copy of that first.'
    )
    /* task 97 (written with the fix): the ask before a bring-back keeps
       its copy in the tab that holds the put-back's */
    const bringAskRow = {
      ...row,
      id: 'putback-bring-p1-x1',
      body: 'Bringing it back sets aside what changed here since the put-back: 1 capture. I keep a copy of that first, until this tab is reloaded or closed, and one tap puts it back.',
      choices: [{ id: 'bring-back-p1', label: 'bring it back', reply: 'bring it back' }],
    }
    expect(wayBackHere(bringAskRow, elsewhere).body).toBe(
      'Bringing it back sets aside what changed here since the put-back: 1 capture. I keep a copy of that first.'
    )
    expect(wayBackHere(bringAskRow, { ...elsewhere, putBack: 'p1' })).toEqual(bringAskRow)
    for (const r of [row, putBackRow, askRow, bringAskRow])
      expect(wayBackHere(r, elsewhere).body, 'cold, no word of this tab').not.toMatch(
        /this tab|one tap/i
      )
    chunk.failNext = true
    expect(await wayBackWords()).toBe(false)
    expect(wayBackHere(row, elsewhere).body).toBe(cold)
    expect(st().chat.filter((m) => m.body === NOT_LOADED.backupLines)).toHaveLength(1)
    expect(await wayBackWords(), 'the loader retries').toBe(true)
    expect(wayBackHere(row, elsewhere).body).toBe(
      'Restored your backup from Tuesday. One tap in the tab where you restored it puts it back.'
    )
    expect(chunk.loads).toBe(2)
  })

  /* task 197: keeping an earlier restore's way back rides this chunk; with
     it out, a later restore waits, so the first way back stays whole */
  it("a second restore while the first one's way back is offered, with the chunk out: nothing imports, the reload line says so, and the next try keeps the first way back", async () => {
    disk.backup = null
    disk.tables = true
    const backup = (title: string) =>
      JSON.stringify({
        blocks: [
          {
            id: title,
            title,
            dayKey: '2026-06-09',
            startMin: 600,
            endMin: 660,
            tag: 'work',
            status: 'open',
            kind: 'block',
          },
        ],
        captures: [],
        chat: [],
        memory: [],
      })
    chunk.failAll = true
    await st().hydrate()
    /* the first restore offers no earlier way back, so it needs no chunk */
    expect(await st().importData(backup('First'))).toBe('restored')
    const first = st().restoreSnapshot!
    expect(first).not.toBeNull()

    expect(await st().importData(backup('Second'))).toBe('not-here')
    expect(st().blocks.map((b) => b.title)).toContain('First')
    expect(st().blocks.map((b) => b.title)).not.toContain('Second')
    expect(st().restoreSnapshot).toBe(first)
    expect(st().restoreEarlier).toBeNull()
    expect(st().chat.at(-1)).toMatchObject({ body: NOT_LOADED.backupLines, nudgeType: 'reload' })

    chunk.failAll = false
    expect(await st().importData(backup('Second'))).toBe('restored')
    expect(st().restoreEarlier).toEqual(first)
    const line = st().chat.findLast((m) => m.body.startsWith('Restored'))!
    expect(line.choices!.map((c) => [c.id, c.label])).toEqual([
      [`put-back-${st().restoreSnapshot!.id}`, 'put it back'],
      [`put-back-${first.id}`, 'put back the earlier copy'],
    ])
  })
})
