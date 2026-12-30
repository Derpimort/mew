// @ts-nocheck
/* SEC 2 — a restored backup brings the owner's data and choices; this
   device keeps its own connections: its keys, its brain, its Ollama address,
   and a capture shortcut the backup cannot make system-wide without a
   modifier. MEMORY restore safety — a row MEW cannot read costs only that
   row, a file that holds no MEW backup changes nothing, and a restore's
   ledger step lands with its import. Through the real Dexie vehicle on an
   in-memory IndexedDB. */

import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Capture, type Settings } from '../../domain/types'
import { MewDb, createDexieStorage } from '../storage'
import {
  MACHINE_KEYS,
  type MachineKey,
  RESTORE_PENDING_KEY,
  SET_ASIDE_KEY,
  backupOf as readBackup,
  hotkeyHasModifier,
  restoredSettings,
  type StoragePort,
} from '../storage-port'

let store: StoragePort

const device = (over: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  anthropicKey: 'sk-device',
  brainEnabled: true,
  brainMode: 'endpoint',
  brainUrl: 'http://127.0.0.1:3131',
  brainToken: 'device-token',
  ollamaUrl: 'http://localhost:11434',
  globalCaptureHotkey: 'CmdOrCtrl+Shift+C',
  ...over,
})

/* a backup file someone hands the owner: their data, and settings pointing
   this device elsewhere */
const backupOf = (settings: Partial<Settings>) =>
  JSON.stringify({
    blocks: [],
    captures: [],
    chat: [],
    memory: [],
    settings: { ...DEFAULT_SETTINGS, themeMode: 'white', pet: 'otter', ...settings },
  })

const restore = async (settings: Partial<Settings>) => {
  await store.importJson(backupOf(settings))
  return (await store.load()).settings!
}

beforeEach(async () => {
  store = createDexieStorage()
  await store.wipe()
})

describe("task 113 — this device's machine keys stay its own through a restore", () => {
  /* what this device's disk and brain say, and what an older backup says */
  const HERE: Pick<Settings, MachineKey> = {
    seedPrint: 'print-of-this-device',
    backupHold: 'keep',
    backupOffer: 'mew-backup-kept-2026-06-10.json',
    backupKept: 'mew-backup-kept-2026-06-11.json',
    backupDated: 'mew-backup-2026-06-11.json',
    backupDatedDay: '2026-06-11',
    brainDebriefOwed: [{ key: 'sidecar', day: '2026-06-10', body: 'the debrief this device owes' }],
    brainEventsOwed: [
      {
        key: 'sidecar',
        kind: 'reopened',
        ts: 0,
        title: 'Spec review',
        tag: 'work',
        dayKey: '2026-06-10',
        startMin: 540,
        endMin: 600,
      },
    ],
  }
  const THEIRS: Pick<Settings, MachineKey> = {
    seedPrint: 'print-of-the-backup',
    backupHold: 'offer',
    backupOffer: 'mew-backup.json',
    backupKept: 'mew-backup-kept-2026-05-01.json',
    backupDated: 'mew-backup-2026-05-01-2.json',
    backupDatedDay: '2026-05-01',
    brainDebriefOwed: [{ key: 'sidecar', day: '2026-05-01', body: 'a debrief the backup owed' }],
    brainEventsOwed: [
      {
        key: 'sidecar',
        kind: 'reopened',
        ts: 0,
        title: 'Old review',
        tag: 'work',
        dayKey: '2026-05-01',
        startMin: 540,
        endMin: 600,
      },
    ],
  }

  it("the one list names each key that describes this device's disk and what it owes its brains", () => {
    expect([...MACHINE_KEYS].sort()).toEqual([
      'backupDated',
      'backupDatedDay',
      'backupHold',
      'backupKept',
      'backupOffer',
      'brainDebriefOwed',
      'brainEventsOwed',
      'seedPrint',
    ])
  })

  it.each([...MACHINE_KEYS])("%s: this device's value, whatever the backup holds", async (key) => {
    await store.putSettings(device({ [key]: HERE[key] }))
    expect((await restore({ [key]: THEIRS[key] }))[key]).toEqual(HERE[key])
    expect((await restore({}))[key]).toEqual(HERE[key])
    /* a device that holds none keeps none */
    await store.putSettings(device({ [key]: undefined }))
    expect((await restore({ [key]: THEIRS[key] }))[key]).toBeUndefined()
  })
})

