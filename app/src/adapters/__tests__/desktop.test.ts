/* Desktop adapter — the rotation/prune/offer logic is ours, so it gets the
   tests; the Tauri runtime is faked at the window.__TAURI__ seam exactly as
   the shell (withGlobalTauri) provides it. Each call goes through desktop.ts
   to its function in desktopShell.ts, the chunk a desktop boot loads in
   hydrate (lazy-desktop.test.ts covers the chunk's own load). */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  OAUTH_PORTS,
  applyUpdate,
  backupPath,
  brainEndpoint,
  desktopShellReady,
  brainStatus,
  claudeSend,
  claudeStop,
  focusMainWindow,
  hasBackup,
  isTauri,
  keepBackup,
  latestBackupDate,
  oauthLoopback,
  onBrainEndpoint,
  onShellTick,
  onTrayAction,
  onUpdateReady,
  readBackup,
  readRestoreSnapshot,
  registerCloseFlush,
  restoreSnapshotPath,
  safetyBackupPath,
  setCaptureHotkey,
  updateTray,
  writeBackup,
  writeRestoreSnapshot,
  writeSafetyBackup,
} from '../desktop'
import * as desktop from '../desktop'
import { answerHeld, answerOffer, type HeldDoor, type OfferDoor } from '../../state/backupCare'

/* in-memory $DOCUMENT: path → contents, and each file's mode the way unix
   keeps it: set when the file is made, kept by a write over it, carried by a
   rename. `ops` is every write, rename and remove, in order. */
function fakeShell() {
  const files = new Map<string, string>()
  const modes = new Map<string, number>()
  const ops: string[] = []
  const removed: string[] = []
  const closeHandlers: Array<(e: { preventDefault(): void }) => void | Promise<void>> = []
  const openedUrls: string[] = []
  const invokes: { cmd: string; args?: Record<string, unknown> }[] = []
  const listeners = new Map<string, (e: { payload: unknown }) => void>()
  /* every listen, in order: Tauri adds a listener per call, where the map
     above keeps the last one for a name (task 188 B1 counts them) */
  const listened: string[] = []
  let destroyed = false
  const t = {
    fs: {
      mkdir: async () => {},
      writeTextFile: async (path: string, contents: string, opts?: { mode?: number }) => {
        ops.push(`write ${path}`)
        if (!files.has(path)) modes.set(path, opts?.mode ?? 0o644)
        files.set(path, contents)
      },
      rename: async (from: string, to: string) => {
        const c = files.get(from)
        if (c == null) throw new Error(`ENOENT: ${from}`)
        ops.push(`rename ${from} -> ${to}`)
        files.set(to, c)
        modes.set(to, modes.get(from)!)
        files.delete(from)
        modes.delete(from)
      },
      readTextFile: async (path: string) => {
        const c = files.get(path)
        if (c == null) throw new Error(`ENOENT: ${path}`)
        return c
      },
      readDir: async (dir: string) =>
        [...files.keys()]
          .filter((p) => p.startsWith(`${dir}/`))
          .map((p) => ({ name: p.slice(dir.length + 1) })),
      remove: async (path: string) => {
        if (!files.has(path)) throw new Error(`ENOENT: ${path}`)
        ops.push(`remove ${path}`)
        files.delete(path)
        modes.delete(path)
        removed.push(path)
      },
    },
    path: {
      BaseDirectory: { Document: 6 },
      documentDir: async () => '/home/user/Documents',
      join: async (...parts: string[]) => parts.join('/'),
    },
    opener: {
      openPath: async () => {},
      openUrl: async (url: string) => {
        openedUrls.push(url)
      },
    },
    window: {
      getCurrentWindow: () => ({
        onCloseRequested: async (cb: (typeof closeHandlers)[number]) => {
          closeHandlers.push(cb)
        },
        destroy: async () => {
          destroyed = true
        },
      }),
    },
    core: {
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        invokes.push({ cmd, args })
        if (cmd === 'plugin:oauth|start') return OAUTH_PORTS[0]
        return undefined
      },
    },
    event: {
      listen: async (name: string, cb: (e: { payload: unknown }) => void) => {
        listened.push(name)
        listeners.set(name, cb)
        return () => listeners.delete(name)
      },
    },
  }
  return {
    files,
    modes,
    ops,
    removed,
    closeHandlers,
    openedUrls,
    invokes,
    listeners,
    listened,
    isDestroyed: () => destroyed,
    win: { __TAURI_INTERNALS__: {}, __TAURI__: t },
  }
}

const day = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/* the shell's calls are in, as hydrate has them at a desktop boot */
beforeAll(async () => {
  vi.stubGlobal('window', fakeShell().win)
  expect(await desktopShellReady()).toBe(true)
  vi.unstubAllGlobals()
})

afterEach(() => vi.unstubAllGlobals())

