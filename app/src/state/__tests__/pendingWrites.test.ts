/* PERF 1, lazy-load rule 7: "reload MEW" waits for the store's pending writes,
   since a reload aborts an IndexedDB transaction that has not committed. The
   tracker and the reload are pure here (no store); a write is held open by a
   promise the test releases. */

import { describe, expect, it, vi } from 'vitest'
import { trackWrites, writesSettled } from '../pendingWrites'
import { reloadMew, reloadOffer, RELOAD_ACTION } from '../reloadMew'

function held() {
  let release!: () => void
  const promise = new Promise<void>((resolve) => (release = resolve))
  return { promise, release }
}
/** every callback queued so far gets its turn (one macrotask) */
const turn = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('pending writes and the reload', () => {
  it('the reload waits for a write in flight, and for the write it starts', async () => {
    const first = held()
    const second = held()
    const written: string[] = []
    const storage = trackWrites({
      async putChat(id: string) {
        await (id === 'a' ? first.promise : second.promise)
        written.push(id)
        /* a write that, settling, starts another */
        if (id === 'a') void storage.putChat('b')
      },
      label: 'kept as it is',
    })
    expect(storage.label).toBe('kept as it is')

    const reload = vi.fn()
    void storage.putChat('a')
    const reloading = reloadMew(writesSettled, reload)
    await turn()
    expect(reload).not.toHaveBeenCalled()

    first.release()
    await turn()
    expect(written).toEqual(['a'])
    expect(reload).not.toHaveBeenCalled() // 'b' is in flight now

    second.release()
    await reloading
    expect(written).toEqual(['a', 'b'])
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('a failed write still lets the reload through', async () => {
    const storage = trackWrites({
      putChat: () => Promise.reject(new Error('quota')),
    })
    const reload = vi.fn()
    void storage.putChat().catch(() => {})
    await reloadMew(writesSettled, reload)
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('the offer is one line with one chip', () => {
    expect(reloadOffer('m1', 'The palette is one reload away.', 5)).toEqual({
      id: 'm1',
      role: 'nudge',
      body: 'The palette is one reload away.',
      ts: 5,
      nudgeType: 'reload',
      nudgeLabel: 'one reload away',
      actions: [RELOAD_ACTION],
    })
    expect(RELOAD_ACTION.label).toBe('reload MEW')
  })
})