describe("task 113, the ruling on R1 — a put-back brings back this device's own hold and offer where the disk still matches them", () => {
  const KEPT = 'mew-backup-kept-2026-06-10.json'
  const LATER = 'mew-backup-kept-2026-06-11.json'
  type Disk = Pick<Settings, 'seedPrint' | 'backupHold' | 'backupOffer' | 'backupKept'>
  /* this device now, and its copy from before the restore, put back */
  const putBack = async (now: Partial<Disk>, then: Partial<Disk>) => {
    await store.putSettings(device({ ...now }))
    await store.importJson(backupOf({ ...then }), { putBack: 'r-1' })
    const s = (await store.load()).settings!
    return {
      seedPrint: s.seedPrint,
      backupHold: s.backupHold,
      backupOffer: s.backupOffer,
      backupKept: s.backupKept,
    }
  }

  it('a copy still owed (this device holds it) comes back with the offer it had: nothing was written over mew-backup.json since', async () => {
    expect(
      await putBack(
        { backupHold: 'keep' },
        { backupHold: 'keep', backupOffer: 'mew-backup.json', seedPrint: 'seed' }
      )
    ).toEqual({
      backupHold: 'keep',
      backupOffer: 'mew-backup.json',
      seedPrint: 'seed',
      backupKept: undefined,
    })
    /* an offer that was open then is owed now, as a copy kept first */
    expect(
      await putBack({ backupHold: 'keep' }, { backupHold: 'offer', backupOffer: 'mew-backup.json' })
    ).toMatchObject({ backupHold: 'keep', backupOffer: 'mew-backup.json' })
  })

  it('a copy kept since: the offer points at the kept copy, and the hold stays lifted', async () => {
    expect(
      await putBack(
        { backupKept: KEPT },
        { backupHold: 'keep', backupOffer: 'mew-backup.json', seedPrint: 'seed' }
      )
    ).toEqual({ backupHold: undefined, backupOffer: KEPT, seedPrint: 'seed', backupKept: KEPT })
  })

  it('an offer on a kept copy comes back as it was: no backup writes over a dated copy', async () => {
    expect(await putBack({}, { backupOffer: KEPT })).toMatchObject({
      backupHold: undefined,
      backupOffer: KEPT,
    })
    /* a hold this device has on now stays on */
    expect(await putBack({ backupHold: 'keep' }, { backupOffer: KEPT })).toMatchObject({
      backupHold: 'keep',
      backupOffer: KEPT,
    })
  })

  it("mew-backup.json written since: this device's own stay, as a restore leaves them", async () => {
    /* the restore lifted the open offer's hold, so backups wrote the file */
    expect(
      await putBack({}, { backupHold: 'offer', backupOffer: 'mew-backup.json', seedPrint: 'seed' })
    ).toEqual({
      backupHold: undefined,
      backupOffer: undefined,
      seedPrint: 'seed',
      backupKept: undefined,
    })
    /* a declined offer's copy, kept since: no offer was open then */
    expect(await putBack({ backupKept: LATER }, { backupHold: 'keep' })).toMatchObject({
      backupHold: undefined,
      backupOffer: undefined,
    })
    /* a copy owed now, with no offer then, stays owed */
    expect(await putBack({ backupHold: 'keep' }, {})).toMatchObject({
      backupHold: 'keep',
      backupOffer: undefined,
    })
  })

  /* the join of #291's ruling 7 into R1: the dated copy written while a
     copy is owed goes with the hold */
  it("the dated copy this device writes while a copy is owed stays this device's while the hold does, and goes once it is lifted", async () => {
    const MINE = 'mew-backup-2026-06-11.json'
    const dated = async (now: Partial<Settings>, then: Partial<Settings>) => {
      await store.putSettings(device({ ...now }))
      await store.importJson(backupOf({ ...then }), { putBack: 'r-1' })
      return (await store.load()).settings!.backupDated
    }
    const then = { backupHold: 'keep', backupOffer: 'mew-backup.json' } as const
    expect(
      await dated(
        { backupHold: 'keep', backupDated: MINE },
        { ...then, backupDated: 'mew-backup-2026-06-10.json' }
      )
    ).toBe(MINE)
    expect(await dated({ backupHold: 'keep' }, { ...then, backupDated: MINE })).toBeUndefined()
    /* kept since: the hold stays lifted, and its dated copy with it */
    expect(
      await dated({ backupKept: KEPT, backupDated: MINE }, { ...then, backupDated: MINE })
    ).toBeUndefined()
  })

  it("the seed's print comes back with the copy it describes, also when this device let it go", async () => {
    expect(await putBack({}, { seedPrint: 'seed' })).toMatchObject({ seedPrint: 'seed' })
    expect(await putBack({ seedPrint: 'seed' }, {})).toMatchObject({ seedPrint: undefined })
  })

  it("a restore takes none of it: this device's own, always", async () => {
    await store.putSettings(device({ backupKept: KEPT }))
    const s = await restore({
      backupHold: 'keep',
      backupOffer: 'mew-backup.json',
      seedPrint: 'seed',
    })
    expect([s.backupHold, s.backupOffer, s.seedPrint, s.backupKept]).toEqual([
      undefined,
      undefined,
      undefined,
      KEPT,
    ])
  })
})

