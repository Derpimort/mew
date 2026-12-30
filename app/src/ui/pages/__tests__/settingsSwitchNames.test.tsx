/* Every switch on the Settings page has an accessible name that says what it
   switches. The page is walked by role 'switch' in the rendered markup and each
   name is resolved the way a screen reader does: aria-labelledby's text first,
   then aria-label, then title. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* The page renders in the browser only, so its external stores carry no server
   snapshot. The server render here takes the client snapshot, which is the value
   the browser would read on its first paint. */
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useSyncExternalStore: <T,>(
      subscribe: Parameters<typeof react.useSyncExternalStore<T>>[0],
      getSnapshot: () => T,
      getServerSnapshot?: () => T
    ) => react.useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot ?? getSnapshot),
  }
})

const initial = useMew.getState().settings

function switchNames(settings: Partial<Settings>): string[] {
  useMew.setState({ settings: { ...DEFAULT_SETTINGS, ...settings } })
  const html = renderToStaticMarkup(<SettingsPage />)
  const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1]
  const textOf = (id: string) => {
    const at = html.indexOf(`id="${id}"`)
    if (at < 0) return ''
    const open = html.indexOf('>', at)
    return html.slice(open + 1, html.indexOf('<', open)).trim()
  }
  return [...html.matchAll(/<[a-z]+\b[^>]*\srole="switch"[^>]*>/g)].map(([tag]) => {
    const labelledBy = attr(tag, 'aria-labelledby')
    const byIds = labelledBy ? labelledBy.split(/\s+/).map(textOf).join(' ').trim() : ''
    return byIds || attr(tag, 'aria-label') || attr(tag, 'title') || ''
  })
}

afterEach(() => useMew.setState({ settings: initial }))

describe('Settings switches are named', () => {
  it('names every switch by role, on the keyless default page', () => {
    const names = switchNames({})
    expect(names.length).toBeGreaterThan(4)
    expect(names.filter((name) => !name)).toEqual([])
    expect(names).toEqual(
      expect.arrayContaining(['Fed and paced', 'Show the science', 'Web research'])
    )
  })

  it('names the rows that only show with a remote Anthropic model and a brain', () => {
    const names = switchNames({
      modelLocation: 'remote',
      remoteProvider: 'anthropic',
      brainEnabled: true,
    })
    expect(names.filter((name) => !name)).toEqual([])
    expect(names).toContain('Show the plan first')
  })

  it('names a switch by the visible row title, so the name holds the label', () => {
    useMew.setState({ settings: DEFAULT_SETTINGS })
    const html = renderToStaticMarkup(<SettingsPage />)
    const tag = html.match(/<[a-z]+\b[^>]*\srole="switch"[^>]*title="web research on\/off"[^>]*>/)
    expect(tag?.[0]).toMatch(/aria-labelledby="[^"]+"/)
  })
})
