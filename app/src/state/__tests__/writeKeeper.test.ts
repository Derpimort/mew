/* DATA-SAFETY M5: a write that fails is held and written again, a newer write
   to the same row takes over, MEW says so once when the retries keep failing
   and once when they land, and an export carries what is held. */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StoragePort } from '../../adapters/storage-port'
import type { Settings } from '../../domain/types'
import { RETRY_EVERY_MS, RETRY_MS, keepWrites } from '../writeKeeper'

type Row = { id: string; ts?: number; v?: number }

/* a store of five tables, each of which can be made to refuse writes (a
   table's name), or only its puts or its deletes ('memory put') */
function fakeStore() {
  const tables = {
    blocks: new Map<string, Row>(),
    captures: new Map<string, Row>(),
    chat: new Map<string, Row>(),
    memory: new Map<string, Row>(),
  }
  const db = {
    tables,
    settings: null as Settings | null,
    refuse: new Set<string>(),
    /* a table's writes, or one kind ('blocks put'), held open: they never
       settle, as a transaction a close cuts off (task 139) */
    hold: new Set<string>(),
    /* task 278: one kind ('blocks put') waits until its promise settles */
    pause: new Map<string, Promise<void>>(),
    calls: [] as string[],
  }
  const gate = async (what: string) => {
    db.calls.push(what)
    if (db.hold.has(what) || db.hold.has(what.split(' ')[0])) await new Promise(() => {})
    const paused = db.pause.get(what)
    if (paused) await paused
    if (db.refuse.has(what) || db.refuse.has(what.split(' ')[0]))
      throw new Error('QuotaExceededError')
  }
  const put = (t: keyof typeof tables) => async (rows: Row[]) => {
    await gate(`${t} put`)
    for (const r of rows) tables[t].set(r.id, r)
  }
  const del = (t: keyof typeof tables) => async (ids: string[]) => {
    await gate(`${t} delete`)
    for (const id of ids) tables[t].delete(id)
  }
  const port = {
    putBlocks: put('blocks'),
    deleteBlocks: del('blocks'),
    putCaptures: put('captures'),
    deleteCaptures: del('captures'),
    putChat: put('chat'),
    deleteChat: del('chat'),
    putMemory: put('memory'),
    deleteMemory: del('memory'),
    /* one transaction: a refused put leaves the deletes undone too */
    foldMemory: async (rows: Row[], ids: string[]) => {
      await gate('memory fold')
      if (rows.length && db.refuse.has('memory put')) throw new Error('QuotaExceededError')
      for (const id of ids) tables.memory.delete(id)
      for (const r of rows) tables.memory.set(r.id, r)
    },
    putSettings: async (s: Settings) => {
      await gate('settings put')
      db.settings = s
    },
    exportJson: async () =>
      JSON.stringify({
        blocks: [...tables.blocks.values()],
        captures: [...tables.captures.values()],
        chat: [...tables.chat.values()],
        memory: [...tables.memory.values()],
        settings: db.settings,
      }),
    importJson: async () => {},
    wipe: async () => {},
  } as unknown as StoragePort
  return { db, port }
}