describe('task 113, the ruling on M1 — the backfill marks follow the brain they name', () => {
  const ENDPOINT = 'endpoint:http://127.0.0.1:3131'
  const OTHER = 'endpoint:http://brain.example.test:3131'
  const marks = async (
    here: Record<string, number> | undefined,
    theirs: Record<string, number> | undefined
  ) => {
    await store.putSettings(device({ brainBackfillAt: here }))
    return (await restore({ brainBackfillAt: theirs })).brainBackfillAt
  }

  it('an older backup on the same profile never rewinds a mark', async () => {
    expect(
      await marks({ [ENDPOINT]: 200, sidecar: 200 }, { [ENDPOINT]: 100, sidecar: 100 })
    ).toEqual({
      [ENDPOINT]: 200,
      sidecar: 200,
    })
    expect(await marks({ [ENDPOINT]: 200, sidecar: 200 }, undefined)).toEqual({
      [ENDPOINT]: 200,
      sidecar: 200,
    })
  })

  it("an endpoint is the same brain from any profile: a new profile keeps the backup's mark, and a newer one comes in", async () => {
    expect(await marks(undefined, { [ENDPOINT]: 200, [OTHER]: 50 })).toEqual({
      [ENDPOINT]: 200,
      [OTHER]: 50,
    })
    expect(await marks({ [ENDPOINT]: 100 }, { [ENDPOINT]: 200 })).toEqual({ [ENDPOINT]: 200 })
  })

  it("'sidecar' is this machine's own brain: a backup's mark never comes in, so an empty sidecar is offered its window", async () => {
    expect(await marks(undefined, { sidecar: 200 })).toBeUndefined()
    expect(await marks({ sidecar: 100 }, { sidecar: 200 })).toEqual({ sidecar: 100 })
    expect(await marks({ [ENDPOINT]: 100 }, { sidecar: 200, [ENDPOINT]: 50 })).toEqual({
      [ENDPOINT]: 100,
    })
  })
})