describe('desktop adapter', () => {
  it('is inert outside the shell: detection false, io resolves to nothing', async () => {
    vi.stubGlobal('window', {})
    expect(isTauri()).toBe(false)
    await expect(writeBackup('{}')).resolves.toBeNull()
    expect(await readBackup()).toBeNull()
    expect(await latestBackupDate()).toBeNull()
    expect(backupPath()).toContain('Documents/MEW')
  })

  it('detects the shell via __TAURI_INTERNALS__', () => {
    vi.stubGlobal('window', fakeShell().win)
    expect(isTauri()).toBe(true)
  })

  it('writes the latest snapshot plus a dated rotation', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    await writeBackup('{"week":1}')
    expect(shell.files.get('MEW/mew-backup.json')).toBe('{"week":1}')
    expect(shell.files.get(`MEW/mew-backup-${day()}.json`)).toBe('{"week":1}')
  })

  it('a backup is written by temp file and rename', async () => {
    const shell = fakeShell()
    shell.files.set('MEW/mew-backup.json', '{"week":"before"}')
    vi.stubGlobal('window', shell.win)
    expect(await writeBackup('{"week":1}')).toBe(true)
    expect(shell.ops).toEqual([
      'write MEW/mew-backup.json.tmp',
      'rename MEW/mew-backup.json.tmp -> MEW/mew-backup.json',
      `write MEW/mew-backup-${day()}.json.tmp`,
      `rename MEW/mew-backup-${day()}.json.tmp -> MEW/mew-backup-${day()}.json`,
    ])
    expect(shell.files.get('MEW/mew-backup.json')).toBe('{"week":1}')
    expect([...shell.files.keys()].some((p) => p.endsWith('.tmp'))).toBe(false)

    /* a write cut off partway leaves the copy before it whole */
    shell.win.__TAURI__.fs.writeTextFile = async (path: string) => {
      shell.files.set(path, '{"week":')
      throw new Error('ENOSPC')
    }
    expect(await writeBackup('{"week":2}')).toBe(false)
    expect(shell.files.get('MEW/mew-backup.json')).toBe('{"week":1}')
  })

  it('an existing backup at 0644 is 0600 after the next write', async () => {
    const shell = fakeShell()
    for (const p of ['MEW/mew-backup.json', `MEW/mew-backup-${day()}.json`]) {
      shell.files.set(p, '{"old":true}')
      shell.modes.set(p, 0o644)
    }
    /* and a temp file an earlier write left behind, readable by others */
    shell.files.set('MEW/mew-backup.json.tmp', '{"cut')
    shell.modes.set('MEW/mew-backup.json.tmp', 0o644)
    vi.stubGlobal('window', shell.win)
    await writeBackup('{"new":true}')
    expect(shell.modes.get('MEW/mew-backup.json')).toBe(0o600)
    expect(shell.modes.get(`MEW/mew-backup-${day()}.json`)).toBe(0o600)
    expect(await keepBackup('{"kept":true}')).not.toBeNull()
    expect(shell.modes.get(`MEW/mew-backup-kept-${day()}.json`)).toBe(0o600)
    expect(await writeSafetyBackup(async () => '{"memory":[]}')).toBe(true)
    expect(shell.modes.get('MEW/mew-backup-before-brain.json')).toBe(0o600)
  })

  it('a truncated before-brain copy is written again', async () => {
    const shell = fakeShell()
    shell.files.set('MEW/mew-backup-before-brain.json', '{"memory":[{"id":"e1","ts":')
    vi.stubGlobal('window', shell.win)
    expect(await writeSafetyBackup(async () => '{"memory":["whole"]}')).toBe(true)
    expect(shell.files.get('MEW/mew-backup-before-brain.json')).toBe('{"memory":["whole"]}')
    /* a whole one stays the one kept */
    const later = vi.fn(async () => '{"memory":["later"]}')
    expect(await writeSafetyBackup(later)).toBe(true)
    expect(later).not.toHaveBeenCalled()
  })

  it("while mew-backup.json is held: today's dated copy alone, never over one this run did not write, nothing pruned (DS-1 ruling 7)", async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 6, 20, 12))
      const shell = fakeShell()
      shell.files.set('MEW/mew-backup.json', '{"unread')
      for (let i = 1; i <= 16; i++)
        shell.files.set(`MEW/mew-backup-2026-06-${String(i).padStart(2, '0')}.json`, 'theirs')
      vi.stubGlobal('window', shell.win)
      /* a dated write answers with the name it wrote */
      expect(await writeBackup('{"week":"held-1"}', { datedOnly: true })).toBe(
        'mew-backup-2026-07-20.json'
      )
      expect(await writeBackup('{"week":"held-2"}', { datedOnly: true })).toBe(
        'mew-backup-2026-07-20.json'
      )
      expect(shell.files.get('MEW/mew-backup-2026-07-20.json')).toBe('{"week":"held-2"}')
      expect(shell.files.get('MEW/mew-backup.json')).toBe('{"unread')
      expect(shell.removed).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('two starts on one held day write one dated file: the name this profile wrote is its own (round 2, R2)', async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 6, 24, 9))
      const shell = fakeShell()
      shell.files.set('MEW/mew-backup.json', '{"unread')
      shell.files.set('MEW/mew-backup-2026-07-24.json', '{"today":"theirs"}')
      vi.stubGlobal('window', shell.win)
      /* the first start takes the next free name */
      vi.resetModules()
      const first = await import('../desktop')
      const own = (await first.writeBackup('{"week":"start-1"}', { datedOnly: true })) as string
      expect(own).toBe('mew-backup-2026-07-24-2.json')
      /* a second start the same day: the store hands back the name it kept */
      vi.setSystemTime(new Date(2026, 6, 24, 15))
      vi.resetModules()
      const second = await import('../desktop')
      expect(await second.writeBackup('{"week":"start-2"}', { datedOnly: true, own })).toBe(
        'mew-backup-2026-07-24-2.json'
      )
      expect(shell.files.get('MEW/mew-backup-2026-07-24-2.json')).toBe('{"week":"start-2"}')
      expect(
        [...shell.files.keys()].filter((n) => n.startsWith('MEW/mew-backup-2026-07-24'))
      ).toEqual(['MEW/mew-backup-2026-07-24.json', 'MEW/mew-backup-2026-07-24-2.json'])
      expect(shell.files.get('MEW/mew-backup-2026-07-24.json')).toBe('{"today":"theirs"}')
      /* a name from another day, or one that is not a dated copy, is not taken */
      vi.setSystemTime(new Date(2026, 6, 25, 9))
      vi.resetModules()
      const third = await import('../desktop')
      expect(await third.writeBackup('{"week":"next-day"}', { datedOnly: true, own })).toBe(
        'mew-backup-2026-07-25.json'
      )
      vi.resetModules()
      const fourth = await import('../desktop')
      expect(
        await fourth.writeBackup('{"week":"odd"}', { datedOnly: true, own: 'mew-backup.json' })
      ).toBe('mew-backup-2026-07-25-2.json')
      expect(shell.files.get('MEW/mew-backup.json')).toBe('{"unread')
    } finally {
      vi.useRealTimers()
    }
  })

  it("a same-day reinstall: today's dated copy is the owner's, so the week goes to the next free dated name, rewritten whole all day (round 2, R2)", async () => {
    vi.useFakeTimers()
    try {
      vi.setSystemTime(new Date(2026, 6, 22, 12))
      const shell = fakeShell()
      shell.files.set('MEW/mew-backup.json', '{"unread')
      /* the earlier install's copies from today: the dated one and a -2 */
      shell.files.set('MEW/mew-backup-2026-07-22.json', '{"today":"theirs"}')
      shell.files.set('MEW/mew-backup-2026-07-22-2.json', '{"today":"theirs too"}')
      vi.stubGlobal('window', shell.win)
      /* the week reaches the disk, under the next free name */
      expect(await writeBackup('{"week":"held-1"}', { datedOnly: true })).toBe(
        'mew-backup-2026-07-22-3.json'
      )
      expect(shell.files.get('MEW/mew-backup-2026-07-22-3.json')).toBe('{"week":"held-1"}')
      /* that one is rewritten whole for the rest of the day, through a temp file */
      expect(await writeBackup('{"week":"held-2"}', { datedOnly: true })).toBe(
        'mew-backup-2026-07-22-3.json'
      )
      expect(shell.files.get('MEW/mew-backup-2026-07-22-3.json')).toBe('{"week":"held-2"}')
      expect(shell.modes.get('MEW/mew-backup-2026-07-22-3.json')).toBe(0o600)
      expect(
        [...shell.files.keys()].filter((n) => n.startsWith('MEW/mew-backup-2026-07-22'))
      ).toHaveLength(3)
      /* the owner's own copies from today stay as they are */
      expect(shell.files.get('MEW/mew-backup-2026-07-22.json')).toBe('{"today":"theirs"}')
      expect(shell.files.get('MEW/mew-backup-2026-07-22-2.json')).toBe('{"today":"theirs too"}')
      expect(shell.files.get('MEW/mew-backup.json')).toBe('{"unread')
      expect(shell.removed).toEqual([])
      /* the next day's own name is free again */
      vi.setSystemTime(new Date(2026, 6, 23, 12))
      expect(await writeBackup('{"week":"held-3"}', { datedOnly: true })).toBe(
        'mew-backup-2026-07-23.json'
      )
      expect(shell.files.get('MEW/mew-backup-2026-07-23.json')).toBe('{"week":"held-3"}')
    } finally {
      vi.useRealTimers()
    }
  })

  it('prunes dated rotations to the newest 14, never the latest snapshot', async () => {
    const shell = fakeShell()
    for (let i = 1; i <= 16; i++) {
      shell.files.set(`MEW/mew-backup-2026-01-${String(i).padStart(2, '0')}.json`, 'old')
    }
    vi.stubGlobal('window', shell.win)
    await writeBackup('{}')
    const dated = [...shell.files.keys()].filter((p) => /mew-backup-\d{4}/.test(p))
    expect(dated).toHaveLength(14)
    expect(shell.removed).toEqual([
      'MEW/mew-backup-2026-01-01.json',
      'MEW/mew-backup-2026-01-02.json',
      'MEW/mew-backup-2026-01-03.json',
    ])
    expect(shell.files.has('MEW/mew-backup.json')).toBe(true)
  })

  it('PERF 11: with dated: false, mew-backup.json alone: no dated copy, nothing pruned', async () => {
    const shell = fakeShell()
    for (let i = 1; i <= 16; i++) {
      shell.files.set(`MEW/mew-backup-2026-01-${String(i).padStart(2, '0')}.json`, 'old')
    }
    vi.stubGlobal('window', shell.win)
    expect(await writeBackup('{"week":2}', { dated: false })).toBe(true)
    expect(shell.ops).toEqual([
      'write MEW/mew-backup.json.tmp',
      'rename MEW/mew-backup.json.tmp -> MEW/mew-backup.json',
    ])
    expect(shell.files.get('MEW/mew-backup.json')).toBe('{"week":2}')
    expect(shell.files.has(`MEW/mew-backup-${day()}.json`)).toBe(false)
    expect(shell.removed).toEqual([])
  })

  it('the copy from before the move is written once and outlives the 14-day rotation (MEMORY S6)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const before = vi.fn(async () => '{"memory":["from before"]}')
    expect(await writeSafetyBackup(before)).toBe(true)
    expect(shell.files.get('MEW/mew-backup-before-brain.json')).toBe('{"memory":["from before"]}')
    expect(safetyBackupPath()).toBe('Documents/MEW/mew-backup-before-brain.json')

    /* a later move (a move picked up again, another brain) keeps the first */
    const later = vi.fn(async () => '{"memory":["later"]}')
    expect(await writeSafetyBackup(later)).toBe(true)
    expect(later).not.toHaveBeenCalled()
    expect(shell.files.get('MEW/mew-backup-before-brain.json')).toBe('{"memory":["from before"]}')

    /* twenty days of backups rotate past it */
    vi.useFakeTimers()
    try {
      for (let d = 1; d <= 20; d++) {
        vi.setSystemTime(new Date(2026, 6, d, 12))
        await writeBackup(`{"day":${d}}`)
      }
    } finally {
      vi.useRealTimers()
    }
    const dated = [...shell.files.keys()].filter((p) => /mew-backup-\d{4}/.test(p))
    expect(dated).toHaveLength(14)
    expect(shell.removed).not.toContain('MEW/mew-backup-before-brain.json')
    expect(shell.files.get('MEW/mew-backup-before-brain.json')).toBe('{"memory":["from before"]}')
  })

  it('the copy from before the move: false when it cannot be written, null in a plain browser', async () => {
    const shell = fakeShell()
    shell.win.__TAURI__.fs.writeTextFile = async () => {
      throw new Error('EACCES')
    }
    vi.stubGlobal('window', shell.win)
    expect(await writeSafetyBackup(async () => '{}')).toBe(false)
    vi.stubGlobal('window', {})
    expect(await writeSafetyBackup(async () => '{}')).toBeNull()
  })

  it('the copy from before a restore: one undated file, replaced by the next restore, outside the rotation (MEMORY S6b)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    expect(await readRestoreSnapshot()).toBeNull()
    expect(await writeRestoreSnapshot('{"memory":["first"]}')).toBe(true)
    expect(await readRestoreSnapshot()).toBe('{"memory":["first"]}')
    expect(restoreSnapshotPath()).toBe('Documents/MEW/mew-backup-before-restore.json')

    /* the next restore replaces it: still one file */
    expect(await writeRestoreSnapshot('{"memory":["second"]}')).toBe(true)
    expect(await readRestoreSnapshot()).toBe('{"memory":["second"]}')
    expect([...shell.files.keys()].filter((p) => p.includes('before-restore'))).toEqual([
      'MEW/mew-backup-before-restore.json',
    ])

    /* twenty days of backups rotate past it */
    vi.useFakeTimers()
    try {
      for (let d = 1; d <= 20; d++) {
        vi.setSystemTime(new Date(2026, 6, d, 12))
        await writeBackup(`{"day":${d}}`)
      }
    } finally {
      vi.useRealTimers()
    }
    expect(shell.removed.length).toBeGreaterThan(0)
    expect(shell.removed).not.toContain('MEW/mew-backup-before-restore.json')
    expect(await readRestoreSnapshot()).toBe('{"memory":["second"]}')
  })

  it('the copy from before a put-back: its own undated file beside the restore one, outside the rotation (MEMORY S6b)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    expect(await writeRestoreSnapshot('{"memory":["restore"]}')).toBe(true)
    expect(await readRestoreSnapshot('put-back')).toBeNull()
    expect(await writeRestoreSnapshot('{"memory":["set aside"]}', 'put-back')).toBe(true)
    expect(await readRestoreSnapshot('put-back')).toBe('{"memory":["set aside"]}')
    expect(await readRestoreSnapshot()).toBe('{"memory":["restore"]}')
    expect(restoreSnapshotPath('put-back')).toBe('Documents/MEW/mew-backup-before-put-back.json')
    vi.useFakeTimers()
    try {
      for (let d = 1; d <= 20; d++) {
        vi.setSystemTime(new Date(2026, 6, d, 12))
        await writeBackup(`{"day":${d}}`)
      }
    } finally {
      vi.useRealTimers()
    }
    expect(shell.removed).not.toContain('MEW/mew-backup-before-put-back.json')
    expect(await readRestoreSnapshot('put-back')).toBe('{"memory":["set aside"]}')
  })

  it('the copy from before an earlier restore: its own undated file beside the other two, outside the rotation (task 197)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    expect(await writeRestoreSnapshot('{"memory":["restore"]}')).toBe(true)
    expect(await writeRestoreSnapshot('{"memory":["set aside"]}', 'put-back')).toBe(true)
    expect(await readRestoreSnapshot('earlier')).toBeNull()
    expect(await writeRestoreSnapshot('{"memory":["first"]}', 'earlier')).toBe(true)
    expect(await readRestoreSnapshot('earlier')).toBe('{"memory":["first"]}')
    expect(await readRestoreSnapshot()).toBe('{"memory":["restore"]}')
    expect(await readRestoreSnapshot('put-back')).toBe('{"memory":["set aside"]}')
    expect(restoreSnapshotPath('earlier')).toBe(
      'Documents/MEW/mew-backup-before-earlier-restore.json'
    )
    vi.useFakeTimers()
    try {
      for (let d = 1; d <= 20; d++) {
        vi.setSystemTime(new Date(2026, 6, d, 12))
        await writeBackup(`{"day":${d}}`)
      }
    } finally {
      vi.useRealTimers()
    }
    expect(shell.removed).not.toContain('MEW/mew-backup-before-earlier-restore.json')
    expect(await readRestoreSnapshot('earlier')).toBe('{"memory":["first"]}')
  })

  it('a way back that is there and does not open rejects, so it stays offered; null only when it is not there (task 141)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    expect(await writeRestoreSnapshot('{"memory":["kept"]}')).toBe(true)
    const fs = shell.win.__TAURI__.fs
    const read = fs.readTextFile
    const list = fs.readDir
    /* on disk and unreadable for now: a mode change, a file another
       process holds, a cloud-only file while offline */
    fs.readTextFile = async (path: string) => {
      if (path.endsWith('before-restore.json')) throw new Error('EACCES: permission denied')
      return read(path)
    }
    await expect(readRestoreSnapshot()).rejects.toThrow(/EACCES/)
    /* a folder that does not list may hold it too */
    fs.readDir = async () => {
      throw new Error('EACCES: permission denied')
    }
    await expect(readRestoreSnapshot()).rejects.toThrow(/EACCES/)
    await expect(readRestoreSnapshot('put-back')).rejects.toThrow()
    /* the folder lists, and the put-back's copy is not in it: none */
    fs.readDir = list
    expect(await readRestoreSnapshot('put-back')).toBeNull()
    /* it opens again: the copy, as it was kept */
    fs.readTextFile = read
    expect(await readRestoreSnapshot()).toBe('{"memory":["kept"]}')
  })

  it('a way back whose whole folder is gone reads as none: the folder is made again and lists empty (task 141)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const fs = shell.win.__TAURI__.fs
    const list = fs.readDir
    let folder = false
    fs.readDir = async (dir: string) => {
      if (!folder) throw new Error('ENOENT: no such file or directory')
      return list(dir)
    }
    fs.mkdir = async () => {
      folder = true
    }
    expect(await readRestoreSnapshot()).toBeNull()
    expect(folder).toBe(true)
    /* one that is there and does not list stays as there, after the same try */
    fs.readDir = async () => {
      throw new Error('EACCES: permission denied')
    }
    await expect(readRestoreSnapshot()).rejects.toThrow(/ENOENT|EACCES/)
  })

  it('a snapshot write cut off partway leaves the earlier snapshot whole, and an existing 0644 one becomes 0600 (forward join J2)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    /* an older MEW wrote this one in place, readable by others */
    shell.files.set('MEW/mew-backup-before-restore.json', '{"memory":["older"]}')
    shell.modes.set('MEW/mew-backup-before-restore.json', 0o644)
    expect(await writeRestoreSnapshot('{"memory":["first"]}')).toBe(true)
    expect(shell.modes.get('MEW/mew-backup-before-restore.json')).toBe(0o600)
    /* the second write (a restore writes its snapshot again after the
       import) stops after part of the file: a full disk, a crash */
    const write = shell.win.__TAURI__.fs.writeTextFile
    shell.win.__TAURI__.fs.writeTextFile = async (path, contents, opts) => {
      await write(path, contents.slice(0, 9), opts)
      throw new Error('ENOSPC')
    }
    expect(await writeRestoreSnapshot('{"memory":["first","since"]}')).toBe(false)
    /* the first copy still reads, whole */
    expect(await readRestoreSnapshot()).toBe('{"memory":["first"]}')
    expect(JSON.parse((await readRestoreSnapshot())!)).toEqual({ memory: ['first'] })
    /* the same for the put-back's copy */
    shell.win.__TAURI__.fs.writeTextFile = write
    expect(await writeRestoreSnapshot('{"memory":["aside"]}', 'put-back')).toBe(true)
    shell.win.__TAURI__.fs.writeTextFile = async (path, contents, opts) => {
      await write(path, contents.slice(0, 9), opts)
      throw new Error('ENOSPC')
    }
    expect(await writeRestoreSnapshot('{"memory":["aside","later"]}', 'put-back')).toBe(false)
    expect(await readRestoreSnapshot('put-back')).toBe('{"memory":["aside"]}')
  })

  it('the copy from before a restore: false when it cannot be written, null in a plain browser', async () => {
    const shell = fakeShell()
    shell.win.__TAURI__.fs.writeTextFile = async () => {
      throw new Error('EACCES')
    }
    vi.stubGlobal('window', shell.win)
    expect(await writeRestoreSnapshot('{}')).toBe(false)
    vi.stubGlobal('window', {})
    expect(await writeRestoreSnapshot('{}')).toBeNull()
    expect(await readRestoreSnapshot()).toBeNull()
  })

  it("every copy MEW writes to Documents/MEW is the owner's alone to read: mode 0600 (SEC 2)", async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    await writeBackup('{"week":1}')
    expect(await writeSafetyBackup(async () => '{"memory":[]}')).toBe(true)
    expect(await writeRestoreSnapshot('{"memory":["restore"]}')).toBe(true)
    expect(await writeRestoreSnapshot('{"memory":["set aside"]}', 'put-back')).toBe(true)
    /* DS-1's copy of a declined offer's backup too */
    expect(await keepBackup('{"week":"kept"}')).toBe(`Documents/MEW/mew-backup-kept-${day()}.json`)
    expect([...shell.modes.keys()].sort()).toEqual([
      `MEW/mew-backup-${day()}.json`,
      'MEW/mew-backup-before-brain.json',
      'MEW/mew-backup-before-put-back.json',
      'MEW/mew-backup-before-restore.json',
      `MEW/mew-backup-kept-${day()}.json`,
      'MEW/mew-backup.json',
    ])
    for (const [path, mode] of shell.modes) expect(mode, path).toBe(0o600)
  })

  it("keeps a declined offer's backup under a dated name that rotation never prunes (DS-1)", async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const first = `MEW/mew-backup-kept-${day()}.json`
    const second = `MEW/mew-backup-kept-${day()}-2.json`
    expect(await keepBackup('{"week":"theirs"}')).toBe(`Documents/${first}`)
    expect(shell.files.get(first)).toBe('{"week":"theirs"}')
    /* a second copy the same day takes the next name; the first stays */
    expect(await keepBackup('{"week":"second"}')).toBe(`Documents/${second}`)
    expect(shell.files.get(first)).toBe('{"week":"theirs"}')
    expect(shell.files.get(second)).toBe('{"week":"second"}')

    /* twenty days of backups rotate past both */
    vi.useFakeTimers()
    try {
      for (let d = 1; d <= 20; d++) {
        vi.setSystemTime(new Date(2026, 6, d, 12))
        await writeBackup(`{"day":${d}}`)
      }
    } finally {
      vi.useRealTimers()
    }
    expect(shell.removed).not.toContain(first)
    expect(shell.removed).not.toContain(second)
    expect(shell.files.get(first)).toBe('{"week":"theirs"}')
    /* and "found a backup from <date>" still names the rotation's newest day */
    expect(await latestBackupDate()).toBe('2026-07-20')
  })

  it('keepBackup: null when the copy cannot be written, and in a plain browser', async () => {
    const shell = fakeShell()
    shell.win.__TAURI__.fs.writeTextFile = async () => {
      throw new Error('EACCES')
    }
    vi.stubGlobal('window', shell.win)
    expect(await keepBackup('{}')).toBeNull()
    vi.stubGlobal('window', {})
    expect(await keepBackup('{}')).toBeNull()
  })

  it('hasBackup: whether the latest snapshot is on disk; yes when the folder cannot be read', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    expect(await hasBackup()).toBe(false)
    shell.files.set(`MEW/mew-backup-${day()}.json`, '{}')
    expect(await hasBackup()).toBe(false) // a dated copy alone is not the latest
    shell.files.set('MEW/mew-backup.json', '{}')
    expect(await hasBackup()).toBe(true)
    shell.win.__TAURI__.fs.readDir = async () => {
      throw new Error('EBUSY')
    }
    expect(await hasBackup()).toBe(true)
    vi.stubGlobal('window', {})
    expect(await hasBackup()).toBe(false)
  })

  it('readBackup returns the snapshot, or null when the file is gone', async () => {
    const shell = fakeShell()
    shell.files.set('MEW/mew-backup.json', '{"x":1}')
    vi.stubGlobal('window', shell.win)
    expect(await readBackup()).toBe('{"x":1}')
    shell.files.delete('MEW/mew-backup.json')
    expect(await readBackup()).toBeNull()
  })

  it('DS-1: a kept copy is read and found by its name, and only a backup name is read', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const kept = await keepBackup('{"week":"theirs"}')
    const name = kept!.slice(kept!.lastIndexOf('/') + 1)
    expect(name).toBe(`mew-backup-kept-${day()}.json`)
    expect(backupPath(name)).toBe(kept)
    expect(await readBackup(name)).toBe('{"week":"theirs"}')
    expect(await hasBackup(name)).toBe(true)
    expect(await hasBackup(`mew-backup-kept-${day()}-2.json`)).toBe(false)
    /* a name from settings never reaches outside the folder or another file */
    shell.files.set('MEW/notes.json', '{"secret":1}')
    shell.files.set('notes.json', '{"secret":1}')
    for (const other of ['notes.json', '../notes.json', 'mew-backup-before-brain.json']) {
      expect(await readBackup(other)).toBeNull()
      expect(await hasBackup(other)).toBe(false)
    }
  })

  it('latestBackupDate reads the newest rotation name', async () => {
    const shell = fakeShell()
    shell.files.set('MEW/mew-backup-2026-05-30.json', '{}')
    shell.files.set('MEW/mew-backup-2026-06-02.json', '{}')
    shell.files.set('MEW/mew-backup.json', '{}')
    vi.stubGlobal('window', shell.win)
    expect(await latestBackupDate()).toBe('2026-06-02')
  })

  it('close flush under hide-to-tray (#283): every close is claimed, a dirty backup flushes, nothing is destroyed', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    let dirty = true
    const flush = vi.fn(async () => {
      dirty = false
    })
    registerCloseFlush(() => dirty, flush)
    await Promise.resolve() // onCloseRequested registration is async
    expect(shell.closeHandlers).toHaveLength(1)
    let prevented = false
    await shell.closeHandlers[0]({ preventDefault: () => (prevented = true) })
    await Promise.resolve() // the flush is fire-and-forget — let it land
    expect(prevented).toBe(true)
    expect(flush).toHaveBeenCalledOnce()
    /* the shell hid the window; destroying it here would undo hide-to-tray */
    expect(shell.isDestroyed()).toBe(false)
    /* a clean close is STILL claimed — an unclaimed close makes the guest
       wrapper destroy the window the shell just hid — but flushes nothing */
    prevented = false
    await shell.closeHandlers[0]({ preventDefault: () => (prevented = true) })
    expect(prevented).toBe(true)
    expect(flush).toHaveBeenCalledOnce()
    expect(shell.isDestroyed()).toBe(false)
  })

  /* task 188: a real exit asks for the backup that waits before the shell
     stops the brain, and goes on when the webview answers */
  it('exit flush: a dirty backup writes once, then the answer goes back; a clean one answers at once', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    let dirty = true
    let release = () => {}
    const flush = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = () => {
            dirty = false
            resolve()
          }
        })
    )
    registerCloseFlush(() => dirty, flush)
    await Promise.resolve() // listen registration is async
    const ask = shell.listeners.get('mew://flush-backup')
    expect(ask).toBeDefined()
    const answers = () => shell.invokes.filter((i) => i.cmd === 'backup_flushed').length

    ask!({ payload: null })
    expect(flush).toHaveBeenCalledOnce()
    await Promise.resolve()
    expect(answers()).toBe(0) // the copy is still being written
    release()
    await vi.waitFor(() => expect(answers()).toBe(1))
    expect(flush).toHaveBeenCalledOnce()

    /* clean: nothing to write, the answer goes back in the same turn */
    ask!({ payload: null })
    expect(flush).toHaveBeenCalledOnce()
    expect(answers()).toBe(2)
  })

  /* task 188 B1: the backup and the brain outbox both register; the first
     answer lets the exit go, so one listener answers for all of them, after
     the last write that has work lands */
  it('exit flush: one listener answers once, after every flush with work has landed', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const quick = vi.fn(async () => {})
    let release = () => {}
    const writing = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    const clean = vi.fn(async () => {})
    registerCloseFlush(() => true, quick)
    registerCloseFlush(() => true, writing)
    registerCloseFlush(() => false, clean)
    await Promise.resolve()
    expect(shell.listened.filter((name) => name === 'mew://flush-backup')).toHaveLength(1)
    const answers = () => shell.invokes.filter((i) => i.cmd === 'backup_flushed').length

    shell.listeners.get('mew://flush-backup')!({ payload: null })
    expect(quick).toHaveBeenCalledOnce()
    expect(writing).toHaveBeenCalledOnce()
    expect(clean).not.toHaveBeenCalled()
    await new Promise((r) => setTimeout(r, 0))
    expect(answers()).toBe(0) // the quick one landed; the other is still writing
    release()
    await vi.waitFor(() => expect(answers()).toBe(1))
  })

  it('exit flush: a write that fails still answers, so the exit waits no longer than it must', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const flush = vi.fn(async () => {
      throw new Error('disk full')
    })
    registerCloseFlush(() => true, flush)
    await Promise.resolve()
    shell.listeners.get('mew://flush-backup')!({ payload: null })
    await vi.waitFor(() =>
      expect(shell.invokes.filter((i) => i.cmd === 'backup_flushed')).toHaveLength(1)
    )
    expect(flush).toHaveBeenCalledOnce()
  })

  /* task 276: the shell waits 3 s at most; the exit gives each flush the
     first 1.5 s for writes still on their way, the rest for its backup. The
     window's close sets no bound: the app lives on */
  it('exit flush: each flush gets 1.5 s of the 3 s for writes on their way; the close sets no bound', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const flush = vi.fn(async () => {})
    registerCloseFlush(() => true, flush)
    await Promise.resolve()
    shell.listeners.get('mew://flush-backup')!({ payload: null })
    expect(flush).toHaveBeenCalledOnce()
    expect(flush).toHaveBeenLastCalledWith(1_500)
    await shell.closeHandlers[0]({ preventDefault: () => {} })
    expect(flush).toHaveBeenCalledTimes(2)
    expect(flush).toHaveBeenLastCalledWith()
  })
})

