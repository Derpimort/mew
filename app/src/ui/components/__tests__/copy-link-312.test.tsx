/* Task 312: every place MEW opens the system browser offers "copy link"
   beside it. Each door's chip is a native button named "copy link: <what it
   opens>", sits beside its link (never inside it: the desktop's link hook
   opens whatever link a click lands in), and copies exactly the address that
   door opens. Headless, as the other chip suites: each render is read as
   markup, the chip's address from its value, and the opened address from the
   opener itself (the link hook, or the shell's open call with its opener
   stubbed). The tap, the clipboard, the refused-clipboard field, hover and
   focus are the browser proof's (scripts/shoot-copy-link.mjs). The sign-ins
   keep their own live-only chip (SignInLinkChip, task 296). */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { linkClickHook, openChatGptUsage, openClaudeSetup } from '../../../adapters/desktopShell'
import type { SourceRef } from '../../../domain/types'
import { COPIED, COPY_BY_HAND } from '../../copyWords'
import {
  clearLinkNotice,
  getLinkNotice,
  LINK_NOT_OPENED,
  LINK_NOT_OPENED_BESIDE,
  showLinkNotOpened,
  type LinkPlace,
} from '../../linkNotice'
import { ApiKeySetupFlow } from '../ApiKeySetupFlow'
import { ClaudePlanAccessCard } from '../ClaudePlanAccess'
import { LinkNoteRow } from '../LinkNote'
import { Markdown } from '../Markdown'
import { OnboardingCalendarStep, OnboardingKeysStep } from '../OnboardingSteps'
import { PlanAccessCard, type PlanAccessCardProps } from '../PlanAccess'
import { SourcesList } from '../SessionLog'
import { sourceRows } from '../sourceList'

const APP = 'tauri://localhost'

/** The desktop app, with the opener the shell's open calls reach. */
function onDesktop() {
  const openUrl = vi.fn(async (_url: string) => {})
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, __TAURI__: { opener: { openUrl } } })
  return openUrl
}
afterEach(() => vi.unstubAllGlobals())

const unescape = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [, name, value] of tag.matchAll(/([\w:-]+)="([^"]*)"/g)) out[name] = unescape(value)
  return out
}

interface Chip {
  tag: string
  name: string
  copies: string
}

/** Every copy chip in a render: its tag, its spoken name and the address it copies. */
function chips(html: string): Chip[] {
  return [...html.matchAll(/<button [^>]*>/g)]
    .map(([tag]) => ({ tag, a: attrs(tag) }))
    .filter(({ a }) => a['aria-label']?.startsWith('copy link: '))
    .map(({ tag, a }) => ({ tag, name: a['aria-label'], copies: a.value }))
}

/** Every link in a render: its label and its href. */
function links(html: string): { label: string; href: string }[] {
  return [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, at, inner]) => ({
    label: unescape(inner.replace(/<[^>]+>/g, '')).trim(),
    href: attrs(`<a ${at}>`).href,
  }))
}

