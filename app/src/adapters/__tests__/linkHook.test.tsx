/* SEC 3 (c): a link clicked in chat opens in the system browser on the
   desktop. Two halves, each pinned here: the capability lets the opener reach
   http and https addresses only, in the default browser; the click hook
   (desktopShell.ts) hands it exactly those and keeps every other scheme in
   place. */

import { readdirSync, readFileSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { COPIED, COPY_BY_HAND } from '../../ui/copyWords'
import { ApiKeySetupFlow } from '../../ui/components/ApiKeySetupFlow'
import { LinkNoteRow } from '../../ui/components/LinkNote'
import { Markdown } from '../../ui/components/Markdown'
import { OnboardingCalendarStep, OnboardingKeysStep } from '../../ui/components/OnboardingSteps'
import {
  addressParts,
  clearLinkNotice,
  clearLinkNoticeAt,
  closeLinkNote,
  focusAfterNote,
  getLinkNotice,
  LINK_NOT_OPENED,
  linkPlaceOf,
  showLinkNotOpened,
  subscribeLinkNotice,
  type NoteEdge,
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

  it('Ctrl, Shift or Cmd on a link with no target opens it as well', async () => {
    for (const held of [{ ctrlKey: true }, { shiftKey: true }, { metaKey: true }]) {
      const open = run(click('https://example.org/', { target: '', ...held }))
      await settle()
      expect(open).toHaveBeenCalledWith('https://example.org/')
    }
  })

  it('a new-window link opens whatever key is held: Cmd, the Mac’s new-tab click, and Alt too', async () => {
    /* the shell plugin's script cancels these clicks whatever the keys, so a
       click the hook left to the webview would open nothing */
    for (const held of [{ metaKey: true }, { altKey: true }, { metaKey: true, shiftKey: true }]) {
      const event = click('https://example.org/', held)
      const open = run(event)
      await settle()
      expect(event.preventDefault).toHaveBeenCalledOnce()
      expect(open).toHaveBeenCalledWith('https://example.org/')
    }
  })

  it('reports the place of the link with its outcome, or none outside every place', async () => {
    const report = vi.fn()
    const inKeys = click('https://example.org/keys')
    const path = inKeys.composedPath()
    inKeys.composedPath = () => [
      ...path.slice(0, -1),
      { nodeName: 'DIV', dataset: { linkPlace: 'keys' } },
      ...path.slice(-1),
    ]
    linkClickHook(
      async () => {
        throw new Error('not allowed')
      },
      APP,
      report
    )(inKeys)
    linkClickHook(async () => {}, APP, report)(click('https://example.org/chat'))
    await settle()
    await settle()
    const link = path.find((n) => (n as { nodeName?: string }).nodeName === 'A')
    expect(report).toHaveBeenCalledWith('https://example.org/keys', false, 'keys', link)
    expect(report).toHaveBeenCalledWith('https://example.org/chat', true, undefined)
  })

  it('leaves the webview its own clicks: in-page links, the app’s origin, other buttons and keys', async () => {
    const untouched = [
      click('https://example.org/', { target: '' }),
      click(`${APP}/settings`),
      click('https://example.org/', { button: 1 }),
      click('https://example.org/', { target: '', altKey: true }),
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
    expect(report).toHaveBeenCalledWith(
      'https://example.org/paper',
      false,
      undefined,
      expect.objectContaining({ nodeName: 'A', href: 'https://example.org/paper' })
    )
  })

  it('main.tsx shows a link that did not open at its place, and clears it on the next open', () => {
    const main = readFileSync(new URL('../../main.tsx', import.meta.url), 'utf8')
    expect(main).toMatch(
      /installLinkHook\(\(url, opened, place, link\) =>\s*opened \? clearLinkNotice\(\) : showLinkNotOpened\(url, linkPlaceOf\(place\), link\)\s*\)/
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

describe('a link that did not open says so, where it was clicked', () => {
  afterEach(() => clearLinkNotice())
  const DOI = 'https://doi.org/10.1016/j.obhdp.2009.04.002'

  it('keeps the latest address and its place until it is closed, and tells its readers', () => {
    const heard = vi.fn()
    const off = subscribeLinkNotice(heard)
    showLinkNotOpened('https://example.org/a')
    showLinkNotOpened('https://example.org/b', 'keys')
    expect(getLinkNotice()).toEqual({ url: 'https://example.org/b', place: 'keys' })
    clearLinkNoticeAt('tour') // another place's slot going leaves it
    expect(getLinkNotice()).toEqual({ url: 'https://example.org/b', place: 'keys' })
    clearLinkNoticeAt('keys') // its own place going takes it
    clearLinkNotice() // closing a closed note tells no one again
    expect(getLinkNotice()).toBeNull()
    expect(heard).toHaveBeenCalledTimes(3)
    off()
  })

  it('a place the hook reports is kept; anything else is the chat’s', () => {
    for (const place of ['chat', 'keys', 'tour'] as const) expect(linkPlaceOf(place)).toBe(place)
    for (const other of [undefined, '', 'settings', 7]) expect(linkPlaceOf(other)).toBe('chat')
  })

  it('says it did not open, then how to open it, with the whole address and a copy chip', () => {
    const html = renderToStaticMarkup(<LinkNoteRow url={DOI} onClose={() => {}} />)
    expect(LINK_NOT_OPENED).toBe(
      'That link did not open in your browser. Copy it and paste it there to open it:'
    )
    expect(html).toMatch(/<span class="link-note-text" role="status">That link did not open/)
    const addr = /<span class="link-addr">(.*?)<\/span>/.exec(html)?.[1] ?? ''
    expect(addr.replace(/<wbr\/>/g, ''), 'the whole address').toBe(DOI)
    expect(addr.split('<wbr/>')).toEqual(addressParts(DOI))
    /* the copy chip every door to the browser carries (CopyLinkChip, task 312),
       named for the address's site; what it says after a tap is copyWords' */
    expect(html).toMatch(
      /<button type="button" class="vis-chip det link-chip" aria-label="copy link: doi\.org" value="https:\/\/doi\.org\/10\.1016\/j\.obhdp\.2009\.04\.002">copy link<\/button>/
    )
    expect([COPIED, COPY_BY_HAND]).toEqual(['Copied.', 'Select the address and copy it.'])
  })

  it('each chip’s spoken name holds its visible word', () => {
    const html = renderToStaticMarkup(<LinkNoteRow url={DOI} onClose={() => {}} />)
    const chips = [...html.matchAll(/<button([^>]*)>([^<]*)<\/button>/g)].map(
      ([, attrs, text]) => ({
        text,
        name: /aria-label="([^"]*)"/.exec(attrs)?.[1] ?? text,
      })
    )
    expect(chips.map((c) => c.text)).toEqual(['copy link', 'ok'])
    for (const { text, name } of chips)
      expect(name.startsWith(text), `${name} / ${text}`).toBe(true)
  })

  it('the address may end a line after a slash, a dot or a query mark, never inside a word or the scheme', () => {
    expect(addressParts('https://console.anthropic.com/keys')).toEqual([
      'https://console.',
      'anthropic.',
      'com/',
      'keys',
    ])
    expect(addressParts('https://example.org/a?b=1&c=2#d')).toEqual([
      'https://example.',
      'org/',
      'a?',
      'b=',
      '1&',
      'c=',
      '2#',
      'd',
    ])
    for (const url of [DOI, 'https://example.org/', 'mailto:x'])
      expect(addressParts(url).join('')).toBe(url)
  })

  /* a stand-in page: focusable elements, and a dialog listing its controls */
  const el = (inNote = false, connected = true) => ({
    isConnected: connected,
    focus: vi.fn(),
    closest: (sel: string) => (inNote && sel === '.link-note' ? {} : null),
  })
  const edge = (dialog: ReturnType<typeof el>[] | null): NoteEdge => ({
    closest: (sel) =>
      sel === '[role="dialog"]' && dialog ? { querySelectorAll: () => dialog } : null,
  })

  it('"ok" hands focus back to the link that did not open, while it is on the page', () => {
    const link = el()
    showLinkNotOpened('https://example.org/keys', 'keys', link)
    expect(getLinkNotice()).toEqual({ url: 'https://example.org/keys', place: 'keys', link })
    const composer = el()
    expect(focusAfterNote(getLinkNotice(), edge([el()]), () => composer)).toBe(link)
  })

  it('with the link gone, focus lands on the dialog’s first control outside the note, else on the composer, never the page', () => {
    const copyChip = el(true)
    const next = el()
    const composer = el()
    const note = { url: 'https://example.org/keys', place: 'keys' as const, link: el(false, false) }
    expect(focusAfterNote(note, edge([copyChip, next]), () => composer)).toBe(next)
    expect(focusAfterNote({ ...note, place: 'chat' }, edge(null), () => composer)).toBe(composer)
    expect(
      focusAfterNote({ url: 'https://example.org/a', place: 'chat' }, edge(null), () => composer)
    ).toBe(composer)
  })

  it('"ok" moves focus first, then closes the note', () => {
    const link = el()
    showLinkNotOpened('https://example.org/paper', 'chat', link)
    let whileFocusing: unknown = 'unset'
    link.focus.mockImplementation(() => {
      whileFocusing = getLinkNotice()
    })
    closeLinkNote(edge(null), () => null)
    expect(link.focus).toHaveBeenCalledTimes(1)
    expect(whileFocusing, 'the note is still there as focus moves').not.toBeNull()
    expect(getLinkNotice()).toBeNull()
  })

  it('a page element the hook passes is kept only when focus can land on it', () => {
    showLinkNotOpened('https://example.org/a', 'chat', { nodeName: 'A' })
    expect(getLinkNotice()).toEqual({ url: 'https://example.org/a', place: 'chat' })
  })

  it('every note’s "ok" closes through closeLinkNote, from the chip itself', () => {
    const src = readFileSync(new URL('../../ui/components/LinkNote.tsx', import.meta.url), 'utf8')
    /* task 312's join: the slot also says whether its door's own chip is beside it */
    expect(src).toMatch(
      /<LinkNoteRow\s+key=\{note\.url\}\s+url=\{note\.url\}\s+onClose=\{closeLinkNote\}\s+beside=/
    )
    expect(src).toMatch(/onClick=\{\(e\) => onClose\(e\.currentTarget\)\}/)
  })

  it('the key setup says it in its own dialog, beside its keys page link', () => {
    const flow = () =>
      renderToStaticMarkup(
        <ApiKeySetupFlow
          provider="anthropic"
          model="claude"
          initialStep={1}
          onClose={() => {}}
          onDone={() => {}}
        />
      )
    showLinkNotOpened('https://console.anthropic.com/settings/keys', 'chat')
    expect(flow()).not.toContain('class="link-note"')
    showLinkNotOpened('https://console.anthropic.com/settings/keys', 'keys')
    const html = flow()
    expect(html).toMatch(/role="dialog"[^>]*data-link-place="keys"/)
    const dialog = html.slice(html.indexOf('role="dialog"'))
    expect(dialog).toContain('class="link-note"')
    expect(dialog.indexOf('class="link-note"')).toBeGreaterThan(dialog.indexOf('keys ↗'))
  })

  it('the tour says it in its own dialog, under the step’s link', () => {
    const modal = readFileSync(
      new URL('../../ui/components/OnboardingModal.tsx', import.meta.url),
      'utf8'
    )
    expect(modal).toMatch(/role="dialog"\s+aria-modal="true"[^>]*data-link-place="tour"/)
    for (const Step of [OnboardingKeysStep, OnboardingCalendarStep]) {
      showLinkNotOpened('https://console.cloud.google.com/', 'chat')
      expect(renderToStaticMarkup(<Step titleId="t" bodyId="b" />)).not.toContain(
        'class="link-note"'
      )
      showLinkNotOpened('https://console.cloud.google.com/', 'tour')
      const html = renderToStaticMarkup(<Step titleId="t" bodyId="b" />)
      expect(html).toContain('class="link-note"')
      expect(html.indexOf('class="link-note"')).toBeGreaterThan(html.indexOf('↗'))
    }
  })

  it('every new-window link in the app sits in a place with its own note', () => {
    /* a file new here: give its links a place (data-link-place and a
       LinkNoteSlot), or they fall to the chat's note, which another page may
       not show */
    const PLACED: Record<string, string> = {
      'SessionLog.tsx': 'chat (the default place)',
      'Markdown.tsx': 'chat (replies render only in SessionLog)',
      'ApiKeySetupFlow.tsx': 'keys',
      'OnboardingSteps.tsx': 'tour',
      'SettingsPage.tsx':
        'none: "Get the desktop app" shows in the browser build, where a link opens a new tab',
    }
    const dir = new URL('../../ui/', import.meta.url)
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(
      (f) => f.endsWith('.tsx') && !f.includes('__tests__')
    )
    const withLinks = files
      .filter((f) => /target=["{']+_blank/.test(readFileSync(new URL(f, dir), 'utf8')))
      .map((f) => f.split('/').pop() ?? f)
    expect(withLinks.length).toBeGreaterThan(0)
    for (const f of withLinks)
      expect(PLACED[f], `${f} has a new-window link and no place`).toBeDefined()
  })
})