/* Task 109 (review M1): the copy a reload's line keeps while this device
   refuses its writes and the close journal too. It has a name of its own,
   mew-backup-held-<day>.json, that no backup writes and no rotation prunes,
   and a start lists it to offer it back. Its answer renames it to a kept
   name, so no start offers it again. Reached by name: the calls are new. */
describe('task 109: the held copy', () => {
  type Call = (...a: unknown[]) => Promise<unknown>
  const shellCall = (name: string) => (desktop as unknown as Record<string, Call>)[name]
  const keepHeldCopy = (json: string, own?: string) => shellCall('keepHeldCopy')(json, own)
  const heldCopies = () => shellCall('heldCopies')() as Promise<string[]>
  const endHeldCopy = (file: string) => shellCall('endHeldCopy')(file)
  const HELD = `mew-backup-held-${day()}.json`

  it('is written under its own name, the next free one that day, the owner’s alone to read', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    expect(await keepHeldCopy('{"week":"held"}')).toBe(HELD)
    expect(await keepHeldCopy('{"week":"later"}')).toBe(`mew-backup-held-${day()}-2.json`)
    expect(shell.files.get(`MEW/${HELD}`)).toBe('{"week":"held"}')
    expect(shell.modes.get(`MEW/${HELD}`)).toBe(0o600)
    /* its own name, given again: that copy is written over, whole */
    expect(await keepHeldCopy('{"week":"newer"}', HELD)).toBe(HELD)
    expect(shell.files.get(`MEW/${HELD}`)).toBe('{"week":"newer"}')
  })

  it('outlives every backup: twenty days of them, and mew-backup.json written each time', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const held = await keepHeldCopy('{"week":"held"}')
    expect(held, 'SPEC: the held copy is written').toBe(HELD)
    vi.useFakeTimers()
    try {
      for (let d = 1; d <= 20; d++) {
        vi.setSystemTime(new Date(2026, 6, d, 12))
        await writeBackup(`{"day":${d}}`)
      }
    } finally {
      vi.useRealTimers()
    }
    expect(shell.files.get(`MEW/${HELD}`)).toBe('{"week":"held"}')
    expect(shell.removed).not.toContain(`MEW/${HELD}`)
  })

  it('a start lists the held copies, oldest first, and reads each by its name', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    shell.files.set('MEW/mew-backup-held-2026-07-02.json', '{"n":3}')
    shell.files.set('MEW/mew-backup-held-2026-07-01-2.json', '{"n":2}')
    shell.files.set('MEW/mew-backup-held-2026-07-01.json', '{"n":1}')
    shell.files.set('MEW/mew-backup-kept-2026-07-01.json', '{"kept":1}')
    shell.files.set('MEW/mew-backup.json', '{"latest":1}')
    expect(await heldCopies()).toEqual([
      'mew-backup-held-2026-07-01.json',
      'mew-backup-held-2026-07-01-2.json',
      'mew-backup-held-2026-07-02.json',
    ])
    expect(await readBackup('mew-backup-held-2026-07-02.json')).toBe('{"n":3}')
  })

  it('its answer renames it to a kept name, which a start no longer lists', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    shell.files.set(`MEW/mew-backup-kept-${day()}.json`, '{"kept":1}')
    expect(await keepHeldCopy('{"week":"held"}'), 'SPEC: the held copy is written').toBe(HELD)
    const kept = `mew-backup-kept-${day()}-2.json`
    expect(await endHeldCopy(HELD)).toBe(kept)
    expect(shell.files.get(`MEW/${kept}`)).toBe('{"week":"held"}')
    expect(shell.files.has(`MEW/${HELD}`)).toBe(false)
    expect(await heldCopies()).toEqual([])
    expect(await readBackup(kept)).toBe('{"week":"held"}')
  })

  it('a plain browser keeps none and lists none', async () => {
    vi.stubGlobal('window', {})
    expect(await heldCopies()).toEqual([])
    expect(await keepHeldCopy('{}')).toBeNull()
  })
})