/** What the desktop's link hook hands the system browser for a tap on this link. */
async function hookOpens(href: string): Promise<string | undefined> {
  const open = vi.fn()
  linkClickHook(
    open,
    APP
  )({
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    altKey: false,
    ctrlKey: false,
    shiftKey: false,
    composedPath: () => [{ nodeName: 'SPAN' }, { nodeName: 'A', href, target: '_blank' }],
    preventDefault: () => {},
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  return open.mock.calls[0]?.[0]
}

/** The one copy chip a render holds, named as expected (an assertion first,
    so a render with none fails on it). */
function onlyChip(html: string, name: string | RegExp): Chip {
  const all = chips(html)
  expect(all.map((c) => c.name)).toEqual([expect.stringMatching(name)])
  return all[0]
}

/** A native button in the tab order: Enter or Space presses it. */
function reachable(chip: Chip) {
  expect(chip.tag, chip.name).toContain('type="button"')
  expect(chip.tag, chip.name).not.toMatch(/tabindex="-1"|\sdisabled|aria-hidden|aria-disabled/)
}

const REPLY_LINKS: [label: string, href: string][] = [
  ['Leroy, 2009', 'https://doi.org/10.1016/j.obhdp.2009.04.002'],
  ['a study', 'https://Example.ORG/Deep Work?q=focus block&lang=en#results'],
  ['no scheme', 'example.org/notes/focus'],
  ['a bare host', 'http://example.net'],
  ['an accented host', 'https://bücher.example/über'],
  ['escaped', 'https://example.com/a%20b?x=%C3%BC&y=1'],
]

const reply = (pairs: [string, string][]) => pairs.map(([l, h]) => `[${l}](${h})`).join(' and ')

describe('a link in a reply (desktop)', () => {
  it('is followed by its copy chip, beside it and never inside it, named for the link', () => {
    onDesktop()
    const html = renderToStaticMarkup(<Markdown source={reply(REPLY_LINKS.slice(0, 1))} />)
    expect(html).toMatch(
      /<span class="md-link-at"><a class="md-link" [^>]*>Leroy, 2009<\/a><span class="link-copy-pop"><button /
    )
    const chip = onlyChip(html, /^copy link: Leroy, 2009$/)
    reachable(chip)
    /* the link holds no button: a click inside it is the link's alone */
    expect(html).not.toMatch(/<a [^>]*>(?:(?!<\/a>)[\s\S])*<button/)
  })

  it('the chip copies exactly what the link hook opens, for every shape of link', async () => {
    onDesktop()
    const html = renderToStaticMarkup(<Markdown source={reply(REPLY_LINKS)} />)
    const shown = links(html)
    const copies = chips(html)
    expect(shown.map((l) => l.label)).toEqual(REPLY_LINKS.map(([label]) => label))
    expect(copies).toHaveLength(REPLY_LINKS.length)
    for (const [i, link] of shown.entries()) {
      const opened = await hookOpens(link.href)
      expect(opened, link.label).toBeTruthy()
      expect(copies[i].copies, link.label).toBe(opened)
      expect(copies[i].name).toBe(`copy link: ${link.label}`)
    }
  })

  it('a link that opens no browser has no chip: a mail link, a page the search did not return', () => {
    onDesktop()
    const mail = renderToStaticMarkup(<Markdown source="[write to us](mailto:team@example.org)" />)
    expect(links(mail)).toHaveLength(1)
    expect(chips(mail)).toEqual([])
    const searched = renderToStaticMarkup(
      <Markdown
        source="[a page](https://example.org/returned) and [another](https://example.org/not-returned)"
        linkable={['https://example.org/returned']}
      />
    )
    expect(chips(searched).map((c) => c.name)).toEqual(['copy link: a page'])
    expect(searched).toContain('class="md-addr"')
  })
})

const SOURCES: SourceRef[] = [
  { url: 'https://www.example.org/walks', title: 'Walking study', preview: 'A short walk.' },
  { url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC6534416/' },
  { url: 'https://doi.org/10.1016/j.obhdp.2009.04.002', title: 'Leroy, 2009' },
  { url: 'file:///notes/walking.txt', title: 'A note' },
  { url: 'HTTPS://Example.COM/Notes Page', title: 'Notes' },
]

describe('the sources list (desktop)', () => {
  it('each web row carries its chip, always shown, copying what its title opens; a plain row has none', async () => {
    onDesktop()
    const html = renderToStaticMarkup(<SourcesList id="s" rows={sourceRows(SOURCES)} />)
    const shown = links(html)
    const copies = chips(html)
    expect(shown).toHaveLength(4)
    expect(copies).toHaveLength(4)
    for (const [i, link] of shown.entries()) {
      expect(copies[i].copies, link.label).toBe(await hookOpens(link.href))
      expect(copies[i].name).toBe(`copy link: ${link.label}`)
      reachable(copies[i])
    }
    /* the plain row (a file address) opens nothing, so it offers nothing */
    const plain = html.slice(html.indexOf('A note'))
    expect(plain.slice(0, plain.indexOf('</li>'))).not.toContain('copy link')
    /* in a list the chip is always there: no hover or focus rule hides it */
    expect(html).not.toContain('link-copy-pop')
    expect(html.match(/class="src-row has-copy"/g)).toHaveLength(4)
  })
})

function planProps(patch: Partial<PlanAccessCardProps> = {}): PlanAccessCardProps {
  return {
    desktop: true,
    account: { email: null, planUsage: true, storage: 'OS secret store' },
    models: [],
    selectedModel: 'gpt-test-plan',
    issue: null,
    busy: false,
    error: '',
    onContinue: () => {},
    onSignOut: () => {},
    onModel: () => {},
    onManage: () => {},
    onUseKey: () => {},
    ...patch,
  }
}

const MISSING = {
  installed: false,
  path: null,
  version: null,
  supported: false,
  loggedIn: false,
  authMethod: null,
}

describe('the cards (desktop)', () => {
  it('ChatGPT plan: beside Manage usage, a chip that copies the page the tap opens', async () => {
    const openUrl = onDesktop()
    const html = renderToStaticMarkup(<PlanAccessCard {...planProps()} />)
    const chip = onlyChip(html, /^copy link: the ChatGPT usage page$/)
    reachable(chip)
    expect(html.indexOf('Manage usage')).toBeLessThan(html.indexOf(chip.tag))
    await openChatGptUsage()
    expect(openUrl).toHaveBeenCalledOnce()
    expect(chip.copies).toBe(openUrl.mock.calls[0][0])
  })

  it('Claude plan, not installed: the setup line’s chip copies the page its link opens', async () => {
    const openUrl = onDesktop()
    const html = renderToStaticMarkup(
      <ClaudePlanAccessCard
        desktop
        checked
        probe={MISSING}
        selectedModel="sonnet"
        onModel={() => {}}
        onCheck={() => {}}
      />
    )
    const chip = onlyChip(html, /^copy link: the Claude Code setup page$/)
    reachable(chip)
    await openClaudeSetup()
    expect(chip.copies).toBe(openUrl.mock.calls[0][0])
    const [setup] = links(html)
    expect(setup.href).toBe(chip.copies)
    /* the chip sits after the line, outside its spoken status */
    const status = html.slice(html.indexOf('role="status"'))
    expect(status.slice(0, status.indexOf('</p>'))).not.toContain('copy link')
  })

  it('a key of your own: the setup flow’s and the onboarding card’s chips copy what the keys link opens', async () => {
    onDesktop()
    for (const [provider, host] of [
      ['anthropic', 'Anthropic'],
      ['openai', 'OpenAI'],
    ] as const) {
      const flow = renderToStaticMarkup(
        <ApiKeySetupFlow provider={provider} onClose={() => {}} onDone={() => {}} initialStep={1} />
      )
      const [keysLink] = links(flow)
      const chip = onlyChip(flow, new RegExp(`^copy link: the ${host} keys page$`))
      expect(chip.copies).toBe(await hookOpens(keysLink.href))
      reachable(chip)
    }
    const card = renderToStaticMarkup(<OnboardingKeysStep titleId="t" bodyId="b" desktop />)
    const [keysLink] = links(card)
    const chip = onlyChip(card, /^copy link: the (Anthropic|OpenAI) keys page$/)
    expect(chip.copies).toBe(await hookOpens(keysLink.href))
    reachable(chip)
  })

  it('your calendar: the onboarding card’s chip copies what the Google Cloud console link opens', async () => {
    onDesktop()
    const html = renderToStaticMarkup(<OnboardingCalendarStep titleId="t" bodyId="b" />)
    const cloud = links(html).find((l) => l.label.startsWith('Google Cloud console'))!
    const copies = chips(html)
    expect(copies.map((c) => c.name)).toEqual(['copy link: the Google Cloud console'])
    expect(copies[0].copies).toBe(await hookOpens(cloud.href))
    reachable(copies[0])
    /* right after its link, before the sentence goes on */
    expect(html.indexOf(copies[0].tag)).toBeLessThan(html.indexOf('make an OAuth client'))
  })
})

describe('in a browser tab', () => {
  it('no door carries a chip: a link opens in a new tab of the same browser', () => {
    const renders = [
      renderToStaticMarkup(<Markdown source={reply(REPLY_LINKS)} />),
      renderToStaticMarkup(<SourcesList id="s" rows={sourceRows(SOURCES)} />),
      renderToStaticMarkup(<PlanAccessCard {...planProps({ desktop: false })} />),
      renderToStaticMarkup(
        <ClaudePlanAccessCard
          desktop={false}
          checked
          probe={null}
          selectedModel="sonnet"
          onModel={() => {}}
        />
      ),
      renderToStaticMarkup(
        <ApiKeySetupFlow provider="openai" onClose={() => {}} onDone={() => {}} initialStep={1} />
      ),
      renderToStaticMarkup(<OnboardingKeysStep titleId="t" bodyId="b" desktop={false} />),
      renderToStaticMarkup(<OnboardingCalendarStep titleId="t" bodyId="b" />),
    ]
    for (const html of renders) expect(html).not.toContain('copy link')
  })
})

const source = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')

/** one CSS rule's body, by its exact selector */
function rule(css: string, selector: string): string {
  const at = css.indexOf(`\n${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('}', at))
}

describe('what a copy keeps and how it shows', () => {
  it('a copy is kept nowhere: the chip reaches the clipboard alone (no store, log, chat or backup)', () => {
    const chip = source('../CopyLinkChip.tsx')
    const clipboard = source('../../../adapters/clipboard.ts')
    const from = (text: string) => [...text.matchAll(/from '([^']+)'/g)].map(([, m]) => m)
    expect(from(chip)).toEqual(['react', '../../adapters/clipboard', '../copyWords'])
    expect(from(clipboard)).toEqual([])
    expect(from(source('../../copyWords.ts'))).toEqual([])
    expect(clipboard).toMatch(/clipboard\.writeText\(text\)/)
    expect(clipboard).not.toMatch(/localStorage|indexedDB|console\.|logger/)
  })

  it('in running text the chip takes no room at rest, yet Tab reaches it; hover, focus or its by-hand line shows it', () => {
    const css = source('../../primitives/primitives.css')
    const rest = rule(css, '.md-link-at .link-copy-pop')
    expect(rest).toMatch(/position:\s*absolute/)
    expect(rest).toMatch(/opacity:\s*0/)
    expect(rest).toMatch(/pointer-events:\s*none/)
    /* see-through, not hidden: hidden or none would take it out of the Tab order */
    expect(rest).not.toMatch(/visibility:\s*hidden|display:\s*none/)
    const shown = rule(
      css,
      '.md-link-at:hover .link-copy-pop,\n.md-link-at:focus-within .link-copy-pop,\n.md-link-at.asking .link-copy-pop'
    )
    expect(shown).toMatch(/opacity:\s*1/)
    expect(shown).toMatch(/pointer-events:\s*auto/)
  })
})

/* With #536: a link the desktop could not open says so where it was clicked,
   with its address. That note's copy is this chip, so a failed open shows one
   copy, one look and one by-hand line. Beside a door that has its own chip
   (the key setup, the tour), the note points at that chip and has none of its
   own; in the chat it keeps one, since a reply's chip takes no room at rest
   and the note sits under the box you type in. */
describe('the note for a link that did not open: one copy, one look, one by-hand line', () => {
  afterEach(() => clearLinkNotice())
  const DOI = REPLY_LINKS[0][1]

  /** Each door the note may sit beside, with the name of the door's own chip. */
  const BESIDE: [place: LinkPlace, door: string, render: () => string][] = [
    [
      'keys',
      'the key setup',
      () =>
        renderToStaticMarkup(
          <ApiKeySetupFlow
            provider="anthropic"
            onClose={() => {}}
            onDone={() => {}}
            initialStep={1}
          />
        ),
    ],
    [
      'tour',
      'the tour’s keys card',
      () => renderToStaticMarkup(<OnboardingKeysStep titleId="t" bodyId="b" desktop />),
    ],
    [
      'tour',
      'the tour’s calendar card',
      () => renderToStaticMarkup(<OnboardingCalendarStep titleId="t" bodyId="b" />),
    ],
  ]

  it('in the chat the note carries the one copy chip, named for the address’s site', () => {
    onDesktop()
    const html = renderToStaticMarkup(<LinkNoteRow url={DOI} onClose={() => {}} />)
    expect(unescape(html)).toContain(LINK_NOT_OPENED)
    const chip = onlyChip(html, /^copy link: doi\.org$/)
    expect(chip.copies).toBe(DOI)
    expect(attrs(chip.tag).class).toBe('vis-chip det link-chip')
    reachable(chip)
  })

  it('beside a door with its own chip, the note points at that chip and has none of its own', async () => {
    onDesktop()
    for (const [place, door, render] of BESIDE) {
      const [link] = links(render())
      const opened = (await hookOpens(link.href))!
      showLinkNotOpened(opened, place)
      const html = render()
      const words = unescape(html)
      expect(html, door).toContain('class="link-note"')
      expect(words, door).toContain(LINK_NOT_OPENED_BESIDE)
      expect(words, door).not.toContain(LINK_NOT_OPENED)
      /* one chip on screen: the door's, and it copies the address the note shows */
      const all = chips(html)
      expect(
        all.map((c) => c.copies),
        door
      ).toEqual([opened])
      expect(all[0].name, door).toMatch(
        /^copy link: the ((Anthropic|OpenAI) keys page|Google Cloud console)$/
      )
    }
  })

  it('the note points only while a chip for its address is on screen, and keeps its own otherwise', async () => {
    onDesktop()
    /* the tour's keys card off the desktop: no door chip, so the note keeps its own */
    const off = () =>
      renderToStaticMarkup(<OnboardingKeysStep titleId="t" bodyId="b" desktop={false} />)
    const keys = (await hookOpens(links(off())[0].href))!
    showLinkNotOpened(keys, 'tour')
    const alone = off()
    expect(unescape(alone)).toContain(LINK_NOT_OPENED)
    expect(unescape(alone)).not.toContain(LINK_NOT_OPENED_BESIDE)
    expect(
      onlyChip(alone, /^copy link: (console\.anthropic\.com|platform\.openai\.com)$/).copies
    ).toBe(keys)

    /* another address at the key setup: the door's chip copies a different one */
    const other = 'https://example.org/elsewhere'
    showLinkNotOpened(other, 'keys')
    const flow = BESIDE[0][2]()
    expect(unescape(flow)).toContain(LINK_NOT_OPENED)
    expect(unescape(flow)).not.toContain(LINK_NOT_OPENED_BESIDE)
    expect(chips(flow).map((c) => c.copies)).toContain(other)

    /* whenever the note points, a chip on screen copies the address it shows:
       each door's own address (it points) and another one (it does not) */
    let pointed = 0
    for (const [place, door, render] of BESIDE)
      for (const url of [other, (await hookOpens(links(render())[0].href))!]) {
        showLinkNotOpened(url, place)
        const html = render()
        if (!unescape(html).includes(LINK_NOT_OPENED_BESIDE)) continue
        pointed++
        expect(
          chips(html).map((c) => c.copies),
          door
        ).toContain(getLinkNotice()!.url)
      }
    expect(pointed, 'the note points beside each door, for its own address').toBe(BESIDE.length)
  })

  it('every copy of a link says the same after a tap: one by-hand line', () => {
    expect([COPIED, COPY_BY_HAND]).toEqual(['Copied.', 'Select the address and copy it.'])
    for (const file of [
      '../CopyLinkChip.tsx',
      '../SignInLinkChip.tsx',
      '../LinkNote.tsx',
      '../../linkNotice.ts',
    ])
      expect(source(file), file).not.toMatch(/Copied\.|Select the /)
  })
})
