import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openUrlEntries, openerAllows } from '../../../adapters/__tests__/openerScope'

const opened = vi.hoisted(() => ({ setup: vi.fn() }))
vi.mock('../../../adapters/desktop', async (original) => ({
  ...(await original<typeof import('../../../adapters/desktop')>()),
  openClaudeSetup: opened.setup,
}))

const { ClaudePlanAccessCard } = await import('../ClaudePlanAccess')
const { NOT_LOADED } = await import('../../../state/firstUse')
const { recheckOnFocus } = await import('../recheckOnFocus')
const { CLAUDE_PROBE_FIXES, checkClaude } = await import('../../../adapters/model/claudeProbe')
const { Button } = await import('../../primitives')
const { CLAUDE_SETUP_URL } = await import('../../../adapters/desktop')

const READY = {
  installed: true,
  version: '2.1.336 (Claude Code)',
  supported: true,
  loggedIn: true,
  authMethod: 'claude.ai',
}

type CardProps = Parameters<typeof ClaudePlanAccessCard>[0]

const props = (patch: Partial<CardProps> = {}): CardProps => ({
  desktop: true,
  checked: true,
  probe: READY,
  selectedModel: 'sonnet',
  onModel: () => {},
  onCheck: () => {},
  ...patch,
})

const card = (patch: Partial<CardProps> = {}) =>
  renderToStaticMarkup(<ClaudePlanAccessCard {...props(patch)} />)

/** Every element in the card's tree (the card itself uses no hooks, so calling it gives
    the tree a click would act on). */
function elements(node: ReactNode, out: ReactElement[] = []): ReactElement[] {
  if (Array.isArray(node)) node.forEach((child) => elements(child, out))
  else if (isValidElement(node)) {
    out.push(node)
    elements((node.props as { children?: ReactNode }).children, out)
  }
  return out
}
const tree = (patch: Partial<CardProps> = {}) => elements(ClaudePlanAccessCard(props(patch)))

