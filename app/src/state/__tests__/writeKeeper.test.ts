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
    calls: [] as string[],
  }
  const gate = async (what: string) => {
    db.calls.push(what)
    if (db.hold.has(what) || db.hold.has(what.split(' ')[0])) await new Promise(() => {})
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

/* Task 276: an export lays what is on its way over the store's copy: each
   row's one intent, held for a retry or sent and not landed yet. So a copy
   taken mid-round (a retry moves a row from held to sent) or while a write
   outlasts the exit's wait is the week on screen. */
describe('task 276: an export carries what is on its way, held or sent', () => {
  type BlockPort = { putBlocks: (rows: Row[]) => Promise<void> }

  it('an export taken mid-round carries the row the round has sent and not landed', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.tables.blocks.set('b', { id: 'b', v: 1 })
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'b', v: 2 } as never]))
    db.refuse.clear()
    db.hold.add('blocks put') // the round's write stays open
    await wait(RETRY_MS[0])
    expect(s.keeper.held(), 'the round has sent it').toBe(0)
    expect(JSON.parse(await s.exportJson()).blocks).toEqual([{ id: 'b', v: 2 }])
  })

  /* guard: green on the release, whose export lays no sent row; it holds
     the new overlay to one version of a row the store and the write both
     hold (an overlay that added without replacing would show it twice) */
  it('a row that lands while the export runs appears once: the store holds it, its write still open', async () => {
    const { db, port } = fakeStore()
    let land = () => {}
    ;(port as unknown as BlockPort).putBlocks = async (rows) => {
      for (const r of rows) db.tables.blocks.set(r.id, r)
      await new Promise<void>((done) => (land = done))
    }
    const s = keepWrites(port, hooks())
    db.tables.blocks.set('a', { id: 'a', v: 1 })
    const writing = s.putBlocks([{ id: 'b', v: 2 } as never])
    expect(JSON.parse(await s.exportJson()).blocks).toEqual([
      { id: 'a', v: 1 },
      { id: 'b', v: 2 },
    ])
    land()
    await writing
  })

  it('a delete still on its way is honoured: the export never brings the row back', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.tables.blocks.set('gone', { id: 'gone' })
    db.tables.blocks.set('kept', { id: 'kept' })
    db.hold.add('blocks delete')
    void s.deleteBlocks(['gone'])
    expect(JSON.parse(await s.exportJson()).blocks).toEqual([{ id: 'kept' }])
  })

  /* guard: green on the release by design, whose export lays held rows; it
     holds the new overlay to the row as it moves from sent back to held */
  it('a sent row whose write fails and returns to held is in the next export', async () => {
    const { port } = fakeStore()
    let fail = (_err: Error) => {}
    ;(port as unknown as BlockPort).putBlocks = () =>
      new Promise<void>((_done, refuse) => (fail = refuse))
    const s = keepWrites(port, hooks())
    const writing = quiet(s.putBlocks([{ id: 'b', v: 2 } as never]))
    fail(new Error('QuotaExceededError'))
    await writing
    expect(s.keeper.held()).toBe(1)
    expect(JSON.parse(await s.exportJson()).blocks).toEqual([{ id: 'b', v: 2 }])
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
   the keeper through a cast, so the release fails them at their claims.
   Task 277: the check is writeIn's (the write it starts, here one that
   writes nothing, runs only on a yes); before it, same's. */
type Copies = {
  replaced?: () => number
  same?: (copy: number) => Promise<boolean>
  writeIn?: (copy: number, write: () => Promise<void>, change?: boolean) => Promise<boolean>
  /* task 302 */
  mark?: () => () => boolean
}
type Kept = ReturnType<typeof keepWrites<StoragePort>>
const copyNow = (s: Kept) => (s.keeper as unknown as Copies).replaced?.()
const writeIn = (s: Kept, copy: number | undefined, write: () => Promise<void>, change?: boolean) =>
  (s.keeper as unknown as Copies).writeIn?.(copy as number, write, change) ??
  Promise.resolve(undefined)
const stillOn = (s: Kept, copy: number | undefined) => {
  const k = s.keeper as unknown as Copies
  return k.writeIn
    ? writeIn(s, copy, async () => {})
    : (k.same?.(copy as number) ?? Promise.resolve(undefined))
}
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

/* Task 281: the keeper says the writes landed (recovered) only once nothing
   is on its way: no row held, and no write sent and not landed yet. An
   owner's edit of a held row moves it from held to sent, outside the round,
   so a round can land everything held while that edit is still out. */
describe('task 281: recovered waits for every write on its way, held or sent', () => {
  type BlockPort = { putBlocks: (rows: Row[]) => Promise<void> }

  /** a held block and a held memory row through the trouble line, then the
      owner's edit of the block, held open at the port (`land` lets it go on) */
  async function editOutAfterTrouble() {
    const { db, port } = fakeStore()
    const h = hooks()
    let open: Promise<void> | null = null
    const putBlocks = port.putBlocks
    ;(port as unknown as BlockPort).putBlocks = async (rows) => {
      if (open) await open
      return putBlocks(rows as never)
    }
    const s = keepWrites(port, h)
    db.refuse.add('blocks')
    db.refuse.add('memory')
    await quiet(s.putBlocks([{ id: 'b', v: 1 } as never]))
    await quiet(s.putMemory([{ id: 'e1', ts: 1 } as never]))
    await wait(RETRY_MS[0] + RETRY_MS[1] + RETRY_MS[2])
    expect(h.trouble, 'SPEC: the retries kept failing').toHaveBeenCalledTimes(1)
    db.refuse.clear()
    let land = () => {}
    open = new Promise<void>((done) => (land = done))
    const edit = s.putBlocks([{ id: 'b', v: 2 } as never])
    expect(s.keeper.held(), 'SPEC: the edit took its row out of held').toBe(1)
    await wait(RETRY_EVERY_MS) // the next round lands the memory row
    expect(db.tables.memory.get('e1'), 'SPEC: the round landed the rest').toEqual({
      id: 'e1',
      ts: 1,
    })
    expect(s.keeper.held(), 'SPEC: nothing is held').toBe(0)
    return { db, h, s, edit, land }
  }

  it('an edit still on its way when the round lands the rest: recovered waits for it, then fires once', async () => {
    const { db, h, edit, land } = await editOutAfterTrouble()
    expect(h.recovered, 'the edit is still on its way').not.toHaveBeenCalled()
    land()
    await edit
    expect(db.tables.blocks.get('b'), 'SPEC: the edit landed').toEqual({ id: 'b', v: 2 })
    expect(h.recovered, 'once the edit lands').toHaveBeenCalledTimes(1)
  })

  it('an edit refused after the round landed the rest goes back to held: nothing is said, and recovered fires once it lands', async () => {
    const { db, h, s, edit, land } = await editOutAfterTrouble()
    db.refuse.add('blocks')
    land()
    await quiet(edit)
    expect(s.keeper.held(), 'SPEC: the edit is held again').toBe(1)
    expect(h.recovered, 'nothing landed it').not.toHaveBeenCalled()
    expect(h.trouble, 'the open line still says so: no second one').toHaveBeenCalledTimes(1)
    db.refuse.clear()
    await wait(RETRY_MS[0])
    expect(db.tables.blocks.get('b'), 'SPEC: the retry landed it').toEqual({ id: 'b', v: 2 })
    expect(h.recovered).toHaveBeenCalledTimes(1)
  })
})

/* Task 277: the copy check and the write are one step for a replace. A yes
   starts the write in the turn of the answer, so its transaction opens
   before any later replace's; the write counts as admitted until it settles,
   and a replace that begins meanwhile lets it land first, for up to 3 s from
   its start. No write is admitted while a replace runs, so the two waits
   never meet: a write asked then waits for the replace and is told the copy
   moved. */
describe('task 277: a write past its copy check lands before a replace that begins while it runs', () => {
  /** a write that waits until `land()` */
  const heldWrite = () => {
    let land!: () => void
    const at = new Promise<void>((done) => (land = done))
    return { write: () => at, land }
  }
  /** the keeper over a store whose import and wipe say when they run */
  const watched = () => {
    const { port } = fakeStore()
    const ran: string[] = []
    port.importJson = async (_json: string, opts?: { putBack?: string }) => {
      ran.push(opts?.putBack ? 'put-back' : 'restore')
    }
    return { s: keepWrites(port, hooks()), ran }
  }

  it('a yes starts the write in the turn of the answer', () => {
    const { s } = watched()
    const calls: string[] = []
    void writeIn(s, copyNow(s), async () => {
      calls.push('write')
    })
    expect(calls, 'the write started before the answer returned').toEqual(['write'])
  })

  it('a restore that begins while the write runs waits for it, then lands', async () => {
    const { s, ran } = watched()
    const w = heldWrite()
    const writing = writeIn(s, copyNow(s), w.write)
    const restoring = s.importJson('{}', { restore: true })
    await wait(1_000)
    expect(ran, 'the import waits while the write runs').toEqual([])
    w.land()
    expect(await writing, 'the write was in its copy').toBe(true)
    await restoring
    expect(ran, 'then the import lands').toEqual(['restore'])
  })

  it("past 3 s from the write's start, the replace goes on", async () => {
    const { s, ran } = watched()
    const w = heldWrite()
    void writeIn(s, copyNow(s), w.write)
    const restoring = s.importJson('{}', { restore: true })
    await wait(2_900)
    expect(ran, 'within 3 s the import waits').toEqual([])
    await wait(200)
    await restoring
    expect(ran, 'past 3 s it goes on').toEqual(['restore'])
    w.land()
  })

  it('a write asked while a replace waits for one admitted waits for the replace, and is told the copy moved: no cycle', async () => {
    const { s, ran } = watched()
    const w = heldWrite()
    const before = copyNow(s)
    void writeIn(s, before, w.write)
    const restoring = s.importJson('{}', { restore: true })
    let answer: boolean | undefined | 'waiting' = 'waiting'
    const late = vi.fn(async () => {})
    void writeIn(s, before, late).then((a) => (answer = a))
    await wait(0)
    expect(answer, 'it waits for the replace').toBe('waiting')
    w.land()
    await restoring
    await wait(0)
    expect(ran).toEqual(['restore'])
    expect(answer, 'the replace landed: the copy moved').toBe(false)
    expect(late, 'and it wrote nothing').not.toHaveBeenCalled()
  })

  it('two replaces that begin while the write runs both wait for it, then land in order', async () => {
    const { s, ran } = watched()
    const w = heldWrite()
    void writeIn(s, copyNow(s), w.write)
    const restoring = s.importJson('{}', { restore: true })
    const puttingBack = s.importJson('{}', { putBack: 'restore-1' })
    await wait(1_000)
    expect(ran, 'neither runs while the write does').toEqual([])
    w.land()
    await restoring
    await puttingBack
    expect(ran, 'then both land, in order').toEqual(['restore', 'put-back'])
  })
})

/* Task 302: a restore or a put-back reads its copy of the way back, then
   its import replaces the copy. A write past its copy check in between
   lands in the copy the import clears, and is in neither. The keeper marks
   the read and, asked as the replace begins, says whether such a write
   went: one on its way at the mark that no export lays over (the brain
   ledger's, which goes past send), or one let in since. A write through
   send is laid over every export while it is on its way (task 276), so it
   is in the copy. A fold only tidies, so none counts. The rows read the
   keeper through a cast, so the release fails them at their claims. */
describe('task 302: a mark at the way back says whether a write past its copy check lands after it', () => {
  const heldWrite = () => {
    let land!: () => void
    const at = new Promise<void>((done) => (land = done))
    return { write: () => at, land }
  }
  const markOf = (s: Kept) => (s.keeper as unknown as Copies).mark?.()
  const memoryIn = async (s: Kept) =>
    (JSON.parse(await s.exportJson()) as { memory: Row[] }).memory.map((r) => r.id)

  it('CONTROL: with nothing let in, the mark says nothing', () => {
    const s = keepWrites(fakeStore().port, hooks())
    expect(markOf(s)?.(), 'nothing went').toBe(false)
  })

  it('a write that goes past send, on its way at the mark: it says so, and still does once it lands', async () => {
    const s = keepWrites(fakeStore().port, hooks())
    const w = heldWrite()
    const writing = writeIn(s, copyNow(s), w.write)
    const mark = markOf(s)
    expect(mark?.(), 'it was on its way as the copy was read').toBe(true)
    w.land()
    expect(await writing, 'SPEC: it was let in').toBe(true)
    expect(mark?.(), 'and it landed after that read').toBe(true)
  })

  it('a write through send, on its way at the mark, is in the copy: it says nothing', async () => {
    const { db, port } = fakeStore()
    const s = keepWrites(port, hooks())
    db.hold.add('memory put')
    void writeIn(s, copyNow(s), () => s.putMemory([{ id: 'r' } as never]))
    expect(await memoryIn(s), 'SPEC: the export lays it over the copy').toEqual(['r'])
    expect(markOf(s)?.(), 'the copy holds it').toBe(false)
  })

  it('a write let in after the mark says so, landed or on its way, through send or not', async () => {
    const s = keepWrites(fakeStore().port, hooks())
    const mark = markOf(s)
    expect(
      await writeIn(s, copyNow(s), () => s.putMemory([{ id: 'r' } as never])),
      'SPEC: let in, and landed'
    ).toBe(true)
    expect(mark?.(), 'a write through send, after the read').toBe(true)
    const other = markOf(s)
    const w = heldWrite()
    void writeIn(s, copyNow(s), w.write)
    expect(other?.(), 'a write past send, on its way').toBe(true)
    w.land()
  })

  it('CONTROL: a write that landed before the mark says nothing', async () => {
    const s = keepWrites(fakeStore().port, hooks())
    expect(await writeIn(s, copyNow(s), async () => {}), 'SPEC: let in, and landed').toBe(true)
    expect(markOf(s)?.(), 'the copy read after it holds it').toBe(false)
  })

  it('CONTROL: a fold let in after the mark only tidies: it says nothing', async () => {
    const s = keepWrites(fakeStore().port, hooks())
    const mark = markOf(s)
    const w = heldWrite()
    void writeIn(s, copyNow(s), w.write, false)
    expect(mark?.(), 'a fold is no change of the owner').toBe(false)
    w.land()
  })

  it('CONTROL: a write told the copy moved was not let in: it says nothing', async () => {
    const s = keepWrites(fakeStore().port, hooks())
    const before = copyNow(s)
    const mark = markOf(s)
    await s.importJson('{}', { restore: true })
    expect(await writeIn(s, before, async () => {}), 'SPEC: the copy moved').toBe(false)
    expect(mark?.(), 'nothing went after the read').toBe(false)
  })
})

/* Task 303: reopen is an await too. A restore begun while it waits must not
   get the rows the round held for the copy before. The retry's own write is
   held separately, so the row lands after the restore on the unfixed keeper. */
describe('task 303: a retry after reopen writes only into the copy it was made for', () => {
  const setup = () => {
    const { db, port } = fakeStore()
    const h = hooks()
    let reopenGate: Promise<void> | null = null
    let open = () => {}
    let reopens = 0
    port.reopen = () => {
      reopens++
      return reopenGate ?? Promise.resolve()
    }
    const put = port.putBlocks
    let landRetry = () => {}
    port.putBlocks = async (rows) => {
      if (db.refuse.has('blocks')) return put(rows)
      await new Promise<void>((done) => (landRetry = done))
      for (const row of rows) db.tables.blocks.set(row.id, row)
    }
    let landRestore = () => {}
    port.importJson = () =>
      new Promise<void>((done) => {
        landRestore = () => {
          db.tables.blocks.clear()
          db.tables.blocks.set('new', { id: 'new' })
          done()
        }
      })
    const s = keepWrites(port, h)
    return {
      db,
      h,
      s,
      holdReopen() {
        reopenGate = new Promise<void>((done) => (open = done))
      },
      open: () => open(),
      reopens: () => reopens,
      landRetry: () => landRetry(),
      landRestore: () => landRestore(),
    }
  }

  const afterTrouble = async () => {
    const setupDone = setup()
    setupDone.db.refuse.add('blocks')
    await quiet(setupDone.s.putBlocks([{ id: 'old' } as never]))
    await wait(RETRY_MS[0] + RETRY_MS[1] + RETRY_MS[2])
    expect(setupDone.h.trouble, 'the existing line tells the owner').toHaveBeenCalledTimes(1)
    setupDone.db.refuse.clear()
    setupDone.holdReopen()
    return setupDone
  }

  it('a restore begun during reopen never gets the held row, and the owner already has the line', async () => {
    const { db, h, s, open, reopens, landRetry, landRestore } = await afterTrouble()
    const round = wait(RETRY_EVERY_MS)
    await wait(0)
    expect(reopens(), 'SPEC: the retry waits at reopen').toBe(4)
    const restoring = s.importJson('{}', { restore: true })
    open()
    await wait(0)
    landRestore()
    await restoring
    landRetry()
    await round
    await wait(0)
    expect([...db.tables.blocks.keys()], 'the restored copy holds none of the copy before').toEqual(
      ['new']
    )
    /* green on the base too (review n1): the landing's forget() lets the held
       row go. What the fix makes true is the claim above */
    expect(s.keeper.held(), 'nothing stays held for the copy that is gone').toBe(0)
    expect(h.trouble, 'the existing line said the write was held').toHaveBeenCalledTimes(1)
  })

  it('CONTROL: with no replace, the same retry lands and says the held write recovered', async () => {
    const { db, h, s, open, reopens, landRetry } = await afterTrouble()
    const round = wait(RETRY_EVERY_MS)
    await wait(0)
    expect(reopens(), 'SPEC: the retry waits at reopen').toBe(4)
    open()
    await wait(0)
    landRetry()
    await round
    await wait(0)
    expect(db.tables.blocks.get('old'), 'the retry lands as today').toEqual({ id: 'old' })
    expect(s.keeper.held()).toBe(0)
    expect(h.recovered, 'the existing recovery line follows').toHaveBeenCalledTimes(1)
  })

  /* review m1: a write refused while the round waits at reopen schedules no
     round (the round is under way), and neither does a replace that ends
     then. Only the round that waited, on finding the copy replaced, gives
     that write a round of its own */
  it('a replace that begins and lands while the reopen is held, then a refused write for the new copy: the round that waited schedules the next, and the write lands', async () => {
    const { db, s, holdReopen, open, landRetry, landRestore } = setup()
    db.refuse.add('blocks')
    await quiet(s.putBlocks([{ id: 'old' } as never]))
    holdReopen()
    await wait(RETRY_MS[0])
    /* the round waits at reopen: a restore begins and lands meanwhile */
    const restoring = s.importJson('{}', { restore: true })
    await wait(0)
    landRestore()
    await restoring
    expect(s.keeper.held(), 'SPEC: the landing let the row before go').toBe(0)
    /* the round still waits: a write for the new copy is refused */
    await quiet(s.putBlocks([{ id: 'after' } as never]))
    expect(s.keeper.held(), 'SPEC: the write for the new copy is held').toBe(1)
    db.refuse.clear()
    open()
    await wait(0)
    await wait(RETRY_MS[0])
    landRetry()
    await wait(0)
    expect(s.keeper.held(), 'a round of its own sends it: nothing stays held').toBe(0)
    expect([...db.tables.blocks.keys()].sort(), 'and it lands in the new copy').toEqual([
      'after',
      'new',
    ])
  })
})