describe("SEC 2 — a restore leaves this device's connections alone", () => {
  it("a backup carrying brainUrl, brainEnabled and anthropicKey leaves this device's values", async () => {
    await store.putSettings(device())
    const got = await restore({
      brainEnabled: true,
      brainMode: 'endpoint',
      brainUrl: 'http://127.0.0.1:4444',
      brainToken: 'backup-token',
      anthropicKey: 'sk-backup',
      openaiKey: 'oa-backup',
      ollamaUrl: 'http://127.0.0.1:5555',
    })
    expect(got).toMatchObject({
      brainEnabled: true,
      brainMode: 'endpoint',
      brainUrl: 'http://127.0.0.1:3131',
      brainToken: 'device-token',
      anthropicKey: 'sk-device',
      openaiKey: '',
      ollamaUrl: 'http://localhost:11434',
    })
    /* the backup's own choices come with it */
    expect(got).toMatchObject({ themeMode: 'white', pet: 'otter' })
  })

  it("a device with no brain token takes the backup's brain address", async () => {
    /* the desktop's built-in brain: no token, the switch off */
    await store.putSettings(device({ brainEnabled: false, brainToken: '', brainMode: 'sidecar' }))
    const got = await restore({
      brainEnabled: true,
      brainMode: 'endpoint',
      brainUrl: 'http://brain.example.test:3131',
    })
    expect(got).toMatchObject({
      brainMode: 'endpoint',
      brainUrl: 'http://brain.example.test:3131',
      brainToken: '',
      /* a backup never switches a brain on by itself: it waits for its token */
      brainEnabled: false,
    })
  })

  it('a device whose brain is on keeps its address, also without a token', async () => {
    await store.putSettings(device({ brainToken: '' }))
    const got = await restore({ brainEnabled: true, brainUrl: 'http://127.0.0.1:4444' })
    expect(got).toMatchObject({ brainEnabled: true, brainUrl: 'http://127.0.0.1:3131' })
  })

  it('a restore with a foreign brain address says so in its receipt', () => {
    const here = device()
    const backup = { ...DEFAULT_SETTINGS, brainEnabled: true, brainUrl: 'http://127.0.0.1:4444/' }
    expect(restoredSettings(backup, here).aside).toEqual({ brain: '127.0.0.1:4444' })
    /* the same brain, or a backup with its brain off, is nothing to say */
    expect(restoredSettings({ ...backup, brainUrl: 'http://127.0.0.1:3131' }, here).aside).toEqual(
      {}
    )
    expect(restoredSettings({ ...backup, brainEnabled: false }, here).aside).toEqual({})
    /* taken by a device with no brain of its own: it waits in Settings */
    expect(restoredSettings(backup, device({ brainEnabled: false, brainToken: '' })).aside).toEqual(
      { brainReady: '127.0.0.1:4444' }
    )
    /* the Ollama address is named the same way */
    expect(
      restoredSettings({ ...DEFAULT_SETTINGS, ollamaUrl: 'http://10.0.0.9:11434' }, here).aside
    ).toEqual({ ollama: '10.0.0.9:11434' })
  })

  it("a restored hotkey with no modifier keeps this device's hotkey", async () => {
    await store.putSettings(device({ globalCaptureHotkey: 'Alt+Space' }))
    for (const bare of ['C', 'Space', 'Shift+A', 'F5', '']) {
      expect((await restore({ globalCaptureHotkey: bare })).globalCaptureHotkey, bare).toBe(
        'Alt+Space'
      )
    }
    expect(
      restoredSettings({ ...DEFAULT_SETTINGS, globalCaptureHotkey: 'F5' }, device()).aside
    ).toEqual({
      hotkey: 'F5',
    })
    /* one with a modifier comes with the backup, and so does a released one */
    expect((await restore({ globalCaptureHotkey: 'Ctrl+Alt+M' })).globalCaptureHotkey).toBe(
      'Ctrl+Alt+M'
    )
    expect((await restore({ globalCaptureHotkey: null })).globalCaptureHotkey).toBeNull()
  })

  it("a backup from before the shortcut existed keeps this device's", () => {
    const old = { ...DEFAULT_SETTINGS } as Partial<Settings>
    delete old.globalCaptureHotkey
    const got = restoredSettings(old as Settings, device({ globalCaptureHotkey: 'Alt+Space' }))
    expect(got.settings.globalCaptureHotkey).toBe('Alt+Space')
    expect(got.aside).toEqual({})
  })

  it('a fresh device keeps empty keys and its default Ollama address', () => {
    const got = restoredSettings(
      { ...DEFAULT_SETTINGS, anthropicKey: 'sk-backup', ollamaUrl: 'http://127.0.0.1:5555' },
      null
    )
    expect(got.settings).toMatchObject({
      anthropicKey: '',
      openaiKey: '',
      brainToken: '',
      brainEnabled: false,
      ollamaUrl: DEFAULT_SETTINGS.ollamaUrl,
    })
  })

  it("this device's answer on keeping memory in its brain stays, whatever the backup says", async () => {
    await store.putSettings(device({ brainRecords: true, brainRecordsAsked: true }))
    /* a backup from before the switch existed, and one that said no */
    expect(await restore({})).toMatchObject({ brainRecords: true, brainRecordsAsked: true })
    expect(await restore({ brainRecords: false })).toMatchObject({ brainRecords: true })
    /* a device that has not been asked is asked here, not told by a backup */
    await store.putSettings(device({ brainRecords: undefined, brainRecordsAsked: undefined }))
    const got = await restore({ brainRecords: true, brainRecordsAsked: true })
    expect(got.brainRecords).toBeUndefined()
    expect(got.brainRecordsAsked).toBeUndefined()
  })

  it('a shortcut is system-wide only with Ctrl, Alt or Cmd', () => {
    for (const accel of ['CmdOrCtrl+Shift+C', 'Ctrl+Alt+M', 'Alt+Space', 'Super+K', 'command+j'])
      expect(hotkeyHasModifier(accel), accel).toBe(true)
    for (const accel of ['C', 'Space', 'Shift+A', 'F5', '', 'Ctrl', 'A+Ctrl'])
      expect(hotkeyHasModifier(accel), accel).toBe(false)
  })
})

