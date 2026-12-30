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
  path: '/test/claude',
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

const STATES: [string, Partial<CardProps>][] = [
  ['web', { desktop: false, probe: null }],
  ['not installed', { probe: { ...READY, installed: false, path: null } }],
  ['update needed', { probe: { ...READY, version: '2.1.220', supported: false } }],
  ['signed out', { probe: { ...READY, loggedIn: false } }],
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
    ],
    [
      'api_key_helper',
      'signed in with the key from apiKeyHelper',
      'Claude Code here takes its key from apiKeyHelper in its settings, and turns through it are billed to that key. For your Claude plan, remove apiKeyHelper from your Claude Code settings, then come back to MEW.',
      ['apiKeyHelper'],
    ],
    [
      'third_party',
      'signed in through a cloud provider',
      "Claude Code here runs through Amazon Bedrock, Google Cloud's Agent Platform or Microsoft Foundry, and turns through it are billed there. For your Claude plan, take CLAUDE_CODE_USE_BEDROCK, CLAUDE_CODE_USE_VERTEX or CLAUDE_CODE_USE_FOUNDRY out of your environment and your Claude Code settings, then restart MEW.",
      ['CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY'],
    ],
  ])(
    '%s: the sign-in by name, where its turns are billed, and the step in Claude Code',
    (authMethod, said, note, codes) => {
      const html = card({ probe: { ...READY, authMethod } })
      expect(text(html)).toContain(`Claude Code 2.1.336 · ${said}.`)
      expect(text(html)).toContain(note)
      for (const code of codes) expect(html).toContain(`<code>${code}</code>`)
      /* the model choice stays: the route runs, on that sign-in */
      expect(html).toContain('aria-label="Claude plan model"')
    }
  )

  it('a token from claude setup-token is the plan, and the plan sign-in names no other billing', () => {
    const token = text(card({ probe: { ...READY, authMethod: 'oauth_token' } }))
    expect(token).toContain(
      'Claude Code 2.1.336 · signed in with your Claude plan, through a token from claude setup-token.'
    )
    expect(token).not.toMatch(/billed/)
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
    expect(text(card(STATES[2][1]))).toContain(CLAUDE_PROBE_FIXES.update)
    expect(text(card(STATES[3][1]))).toContain(CLAUDE_PROBE_FIXES['signed-out'])
    expect(card(STATES[1][1])).toContain(
      '<a class="md-link" href="https://code.claude.com/docs/en/setup">code.claude.com/docs/en/setup</a>'
    )
    expect(card(STATES[2][1])).toContain('<code>claude update</code>')
    expect(card(STATES[3][1])).toContain('<code>claude auth login</code>')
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

  /* task 195: the route MEW starts Claude Code on, as the probe reports it (mew-agent
     PlanRoute), said in the card: which credential the turns run on, where they are billed,
     and the step that puts them on the plan */
  const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi

  it('a plan sign-in with a key beside it: the plan, and that MEW sets the key aside', () => {
    const html = card({ probe: { ...READY, route: 'withoutKeys' } })
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in with your Claude plan.')
    expect(text(html)).toContain(
      'MEW sets the ANTHROPIC_API_KEY and ANTHROPIC_AUTH_TOKEN in its environment aside for Claude Code here, so these turns count toward your plan.'
    )
    expect(html).toContain('<code>ANTHROPIC_API_KEY</code>')
    expect(html).toContain('<code>ANTHROPIC_AUTH_TOKEN</code>')
  })

  it('a key alone: the key it runs on, billed to it, and the plan sign-in as the step', () => {
    const html = card({ probe: { ...READY, authMethod: 'api_key', route: 'environmentKey' } })
    expect(text(html)).toContain(
      'Claude Code 2.1.336 · signed in with the key in your environment.'
    )
    expect(text(html)).toContain(
      'Claude Code here runs on the ANTHROPIC_API_KEY or ANTHROPIC_AUTH_TOKEN in the environment MEW starts from, and turns through it are billed to that key. For your Claude plan, run claude auth login in a terminal, sign in with your Claude account, and come back to MEW: MEW then sets that key aside for Claude Code here.'
    )
    expect(html).toContain('<code>claude auth login</code>')
    expect(html).toContain('aria-label="Claude plan model"')
  })

  it('a gateway: the gateway it runs through, billed there, and the step for the plan', () => {
    const html = card({ probe: { ...READY, authMethod: 'api_key', route: 'gateway' } })
    expect(text(html)).toContain('Claude Code 2.1.336 · running through your gateway.')
    expect(text(html)).toContain(
      'Claude Code here sends its turns through the gateway in ANTHROPIC_BASE_URL, with the environment MEW starts from as it is, and they are billed where that gateway sends them. For your Claude plan, unset ANTHROPIC_BASE_URL in the environment MEW starts from, then restart MEW.'
    )
    expect(html).toContain('<code>ANTHROPIC_BASE_URL</code>')
    expect(html).toContain('aria-label="Claude plan model"')
  })

  it.each([
    ['as it is', { ...READY, route: 'asIs' as const }],
    ['from a desktop side that sends no route', READY],
  ])('%s: the sign-in Claude Code reports, and no route line', (_, probe) => {
    const html = card({ probe })
    expect(text(html)).toContain('Claude Code 2.1.336 · signed in with your Claude plan.')
    expect(html).not.toContain('class="rs plan-fix"')
  })

  it('the route lines are said in positive words', async () => {
    const { CLAUDE_ROUTES } = await import('../../../adapters/model/claudeProbe')
    const lines = Object.values(CLAUDE_ROUTES).flatMap((line) => [line.said, line.note])
    expect(lines.filter(Boolean)).toHaveLength(5)
    for (const line of lines) expect((line ?? '').match(NEGATION)).toBeNull()
  })

  it('the sign-in lines are said in positive words, and the route has the first word', async () => {
    const { CLAUDE_SIGN_INS } = await import('../../../adapters/model/claudeProbe')
    const lines = Object.values(CLAUDE_SIGN_INS).flatMap((line) => [line.said, line.note])
    for (const line of lines) expect((line ?? '').match(NEGATION)).toBeNull()
    /* a key in MEW's environment is the route's to say, whatever the method */
    const html = card({
      probe: { ...READY, authMethod: 'api_key_helper', route: 'environmentKey' },
    })
    expect(text(html)).toContain('signed in with the key in your environment.')
    expect(html).not.toContain('apiKeyHelper')
  })
})
