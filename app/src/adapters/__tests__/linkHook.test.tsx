/* SEC 3 (c): a link clicked in chat opens in the system browser on the
   desktop. Two halves, each pinned here: the capability lets the opener reach
   http and https addresses only, in the default browser; the click hook
   (desktopShell.ts) hands it exactly those and keeps every other scheme in
   place. */

import { readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { Markdown } from '../../ui/components/Markdown'
import { LinkNotOpenedRow } from '../../ui/components/SessionLog'
import {
  clearLinkNotice,
  getLinkNotice,
  LINK_NOT_OPENED,
  showLinkNotOpened,
  subscribeLinkNotice,
} from '../../ui/linkNotice'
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

  it('grants no shell permission, so the shell plugin’s own link script opens nothing', () => {
    /* the shell plugin (kept for the brain sidecar) asks for shell.open on
       every target=_blank web link it sees (linkHookShellScript.test.ts); a
       shell grant would open each chat link a second time */
    const named = capability().permissions.map((p) => (typeof p === 'string' ? p : p.identifier))
    expect(named.filter((id) => id?.startsWith('shell:'))).toEqual([])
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
    /* two: new-window links in the capture phase, any other in the bubble
       phase (linkHookShellScript.test.ts has why); each click meets both */
    expect(listeners).toHaveLength(2)
    for (const event of [click('https://example.org/paper'), click('file:///etc/hosts')])
      for (const l of [...listeners]) l(event)
    await settle()
    expect(opened).toEqual(['https://example.org/paper'])
    remove()
    expect(listeners).toHaveLength(0)
  })

  it('reports how each open came out: taken, or refused by the opener', async () => {
    const reports: [string, boolean][] = []
    const report = (url: string, opened: boolean) => void reports.push([url, opened])
    linkClickHook(async () => {}, APP, report)(click('https://example.org/ok'))
    linkClickHook(
      async () => {
        throw new Error('not allowed')
      },
      APP,
      report
    )(click('https://example.org/refused'))
    linkClickHook(
      () => {
        throw new TypeError('opener missing')
      },
      APP,
      report
    )(click('https://example.org/thrown'))
    await settle()
    await settle()
    /* each settles on its own turn, so the order is the opener's, not the clicks' */
    expect(new Map(reports)).toEqual(
      new Map([
        ['https://example.org/ok', true],
        ['https://example.org/refused', false],
        ['https://example.org/thrown', false],
      ])
    )
    expect(reports).toHaveLength(3)
  })

  it('reports nothing for a click it leaves alone or a scheme it keeps in place', async () => {
    const report = vi.fn()
    for (const event of [click('file:///etc/hosts'), click('https://example.org/', { target: '' })])
      linkClickHook(async () => {}, APP, report)(event)
    await settle()
    expect(report).not.toHaveBeenCalled()
  })

  it('installs with the report, so an open the shell refuses reaches the page', async () => {
    const listeners: ((e: LinkClick) => void)[] = []
    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: {},
      __TAURI__: {
        opener: {
          openUrl: async () => {
            throw new Error('Not allowed to open url')
          },
        },
      },
      location: { origin: APP },
      addEventListener: (name: string, cb: (e: LinkClick) => void) => {
        if (name === 'click') listeners.push(cb)
      },
      removeEventListener: () => {},
    })
    const report = vi.fn()
    installLinkHook(report)
    const event = click('https://example.org/paper')
    for (const l of [...listeners]) l(event)
    await settle()
    await settle()
    expect(report).toHaveBeenCalledWith('https://example.org/paper', false)
  })

  it('main.tsx shows a link that did not open under the chat box, and clears it on the next open', () => {
    const main = readFileSync(new URL('../../main.tsx', import.meta.url), 'utf8')
    expect(main).toMatch(
      /installLinkHook\(\(url, opened\) => \(opened \? clearLinkNotice\(\) : showLinkNotOpened\(url\)\)\)/
    )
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

describe('a link that did not open says so', () => {
  afterEach(() => clearLinkNotice())

  it('keeps the latest address until it is closed, and tells its readers', () => {
    const heard = vi.fn()
    const off = subscribeLinkNotice(heard)
    showLinkNotOpened('https://example.org/a')
    showLinkNotOpened('https://example.org/b')
    expect(getLinkNotice()).toBe('https://example.org/b')
    clearLinkNotice()
    clearLinkNotice() // closing a closed note tells no one again
    expect(getLinkNotice()).toBeNull()
    expect(heard).toHaveBeenCalledTimes(3)
    off()
  })

  it('reads as one plain line with the whole address and a way to close it', () => {
    const html = renderToStaticMarkup(
      <LinkNotOpenedRow url="https://doi.org/10.1016/j.obhdp.2009.04.002" onClose={() => {}} />
    )
    expect(html).toContain('role="status"')
    expect(html).toContain(LINK_NOT_OPENED)
    expect(html).toContain('https://doi.org/10.1016/j.obhdp.2009.04.002')
    expect(html).toContain('aria-label="close the link note"')
    expect(LINK_NOT_OPENED).toBe('That link did not open in your browser. Its address:')
  })
})