describe('oauthLoopback', () => {
  const settle = () => new Promise<void>((r) => setTimeout(r, 0))
  const STATE = 'st-4c1e'

  it('refuses to run outside the shell', async () => {
    vi.stubGlobal('window', {})
    await expect(oauthLoopback(STATE, () => 'https://x')).rejects.toThrow(/desktop shell/)
  })

  it('needs a state of its own: an empty one starts no loopback (SEC 4)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    await expect(oauthLoopback('', () => 'https://x')).rejects.toThrow(/its own state/)
    expect(shell.invokes.map((i) => i.cmd)).toEqual([])
  })

  it('opens the auth URL for the bound port and resolves on the token-bearing hit only', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const p = oauthLoopback(
      STATE,
      (port) => `https://accounts.google.com/o/oauth2/v2/auth?p=${port}`
    )
    await settle()
    expect(shell.openedUrls).toEqual([
      `https://accounts.google.com/o/oauth2/v2/auth?p=${OAUTH_PORTS[0]}`,
    ])
    const emit = shell.listeners.get('oauth://url')!
    /* the bare redirect (fragment stayed in the browser) must NOT settle it */
    emit({ payload: `http://localhost:${OAUTH_PORTS[0]}/` })
    /* the response page re-posts the fragment as a query — this settles it */
    emit({
      payload: `http://localhost:${OAUTH_PORTS[0]}/?access_token=tok123&expires_in=3599&state=${STATE}`,
    })
    await expect(p).resolves.toContain('access_token=tok123')
    await settle()
    expect(shell.invokes.map((i) => i.cmd)).toEqual([
      'plugin:oauth|start',
      'focus_main_window',
      'plugin:oauth|cancel',
    ])
    expect(shell.listeners.size).toBe(0) // unlistened after settling
  })

  it('raises MEW exactly once when the redirect lands, even on duplicate hits', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const p = oauthLoopback(STATE, () => 'https://accounts.google.com/x')
    await settle()
    const emit = shell.listeners.get('oauth://url')!
    emit({ payload: `http://localhost:${OAUTH_PORTS[0]}/?access_token=tok&state=${STATE}` })
    emit({ payload: `http://localhost:${OAUTH_PORTS[0]}/?access_token=tok&state=${STATE}` })
    await p
    await settle()
    expect(shell.invokes.filter((i) => i.cmd === 'focus_main_window')).toHaveLength(1)
  })

  it('raises MEW on an error-carrying redirect too — the human is done either way', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const p = oauthLoopback(STATE, () => 'https://accounts.google.com/x')
    await settle()
    shell.listeners.get('oauth://url')!({
      payload: `http://localhost/?error=access_denied&state=${STATE}`,
    })
    await expect(p).resolves.toContain('error=access_denied')
    await settle()
    expect(shell.invokes.filter((i) => i.cmd === 'focus_main_window')).toHaveLength(1)
  })

  it('starts the listener on the fixed candidate ports (exact-match redirect URIs)', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const p = oauthLoopback(STATE, () => 'https://accounts.google.com/x')
    await settle()
    const start = shell.invokes.find((i) => i.cmd === 'plugin:oauth|start')!
    expect((start.args!.config as { ports: number[] }).ports).toEqual(OAUTH_PORTS)
    shell.listeners.get('oauth://url')!({
      payload: `http://localhost/?error=access_denied&state=${STATE}`,
    })
    await expect(p).resolves.toContain('error=access_denied')
  })

  /* SEC 4: any local process can reach the loopback port; only the hit that
     brings back this sign-in's own state settles it */
  it('a hit with a wrong or missing state does not settle; the right one does', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const p = oauthLoopback(STATE, () => 'https://accounts.google.com/x')
    let settled = ''
    p.then((url) => (settled = url))
    await settle()
    const emit = shell.listeners.get('oauth://url')!
    const port = OAUTH_PORTS[0]
    emit({ payload: `http://localhost:${port}/?error=x` })
    emit({ payload: `http://localhost:${port}/?error=x&state=st-other` })
    emit({ payload: `http://localhost:${port}/?code=evil&state=` })
    emit({ payload: `http://localhost:${port}/?access_token=evil&state=${STATE}x` })
    emit({ payload: `http://localhost:${port}/#access_token=evil&state=st-other` })
    emit({ payload: `not a url ?error=x&state=${STATE}` })
    await settle()
    expect(settled).toBe('')
    expect(shell.invokes.map((i) => i.cmd)).toEqual(['plugin:oauth|start'])
    expect(shell.listeners.has('oauth://url')).toBe(true) // still waiting
    emit({ payload: `http://localhost:${port}/?access_token=tok&state=${STATE}` })
    await expect(p).resolves.toBe(`http://localhost:${port}/?access_token=tok&state=${STATE}`)
    await settle()
    expect(shell.invokes.map((i) => i.cmd)).toEqual([
      'plugin:oauth|start',
      'focus_main_window',
      'plugin:oauth|cancel',
    ])
  })

  it('reads the state from a fragment as well as from the query', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const p = oauthLoopback(STATE, () => 'https://accounts.google.com/x')
    await settle()
    shell.listeners.get('oauth://url')!({
      payload: `http://localhost:${OAUTH_PORTS[0]}/#access_token=tok&state=${STATE}`,
    })
    await expect(p).resolves.toContain('access_token=tok')
  })

  it('a hit the loopback could not read leaves the sign-in waiting', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const p = oauthLoopback(STATE, () => 'https://accounts.google.com/x')
    let outcome = 'waiting'
    p.then(
      () => (outcome = 'resolved'),
      () => (outcome = 'rejected')
    )
    await settle()
    shell.listeners.get('oauth://invalid-url')?.({ payload: 'garbage' })
    await settle()
    expect(outcome).toBe('waiting')
    shell.listeners.get('oauth://url')!({
      payload: `http://localhost/?access_token=tok&state=${STATE}`,
    })
    await expect(p).resolves.toContain('access_token=tok')
  })

  it('times out instead of hanging, and still cancels the listener', async () => {
    vi.useFakeTimers()
    try {
      const shell = fakeShell()
      vi.stubGlobal('window', shell.win)
      const p = oauthLoopback(STATE, () => 'https://accounts.google.com/x', 120_000)
      const rejection = expect(p).rejects.toThrow(/timed out after 120s/)
      await vi.advanceTimersByTimeAsync(121_000)
      await rejection
      expect(shell.invokes.map((i) => i.cmd)).toContain('plugin:oauth|cancel')
      /* nobody came back — a timeout must not yank the window forward */
      expect(shell.invokes.map((i) => i.cmd)).not.toContain('focus_main_window')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('oauth landing page', () => {
  const settle = () => new Promise<void>((r) => setTimeout(r, 0))

  /* the page ships only as the response string inside plugin:oauth|start —
     capture it through that seam instead of exporting the constant */
  let html = ''
  beforeAll(async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const p = oauthLoopback('st', () => 'https://accounts.google.com/x')
    await settle()
    const start = shell.invokes.find((i) => i.cmd === 'plugin:oauth|start')!
    shell.listeners.get('oauth://url')!({ payload: 'http://localhost/?access_token=t&state=st' })
    await p
    html = (start.args!.config as { response: string }).response
  })

  /* drive the page's inline script with hand fakes (no jsdom in this suite);
     the forward fetch settles only when the test says so. The address is the
     object passed in: history.replaceState writes it as a browser does, and
     each forward records what it held at that moment (SEC, task 193) */
  type Address = { hash?: string; search?: string; pathname?: string }
  function runPage(loc: Address, opts: { postThrows?: boolean } = {}) {
    loc.hash ??= ''
    loc.search ??= ''
    loc.pathname ??= '/'
    const atPost: string[] = []
    const els: Record<string, { textContent: string; style: Record<string, string> }> = {
      m: { textContent: /id="m">([^<]*)</.exec(html)![1], style: {} },
      p: { textContent: '', style: { display: 'none' } },
    }
    const fetched: string[] = []
    let settleForward: (() => void) | undefined
    const timers: { fn: () => void; ms: number }[] = []
    let closes = 0
    const script = /<script>([\s\S]*)<\/script>/.exec(html)![1]
    new Function('location', 'history', 'document', 'fetch', 'setTimeout', 'window', script)(
      loc,
      {
        replaceState: (_state: unknown, _title: string, url: string) => {
          const next = new URL(url, 'http://127.0.0.1')
          Object.assign(loc, { hash: next.hash, search: next.search, pathname: next.pathname })
        },
      },
      { getElementById: (id: string) => els[id] },
      (url: string) => {
        atPost.push(`${loc.pathname}${loc.search}${loc.hash}`)
        if (opts.postThrows) throw new Error('the forward failed')
        fetched.push(url)
        return { finally: (cb: () => void) => (settleForward = cb) }
      },
      (fn: () => void, ms: number) => timers.push({ fn, ms }),
      { close: () => closes++ }
    )
    return {
      els,
      fetched,
      atPost,
      timers,
      forward: () => settleForward!(),
      closes: () => closes,
    }
  }

  it('is MEW-voiced, fully inline: prompt grammar, both outcome lines, zero external URLs', () => {
    expect(html).not.toMatch(/https?:\/\//)
    expect(html).toMatch(/>mew<\/span> <span[^>]*>❯</)
    expect(html).toContain('#060708')
    expect(html).toContain('JetBrains Mono')
    expect(html).toContain('finishing sign-in…')
    expect(html).toContain('✓ connected — you can close this tab')
    expect(html).toContain(
      'the key went straight to MEW on this device — it is gone from this tab’s address'
    )
    expect(html).toContain("that didn't go through — head back to MEW and try again")
    expect(html).toContain('window.close()')
  })

  it('token fragment: forwards it, then shows ✓ + privacy line and schedules the close', () => {
    const page = runPage({ hash: '#access_token=tok123&expires_in=3599' })
    expect(page.fetched).toEqual(['/?access_token=tok123&expires_in=3599'])
    expect(page.els.m.textContent).toBe('finishing sign-in…') // pending until the forward settles
    page.forward()
    expect(page.els.m.textContent).toBe('✓ connected — you can close this tab')
    expect(page.els.p.style.display).toBe('block')
    expect(page.timers.map((t) => t.ms)).toEqual([400])
    expect(page.closes()).toBe(0)
    page.timers[0].fn()
    expect(page.closes()).toBe(1)
  })

  it('error fragment: still forwards (the app-side flow must settle) but never claims success', () => {
    const page = runPage({ hash: '#error=access_denied' })
    expect(page.fetched).toEqual(['/?error=access_denied'])
    page.forward()
    expect(page.els.m.textContent).toBe("that didn't go through — head back to MEW and try again")
    expect(page.els.m.textContent).not.toContain('connected')
    expect(page.els.p.style.display).toBe('none') // privacy line stays gated behind success
    expect(page.timers).toHaveLength(0) // no auto-close on a failed run
  })

  it('error in the query (no fragment): error copy with nothing left to forward', () => {
    const page = runPage({ search: '?error=access_denied' })
    expect(page.fetched).toHaveLength(0)
    expect(page.els.m.textContent).toBe("that didn't go through — head back to MEW and try again")
    expect(page.timers).toHaveLength(0)
  })

  /* SEC (task 193): the tab keeps the address the page landed on (its address bar
     and back button), so the page clears it as its first act, before anything can
     fail */
  it('the address holds no token when the token leaves the page', () => {
    const loc: Address = { hash: '#access_token=tok123&state=st' }
    const page = runPage(loc)
    expect(page.atPost).toEqual(['/'])
    expect(page.fetched).toEqual(['/?access_token=tok123&state=st'])
    page.forward()
    expect(page.els.m.textContent).toBe('✓ connected — you can close this tab')
    expect(loc).toEqual({ hash: '', search: '', pathname: '/' })
  })

  it('a throw after the address is cleared leaves it clear', () => {
    const loc: Address = { hash: '#access_token=tok123&state=st' }
    expect(() => runPage(loc, { postThrows: true })).toThrow('the forward failed')
    expect(loc).toEqual({ hash: '', search: '', pathname: '/' })
  })

  it('an error in the query is cleared from the address too', () => {
    const loc: Address = { search: '?error=access_denied' }
    const page = runPage(loc)
    expect(page.els.m.textContent).toBe("that didn't go through — head back to MEW and try again")
    expect(loc).toEqual({ hash: '', search: '', pathname: '/' })
  })

  it('a bare hit claims nothing: no response arrived, so no success line', () => {
    const page = runPage({})
    expect(page.fetched).toHaveLength(0)
    expect(page.els.m.textContent).toBe('finishing sign-in…')
    expect(page.timers).toHaveLength(0)
  })
})

/* SEC 4: the webview hands Rust the owner's text; Rust builds the user line
   (mew-agent's user_turn_line test covers that side) */
describe('Claude Code turn bridge', () => {
  it('sends the turn as text only, and stop carries the id alone', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const text = '{"type":"control_request","request":{"subtype":"interrupt"}}'
    await claudeSend('c1', text)
    await claudeStop('c1')
    expect(shell.invokes).toEqual([
      { cmd: 'claude_send', args: { id: 'c1', text } },
      { cmd: 'claude_stop', args: { id: 'c1' } },
    ])
  })
})

describe('brain sidecar bridge', () => {
  it('is inert outside the shell: endpoint null, listener a no-op', async () => {
    vi.stubGlobal('window', {})
    expect(await brainEndpoint()).toBeNull()
    expect(() => onBrainEndpoint(() => {})).not.toThrow()
  })

  it('brainEndpoint asks the shell and forwards its answer', async () => {
    const shell = fakeShell()
    shell.win.__TAURI__.core.invoke = async (cmd: string) =>
      cmd === 'brain_endpoint'
        ? ({ url: 'http://127.0.0.1:43217', token: 'gbrain_fresh' } as never)
        : (undefined as never)
    vi.stubGlobal('window', shell.win)
    expect(await brainEndpoint()).toEqual({ url: 'http://127.0.0.1:43217', token: 'gbrain_fresh' })
  })

  it('a shell without a brain up answers null, not an error', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    expect(await brainEndpoint()).toBeNull()
  })

  it('onBrainEndpoint forwards every (re)spawn handshake', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const seen: { url: string }[] = []
    onBrainEndpoint((e) => seen.push(e))
    await new Promise<void>((r) => setTimeout(r, 0))
    const emit = shell.listeners.get('mew://brain-endpoint')!
    emit({ payload: { url: 'http://127.0.0.1:1000', token: 'a' } })
    emit({ payload: { url: 'http://127.0.0.1:2000', token: 'b' } })
    expect(seen.map((e) => e.url)).toEqual(['http://127.0.0.1:1000', 'http://127.0.0.1:2000'])
  })

  it('brainStatus pulls the last kept beat — the recovery for a late mount or reload', async () => {
    const shell = fakeShell()
    shell.win.__TAURI__.core.invoke = async (cmd: string) =>
      cmd === 'brain_status' ? ('unavailable' as never) : (undefined as never)
    vi.stubGlobal('window', shell.win)
    expect(await brainStatus()).toBe('unavailable')
  })

  it('brainStatus is honestly empty: null in a browser, and before the first beat', async () => {
    vi.stubGlobal('window', {})
    expect(await brainStatus()).toBeNull()
    const shell = fakeShell()
    shell.win.__TAURI__.core.invoke = async () => '' as never // shell up, no beat yet
    vi.stubGlobal('window', shell.win)
    expect(await brainStatus()).toBeNull()
  })
})