const hooks = () => ({ trouble: vi.fn(), recovered: vi.fn(), wrote: vi.fn() })
const quiet = (p: Promise<unknown>) => p.catch(() => {})
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('a write that fails is kept until it lands', () => {
  it('a refused chat write is written again after 1 s, and lands once the store takes it', async () => {
    const { db, port } = fakeStore()
    const h = hooks()
    const s = keepWrites(port, h)
    db.refuse.add('chat')
    await expect(s.putChat([{ id: 'm1', ts: 1 } as never])).rejects.toThrow('Quota')
    expect(s.keeper.held()).toBe(1)
    db.refuse.clear()
    await wait(RETRY_MS[0])
    expect(db.tables.chat.get('m1')).toEqual({ id: 'm1', ts: 1 })
    expect(s.keeper.held()).toBe(0)
    expect(h.trouble).not.toHaveBeenCalled() // landed before MEW needed to say anything
    expect(h.recovered).not.toHaveBeenCalled()
  })

  it('when the retries keep failing MEW says so once, keeps trying, and says so once when they land', async () => {
    const { db, port } = fakeStore()
    const h = hooks()
    const s = keepWrites(port, h)
    db.refuse.add('memory')
    await quiet(s.putMemory([{ id: 'e1', ts: 1 } as never]))
    await wait(RETRY_MS[0])
    await wait(RETRY_MS[1])
    expect(h.trouble).not.toHaveBeenCalled() // two retries in: not yet
    await wait(RETRY_MS[2])
    expect(h.trouble).toHaveBeenCalledTimes(1)
    /* more writes fail meanwhile: still one line */
    await quiet(s.putMemory([{ id: 'e2', ts: 2 } as never]))
    await wait(RETRY_EVERY_MS * 3)
    expect(h.trouble).toHaveBeenCalledTimes(1)
    expect(db.calls.filter((c) => c === 'memory put').length).toBeGreaterThan(5)
    db.refuse.clear()
    await wait(RETRY_EVERY_MS)
    expect([...db.tables.memory.keys()].sort()).toEqual(['e1', 'e2'])
    expect(h.recovered).toHaveBeenCalledTimes(1)
    expect(s.keeper.held()).toBe(0)
  })

  it('a later write to the same row takes over: a retry never puts the older version back', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'b1', v: 1 } as never]))
    db.refuse.clear()
    await s.putBlocks([{ id: 'b1', v: 2 } as never])
    expect(s.keeper.held()).toBe(0)
    await wait(RETRY_EVERY_MS)
    expect(db.tables.blocks.get('b1')).toEqual({ id: 'b1', v: 2 })
  })

  it('a write that fails after a newer one was sent for the same row holds nothing for it', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.refuse.add('blocks')
    const older = quiet(s.putBlocks([{ id: 'b1', v: 1 } as never, { id: 'b2', v: 1 } as never]))
    db.refuse.clear()
    const newer = s.putBlocks([{ id: 'b1', v: 2 } as never]) // sent before the refusal comes back
    await Promise.all([older, newer])
    expect(s.keeper.held()).toBe(1) // b2 only
    await wait(RETRY_MS[0])
    expect(db.tables.blocks.get('b1')).toEqual({ id: 'b1', v: 2 })
    expect(db.tables.blocks.get('b2')).toEqual({ id: 'b2', v: 1 })
  })

  it('a newer write that fails holds the newer version', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'b1', v: 1 } as never]))
    await quiet(s.putBlocks([{ id: 'b1', v: 2 } as never]))
    db.refuse.clear()
    await wait(RETRY_MS[0])
    expect(db.tables.blocks.get('b1')).toEqual({ id: 'b1', v: 2 })
  })

  it('every retry asks a closed copy to open again before it writes; a round it cannot open counts as failed', async () => {
    const { db, port } = fakeStore()
    const h = hooks()
    /* a copy that closed: every write is refused until it is asked to open */
    let isOpen = false
    let opens = 0
    const reopen = vi.fn(async () => {
      opens++
      if (db.refuse.has('open')) throw new Error('AbortError')
      isOpen = true
    })
    const s = keepWrites({ ...port, reopen } as StoragePort, h)
    db.refuse.add('chat')
    await quiet(s.putChat([{ id: 'm1', ts: 1 } as never]))
    /* three rounds the copy does not open: no write is tried, and the line */
    db.refuse.add('open')
    await wait(RETRY_MS[0] + RETRY_MS[1] + RETRY_MS[2])
    expect(opens).toBe(3)
    expect(db.calls).toEqual(['chat put'])
    expect(h.trouble).toHaveBeenCalledTimes(1)
    /* it opens: the round asks first, then writes, and the held row lands */
    db.refuse.clear()
    await wait(RETRY_EVERY_MS)
    expect(opens).toBe(4)
    expect(isOpen).toBe(true)
    expect(db.calls).toEqual(['chat put', 'chat put'])
    expect(db.tables.chat.get('m1')).toEqual({ id: 'm1', ts: 1 })
    expect(h.recovered).toHaveBeenCalledTimes(1)
  })

  it('a refused delete is retried as a delete, and a put after it brings the row back', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.tables.captures.set('c1', { id: 'c1' })
    db.tables.captures.set('c2', { id: 'c2' })
    db.refuse.add('captures')
    await quiet(s.deleteCaptures(['c1', 'c2']))
    db.refuse.clear()
    await s.putCaptures([{ id: 'c2', v: 9 } as never])
    await wait(RETRY_MS[0])
    expect(db.tables.captures.has('c1')).toBe(false)
    expect(db.tables.captures.get('c2')).toEqual({ id: 'c2', v: 9 })
  })

  it("settings are held as one row, and every write of the owner's data reaches the backup queue", async () => {
    const { db, port } = fakeStore()
    const h = hooks()
    const s = keepWrites(port, h)
    db.refuse.add('settings')
    await quiet(s.putSettings({ mewName: 'A' } as Settings))
    await quiet(s.putSettings({ mewName: 'B' } as Settings))
    expect(s.keeper.held()).toBe(1)
    db.refuse.clear()
    await wait(RETRY_MS[0])
    expect(db.settings).toEqual({ mewName: 'B' })
    /* each settings write hands the hook its row (PERF 11: the store queues
       a backup only when what a backup carries changed) */
    expect(h.wrote.mock.calls).toEqual([
      ['settings', { mewName: 'A' }],
      ['settings', { mewName: 'B' }],
      ['settings', { mewName: 'B' }],
    ])
    await s.putChat([{ id: 'm', ts: 1 } as never])
    expect(h.wrote).toHaveBeenLastCalledWith('chat')
  })
})