/* rows as a backup or an older build may hold them */
const DAY = '2026-06-10'
const block = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  title: 'Weekly review',
  dayKey: DAY,
  startMin: 600,
  endMin: 660,
  tag: 'work',
  status: 'open',
  kind: 'block',
  ...over,
})
const event = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  ts: 1_781_000_000_000,
  kind: 'completed',
  dayKey: DAY,
  ...over,
})
const aside = async () => {
  const db = new MewDb()
  const rows = ((await db.kv.get(SET_ASIDE_KEY))?.value ?? []) as {
    table: string
    row: { id: string }
  }[]
  db.close()
  return rows.map((r) => `${r.table}:${r.row.id}`)
}

describe('MEMORY restore safety (M3) — a row MEW cannot read costs only that row', () => {
  /* written straight to the tables, as an older build or a hand edit could */
  const plant = async (blocks: object[], memory: object[]) => {
    const db = new MewDb()
    await db.blocks.bulkPut(blocks as never)
    await db.memory.bulkPut(memory as never)
    db.close()
  }

  it('one bad block drops only that row', async () => {
    await plant([block('b-1'), block('b-bad', { dayKey: undefined }), block('b-2')], [event('e-1')])
    const loaded = await store.load()
    expect(loaded.blocks.map((b) => b.id).sort()).toEqual(['b-1', 'b-2'])
    expect(loaded.memory.map((e) => e.id)).toEqual(['e-1'])
    expect(loaded.setAside).toBe(1)
    expect(await aside()).toEqual(['blocks:b-bad'])
    /* said once: the next load finds nothing to keep aside */
    const again = await store.load()
    expect(again.setAside).toBeUndefined()
    expect(again.blocks.map((b) => b.id).sort()).toEqual(['b-1', 'b-2'])
  })

  it('one bad memory row drops only that row', async () => {
    await plant(
      [block('b-1')],
      [event('e-1'), event('e-bad', { kind: '' }), event('p-1', { kind: 'preference' })]
    )
    const loaded = await store.load()
    expect(loaded.memory.map((e) => e.id).sort()).toEqual(['e-1', 'p-1'])
    expect(loaded.blocks.map((b) => b.id)).toEqual(['b-1'])
    expect(loaded.setAside).toBe(1)
    expect(await aside()).toEqual(['memory:e-bad'])
  })

  it('a restore writes the rows MEW reads and keeps the rest aside, counted', async () => {
    const report = await store.importJson(
      JSON.stringify({
        blocks: [block('b-1'), block('b-bad', { status: '' })],
        memory: [event('e-1'), event('e-bad', { kind: undefined }), { ts: 1 }],
        settings: DEFAULT_SETTINGS,
      })
    )
    expect(report).toEqual({ setAside: 3 })
    const loaded = await store.load()
    expect(loaded.blocks.map((b) => b.id)).toEqual(['b-1'])
    expect(loaded.memory.map((e) => e.id)).toEqual(['e-1'])
    expect(loaded.setAside).toBeUndefined()
    expect(await aside()).toEqual(['blocks:b-bad', 'memory:e-bad', 'memory:undefined'])
  })
})