describe('window focus bridge', () => {
  it('is inert outside the shell', async () => {
    vi.stubGlobal('window', {})
    await expect(focusMainWindow()).resolves.toBeUndefined()
  })

  it('hands off to the shell command', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    await focusMainWindow()
    expect(shell.invokes.map((i) => i.cmd)).toContain('focus_main_window')
  })

  it('a refusing shell is swallowed, never thrown — the nudge still lives in chat', async () => {
    const shell = fakeShell()
    shell.win.__TAURI__.core.invoke = async () => {
      throw new Error('window gone')
    }
    vi.stubGlobal('window', shell.win)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(focusMainWindow()).resolves.toBeUndefined()
    warn.mockRestore()
  })
})

describe('tray bridge (#283)', () => {
  const settle = () => new Promise<void>((r) => setTimeout(r, 0))

  it('is inert outside the shell: listeners no-op, updateTray resolves to nothing', async () => {
    vi.stubGlobal('window', {})
    expect(() => onShellTick(() => {})).not.toThrow()
    expect(() => onTrayAction(() => {})).not.toThrow()
    await expect(updateTray('focus', 'anything')).resolves.toBeUndefined()
  })

  it('onShellTick fires the callback once per metronome beat', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    let beats = 0
    onShellTick(() => beats++)
    await settle()
    const emit = shell.listeners.get('mew://tick')!
    emit({ payload: null })
    emit({ payload: null })
    expect(beats).toBe(2)
  })

  it('onTrayAction forwards the shell payload verbatim', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const seen: string[] = []
    onTrayAction((a) => seen.push(a))
    await settle()
    const emit = shell.listeners.get('mew://tray')!
    emit({ payload: 'start-next' })
    emit({ payload: 'done' })
    emit({ payload: 'quick-capture' })
    emit({ payload: 'open' })
    expect(seen).toEqual(['start-next', 'done', 'quick-capture', 'open'])
  })

  it('updateTray hands the dot + tooltip to the shell command', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    await updateTray('rest', 'Rest — 12 min left')
    expect(shell.invokes).toContainEqual({
      cmd: 'update_tray',
      args: { state: 'rest', tooltip: 'Rest — 12 min left' },
    })
  })

  it('a refusing shell is swallowed — tray chrome must never break the week', async () => {
    const shell = fakeShell()
    shell.win.__TAURI__.core.invoke = async () => {
      throw new Error('no tray on this session')
    }
    vi.stubGlobal('window', shell.win)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(updateTray('idle', 'nothing scheduled — all yours')).resolves.toBeUndefined()
    warn.mockRestore()
  })
})

