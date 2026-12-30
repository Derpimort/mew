/* Every switch on the Settings page has an accessible name that says what it
   switches. The page is walked by role 'switch' in the rendered markup and each
   name is resolved the way a screen reader does: aria-labelledby's text first,
   then aria-label, then title. */
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import { useMew } from '../../../state/store'
import { SettingsPage } from '../SettingsPage'

/* The page renders in the browser only. The server render here takes the client
   snapshot, the value the browser would read on its first paint: some of the page's
   external stores carry no server snapshot. */
vi.mock('react', async (importOriginal) => {
  const react = await importOriginal<typeof import('react')>()
  return {
    ...react,
    useSyncExternalStore: <T,>(
      subscribe: Parameters<typeof react.useSyncExternalStore<T>>[0],
      getSnapshot: () => T
    ) => react.useSyncExternalStore(subscribe, getSnapshot, getSnapshot),
  }
})

/* The store's own hook (zustand, loaded outside the mocked graph) answers a server
   render with its INITIAL state, which would hide every setState below. Here the hook
   reads the live state, as the browser's first paint does. */
vi.mock('../../../state/store', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../state/store')>()
  const live = <T,>(selector: (state: ReturnType<typeof real.useMew.getState>) => T) =>
    selector(real.useMew.getState())
  return { ...real, useMew: Object.assign(live, real.useMew) }
})

/* The desktop shell draws switches the web page never shows (Local tool server,
   Global quick-capture). isTauri() answers from here, false unless a case turns it
   on, so the desktop page renders too. */
const shell = vi.hoisted(() => ({ desktop: false }))
vi.mock('../../../adapters/desktop', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../../adapters/desktop')>()
  return { ...real, isTauri: () => shell.desktop }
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

afterEach(() => {
  useMew.setState({ settings: initial })
  shell.desktop = false
})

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
    /* the page drew these settings, not the defaults */
    expect(switchNames({ modelLocation: 'local' })).not.toContain('Show the plan first')
    expect(names.filter((name) => !name)).toEqual([])
    expect(names).toContain('Show the plan first')
  })

  it('names the switches only the desktop shell draws, Local tool server among them', () => {
    /* the web page draws neither */
    expect(switchNames({})).not.toContain('Local tool server')
    shell.desktop = true
    const names = switchNames({})
    expect(names.filter((name) => !name)).toEqual([])
    expect(names).toEqual(expect.arrayContaining(['Local tool server', 'Global quick-capture']))
  })

  it('names a switch by the visible row title, so the name holds the label', () => {
    useMew.setState({ settings: DEFAULT_SETTINGS })
    const html = renderToStaticMarkup(<SettingsPage />)
    const tag = html.match(/<[a-z]+\b[^>]*\srole="switch"[^>]*title="web research on\/off"[^>]*>/)
    expect(tag?.[0]).toMatch(/aria-labelledby="[^"]+"/)
  })
})

/* Each one-of-a-few choice (Segc) is a group named by its row, and its chosen button is
   pressed: My key / My plan says which access is on, not only by its gold fill. */
function choiceGroups(settings: Partial<Settings>) {
  useMew.setState({ settings: { ...DEFAULT_SETTINGS, ...settings } })
  const html = renderToStaticMarkup(<SettingsPage />)
  const textOf = (id: string) => {
    const at = html.indexOf(`id="${id}"`)
    const open = html.indexOf('>', at)
    return at < 0 ? '' : html.slice(open + 1, html.indexOf('<', open)).trim()
  }
  return [...html.matchAll(/<span class="segc"([^>]*)>([\s\S]*?)<\/span>/g)].map(
    ([, attrs, inner]) => ({
      role: attrs.match(/\srole="([^"]*)"/)?.[1],
      name: textOf(attrs.match(/\saria-labelledby="([^"]*)"/)?.[1] ?? ''),
      buttons: [...inner.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g)].map(([, b, label]) => ({
        label,
        pressed: b.match(/\saria-pressed="([^"]*)"/)?.[1],
      })),
    })
  )
}

describe('Settings choices say which one is chosen', () => {
  it('My key / My plan is a named group whose chosen button is pressed', () => {
    for (const modelAccess of ['key', 'plan'] as const) {
      const access = choiceGroups({
        modelLocation: 'remote',
        remoteProvider: 'anthropic',
        modelAccess,
      }).find((group) => group.name === 'Model access')
      expect(access?.role).toBe('group')
      expect(access?.buttons).toEqual([
        { label: 'My key', pressed: String(modelAccess === 'key') },
        { label: 'My plan', pressed: String(modelAccess === 'plan') },
      ])
    }
  })

  it('every choice on the page names its group and presses exactly one button', () => {
    const groups = choiceGroups({ modelLocation: 'remote', remoteProvider: 'anthropic' })
    expect(groups.length).toBeGreaterThan(3)
    /* a one-button cycle chip (a time, a window) shares the look, not the role */
    for (const group of groups.filter((g) => g.buttons.length > 1)) {
      expect(group.role).toBe('group')
      expect(group.name).not.toBe('')
      expect(group.buttons.filter((button) => button.pressed === 'true')).toHaveLength(1)
      expect(group.buttons.every((button) => button.pressed !== undefined)).toBe(true)
    }
  })
})
