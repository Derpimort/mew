import { describe, expect, it, vi } from 'vitest'
import { FOCUS_MODE_KEY, readFocusMode, writeFocusMode } from '../focusPrefs'

describe('Focus mode preference', () => {
  it('reads and writes each choice under the stable key', () => {
    const values = new Map<string, string>()
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
    }
    for (const mode of ['auto', 'dial', 'list', 'panel'] as const) {
      writeFocusMode(storage, mode)
      expect(values.get(FOCUS_MODE_KEY)).toBe(mode)
      expect(readFocusMode(storage)).toBe(mode)
    }
  })

  it('falls back to auto for missing, unknown, or unavailable storage', () => {
    expect(readFocusMode(null)).toBe('auto')
    expect(readFocusMode({ getItem: () => 'other', setItem: vi.fn() })).toBe('auto')
    expect(
      readFocusMode({
        getItem: () => {
          throw new Error('blocked')
        },
        setItem: vi.fn(),
      })
    ).toBe('auto')
    expect(() =>
      writeFocusMode(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error('full')
          },
        },
        'list'
      )
    ).not.toThrow()
  })
})