describe('global capture hotkey (#284)', () => {
  it('is a cheerful no-op off the shell — the in-app hotkey carries capture there', async () => {
    vi.stubGlobal('window', {})
    await expect(setCaptureHotkey('CmdOrCtrl+Shift+C')).resolves.toBe(true)
    await expect(setCaptureHotkey(null)).resolves.toBe(true)
  })

  it('hands the accelerator to the shell command and resolves true', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    await expect(setCaptureHotkey('CmdOrCtrl+Shift+C')).resolves.toBe(true)
    expect(shell.invokes).toContainEqual({
      cmd: 'set_capture_hotkey',
      args: { accel: 'CmdOrCtrl+Shift+C' },
    })
  })

  it('null rides the same command — disable is an explicit release, not an omission', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    await expect(setCaptureHotkey(null)).resolves.toBe(true)
    expect(shell.invokes).toContainEqual({ cmd: 'set_capture_hotkey', args: { accel: null } })
  })

  /* task 117 review (m2): the answer names the step the OS refused */
  it.each([new Error('HotKey already registered'), 'HotKey already registered'])(
    "a refusing shell resolves 'taken', never throws — collision is a state, not an error (%s)",
    async (refusal) => {
      const shell = fakeShell()
      shell.win.__TAURI__.core.invoke = async () => {
        throw refusal
      }
      vi.stubGlobal('window', shell.win)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await expect(setCaptureHotkey('CmdOrCtrl+Shift+C')).resolves.toBe('taken')
      warn.mockRestore()
    }
  )

  it.each(['CmdOrCtrl+Shift+K', null])(
    "a release the OS refused (the shell's \"release refused: \") resolves 'held': the old key is still MEW's (%s)",
    async (accel) => {
      const shell = fakeShell()
      shell.win.__TAURI__.core.invoke = async () => {
        throw 'release refused: HotKey is busy'
      }
      vi.stubGlobal('window', shell.win)
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      await expect(setCaptureHotkey(accel)).resolves.toBe('held')
      warn.mockRestore()
    }
  )
})

