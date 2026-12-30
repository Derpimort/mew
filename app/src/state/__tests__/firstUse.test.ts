/* PERF 1: the first-use loader. One load at a time; it never rejects (a
   chunk that did not arrive resolves null); a failed load is forgotten; and
   since some browsers keep a failed module fetch for the life
   of the page (Chrome 151 does), the next try asks for the chunk the browser
   named under a fresh URL, and takes what arrives only when it is the chunk's
   own entry (lazy-load rule 7). */

import { describe, expect, it, vi } from 'vitest'
import { failedChunkUrl, firstUse } from '../firstUse'

const CHUNK = 'https://mew.example/assets/CommandPalette-a1b2c3.js'
const offline = (url?: string) =>
  new TypeError(`Failed to fetch dynamically imported module${url ? `: ${url}` : ''}`)

describe('firstUse', () => {
  it('loads once, and hands the module over in the same turn afterwards', async () => {
    const importer = vi.fn(async () => ({ name: 'palette' }))
    const chunk = firstUse(importer, 'name')
    expect(chunk.ready()).toBeNull()
    const [a, b] = await Promise.all([chunk.load(), chunk.load()])
    expect(a).toBe(b)
    expect(chunk.ready()).toBe(a)
    await chunk.load()
    expect(importer).toHaveBeenCalledTimes(1)
  })

  it('after a failed load, the next try asks for the same chunk under a fresh URL', async () => {
    const importer = vi.fn(() => Promise.reject(offline(CHUNK)))
    const reimport = vi.fn((url: string) =>
      url.endsWith('retry=1') ? Promise.reject(offline(url)) : Promise.resolve({ name: 'palette' })
    )
    const chunk = firstUse(importer, 'name', reimport)

    /* never rejects: a chunk that did not arrive resolves null */
    await expect(chunk.load()).resolves.toBeNull()
    expect(chunk.ready()).toBeNull()
    await expect(chunk.load()).resolves.toBeNull()
    await expect(chunk.load()).resolves.toEqual({ name: 'palette' })

    expect(importer).toHaveBeenCalledTimes(1)
    expect(reimport.mock.calls.map(([url]) => url)).toEqual([
      `${CHUNK}?retry=1`,
      `${CHUNK}?retry=2`,
    ])
    expect(chunk.ready()).toEqual({ name: 'palette' })
  })

  it('a browser that names no chunk gets the plain import again', async () => {
    let fail = true
    const importer = vi.fn(() =>
      fail ? Promise.reject(offline()) : Promise.resolve({ name: 'review' })
    )
    const reimport = vi.fn(() => Promise.resolve({}))
    const chunk = firstUse(importer, 'name', reimport)
    await expect(chunk.load()).resolves.toBeNull()
    fail = false
    await expect(chunk.load()).resolves.toEqual({ name: 'review' })
    expect(importer).toHaveBeenCalledTimes(2)
    expect(reimport).not.toHaveBeenCalled()
  })

  it('a fresh URL that brings another module is a failed load, and the next try asks the plain way', async () => {
    let fail = true
    const importer = vi.fn(() =>
      fail ? Promise.reject(offline(CHUNK)) : Promise.resolve({ name: 'palette' })
    )
    /* the address in the error names a module that is not the chunk's entry
       (a dependency, say): it has none of the entry's exports */
    const reimport = vi.fn(() => Promise.resolve({ helper: () => 1 }))
    const chunk = firstUse(importer, 'name', reimport)
    await expect(chunk.load()).resolves.toBeNull()
    await expect(chunk.load()).resolves.toBeNull()
    expect(chunk.ready()).toBeNull()
    expect(reimport).toHaveBeenCalledTimes(1)
    fail = false
    await expect(chunk.load()).resolves.toEqual({ name: 'palette' })
    expect(importer).toHaveBeenCalledTimes(2)
  })

  it('reads the chunk from Chrome and Firefox messages, and nothing from others', () => {
    expect(failedChunkUrl(offline(CHUNK))).toBe(CHUNK)
    expect(
      failedChunkUrl(new TypeError(`error loading dynamically imported module: ${CHUNK}`))
    ).toBe(CHUNK)
    expect(failedChunkUrl(new TypeError('Importing a module script failed.'))).toBeNull()
    /* a link that is not a script (a docs page in a test runner's message) */
    expect(failedChunkUrl(new Error('see https://vitest.dev/api/vi.html#vi-mock'))).toBeNull()
    /* on a page, only a script from the page's own origin */
    vi.stubGlobal('location', { origin: 'https://mew.example' })
    expect(failedChunkUrl(offline(CHUNK))).toBe(CHUNK)
    expect(failedChunkUrl(offline('https://cdn.example.net/x.js'))).toBeNull()
    vi.unstubAllGlobals()
    /* a dev-server module keeps its query */
    expect(failedChunkUrl(offline('http://localhost:5173/src/ui/Palette.tsx?t=17'))).toBe(
      'http://localhost:5173/src/ui/Palette.tsx?t=17'
    )
    expect(failedChunkUrl('not an error')).toBeNull()
  })
})