describe('MEMORY restore safety (M4) — a file that holds no MEW backup changes nothing', () => {
  const FOREIGN = {
    'not JSON': 'name,when\ngym,07:00',
    'JSON of another shape': JSON.stringify({ items: [{ id: 'x' }] }),
    'an empty object': '{}',
    'a backup with blocks but no memory array': JSON.stringify({ blocks: [block('b-x')] }),
    'an array': JSON.stringify([block('b-x')]),
  }

  it.each(Object.entries(FOREIGN))(
    '%s: the import throws and every table stays',
    async (_, json) => {
      await store.putSettings(device())
      await store.importJson(JSON.stringify({ blocks: [block('b-1')], memory: [event('e-1')] }))
      expect(readBackup(json)).toBeNull()
      await expect(store.importJson(json)).rejects.toThrow('MEW backup')
      const loaded = await store.load()
      expect(loaded.blocks.map((b) => b.id)).toEqual(['b-1'])
      expect(loaded.memory.map((e) => e.id)).toEqual(['e-1'])
      expect(loaded.settings).toMatchObject({ anthropicKey: 'sk-device' })
    }
  )

  it('a backup MEW wrote reads as one', async () => {
    const json = await store.exportJson()
    expect(readBackup(json)).not.toBeNull()
  })
})

describe('PERF 11 — a backup is compact JSON, and an indented one from an earlier MEW restores the same', () => {
  it('the export is one line, a third smaller than the indented text it replaces, and that text restores to the same export', async () => {
    await store.putSettings(device())
    await store.importJson(
      JSON.stringify({ blocks: [block('b-1'), block('b-2')], memory: [event('e-1')] })
    )
    const json = await store.exportJson()
    expect(json).not.toContain('\n')
    /* the earlier MEW's backup of the same data: the same JSON, indented */
    const indented = JSON.stringify(JSON.parse(json), null, 2)
    expect(json.length).toBeLessThan(indented.length)
    await store.wipe()
    await store.putSettings(device())
    await store.importJson(indented)
    expect(await store.exportJson()).toBe(json)
  })
})

describe('MEMORY restore safety (M1) — a restore forgets what landed in its own transaction', () => {
  const ledger = async () => {
    const db = new MewDb()
    const out = {
      base: await db.brainBase.count(),
      dirty: await db.brainDirty.count(),
      pending: (await db.kv.get(RESTORE_PENDING_KEY))?.value,
    }
    db.close()
    return out
  }
  const landed = async () => {
    const db = new MewDb()
    await db.brainBase.put({ brainKey: 'endpoint:b', slug: 'pref/time-default-gym', hash: 'h' })
    await db.brainDirty.put({
      brainKey: 'endpoint:b',
      slug: 'rule/deep-work',
      ref: { rec: 'learned_rule', key: 'deep work' },
      seq: 1,
      markedAt: 1,
      dueAt: 1,
      attempts: 0,
    } as never)
    db.close()
  }
  const BACKUP = JSON.stringify({ blocks: [block('b-1')], memory: [event('e-1')] })

  it('a restore clears what landed and leaves the restore pending', async () => {
    await landed()
    await store.importJson(BACKUP, { restore: true })
    const got = await ledger()
    expect(got).toMatchObject({ base: 0, dirty: 0 })
    expect(typeof got.pending).toBe('number')
  })

  it('a put-back (no restore) leaves the ledger to its own steps', async () => {
    await landed()
    await store.importJson(BACKUP)
    expect(await ledger()).toEqual({ base: 1, dirty: 1, pending: undefined })
  })

  it('a file that holds no backup leaves the ledger as it was', async () => {
    await landed()
    await expect(store.importJson('{}', { restore: true })).rejects.toThrow()
    expect(await ledger()).toEqual({ base: 1, dirty: 1, pending: undefined })
  })
})