describe('self-update bridge', () => {
  it('is inert outside the shell; applyUpdate refuses honestly', async () => {
    vi.stubGlobal('window', {})
    expect(() => onUpdateReady(() => {})).not.toThrow()
    await expect(applyUpdate()).rejects.toThrow(/desktop shell/)
  })

  it('onUpdateReady forwards the staged version from the shell event', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const seen: string[] = []
    onUpdateReady((v) => seen.push(v))
    await new Promise<void>((r) => setTimeout(r, 0))
    shell.listeners.get('mew://update-ready')!({ payload: '0.2.0' })
    expect(seen).toEqual(['0.2.0'])
  })

  it('applyUpdate hands off to the shell command', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    await applyUpdate()
    expect(shell.invokes.map((i) => i.cmd)).toContain('apply_update')
  })
})

/* Task 274: every copy MEW says it kept is its own file. keepBackup (the
   backup a declined offer named) and endHeldCopy (a held copy answered) each
   list the folder, pick the next free mew-backup-kept-<day>[-n].json, then
   write or rename to it. Each row holds the first keep inside that gap (its
   listing, answered as the folder was when it listed, or its rename) while
   the second keep runs, then lets it go: the two copies end as two files,
   each with its own contents, and each answer names its own file. Past the
   held premise every claim is soft, so a row that fails shows each claim it
   breaks: the names, the files, and which copy's contents are gone. */