describe('PERF 11 — only a write that sends rows reaches the backup queue', () => {
  it('a put or a delete of no rows writes nothing the backup holds, so the hook stays quiet', async () => {
    const { port } = fakeStore()
    const h = hooks()
    const s = keepWrites(port, h)
    await s.putBlocks([])
    await s.deleteBlocks([])
    await s.putChat([])
    await s.deleteMemory([])
    expect(h.wrote).not.toHaveBeenCalled()
    await s.putBlocks([{ id: 'b' } as never])
    expect(h.wrote.mock.calls).toEqual([['blocks']])
  })
})

describe('what is held travels in an export, and goes with a restore', () => {
  it('an export carries the held rows: the version on screen, the deletes made, the settings without keys', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.tables.chat.set('m1', { id: 'm1', ts: 1 })
    db.tables.memory.set('gone', { id: 'gone', ts: 1 })
    db.refuse.add('chat')
    db.refuse.add('memory')
    db.refuse.add('settings')
    await quiet(s.putChat([{ id: 'm0', ts: 0 } as never, { id: 'm2', ts: 2 } as never]))
    await quiet(s.deleteMemory(['gone']))
    await quiet(s.putSettings({ mewName: 'B', anthropicKey: 'sk-secret' } as Settings))
    const json = await s.exportJson()
    expect(json).not.toContain('\n') // compact, as the store's export is (PERF 11)
    const out = JSON.parse(json)
    expect(out.chat.map((m: Row) => m.id)).toEqual(['m0', 'm1', 'm2'])
    expect(out.memory).toEqual([])
    expect(out.settings.mewName).toBe('B')
    expect(out.settings.anthropicKey).toBe('')
  })

  it("an export with nothing held is the store's, byte for byte", async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.tables.blocks.set('b', { id: 'b' })
    expect(await s.exportJson()).toBe(await port.exportJson())
  })

  it('importJson passes its options through; {restore:true} and {putBack} reach the store', async () => {
    const { port } = fakeStore()
    /* a restore's import forgets what landed on the brain (#285 M1), and a
       put-back's import writes its landed mark in its own transaction
       (#296, task 110): both options and the import's report cross the
       keeper */
    const importJson = vi.fn(async () => ({ keptAside: 2 }))
    const s = keepWrites({ ...port, importJson } as unknown as StoragePort, hooks())
    expect(await s.importJson('{"blocks":[]}', { restore: true })).toEqual({ keptAside: 2 })
    expect(importJson).toHaveBeenCalledWith('{"blocks":[]}', { restore: true })
    await s.importJson('{"blocks":[]}', { putBack: 'restore-1' })
    expect(importJson).toHaveBeenLastCalledWith('{"blocks":[]}', { putBack: 'restore-1' })
    await s.importJson('{"blocks":[]}')
    expect(importJson).toHaveBeenLastCalledWith('{"blocks":[]}', undefined)
  })

  it('a restore drops what was held for the copy before it, and no line follows', async () => {
    const { db, port } = fakeStore()
    const h = hooks()
    const s = keepWrites(port, h)
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'old' } as never]))
    await s.importJson('{}')
    db.refuse.clear()
    await wait(RETRY_EVERY_MS * 2)
    expect(db.tables.blocks.has('old')).toBe(false)
    expect(s.keeper.held()).toBe(0)
    expect(h.trouble).not.toHaveBeenCalled()
    expect(h.recovered).not.toHaveBeenCalled()
  })

  it('a restore that fails keeps what is held: it lands once the store takes writes, and the export carries it meanwhile', async () => {
    const { db, port } = fakeStore()
    const h = hooks()
    const s = keepWrites(port, h)
    port.importJson = async () => {
      throw new Error('QuotaExceededError') // one transaction: rolled back whole
    }
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'edit', v: 2 } as never]))
    await expect(s.importJson('{}')).rejects.toThrow('Quota')
    expect(s.keeper.held()).toBe(1)
    expect(JSON.parse(await s.exportJson()).blocks).toEqual([{ id: 'edit', v: 2 }])
    db.refuse.clear()
    await wait(RETRY_MS[0])
    expect(db.tables.blocks.get('edit')).toEqual({ id: 'edit', v: 2 })
    expect(s.keeper.held()).toBe(0)
  })

  it('a wipe that fails keeps what is held the same way', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    port.wipe = async () => {
      throw new Error('InvalidStateError')
    }
    db.refuse.add('chat')
    await quiet(s.putChat([{ id: 'm1', ts: 1 } as never]))
    await expect(s.wipe()).rejects.toThrow('InvalidState')
    db.refuse.clear()
    await wait(RETRY_MS[0])
    expect(db.tables.chat.has('m1')).toBe(true)
  })

  it('while a restore runs, nothing held is retried over the copy it brings', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    let land!: () => void
    port.importJson = () =>
      new Promise<void>((done) => {
        land = done
      })
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'old' } as never]))
    db.refuse.clear()
    const restoring = s.importJson('{}')
    /* a write refused while it runs would schedule a retry of its own */
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'during' } as never]))
    db.refuse.clear()
    await wait(RETRY_EVERY_MS * 2)
    expect(db.calls.filter((c) => c === 'blocks put')).toHaveLength(2) // the two refused ones alone
    land()
    await restoring
    await wait(RETRY_EVERY_MS * 2)
    expect(db.tables.blocks.has('old')).toBe(false)
    expect(db.tables.blocks.has('during')).toBe(false)
    expect(s.keeper.held()).toBe(0)
  })

  it('a held fold is retried as one transaction: with puts refused, the originals stay', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.tables.memory.set('a', { id: 'a', ts: 1 })
    db.tables.memory.set('b', { id: 'b', ts: 2 })
    db.refuse.add('memory')
    await quiet(s.foldMemory!([{ id: 'week', ts: 3 } as never], ['a', 'b']))
    /* the store now takes deletes and refuses puts (a full disk) */
    db.refuse.delete('memory')
    db.refuse.add('memory put')
    await wait(RETRY_MS[0])
    expect([...db.tables.memory.keys()].sort()).toEqual(['a', 'b'])
    expect(db.calls).not.toContain('memory delete')
    db.refuse.clear()
    await wait(RETRY_MS[1])
    expect([...db.tables.memory.keys()]).toEqual(['week'])
    expect(s.keeper.held()).toBe(0)
  })

  it('a start drops what was held for the screen before it, and no line follows', async () => {
    const { db, port } = fakeStore()
    const h = hooks()
    const s = keepWrites(port, h)
    db.refuse.add('chat')
    await quiet(s.putChat([{ id: 'before', ts: 1 } as never]))
    await wait(RETRY_MS[0] + RETRY_MS[1] + RETRY_MS[2])
    expect(h.trouble).toHaveBeenCalledTimes(1)
    s.keeper.reset() // the start reads the screen from the store
    db.refuse.clear()
    await wait(RETRY_EVERY_MS * 2)
    expect(db.tables.chat.has('before')).toBe(false)
    expect(h.recovered).not.toHaveBeenCalled()
    /* and the next refusal is said again, from the first retry on */
    db.refuse.add('chat')
    await quiet(s.putChat([{ id: 'after', ts: 2 } as never]))
    await wait(RETRY_MS[0] + RETRY_MS[1] + RETRY_MS[2])
    expect(h.trouble).toHaveBeenCalledTimes(2)
  })

  it('while closed nothing is written, and nothing is held', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    s.keeper.close(true)
    await s.putSettings({ mewName: 'default' } as Settings)
    await s.putBlocks([{ id: 'b' } as never])
    expect(db.calls).toEqual([])
    expect(s.keeper.held()).toBe(0)
    s.keeper.close(false)
    await s.putBlocks([{ id: 'b' } as never])
    expect(db.calls).toEqual(['blocks put'])
  })
})