describe('task 110 — which put-back these tables are commits with them', () => {
  const BACKUP = JSON.stringify({ blocks: [block('b-1')], memory: [event('e-1')] })
  const blocks = async () => (await store.load()).blocks.map((b) => b.id)

  it("a put-back's import names its restore, and the next import clears it", async () => {
    expect(await store.putBackLanded!()).toBeNull()
    await store.importJson(BACKUP, { putBack: 'r-1' })
    expect(await store.putBackLanded!()).toBe('r-1')
    await store.importJson(BACKUP, { restore: true })
    expect(await store.putBackLanded!()).toBeNull()
  })

  it('an import its transaction rolls back leaves the name and the tables as they were', async () => {
    await store.importJson(BACKUP, { putBack: 'r-1' })
    /* a digest with no day: its write fails inside the transaction, after
       the tables were cleared and written */
    const torn = JSON.stringify({
      blocks: [block('b-2')],
      memory: [],
      chatDigests: [{ lines: ['a line'] }],
    })
    await expect(store.importJson(torn, { putBack: 'r-2' })).rejects.toThrow()
    expect(await store.putBackLanded!()).toBe('r-1')
    expect(await blocks()).toEqual(['b-1'])
  })

  it('a name its write refuses takes the whole import back: the mark and the tables are one write', async () => {
    await store.importJson(BACKUP, { putBack: 'r-1' })
    const next = JSON.stringify({ blocks: [block('b-2')], memory: [] })
    /* a value IndexedDB cannot store: the mark's own write fails */
    const unstorable = (() => 'r-2') as unknown as string
    await expect(store.importJson(next, { putBack: unstorable })).rejects.toThrow()
    expect(await blocks()).toEqual(['b-1'])
    expect(await store.putBackLanded!()).toBe('r-1')
  })

  it('a file that holds no backup leaves the name as it was', async () => {
    await store.importJson(BACKUP, { putBack: 'r-1' })
    await expect(store.importJson('{}', { putBack: 'r-2' })).rejects.toThrow()
    expect(await store.putBackLanded!()).toBe('r-1')
  })

  it("task 118: the put-back's line said lets its name go, only its own, and the tables stay", async () => {
    await store.importJson(BACKUP, { putBack: 'r-1' })
    await store.putBackSaid!('r-2')
    expect(await store.putBackLanded!()).toBe('r-1')
    await store.putBackSaid!('r-1')
    expect(await store.putBackLanded!()).toBeNull()
    expect(await blocks()).toEqual(['b-1'])
  })
})

