/* Task 117 (2, web): MEW asks the browser to keep its copy once a launch
   (navigator.storage.persist, from createDexieStorage), and keeps the answer:
   a "no" means IndexedDB may be cleared under storage pressure, and Settings
   offers a copy then. Through the real storage on an in-memory IndexedDB.
   Rows red first; the guards hold on the head. */

import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let asks = 0

/** A launch on a browser whose ask answers `answer` (none: no such ask):
    the storage is made, then the answer is read. */
async function launch(answer?: () => Promise<boolean>, ports = 1) {
  vi.stubGlobal(
    'navigator',
    answer
      ? {
          storage: {
            persist: () => {
              asks++
              return answer()
            },
          },
        }
      : {}
  )
  const { createDexieStorage } = await import('../storage')
  const { keptAnswer } = await import('../persistAnswer')
  for (let i = 0; i < ports; i++) createDexieStorage()
  return keptAnswer()
}

beforeEach(() => {
  vi.resetModules()
  asks = 0
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('task 117 (2): the browser’s answer to "keep MEW’s copy" is kept', () => {
  it('a browser that says no: the answer is false', async () => {
    expect(await launch(async () => false)).toBe(false)
  })

  it('a browser that says yes: the answer is true', async () => {
    expect(await launch(async () => true)).toBe(true)
  })

  it('asked once a launch: a second storage makes no second ask', async () => {
    expect(await launch(async () => false, 2)).toBe(false)
    expect(asks).toBe(1)
  })

  it('(guard) a browser with no such ask: no answer', async () => {
    expect(await launch()).toBeNull()
    expect(asks).toBe(0)
  })

  it('(guard) an ask that fails gives no answer', async () => {
    expect(await launch(() => Promise.reject(new Error('no persistence here')))).toBeNull()
  })
})