describe('task 139: what is on its way, for the journal a close writes', () => {
  it('a write still open lists its rows, a delete as gone; once it lands it lists nothing', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.hold.add('blocks')
    void s.putBlocks([{ id: 'b1', v: 1 } as never])
    void s.deleteBlocks(['b2'])
    expect(s.keeper.pending()).toEqual({ blocks: { b1: { id: 'b1', v: 1 }, b2: null } })
    await s.putChat([{ id: 'm1', ts: 1 } as never])
    expect(s.keeper.pending().chat, 'a write that landed is not on its way').toBeUndefined()
  })

  it('a held row is listed with what is open, and a later write to the row lists the later version', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.refuse.add('memory')
    await quiet(s.putMemory([{ id: 'e1', ts: 1, v: 1 } as never]))
    db.refuse.clear()
    db.hold.add('memory')
    void s.putMemory([{ id: 'e2', ts: 2 } as never])
    expect(s.keeper.pending()).toEqual({
      memory: { e1: { id: 'e1', ts: 1, v: 1 }, e2: { id: 'e2', ts: 2 } },
    })
    void s.putMemory([{ id: 'e1', ts: 1, v: 2 } as never])
    expect(s.keeper.pending().memory?.e1).toEqual({ id: 'e1', ts: 1, v: 2 })
  })

  it('settings travel as the settings, and a start (reset) lists nothing', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.hold.add('settings')
    void s.putSettings({ mewName: 'Pixie' } as Settings)
    expect(s.keeper.pending()).toEqual({ settings: { settings: { mewName: 'Pixie' } } })
    s.keeper.reset()
    expect(s.keeper.pending()).toEqual({})
  })

  /* task 239: with what it put for each row (the settings, for settings; null
     for a delete), so a journal waiting unlaid keeps the fields a write left */
  it('every write sent names its table, its rows and what it put for each (a later write outdates a journal row)', async () => {
    const { port } = fakeStore()
    const h = { ...hooks(), sent: vi.fn() }
    const s = keepWrites(port, h)
    await s.putBlocks([{ id: 'b1' } as never, { id: 'b2' } as never])
    await s.deleteChat(['m1'])
    await s.putSettings({ mewName: 'Pixie' } as Settings)
    expect(h.sent.mock.calls).toEqual([
      ['blocks', ['b1', 'b2'], { b1: { id: 'b1' }, b2: { id: 'b2' } }],
      ['chat', ['m1'], { m1: null }],
      ['settings', ['settings'], { settings: { mewName: 'Pixie' } }],
    ])
  })
})