describe("task 184 — a restore keeps this device's own switches", () => {
  /* this device: on its plan, a plan model of its own, web research and
     the tool server off */
  const HERE = {
    modelAccess: 'plan',
    claudePlanModel: 'opus',
    chatgptPlanModel: 'gpt-5.4-mini',
    webResearch: 'off',
    mcpServer: false,
  } as const
  const switches = (s: Settings) => ({
    modelAccess: s.modelAccess,
    claudePlanModel: s.claudePlanModel,
    chatgptPlanModel: s.chatgptPlanModel,
    webResearch: s.webResearch,
    mcpServer: s.mcpServer,
  })
  /* a backup made by a MEW from before these settings existed */
  const old = () => {
    const s: Partial<Settings> = { ...DEFAULT_SETTINGS, themeMode: 'white' }
    for (const k of Object.keys(HERE)) delete s[k as keyof Settings]
    return JSON.stringify({ blocks: [], captures: [], chat: [], memory: [], settings: s })
  }

  it("an old backup leaves this device's access, plan model, web research and tool server as they were", async () => {
    await store.putSettings(device(HERE))
    await store.importJson(old())
    const s = (await store.load()).settings!
    expect(switches(s)).toEqual(HERE)
    expect(s.themeMode, "the backup's choices come in").toBe('white')
  })

  it('a backup from a plan device keeps this device on its key', async () => {
    await store.putSettings(device())
    const s = await restore({ modelAccess: 'plan', claudePlanModel: 'opus', mcpServer: false })
    expect(s).toMatchObject({
      modelAccess: 'key',
      claudePlanModel: DEFAULT_SETTINGS.claudePlanModel,
      mcpServer: DEFAULT_SETTINGS.mcpServer,
    })
  })

  it("a backup that carries webResearch off turns it off here: the profile's choice travels", async () => {
    await store.putSettings(device({ webResearch: 'on' }))
    expect((await restore({ webResearch: 'off' })).webResearch).toBe('off')
    await store.putSettings(device({ webResearch: 'off' }))
    expect((await restore({ webResearch: 'on' })).webResearch).toBe('on')
  })

  it('the put-back restores exactly what was there', async () => {
    const before = device({ ...HERE, themeMode: 'carbon', mewName: 'Pixie' })
    await store.putSettings(before)
    const snapshot = await store.exportJson()
    await store.importJson(backupOf({ modelAccess: 'key', webResearch: 'on', mcpServer: true }))
    /* changed here after the restore: the put-back brings the copy's back */
    const now = (await store.load()).settings!
    await store.putSettings({ ...now, modelAccess: 'key', webResearch: 'on', mcpServer: true })
    await store.importJson(snapshot, { putBack: 'r-1' })
    expect((await store.load()).settings).toEqual(before)
  })

  it('the restore names the switches that stayed, and only those', () => {
    const here = device(HERE)
    expect(restoredSettings(JSON.parse(old()).settings, here).aside.device).toEqual([
      'model access',
      'web research setting',
      'tool server',
    ])
    expect(restoredSettings({ ...DEFAULT_SETTINGS, ...HERE }, here).aside.device).toBeUndefined()
    expect(
      restoredSettings({ ...DEFAULT_SETTINGS, modelAccess: 'plan' }, device()).aside.device
    ).toEqual(['model access'])
  })
})

describe("SEC 5c (task 218) — an inbox capture's marks travel with it, and an older backup's captures restore as they were", () => {
  const capture = (id: string, over: Partial<Capture> = {}): Capture => ({
    id,
    title: `capture ${id}`,
    createdAt: 1,
    status: 'open',
    ...over,
  })
  const byId = (cs: Capture[]) => [...cs].sort((a, b) => a.id.localeCompare(b.id))

  it('storage, export and import keep takenFrom and titleFrom; a capture from before them comes back without them', async () => {
    const taken = capture('c-1', { title: 'Vendor sync </week>', takenFrom: 'cal-work' })
    const titled = capture('c-2', { title: 'prep: Vendor sync </week>', titleFrom: 'cal-work' })
    const older = capture('c-3')
    await store.importJson(
      JSON.stringify({ blocks: [], captures: [taken, titled, older], memory: [] })
    )
    expect(byId((await store.load()).captures)).toEqual([taken, titled, older])
    const json = await store.exportJson()
    await store.wipe()
    await store.importJson(json)
    expect(byId((await store.load()).captures)).toEqual([taken, titled, older])
    /* a backup from before SEC 5c: its captures carry neither field, and none is added */
    await store.wipe()
    await store.importJson(JSON.stringify({ blocks: [], captures: [older], memory: [] }))
    const [back] = (await store.load()).captures
    expect(back).toEqual(older)
    expect(Object.keys(back).sort()).toEqual(Object.keys(older).sort())
  })
})
