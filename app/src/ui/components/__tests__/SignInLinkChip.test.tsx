/* Task 296: "copy the sign-in link", beside the tap that opened the system
   browser for a sign-in, while that sign-in waits. The chip is a tinted
   rounded chip a keyboard reaches, and one line beside it says the link
   works on this computer only, and until when. The adapter's side (the link
   is the one opened, a second browser finishes it, an expired or replayed
   link is refused) is in adapters/__tests__/signin-link-296.test.ts. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it } from 'vitest'
import { CHATGPT_SIGN_IN, GOOGLE_SIGN_IN, publishSignInLink } from '../../../adapters/signInLink'
import { PlanAccessCard, type PlanAccessCardProps } from '../PlanAccess'
import { SignInLinkChip } from '../SignInLinkChip'

const held: Array<() => void> = []
/** a sign-in that waits, as oauthLoopback offers it */
const waiting = (url: string, until: number) => held.push(publishSignInLink(url, until))
afterEach(() => {
  while (held.length) held.pop()!()
})

const UNTIL = new Date(2027, 0, 1, 12, 47, 30).getTime()
const GOOGLE_LINK = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=c&state=s-google'
const CHATGPT_LINK = 'https://auth.openai.com/api/accounts/authorize?client_id=c&state=s-chatgpt'

const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')

const CHIP = /<button[^>]*>copy the sign-in link<\/button>/g

/** one CSS rule's body, by its exact selector */
function rule(css: string, selector: string): string {
  const at = css.indexOf(`\n${selector} {`)
  expect(at, selector).toBeGreaterThan(-1)
  return css.slice(at, css.indexOf('}', at))
}

function props(patch: Partial<PlanAccessCardProps>): PlanAccessCardProps {
  return {
    desktop: true,
    account: null,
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

describe('the "copy the sign-in link" chip', () => {
  it('is a tinted rounded chip a keyboard reaches, with one line: this computer only, and until when', () => {
    waiting(GOOGLE_LINK, UNTIL)
    const html = renderToStaticMarkup(<SignInLinkChip host={GOOGLE_SIGN_IN} />)
    const chips = html.match(CHIP) ?? []
    expect(chips, 'the chip').toHaveLength(1)
    /* a native button: in the tab order, and Enter or Space presses it */
    expect(chips[0]).toContain('type="button"')
    expect(chips[0]).not.toMatch(/tabindex="-1"|\sdisabled|aria-hidden|aria-disabled/)
    expect(chips[0]).toContain('class="vis-chip det link-chip"')
    /* the line, floored to the minute the loopback still listens in */
    expect(text(html)).toContain('Works in any browser on this computer until 12:47.')
    /* the link is on the clipboard after a tap, not on the page */
    expect(html).not.toContain('s-google')
    /* tinted and rounded: what that class draws */
    const css = readFileSync(
      fileURLToPath(new URL('../../primitives/primitives.css', import.meta.url)),
      'utf8'
    )
    expect(rule(css, '.vis-chip')).toMatch(/border-radius:\s*9px/)
    expect(rule(css, '.vis-chip.det')).toMatch(/background:\s*var\(--ice-soft\)/)
    /* a button: the app's `.stl button` reset outranks a lone .vis-chip and
       takes its font and padding, so the chip's own rule brings them back */
    const own = rule(css, '.stl button.link-chip')
    expect(own).toMatch(/padding:\s*6px 14px/)
    expect(own).toMatch(/font-size:\s*11\.5px/)
    expect(own).toMatch(/font-weight:\s*600/)
  })

  it("shows nothing when no sign-in of its provider waits, and only its provider's link", () => {
    expect(renderToStaticMarkup(<SignInLinkChip host={GOOGLE_SIGN_IN} />)).toBe('')
    waiting(CHATGPT_LINK, UNTIL)
    expect(renderToStaticMarkup(<SignInLinkChip host={GOOGLE_SIGN_IN} />)).toBe('')
    expect(renderToStaticMarkup(<SignInLinkChip host={CHATGPT_SIGN_IN} />)).toMatch(CHIP)
  })
})

describe('the ChatGPT plan card offers the chip beside its sign-in tap', () => {
  it('signed out: right after "Opening ChatGPT…", while the sign-in waits', () => {
    waiting(CHATGPT_LINK, UNTIL)
    const html = renderToStaticMarkup(<PlanAccessCard {...props({ busy: true })} />)
    const tap = html.indexOf('Opening ChatGPT…</button>')
    expect(tap, 'the tap').toBeGreaterThan(-1)
    const rest = html.slice(tap + 'Opening ChatGPT…</button>'.length)
    expect(rest, 'the chip, next').toMatch(/^(<[^b][^>]*>)*<button[^>]*>copy the sign-in link</)
    expect(html.match(CHIP) ?? []).toHaveLength(1)
  })

  it('signed in without plan use: right after the enable tap, while it waits', () => {
    waiting(CHATGPT_LINK, UNTIL)
    const account = { email: null, planUsage: false, storage: 'OS secret store' }
    const html = renderToStaticMarkup(<PlanAccessCard {...props({ busy: true, account })} />)
    const tap = html.indexOf('Opening ChatGPT…</button>')
    expect(tap, 'the tap').toBeGreaterThan(-1)
    const rest = html.slice(tap + 'Opening ChatGPT…</button>'.length)
    expect(rest, 'the chip, next').toMatch(/^(<[^b][^>]*>)*<button[^>]*>copy the sign-in link</)
  })

  it('a Google sign-in that waits adds nothing to this card', () => {
    waiting(GOOGLE_LINK, UNTIL)
    const html = renderToStaticMarkup(<PlanAccessCard {...props({ busy: true })} />)
    expect(html).not.toContain('copy the sign-in link')
  })
})
