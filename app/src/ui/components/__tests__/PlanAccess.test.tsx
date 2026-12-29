import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { PlanAccessCard, type PlanAccessCardProps } from '../PlanAccess'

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

describe('ChatGPT plan Settings card', () => {
  it('is desktop-only without contacting or implying an account on web', () => {
    const html = renderToStaticMarkup(<PlanAccessCard {...props({ desktop: false })} />)
    expect(html).toContain('Open MEW on your desktop')
    expect(html).toContain('keyless assistant stays available')
    expect(html).not.toContain('Continue with ChatGPT')
  })

  it('offers the approved sign-in label when signed out', () => {
    const html = renderToStaticMarkup(<PlanAccessCard {...props({})} />)
    expect(html).toContain('Continue with ChatGPT')
    expect(html).toContain('data-oai-siwc-button')
  })

  it('shows the account, account-fed model picker, usage link and sign out', () => {
    const html = renderToStaticMarkup(
      <PlanAccessCard
        {...props({
          account: { email: 'owner@example.test', planUsage: true, storage: 'OS secret store' },
          models: [{ slug: 'gpt-a', label: 'Model A' }],
        })}
      />
    )
    expect(html).toContain('owner@example.test')
    expect(html).toContain('Model A')
    expect(html).toContain('class="rs plan-model"')
    expect(html).toContain('Manage usage')
    expect(html).toContain('Sign out')
    expect(html).toContain('OS secret store')
  })

  it('returns an expired session to the one sign-in action without a stale account', () => {
    const html = renderToStaticMarkup(
      <PlanAccessCard
        {...props({
          account: { email: 'owner@example.test', planUsage: true, storage: 'OS secret store' },
          issue: 'signed-out',
        })}
      />
    )
    expect(html).toContain('saved ChatGPT session expired')
    expect(html).toContain('Continue with ChatGPT')
    expect(html).not.toContain('Signed in as')
  })

  it('names the one fix for an ineligible plan', () => {
    const html = renderToStaticMarkup(<PlanAccessCard {...props({ issue: 'not-eligible' })} />)
    expect(html).toContain('workspace admin')
    expect(html).toContain('Choose My key')
  })

  it('names Manage usage for a shared usage limit', () => {
    const html = renderToStaticMarkup(<PlanAccessCard {...props({ issue: 'usage-limit' })} />)
    expect(html).toContain('has reached its shared usage limit')
    expect(html).toContain('Manage usage')
    expect(html).not.toContain('paused')
  })

  it('labels the Linux file fallback in owner words', () => {
    const html = renderToStaticMarkup(
      <PlanAccessCard
        {...props({
          account: {
            email: null,
            planUsage: true,
            storage: 'owner-only file (0600), because no OS secret service answered',
          },
        })}
      />
    )
    expect(html).toContain('a file only you can read (0600)')
    expect(html).toContain('Linux secure storage is unavailable')
    expect(html).not.toContain('no OS secret service answered')
  })
})