/* Task 111: a write that awaits before it lands (the brain ledger's save, and
   the plain save the store falls back to) reads which copy it belongs to
   first, and asks before it writes whether that copy is still the one here.
   A restore, a put-back or a wipe that landed meanwhile, or a start that read
   the copy again, means no: the copy it belonged to is gone. The rows read
   the keeper through a cast, so the release fails them at their claims. */
type Copies = { replaced?: () => number; same?: (copy: number) => Promise<boolean> }
type Kept = ReturnType<typeof keepWrites<StoragePort>>
const copyNow = (s: Kept) => (s.keeper as unknown as Copies).replaced?.()
const stillOn = (s: Kept, copy: number | undefined) =>
  (s.keeper as unknown as Copies).same?.(copy as number) ?? Promise.resolve(undefined)
const REPLACES: [string, (s: Kept) => Promise<unknown>][] = [
  ['a restore', (s) => s.importJson('{}', { restore: true })],
  ['a put-back', (s) => s.importJson('{}', { putBack: 'restore-1' })],
  ['a wipe', (s) => s.wipe()],
]

describe('task 111: a write read before the copy was replaced is told so', () => {
  it.each(REPLACES)(
    '%s that lands: a write read before it is told the copy is gone, one read after it goes on',
    async (_, replace) => {
      const { port } = fakeStore()
      const s = keepWrites(port, hooks())
      const before = copyNow(s)
      expect(await stillOn(s, before), 'no replace yet: the copy is the same').toBe(true)
      await replace(s)
      expect(await stillOn(s, before), 'read before it').toBe(false)
      expect(await stillOn(s, copyNow(s)), 'read after it').toBe(true)
    }
  )

  it('a start reads the copy again: a write read before it is told the copy is gone', async () => {
    const { port } = fakeStore()
    const s = keepWrites(port, hooks())
    const before = copyNow(s)
    s.keeper.reset()
    expect(await stillOn(s, before), 'read before the start').toBe(false)
    expect(await stillOn(s, copyNow(s)), 'read after it').toBe(true)
  })

  it('while a restore runs, the answer waits for it: one that fails leaves the copy, so the write goes on', async () => {
    const { port } = fakeStore()
    const s = keepWrites(port, hooks())
    let fail!: () => void
    port.importJson = () =>
      new Promise<void>((_, reject) => {
        fail = () => reject(new Error('QuotaExceededError'))
      })
    const before = copyNow(s)
    const restoring = quiet(s.importJson('{}', { restore: true }))
    let answer: boolean | undefined | 'waiting' = 'waiting'
    void stillOn(s, before).then((a) => (answer = a))
    await wait(0)
    expect(answer, 'no answer while the restore runs').toBe('waiting')
    fail()
    await restoring
    await wait(0)
    expect(answer, 'the restore failed: the copy is the same').toBe(true)
  })

  it('while a restore runs, the answer waits for it: one that lands means the copy is gone', async () => {
    const { port } = fakeStore()
    const s = keepWrites(port, hooks())
    let land!: () => void
    port.importJson = () =>
      new Promise<void>((done) => {
        land = done
      })
    const before = copyNow(s)
    const restoring = s.importJson('{}', { restore: true })
    let answer: boolean | undefined | 'waiting' = 'waiting'
    void stillOn(s, before).then((a) => (answer = a))
    await wait(0)
    expect(answer, 'no answer while the restore runs').toBe('waiting')
    land()
    await restoring
    await wait(0)
    expect(answer, 'the restore landed: the copy is gone').toBe(false)
  })
})

