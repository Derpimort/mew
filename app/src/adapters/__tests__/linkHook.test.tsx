/* SEC 3 (c): a link clicked in chat opens in the system browser on the
   desktop. Two halves, each pinned here: the capability lets the opener reach
   http and https addresses only, in the default browser; the click hook
   (desktopShell.ts) hands it exactly those and keeps every other scheme in
   place. */

import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Markdown } from '../../ui/components/Markdown'
import { desktopShellReady, installLinkHook } from '../desktop'
import { browserUrl, linkClickHook, type LinkClick } from '../desktopShell'
import { capability, openUrlEntries, openUrlPatterns, openerAllows } from './openerScope'

const APP = 'tauri://localhost'

const BROWSER = ['https://example.org/a/b?c=1#d', 'http://example.org/']
const KEPT = [
  'file:///etc/hosts',
  'mew://open/today',
  'javascript:alert(1)',
  'data:text/html,<b>x</b>',
  'mailto:someone@example.org',
  'tel:+15550100',
]

function click(href: string | null, patch: Partial<LinkClick> & { target?: string } = {}) {
  const { target = '_blank', ...rest } = patch
  const link = href == null ? null : { nodeName: 'A', href, target }
  const event = {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    altKey: false,
    ctrlKey: false,
    shiftKey: false,
    /* the click lands on the label inside the link, as it does in chat */
    composedPath: () => [{ nodeName: 'SPAN' }, ...(link ? [link] : []), { nodeName: 'BODY' }],
    preventDefault: vi.fn(),
    ...rest,
  }
  return event
}

function run(event: LinkClick) {
  const open = vi.fn()
  linkClickHook(open, APP)(event)
  return open
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

/* the shell's calls are in, as hydrate has them at a desktop boot */
beforeAll(async () => {
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {} })
  expect(await desktopShellReady()).toBe(true)
  vi.unstubAllGlobals()
})

afterEach(() => vi.unstubAllGlobals())

describe('SEC 3 — the desktop opener scope', () => {
  it('allows http and https addresses and nothing else, in the default browser only', () => {
    expect(openUrlPatterns()).toEqual(['http://*', 'https://*'])
    expect(openUrlEntries().every((entry) => entry.app == null)).toBe(true)
    for (const url of BROWSER) expect(openerAllows(url), url).toBe(true)
    for (const url of KEPT) expect(openerAllows(url), url).toBe(false)
  })

  it('takes none of the plugin’s wider default grants', () => {
    const named = capability().permissions.map((p) => (typeof p === 'string' ? p : p.identifier))
    expect(named.filter((id) => id?.startsWith('opener:'))).toEqual([
      'opener:allow-open-path',
      'opener:allow-open-url',
    ])
  })

  it('the plugin’s own link script is off, so the hook below is the only one', () => {
    const lib = readFileSync(
      new URL('../../../../desktop/src-tauri/src/lib.rs', import.meta.url),
      'utf8'
    )
    expect(lib).toMatch(/tauri_plugin_opener::Builder::new\(\)\s*\.open_js_links_on_click\(false\)/)
    expect(lib).not.toContain('tauri_plugin_opener::init()')
  })
})

describe('SEC 3 — the click hook', () => {
  it.each(BROWSER)('%s opens in the system browser', async (href) => {
    const event = click(href)
    const open = run(event)
    await settle()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(open).toHaveBeenCalledWith(new URL(href).href)
  })

  it.each(KEPT)('%s stays in place and opens nothing', async (href) => {
    const event = click(href)
    const open = run(event)
    await settle()
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(open).not.toHaveBeenCalled()
  })

  it('Ctrl or Shift on a link with no target opens it as well', async () => {
    for (const held of [{ ctrlKey: true }, { shiftKey: true }]) {
      const open = run(click('https://example.org/', { target: '', ...held }))
      await settle()
      expect(open).toHaveBeenCalledWith('https://example.org/')
    }
  })

  it('leaves the webview its own clicks: in-page links, the app’s origin, other buttons and keys', async () => {
    const untouched = [
      click('https://example.org/', { target: '' }),
      click(`${APP}/settings`),
      click('https://example.org/', { button: 1 }),
      click('https://example.org/', { metaKey: true }),
      click('https://example.org/', { altKey: true }),
      click('https://example.org/', { defaultPrevented: true }),
      click(null),
    ]
    for (const event of untouched) {
      const open = run(event)
      await settle()
      expect(event.preventDefault).not.toHaveBeenCalled()
      expect(open).not.toHaveBeenCalled()
    }
  })

  it('browserUrl hands over a normalised http(s) address, or null', () => {
    expect(browserUrl('HTTPS://Example.org/a b')).toBe('https://example.org/a%20b')
    for (const href of [...KEPT, 'not a url', '']) expect(browserUrl(href), href).toBeNull()
  })

  it('installs in the desktop shell and opens through the opener', async () => {
    const listeners: ((e: LinkClick) => void)[] = []
    const opened: string[] = []
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {},
      __TAURI__: { opener: { openUrl: async (url: string) => void opened.push(url) } },
      location: { origin: APP },
      addEventListener: (name: string, cb: (e: LinkClick) => void) => {
        if (name === 'click') listeners.push(cb)
      },
      removeEventListener: (name: string, cb: (e: LinkClick) => void) => {
        if (name === 'click') listeners.splice(listeners.indexOf(cb), 1)
      },
    })
    const remove = installLinkHook()
    expect(listeners).toHaveLength(1)
    listeners[0](click('https://example.org/paper'))
    listeners[0](click('file:///etc/hosts'))
    await settle()
    expect(opened).toEqual(['https://example.org/paper'])
    remove()
    expect(listeners).toHaveLength(0)
  })

  it('adds nothing in a browser tab, where a link opens a new tab as usual', () => {
    const addEventListener = vi.fn()
    vi.stubGlobal('window', { location: { origin: 'https://mew.example' }, addEventListener })
    installLinkHook()
    expect(addEventListener).not.toHaveBeenCalled()
  })

  it('a reply’s markdown link is one the hook takes: target _blank, an https address', () => {
    const html = renderToStaticMarkup(
      <Markdown source="see [the paper](https://example.org/paper)" />
    )
    expect(html).toContain('href="https://example.org/paper"')
    expect(html).toContain('target="_blank"')
  })
})
