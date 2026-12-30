import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ClaudePlanAccessCard } from '../ClaudePlanAccess'

const READY = {
  installed: true,
  path: '/test/claude',
  version: '2.1.336',
  loggedIn: true,
  authMethod: 'subscription',
}

function card(patch: Partial<Parameters<typeof ClaudePlanAccessCard>[0]> = {}) {
  return renderToStaticMarkup(
    <ClaudePlanAccessCard
      desktop
      checked
      probe={READY}
      selectedModel="sonnet"
      onModel={() => {}}
      {...patch}
    />
  )
}

describe('Claude plan Settings card', () => {
  it('uses the approved installed-and-signed-in copy and offers the plan model', () => {
    const html = card()
    expect(html).toContain('Runs your installed Claude Code, signed in by you.')
    expect(html).toContain('2.1.336')
    expect(html).toContain('aria-label="Claude plan model"')
    expect(html).toContain('class="rs plan-model"')
  })

  it('keeps the web state desktop-only', () => {
    expect(card({ desktop: false, probe: null })).toContain('Open MEW on your desktop')
  })

  it('names the update step for an old install', () => {
    expect(card({ probe: { ...READY, version: '2.1.220' } })).toContain('2.1.221 or newer')
  })

  it('names the sign-in step for a signed-out install', () => {
    expect(card({ probe: { ...READY, loggedIn: false } })).toContain('Open Claude Code and sign in')
  })
})