const text = (html: string) => html.replace(/<[^>]+>/g, '').replace(/&#x27;/g, "'")
/* the plan claims the card can make (claudeProbe.ts): the plan sign-in, the plan's billing
   on the gateway and after the tap, and the offer. The card's title, "Use your Claude plan",
   names the route the owner chose and claims nothing */
const PLAN_CLAIM =
  /signed in with your Claude plan|so (?:these turns|they) count toward your plan|Your Claude plan is signed in|Run on your plan here/

/* task 314: the shell names the install it found, with its commands */
const NATIVE_LINUX = {
  system: 'linux' as const,
  install: {
    kind: 'native' as const,
    place: '~/.local/bin/claude',
    run: '~/.local/bin/claude',
    update: '~/.local/bin/claude update',
    signIn: '~/.local/bin/claude auth login',
    powershell: false,
  },
  others: [],
  looked: ['~/.local/bin', '/usr/local/bin', '/usr/bin'],
}

const STATES: [string, Partial<CardProps>][] = [
  ['web', { desktop: false, probe: null }],
  ['not installed', { probe: { ...READY, ...NATIVE_LINUX, install: null, installed: false } }],
  ['update needed', { probe: { ...READY, ...NATIVE_LINUX, version: '2.1.220', supported: false } }],
  ['signed out', { probe: { ...READY, ...NATIVE_LINUX, loggedIn: false } }],
]

beforeEach(() => opened.setup.mockReset())

describe('Claude plan Settings card', () => {
  it('ready: Claude Code’s version once, the plan sign-in in words, and the model choice', () => {
    const html = card()
    expect(html).toContain('Runs your installed Claude Code, signed in by you.')
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in with your Claude plan.')
    expect(html).toContain('aria-label="Claude plan model"')
    expect(html).toContain('class="rs plan-model"')
    expect(html).not.toContain('Check again')
  })

  it('ready with a sign-in it has no words for: plainly signed in', () => {
    expect(text(card({ probe: { ...READY, authMethod: 'a_later_method' } }))).toContain(
      'Claude Code 2.1.336 · signed in.'
    )
  })

  /* task 208: the sign-in Claude Code reports for the plan route, by name. One that bills
     elsewhere says where its turns go and the step in Claude Code itself; MEW reads the
     method alone */
  it.each([
    [
      'api_key',
      'signed in with a Claude Console API key',
      'Turns through Claude Code here are billed to that API key. For your Claude plan, run claude auth logout and then claude auth login in a terminal, sign in with your Claude account, and come back to MEW. If your Claude Code settings set ANTHROPIC_API_KEY in their env, take it out there as well.',
      ['claude auth logout', 'claude auth login', 'ANTHROPIC_API_KEY'],
      true,
    ],
    [
      'api_key_helper',
      'signed in with the key from apiKeyHelper',
      'Claude Code here takes its key from apiKeyHelper in its settings, and turns through it are billed to that key. For your Claude plan, remove apiKeyHelper from your Claude Code settings, or ask whoever manages them, then come back to MEW.',
      ['apiKeyHelper'],
      true,
    ],
    [
      'third_party',
      'signed in through a cloud provider',
      'Claude Code here runs through the cloud provider that a CLAUDE_CODE_USE_… variable sets, and turns through it are billed there. For your Claude plan, take that variable out of your environment and your Claude Code settings, then restart MEW.',
      ['CLAUDE_CODE_USE_…'],
      false,
    ],
  ])(
    '%s: the sign-in by name, where its turns are billed, and the step in Claude Code',
    (authMethod, said, note, codes, check) => {
      const html = card({ probe: { ...READY, authMethod } })
      expect(text(html)).toContain(`Claude Code 2.1.336 · ${said}.`)
      expect(text(html)).toContain(note)
      for (const code of codes) expect(html).toContain(`<code>${code}</code>`)
      /* the model choice stays: the route runs, on that sign-in */
      expect(html).toContain('aria-label="Claude plan model"')
      /* the second look, ruled: each step that ends "come back to MEW" keeps Check again
         beside it; the cloud provider's step ends in restarting MEW */
      const onCheck = vi.fn()
      const buttons = tree({ probe: { ...READY, authMethod }, onCheck }).filter(
        (element) => element.type === Button
      )
      expect(buttons.map((chip) => (chip.props as { children: string }).children)).toEqual(
        check ? ['Check again'] : []
      )
      buttons.forEach((chip) => (chip.props as { onClick: () => void }).onClick())
      expect(onCheck).toHaveBeenCalledTimes(check ? 1 : 0)
    }
  )

  /* review Y1: Claude Code has six provider switches (CLAUDE_CODE_USE_BEDROCK, _VERTEX,
     _FOUNDRY, _ANTHROPIC_AWS, _ANTHROPIC_GOOGLE_CLOUD, _MANTLE), so the line names none of
     them, and its step is the one each takes */
  it('a cloud provider is said by the switch family, so the line holds for each provider', () => {
    const cloud = text(card({ probe: { ...READY, authMethod: 'third_party' } }))
    expect(cloud).not.toMatch(/Bedrock|Vertex|Foundry|Agent Platform|AWS|Google|Mantle|Microsoft/)
    expect(cloud).toContain('take that variable out of your environment')
  })

  /* review round 3, as ruled: Claude Code reports 'oauth_token' for a token from claude
     setup-token and for an ANTHROPIC_AUTH_TOKEN alike (measured on 2.1.336), so the card says
     a token sign-in as what it is, with both readings, and claims no plan for it */
  it('a token sign-in is said as a token, with both readings and no plan claim', () => {
    const html = card({ probe: { ...READY, authMethod: 'oauth_token' } })
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in with a token.')
    expect(text(html)).toContain(
      'A token from claude setup-token counts toward your plan, and an ANTHROPIC_AUTH_TOKEN in its settings is billed where it sends its turns.'
    )
    expect(text(html)).not.toMatch(PLAN_CLAIM)
    expect(html).toContain('<code>claude setup-token</code>')
    expect(html).toContain('<code>ANTHROPIC_AUTH_TOKEN</code>')
  })

  it('the plan sign-in names no other billing', () => {
    expect(text(card())).not.toMatch(/billed/)
  })

  it.each(STATES)('%s: the line only, with no model choice to save', (_, state) => {
    const html = card(state)
    expect(html).not.toContain('<select')
    expect(html).not.toContain('Claude plan model')
    expect(tree(state).some((element) => element.type === 'select')).toBe(false)
  })

  it('the lines read as chat says them, with the setup page as a link and commands as code', () => {
    expect(text(card(STATES[0][1]))).toContain(CLAUDE_PROBE_FIXES.web)
    expect(text(card(STATES[1][1]))).toContain(CLAUDE_PROBE_FIXES.missing)
    /* task 314: what MEW found and where, then the install's own command */
    expect(text(card(STATES[2][1]))).toContain(
      'Claude Code 2.1.220 at ~/.local/bin/claude is older than MEW needs: 2.1.221 or newer.'
    )
    expect(text(card(STATES[3][1]))).toContain(
      'Claude Code 2.1.336 at ~/.local/bin/claude is signed out.'
    )
    expect(card(STATES[1][1])).toContain(
      '<a class="md-link" href="https://code.claude.com/docs/en/setup">code.claude.com/docs/en/setup</a>'
    )
    expect(card(STATES[2][1])).toContain('<code>~/.local/bin/claude update</code>')
    expect(card(STATES[3][1])).toContain('<code>~/.local/bin/claude auth login</code>')
  })

  it('the setup link opens Claude Code’s page through the desktop opener', () => {
    const link = tree(STATES[1][1]).find((element) => element.type === 'a')
    const preventDefault = vi.fn()
    ;(link?.props as { onClick: (event: { preventDefault(): void }) => void }).onClick({
      preventDefault,
    })
    expect(preventDefault).toHaveBeenCalledOnce()
    expect(opened.setup).toHaveBeenCalledOnce()
  })

  it('the desktop opener may open that page, in the default browser only', () => {
    /* the scope is every http(s) address (chat links open in the browser,
       SEC 3); the card itself opens the one constant, CLAUDE_SETUP_URL */
    expect(CLAUDE_SETUP_URL).toBe('https://code.claude.com/docs/en/setup')
    expect(openerAllows(CLAUDE_SETUP_URL)).toBe(true)
    expect(openUrlEntries().every((entry) => entry.app == null)).toBe(true)
  })

  it.each(STATES.slice(1))('%s: one Check again chip runs the check', (_, state) => {
    const onCheck = vi.fn()
    const chips = tree({ ...state, onCheck }).filter((element) => element.type === Button)
    expect(chips).toHaveLength(1)
    expect((chips[0].props as { children: string }).children).toBe('Check again')
    ;(chips[0].props as { onClick: () => void }).onClick()
    expect(onCheck).toHaveBeenCalledOnce()
    expect(card({ ...state, checking: true })).toContain('disabled=""')
  })

  it('a check that did not run shows its own line and the chip, never "install" (PERF 6)', async () => {
    /* the desktop side one reload away: claudeProbe rejects with the reload line */
    const result = await checkClaude(() => Promise.reject(new Error(NOT_LOADED.desktop)))
    expect(result).toEqual({ error: NOT_LOADED.desktop })
    const html = card({ probe: null, error: NOT_LOADED.desktop })
    expect(text(html)).toContain(NOT_LOADED.desktop)
    expect(text(html)).not.toMatch(/Install Claude Code/)
    expect(text(html)).toContain('Check again')
    /* an answer clears it: the card reads the probe again */
    await expect(checkClaude(async () => READY)).resolves.toEqual({ probe: READY })
    expect(text(card({ probe: READY }))).toMatch(/Claude Code 2\.1\.336/)
  })

  it('the web build has nothing to check, so it offers no chip', () => {
    expect(tree(STATES[0][1]).some((element) => element.type === Button)).toBe(false)
  })

  it('checks again each time the window gets focus back, until the card closes', () => {
    const target = new EventTarget()
    const check = vi.fn()
    const stop = recheckOnFocus(target, check)
    target.dispatchEvent(new Event('focus'))
    target.dispatchEvent(new Event('focus'))
    expect(check).toHaveBeenCalledTimes(2)
    stop()
    target.dispatchEvent(new Event('focus'))
    expect(check).toHaveBeenCalledTimes(2)
  })

  it('shows a restored model it does not offer as unchosen, so any pick saves', () => {
    const html = card({ selectedModel: 'claude-3-5-haiku' })
    expect(html).toContain(
      '<option value="claude-3-5-haiku" disabled="" selected="">Choose a model</option>'
    )
    expect(card()).not.toContain('Choose a model')
    const onModel = vi.fn()
    const select = tree({ selectedModel: 'claude-3-5-haiku', onModel }).find(
      (element) => element.type === 'select'
    )
    ;(select?.props as { onChange: (event: { target: { value: string } }) => void }).onChange({
      target: { value: 'opus' },
    })
    expect(onModel).toHaveBeenCalledWith('opus')
  })

  /* task 195, review round 2: nothing is set aside without the
     owner's tap. The card says what Claude Code reports for the environment MEW starts it
     in, and offers the plan here, by one chip, only when a key or token in that environment
     sits above a plan sign-in; one chip takes the tap back */
  const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi
  const KEY_ABOVE_PLAN = {
    ...READY,
    authMethod: 'api_key',
    route: 'asIs' as const,
    environmentKey: true,
    environmentGateway: false,
    asideMethod: 'claude.ai',
  }
  const SET_ASIDE = {
    ...KEY_ABOVE_PLAN,
    authMethod: 'claude.ai',
    route: 'withoutKeys' as const,
  }
  const chips = (patch: Partial<CardProps>) =>
    tree(patch).filter((element) => element.type === Button)
  const chipLabel = (chip: ReactElement) => (chip.props as { children: string }).children
  const tap = (chip: ReactElement) => (chip.props as { onClick: () => void }).onClick()
  const KEY_LINE =
    'Claude Code here runs on the ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in the environment MEW starts from, and turns through it are billed to that key.'

  it('a key in the environment above a plan sign-in: the key, billed to it, and one chip that offers the plan here', () => {
    const onKeysAside = vi.fn()
    const html = card({ probe: KEY_ABOVE_PLAN, onKeysAside })
    expect(text(html)).toContain(
      'Claude Code 2.1.336 · signed in with the key in your environment.'
    )
    expect(text(html)).toContain(
      `${KEY_LINE} Your Claude plan is signed in too: on your plan here, MEW sets those two aside for the Claude Code it starts, and your shell and your Claude Code settings stay as they are. Claude Code then signs in with your plan wherever its own settings send it.`
    )
    expect(html).toContain('<code>ANTHROPIC_API_KEY</code>')
    expect(html).toContain('aria-label="Claude plan model"')
    const offer = chips({ probe: KEY_ABOVE_PLAN, onKeysAside })
    expect(offer.map(chipLabel)).toEqual(['Run on your plan here'])
    tap(offer[0])
    expect(onKeysAside).toHaveBeenCalledWith(true)
  })

  it('after the tap: the plan, the two set aside as the owner chose, and one chip back', () => {
    const onKeysAside = vi.fn()
    const patch = { probe: SET_ASIDE, keysAside: true, onKeysAside }
    const html = card(patch)
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in with your Claude plan.')
    expect(text(html)).toContain(
      'As you chose, MEW sets any ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in its environment aside for the Claude Code it starts, and your shell and your Claude Code settings stay as they are. Claude Code then signs in with your plan wherever its own settings send it.'
    )
    /* MEW sees a gateway in its own environment only: one in Claude Code's own settings
       decides the billing, so the line says where the sign-in goes, as the offer does */
    expect(text(html)).not.toContain('count toward your plan')
    const back = chips(patch)
    expect(back.map(chipLabel)).toEqual(['Use the environment as it is'])
    tap(back[0])
    expect(onKeysAside).toHaveBeenCalledWith(false)
  })

  it('after the tap, a sign-in that ranks above the plan is named, with the chip back', () => {
    const patch = {
      probe: { ...SET_ASIDE, authMethod: 'api_key_helper', asideMethod: 'api_key_helper' },
      keysAside: true,
    }
    expect(text(card(patch))).toContain(
      'As you chose, MEW sets any ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in its environment aside for the Claude Code it starts. Claude Code then signs in with the key helper (apiKeyHelper) in its settings, which ranks above your plan sign-in.'
    )
    expect(chips(patch).map(chipLabel)).toEqual(['Use the environment as it is'])
  })

  it('after the tap, a plan sign-in that ran out keeps the chip back beside Check again', () => {
    const patch = { probe: { ...SET_ASIDE, loggedIn: false }, keysAside: true }
    expect(text(card(patch))).toContain(CLAUDE_PROBE_FIXES['signed-out'])
    expect(chips(patch).map(chipLabel)).toEqual(['Check again', 'Use the environment as it is'])
  })

  /* the look by eye, ruled: the step sends the owner to a terminal, so the card keeps
     Check again beside it, as the signed-out state does, for a window that never takes
     focus again */
  it('a key alone: billed to it, the plan sign-in as the step, and Check again', () => {
    const onCheck = vi.fn()
    const patch = { probe: { ...KEY_ABOVE_PLAN, asideMethod: null }, onCheck }
    const html = card(patch)
    expect(text(html)).toContain(
      `${KEY_LINE} For your Claude plan, run claude auth login in a terminal and come back to MEW: MEW then offers to run Claude Code here on your plan.`
    )
    expect(html).toContain('<code>claude auth login</code>')
    const check = chips(patch)
    expect(check.map(chipLabel)).toEqual(['Check again'])
    tap(check[0])
    expect(onCheck).toHaveBeenCalledTimes(1)
  })

  it('a key helper above the plan (review Y2): named, with no offer', () => {
    const patch = { probe: { ...KEY_ABOVE_PLAN, asideMethod: 'api_key_helper' } }
    expect(text(card(patch))).toContain(
      `${KEY_LINE} With those two set aside, Claude Code here signs in with the key helper (apiKeyHelper) in its settings, which ranks above a plan sign-in.`
    )
    expect(chips(patch)).toEqual([])
  })

  /* the look by eye, ruled: a gateway decides where its turns are billed, and MEW cannot
     see which, so the plan through a gateway is said as the sign-in, billed where the
     gateway sends them */
  const GATEWAY_PLAN_NOTE =
    'Claude Code here sends its turns through the gateway in ANTHROPIC_BASE_URL, signed in with your Claude plan, and they are billed where that gateway sends them.'

  it('a gateway with the plan signed in (review Y1): the plan through the gateway, billed where it sends them, with no offer', () => {
    const patch = {
      probe: {
        ...READY,
        route: 'asIs' as const,
        environmentKey: false,
        environmentGateway: true,
        asideMethod: null,
      },
    }
    const html = card(patch)
    expect(text(html)).toContain(
      'Claude Code 2.1.336 · signed in with your Claude plan, through your gateway.'
    )
    expect(text(html)).toContain(GATEWAY_PLAN_NOTE)
    expect(text(html)).not.toContain('count toward your plan')
    expect(html).toContain('<code>ANTHROPIC_BASE_URL</code>')
    expect(chips(patch)).toEqual([])
  })

  it("after the tap, a gateway in MEW's environment: the gateway's words, billed where it sends them, and the chip back", () => {
    const onKeysAside = vi.fn()
    const patch = {
      probe: { ...SET_ASIDE, environmentGateway: true },
      keysAside: true,
      onKeysAside,
    }
    const html = card(patch)
    expect(text(html)).toContain(
      'Claude Code 2.1.336 · signed in with your Claude plan, through your gateway.'
    )
    expect(text(html)).toContain(GATEWAY_PLAN_NOTE)
    expect(text(html)).not.toContain('count toward your plan')
    const back = chips(patch)
    expect(back.map(chipLabel)).toEqual(['Use the environment as it is'])
    tap(back[0])
    expect(onKeysAside).toHaveBeenCalledWith(false)
  })

  it('a gateway with a key: the gateway, billed where it sends them, with no offer', () => {
    const patch = {
      probe: { ...KEY_ABOVE_PLAN, environmentGateway: true, asideMethod: null },
    }
    const html = card(patch)
    expect(text(html)).toContain('Claude Code 2.1.336 · running through your gateway.')
    expect(text(html)).toContain(
      'Claude Code here sends its turns through the gateway in ANTHROPIC_BASE_URL, with the environment MEW starts from as it is, and they are billed where that gateway sends them.'
    )
    expect(chips(patch)).toEqual([])
  })

  it('a cloud provider beside a gateway address (review Y1): named as itself, with no gateway line', () => {
    const patch = {
      probe: {
        ...KEY_ABOVE_PLAN,
        authMethod: 'third_party',
        environmentGateway: true,
        asideMethod: null,
      },
    }
    const html = card(patch)
    expect(text(html)).not.toMatch(/gateway/)
    /* task 208: the provider's own sign-in and line */
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in through a cloud provider.')
    expect(text(html)).toContain(
      'Claude Code here runs through the cloud provider that a CLAUDE_CODE_USE_… variable sets'
    )
    expect(chips(patch)).toEqual([])
  })

  it.each([
    ['as it is', { ...READY, route: 'asIs' as const, environmentKey: false }],
    ['from a desktop side that sends no route', READY],
  ])('%s: the sign-in Claude Code reports, and no route line', (_, probe) => {
    const html = card({ probe })
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in with your Claude plan.')
    expect(html).not.toContain('class="rs plan-fix"')
    expect(chips({ probe })).toEqual([])
  })

  /* review round 3, as ruled: Claude Code reports 'oauth_token' for a token from claude
     setup-token and for an ANTHROPIC_AUTH_TOKEN alike (measured on 2.1.336), so a token
     claims no plan. Only the claude.ai sign-in is said as the plan. The key line and the
     offer follow what MEW's own environment holds, whatever the method reported */
  const TOKEN_READINGS =
    'A token from claude setup-token counts toward your plan, and an ANTHROPIC_AUTH_TOKEN in its settings is billed where it sends its turns.'

  it('a token in the environment above a plan sign-in: the key line, billed to it, and the plan offer', () => {
    const patch = { probe: { ...KEY_ABOVE_PLAN, authMethod: 'oauth_token' } }
    const html = card(patch)
    expect(text(html)).toContain(
      'Claude Code 2.1.336 · signed in with the key in your environment.'
    )
    expect(text(html)).toContain(`${KEY_LINE} Your Claude plan is signed in too:`)
    expect(chips(patch).map(chipLabel)).toEqual(['Run on your plan here'])
  })

  it("a key above a token sign-in: the offer runs on Claude Code's own sign-in, with no plan claim", () => {
    const onKeysAside = vi.fn()
    const patch = { probe: { ...KEY_ABOVE_PLAN, asideMethod: 'oauth_token' }, onKeysAside }
    const html = card(patch)
    expect(text(html)).toContain(
      `${KEY_LINE} Claude Code also holds a token sign-in of its own: to run on it here, MEW sets those two aside for the Claude Code it starts, and your shell and your Claude Code settings stay as they are. ${TOKEN_READINGS}`
    )
    expect(html).toContain('<code>claude setup-token</code>')
    expect(text(html)).not.toContain('Your Claude plan is signed in')
    const offer = chips(patch)
    expect(offer.map(chipLabel)).toEqual(["Run on Claude Code's own sign-in here"])
    tap(offer[0])
    expect(onKeysAside).toHaveBeenCalledWith(true)
  })

  it('after the tap, a token sign-in: named with both readings, with no plan claim, and the chip back', () => {
    const patch = {
      probe: { ...SET_ASIDE, authMethod: 'oauth_token', asideMethod: 'oauth_token' },
      keysAside: true,
    }
    const html = card(patch)
    expect(text(html)).toContain(
      `As you chose, MEW sets any ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in its environment aside for the Claude Code it starts. Claude Code then reports a token sign-in. ${TOKEN_READINGS}`
    )
    expect(text(html)).not.toContain('so these turns count toward your plan')
    expect(chips(patch).map(chipLabel)).toEqual(['Use the environment as it is'])
  })

  it('a token in the environment with no sign-in behind it: the key line, the plan step, and Check again', () => {
    const patch = { probe: { ...KEY_ABOVE_PLAN, authMethod: 'oauth_token', asideMethod: null } }
    expect(text(card(patch))).toContain(
      `${KEY_LINE} For your Claude plan, run claude auth login in a terminal and come back to MEW: MEW then offers to run Claude Code here on your plan.`
    )
    expect(chips(patch).map(chipLabel)).toEqual(['Check again'])
  })

  it.each([false, true])(
    'a gateway with a token sign-in (a key in the environment: %s): through the gateway, billed where it sends them, with no plan claim',
    (environmentKey) => {
      const patch = {
        probe: {
          ...READY,
          authMethod: 'oauth_token',
          route: 'asIs' as const,
          environmentKey,
          environmentGateway: true,
          asideMethod: null,
        },
      }
      const html = card(patch)
      expect(text(html)).toContain('Claude Code 2.1.336 · running through your gateway.')
      expect(text(html)).not.toMatch(PLAN_CLAIM)
      expect(chips(patch)).toEqual([])
    }
  )

  it('a key in the environment while the status reports the plan sign-in: the plan, as the status reports it', () => {
    const patch = { probe: { ...KEY_ABOVE_PLAN, authMethod: 'claude.ai' } }
    const html = card(patch)
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in with your Claude plan.')
    expect(text(html)).not.toContain(KEY_LINE)
    expect(chips(patch)).toEqual([])
  })

  it('every route line and chip is said in positive words', () => {
    const cases: Partial<CardProps>[] = [
      { probe: KEY_ABOVE_PLAN },
      { probe: SET_ASIDE, keysAside: true },
      { probe: { ...SET_ASIDE, authMethod: 'api_key_helper' }, keysAside: true },
      { probe: { ...SET_ASIDE, loggedIn: false }, keysAside: true },
      { probe: { ...KEY_ABOVE_PLAN, asideMethod: null } },
      { probe: { ...KEY_ABOVE_PLAN, asideMethod: 'api_key_helper' } },
      { probe: { ...READY, environmentGateway: true } },
      { probe: { ...KEY_ABOVE_PLAN, environmentGateway: true, asideMethod: null } },
      { probe: { ...KEY_ABOVE_PLAN, authMethod: 'oauth_token' } },
      { probe: { ...KEY_ABOVE_PLAN, asideMethod: 'oauth_token' } },
      {
        probe: { ...SET_ASIDE, authMethod: 'oauth_token', asideMethod: 'oauth_token' },
        keysAside: true,
      },
      { probe: { ...KEY_ABOVE_PLAN, authMethod: 'oauth_token', asideMethod: null } },
      { probe: { ...SET_ASIDE, environmentGateway: true }, keysAside: true },
    ]
    for (const patch of cases) expect(text(card(patch)).match(NEGATION)).toBeNull()
  })

  it('the sign-in lines are said in positive words', async () => {
    const { CLAUDE_SIGN_INS } = await import('../../../adapters/model/claudeProbe')
    const lines = Object.values(CLAUDE_SIGN_INS).flatMap((line) => [line.said, line.note])
    for (const line of lines) expect((line ?? '').match(NEGATION)).toBeNull()
  })

  /* review Y2, on #366's set-aside status: a key helper behind the key in MEW's environment
     is the route's to say, before the tap and after it. After it, Claude Code reports the
     helper, and the sign-in names it; the line stays the route's */
  it('a key helper behind the key in the environment: the route has the first word, before the tap and after it', () => {
    const before = card({ probe: { ...KEY_ABOVE_PLAN, asideMethod: 'api_key_helper' } })
    expect(text(before)).toContain(
      'Claude Code 2.1.336 · signed in with the key in your environment.'
    )
    expect(text(before)).not.toContain('remove apiKeyHelper')
    const after = card({
      probe: { ...SET_ASIDE, authMethod: 'api_key_helper', asideMethod: 'api_key_helper' },
      keysAside: true,
    })
    expect(text(after)).toContain('Claude Code 2.1.336 · signed in with the key from apiKeyHelper.')
    expect(text(after)).toContain(
      'Claude Code then signs in with the key helper (apiKeyHelper) in its settings, which ranks above your plan sign-in.'
    )
    expect(text(after)).not.toContain('remove apiKeyHelper')
  })

  /* round 2 read these plainly. Round 3, as ruled: the key line follows what MEW's own
     environment holds, whatever the method Claude Code reports, so with the environment as
     it is a key or token in it is the route's to say, and the card names no other kind */
  it.each(['oauth_token', 'api_key_helper', 'a_later_method'])(
    'a key in the environment as it is, with %s reported: the key in your environment, and no other kind named',
    (authMethod) => {
      const html = card({ probe: { ...KEY_ABOVE_PLAN, authMethod } })
      expect(text(html)).toContain(
        'Claude Code 2.1.336 · signed in with the key in your environment.'
      )
      expect(text(html)).toContain(KEY_LINE)
      expect(text(html)).not.toMatch(/setup-token|apiKeyHelper|cloud provider|Console/)
    }
  )

  it('a key in the environment as it is, beside a cloud provider: the provider, which ranks above every key', () => {
    const html = card({ probe: { ...KEY_ABOVE_PLAN, authMethod: 'third_party' } })
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in through a cloud provider.')
  })
})