describe('task 278: an export taken while writes are on their way carries them', () => {
  type Db = ReturnType<typeof fakeStore>['db']
  /** one kind of write waits from here: the release lets it go on */
  function paused(db: Db, what: string) {
    let release = () => {}
    db.pause.set(what, new Promise<void>((r) => (release = r)))
    return () => {
      db.pause.delete(what)
      release()
    }
  }
  /** a port whose export takes its read once `take` runs and hands it back
      once `hand` runs */
  function slowExport(port: StoragePort) {
    const step = () => {
      let go = () => {}
      const at = new Promise<void>((r) => (go = r))
      return { at, go }
    }
    const reading = step()
    const handing = step()
    const read = { taken: false }
    const slow = {
      ...port,
      exportJson: async () => {
        await reading.at
        const json = await port.exportJson()
        read.taken = true
        await handing.at
        return json
      },
    } as StoragePort
    return { slow, read, take: reading.go, hand: handing.go }
  }

  it('an export during a retry round carries the rows that round has on their way, the settings too', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.refuse.add('blocks')
    db.refuse.add('settings')
    await quiet(s.putBlocks([{ id: 'b1', v: 1 } as never]))
    await quiet(s.putSettings({ mewName: 'B', anthropicKey: 'sk-secret' } as Settings))
    db.refuse.clear()
    const go = [paused(db, 'blocks put'), paused(db, 'settings put')]
    await wait(RETRY_MS[0])
    expect(s.keeper.held(), 'SPEC: the round has them on their way').toBe(0)
    expect(db.tables.blocks.has('b1'), 'SPEC: still on their way').toBe(false)
    const out = JSON.parse(await s.exportJson())
    expect(out.blocks).toEqual([{ id: 'b1', v: 1 }])
    expect(out.settings).toMatchObject({ mewName: 'B', anthropicKey: '' })
    for (const g of go) g()
  })

  it('a row that lands after the export took its read appears once, at its newest', async () => {
    const { db, port } = fakeStore()
    const { slow, read, take, hand } = slowExport(port)
    const s = keepWrites(slow, hooks())
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'b1', v: 1 } as never]))
    db.refuse.clear()
    const go = paused(db, 'blocks put')
    await wait(RETRY_MS[0])
    const exported = s.exportJson()
    take()
    await wait(0)
    expect(read.taken, 'SPEC: the read is taken while b1 is on its way').toBe(true)
    const newer = s.putBlocks([{ id: 'b1', v: 2 } as never])
    go()
    await newer
    expect(db.tables.blocks.get('b1'), 'SPEC: b1 has landed, at v2').toEqual({ id: 'b1', v: 2 })
    hand()
    const out = JSON.parse(await exported)
    expect(out.blocks.filter((r: Row) => r.id === 'b1')).toEqual([{ id: 'b1', v: 2 }])
  })

  it('a row that lands before the export takes its read appears once (guard)', async () => {
    const { db, port } = fakeStore()
    const { slow, read, take, hand } = slowExport(port)
    const s = keepWrites(slow, hooks())
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'b1', v: 1 } as never]))
    db.refuse.clear()
    const go = paused(db, 'blocks put')
    await wait(RETRY_MS[0])
    const exported = s.exportJson()
    go()
    await wait(0)
    expect(db.tables.blocks.get('b1'), 'SPEC: b1 has landed').toEqual({ id: 'b1', v: 1 })
    expect(read.taken, 'SPEC: before the read').toBe(false)
    take()
    hand()
    const out = JSON.parse(await exported)
    expect(out.blocks).toEqual([{ id: 'b1', v: 1 }])
  })

  it('a delete on its way is honoured: the export leaves the row out', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.tables.blocks.set('gone', { id: 'gone', v: 1 })
    db.refuse.add('blocks delete')
    await quiet(s.deleteBlocks(['gone']))
    db.refuse.clear()
    const go = paused(db, 'blocks delete')
    await wait(RETRY_MS[0])
    expect(db.tables.blocks.has('gone'), 'SPEC: the delete is on its way').toBe(true)
    expect(JSON.parse(await s.exportJson()).blocks).toEqual([])
    go()
  })

  it('a row on its way whose write is refused again is held, and the next export carries it (guard)', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'b1', v: 1 } as never]))
    const go = paused(db, 'blocks put')
    await wait(RETRY_MS[0])
    expect(s.keeper.held(), 'SPEC: on its way').toBe(0)
    go()
    await wait(0)
    expect(s.keeper.held(), 'SPEC: refused, and held again').toBe(1)
    expect(JSON.parse(await s.exportJson()).blocks).toEqual([{ id: 'b1', v: 1 }])
  })

  it('a restore that lands while an export runs: nothing from the copy before it is laid over that export, as with what was held (guard)', async () => {
    const { db, port } = fakeStore()
    const { slow, read, take, hand } = slowExport(port)
    const s = keepWrites(slow, hooks())
    const go = paused(db, 'blocks put')
    const first = s.putBlocks([{ id: 'old', v: 1 } as never])
    const exported = s.exportJson()
    take()
    await wait(0)
    expect(read.taken, 'SPEC: the read is taken while the row is on its way').toBe(true)
    go()
    await first
    await s.importJson('{}')
    hand()
    expect(JSON.parse(await exported).blocks).toEqual([])
  })
})