describe('task 274: two copies kept at the same moment', () => {
  const KEPT = `mew-backup-kept-${day()}.json`
  const KEPT_2 = `mew-backup-kept-${day()}-2.json`
  const HELD = `mew-backup-held-${day()}.json`
  const HELD_2 = `mew-backup-held-${day()}-2.json`
  type Shell = ReturnType<typeof fakeShell>
  /* every promise and timer a keep starts has run */
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise<void>((r) => setTimeout(r, 0))
  }
  /** The first readDir, or the first rename onto a kept name, waits until
      `release`. A held readDir answers with the folder as it was when it was
      called. `reached`: the hold has caught a call. */
  function holdFirst(shell: Shell, call: 'readDir' | 'rename') {
    const fs = shell.win.__TAURI__.fs
    let open = () => {}
    const gate = new Promise<void>((r) => (open = r))
    let reached = false
    if (call === 'readDir') {
      const list = fs.readDir
      fs.readDir = async (dir: string) => {
        if (reached) return list(dir)
        reached = true
        const listed = await list(dir)
        await gate
        return listed
      }
    } else {
      const move = fs.rename
      fs.rename = async (from: string, to: string) => {
        if (reached || !to.startsWith('MEW/mew-backup-kept-')) return move(from, to)
        reached = true
        await gate
        return move(from, to)
      }
    }
    return { release: () => open(), reached: () => reached }
  }
  /* the kept names in the folder, sorted ("-2.json" sorts before ".json") */
  const keptFiles = (shell: Shell) =>
    [...shell.files.keys()].filter((p) => p.startsWith('MEW/mew-backup-kept-')).sort()

  it('two declined offers at once: two kept files, each named by its own answer', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const hold = holdFirst(shell, 'readDir')
    const first = keepBackup('{"week":"first"}')
    await settle()
    expect(hold.reached(), 'SPEC: the first keep waits at its listing').toBe(true)
    const second = keepBackup('{"week":"second"}')
    await settle()
    hold.release()
    expect.soft(await first).toBe(`Documents/MEW/${KEPT}`)
    expect
      .soft(await second, 'the second keep names a file of its own')
      .toBe(`Documents/MEW/${KEPT_2}`)
    expect.soft(keptFiles(shell)).toEqual([`MEW/${KEPT}`, `MEW/${KEPT_2}`].sort())
    expect.soft(shell.files.get(`MEW/${KEPT}`)).toBe('{"week":"first"}')
    expect.soft(shell.files.get(`MEW/${KEPT_2}`)).toBe('{"week":"second"}')
  })

  it('a held copy answered while a declined offer keeps its backup: two files', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    shell.files.set(`MEW/${HELD}`, '{"week":"held"}')
    const hold = holdFirst(shell, 'readDir')
    const ended = desktop.endHeldCopy(HELD)
    await settle()
    expect(hold.reached(), 'SPEC: the held copy waits at its listing').toBe(true)
    const kept = keepBackup('{"week":"declined"}')
    await settle()
    hold.release()
    expect.soft(await ended).toBe(KEPT)
    expect
      .soft(await kept, 'the declined backup names a file of its own')
      .toBe(`Documents/MEW/${KEPT_2}`)
    expect.soft(keptFiles(shell)).toEqual([`MEW/${KEPT}`, `MEW/${KEPT_2}`].sort())
    expect.soft(shell.files.get(`MEW/${KEPT}`)).toBe('{"week":"held"}')
    expect.soft(shell.files.get(`MEW/${KEPT_2}`)).toBe('{"week":"declined"}')
    expect.soft(shell.files.has(`MEW/${HELD}`)).toBe(false)
  })

  it('a declined offer keeping its backup while a held copy is answered: two files', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    shell.files.set(`MEW/${HELD}`, '{"week":"held"}')
    const hold = holdFirst(shell, 'rename')
    const kept = keepBackup('{"week":"declined"}')
    await settle()
    expect(hold.reached(), 'SPEC: the declined backup waits at its rename').toBe(true)
    const ended = desktop.endHeldCopy(HELD)
    await settle()
    hold.release()
    expect.soft(await kept).toBe(`Documents/MEW/${KEPT}`)
    expect.soft(await ended, 'the held copy names a file of its own').toBe(KEPT_2)
    expect.soft(keptFiles(shell)).toEqual([`MEW/${KEPT}`, `MEW/${KEPT_2}`].sort())
    expect.soft(shell.files.get(`MEW/${KEPT}`)).toBe('{"week":"declined"}')
    expect.soft(shell.files.get(`MEW/${KEPT_2}`)).toBe('{"week":"held"}')
    expect.soft(shell.files.has(`MEW/${HELD}`)).toBe(false)
  })

  it('two held copies from today answered at once: two kept files', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    shell.files.set(`MEW/${HELD}`, '{"week":"one"}')
    shell.files.set(`MEW/${HELD_2}`, '{"week":"two"}')
    const hold = holdFirst(shell, 'rename')
    const one = desktop.endHeldCopy(HELD)
    await settle()
    expect(hold.reached(), 'SPEC: the first held copy waits at its rename').toBe(true)
    const two = desktop.endHeldCopy(HELD_2)
    await settle()
    hold.release()
    expect.soft(await one).toBe(KEPT)
    expect.soft(await two, 'the second held copy names a file of its own').toBe(KEPT_2)
    expect.soft(keptFiles(shell)).toEqual([`MEW/${KEPT}`, `MEW/${KEPT_2}`].sort())
    expect.soft(shell.files.get(`MEW/${KEPT}`)).toBe('{"week":"one"}')
    expect.soft(shell.files.get(`MEW/${KEPT_2}`)).toBe('{"week":"two"}')
  })

  it('the lines: "start fresh" and "keep it in the folder" at once name two files', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    shell.files.set(`MEW/${HELD}`, '{"week":"held"}')
    const said: string[] = []
    const offerDoor: OfferDoor = {
      latest: 'mew-backup.json',
      offered: () => undefined,
      held: () => '{"week":"declined"}',
      hold: () => {},
      save: async () => {},
      queueBackup: () => {},
      say: (body) => said.push(body),
      offer: () => {},
      restore: async () => 'restored',
      settleKeep: async () => 'kept',
      waits: () => {},
    }
    const heldDoor: HeldDoor = {
      say: (body) => said.push(body),
      restore: async () => 'restored',
      waits: () => {},
    }
    const hold = holdFirst(shell, 'readDir')
    const fresh = answerOffer('decline', offerDoor)
    await settle()
    expect(hold.reached(), 'SPEC: the declined backup waits at its listing').toBe(true)
    const keep = answerHeld('keep', HELD, heldDoor)
    await settle()
    hold.release()
    await Promise.all([fresh, keep])
    expect
      .soft(said.sort())
      .toEqual([
        `Kept in the folder as Documents/MEW/${KEPT_2}.`,
        `Starting fresh. Your earlier backup is kept as Documents/MEW/${KEPT}.`,
      ])
    expect.soft(shell.files.get(`MEW/${KEPT}`)).toBe('{"week":"declined"}')
    expect.soft(shell.files.get(`MEW/${KEPT_2}`)).toBe('{"week":"held"}')
  })

  it('the lines: two held copies kept in the folder at once name two files', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    shell.files.set(`MEW/${HELD}`, '{"week":"one"}')
    shell.files.set(`MEW/${HELD_2}`, '{"week":"two"}')
    const said: string[] = []
    const door: HeldDoor = {
      say: (body) => said.push(body),
      restore: async () => 'restored',
      waits: () => {},
    }
    const hold = holdFirst(shell, 'rename')
    const one = answerHeld('keep', HELD, door)
    await settle()
    expect(hold.reached(), 'SPEC: the first held copy waits at its rename').toBe(true)
    const two = answerHeld('keep', HELD_2, door)
    await settle()
    hold.release()
    await Promise.all([one, two])
    expect
      .soft(said)
      .toEqual([
        `Kept in the folder as Documents/MEW/${KEPT}.`,
        `Kept in the folder as Documents/MEW/${KEPT_2}.`,
      ])
    expect.soft(shell.files.get(`MEW/${KEPT}`)).toBe('{"week":"one"}')
    expect.soft(shell.files.get(`MEW/${KEPT_2}`)).toBe('{"week":"two"}')
  })

  it('a keep that fails leaves the next one free to run: it takes the first name', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    const fs = shell.win.__TAURI__.fs
    const write = fs.writeTextFile
    let refused = false
    fs.writeTextFile = async (path: string, contents: string, opts?: { mode?: number }) => {
      if (!refused) {
        refused = true
        throw new Error('EACCES')
      }
      return write(path, contents, opts)
    }
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const [first, second] = await Promise.all([
      keepBackup('{"week":"refused"}'),
      keepBackup('{"week":"written"}'),
    ])
    warn.mockRestore()
    expect(first).toBeNull()
    expect(second).toBe(`Documents/MEW/${KEPT}`)
    expect(shell.files.get(`MEW/${KEPT}`)).toBe('{"week":"written"}')
  })

  it('one keep alone names its file as before', async () => {
    const shell = fakeShell()
    vi.stubGlobal('window', shell.win)
    shell.files.set(`MEW/${HELD}`, '{"week":"held"}')
    expect(await keepBackup('{"week":"declined"}')).toBe(`Documents/MEW/${KEPT}`)
    expect(await desktop.endHeldCopy(HELD)).toBe(KEPT_2)
    expect(shell.files.get(`MEW/${KEPT}`)).toBe('{"week":"declined"}')
    expect(shell.files.get(`MEW/${KEPT_2}`)).toBe('{"week":"held"}')
  })
})
