/* ACCESS 2 round 3: the Settings lines next to the Claude plan card say what is true on
   the plan. Web research on the plan is Claude Code's own WebSearch, under the owner's
   sign-in: the switch decides whether the child gets it, MEW's prompt asks for three
   searches a turn (Claude Code has no per-turn cap to set), and a refusal holds until the
   app next opens. "Show the plan first" has no key to bill on the plan. Each line says
   what works, in positive terms. */

import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, type Settings } from '../../../domain/types'
import { claudeProbeFix, claudeSignedIn, CLAUDE_PROBE_FIXES } from '../claudeProbe'
import { reasoningNote, webResearchNote } from '../contract'
import { clearSearchRefusals, recordClaudePlanSearchRefusal } from '../searchRefusals'

const NEGATION = /\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi

const plan = (patch: Partial<Settings> = {}): Settings => ({
  ...DEFAULT_SETTINGS,
  modelLocation: 'remote',
  remoteProvider: 'anthropic',
  modelAccess: 'plan',
  ...patch,
})

afterEach(() => clearSearchRefusals())

describe('the Web research line on the Claude plan', () => {
  it('on: Claude Code searches on the plan, MEW asks for three a turn, sources show', () => {
    expect(webResearchNote(plan())).toBe(
      "When you ask what research says, or about something current, Claude Code can search the web on your Claude plan, and MEW lists its sources under the reply. MEW asks it for up to three searches a turn, each in general terms. The searches count toward your plan's usage."
    )
  })

  it('a saved Anthropic key changes nothing while My plan is chosen', () => {
    for (const webResearch of ['on', 'off'] as const) {
      expect(webResearchNote(plan({ webResearch, anthropicKey: 'sk-ant-saved' }))).toBe(
        webResearchNote(plan({ webResearch }))
      )
      expect(webResearchNote(plan({ webResearch, anthropicKey: 'sk-ant-saved' }))).not.toMatch(
        /billed|Anthropic key/
      )
    }
  })

  it('off: what answers research questions now, and what the switch brings', () => {
    expect(webResearchNote(plan({ webResearch: 'off' }))).toBe(
      "Research questions get answers from what Claude knows and MEW's built-in evidence table. Switch this on and Claude Code runs live, cited web searches on your Claude plan."
    )
    expect(webResearchNote(plan({ webResearch: 'off' }))).not.toBe(webResearchNote(plan()))
  })

  it('after a refusal: search waits for the next launch, and an organization setting is named', () => {
    recordClaudePlanSearchRefusal(false)
    expect(webResearchNote(plan())).toBe(
      "Claude Code turned web search away for this sign-in, so research questions get answers from what Claude knows and MEW's built-in evidence table. MEW asks Claude Code again the next time you open the app."
    )
    expect(webResearchNote(plan({ webResearch: 'off' }))).toContain(
      'the next time you open the app with this switch on.'
    )
    clearSearchRefusals()
    recordClaudePlanSearchRefusal(true)
    expect(webResearchNote(plan())).toContain(
      "Web search for your plan follows your Claude organization's settings."
    )
    /* the keyed route's own record is separate: a key's line stays its own */
    expect(webResearchNote({ ...plan(), modelAccess: 'key', anthropicKey: 'sk-ant-x' })).toContain(
      'billed to your Anthropic key'
    )
  })

  it('on the web build: the evidence table answers, and the desktop app runs Claude Code', () => {
    expect(webResearchNote(plan(), false)).toBe(
      "On the web, research questions get answers from MEW's built-in evidence table. Open MEW on your desktop for live, cited web search through your Claude Code."
    )
  })

  it('every plan line is positive', () => {
    const lines = [
      webResearchNote(plan()),
      webResearchNote(plan({ webResearch: 'off' })),
      webResearchNote(plan(), false),
    ]
    recordClaudePlanSearchRefusal(true)
    lines.push(webResearchNote(plan()), webResearchNote(plan({ webResearch: 'off' })))
    for (const line of lines) expect(line.match(NEGATION)).toBeNull()
  })
})

describe('"Show the plan first" on the Claude plan', () => {
  it('names no key on the plan, and keeps the key line for My key', () => {
    expect(reasoningNote(plan())).toBe(
      'When Claude Code shares its thinking, see that plan, collapsed under each reply.'
    )
    expect(reasoningNote(plan())).not.toMatch(/key|costs/)
    expect(reasoningNote({ ...plan(), modelAccess: 'key' })).toContain(
      'costs a touch more on your key'
    )
    expect(reasoningNote(plan()).match(NEGATION)).toBeNull()
  })

  it('Settings reads both lines from these functions', async () => {
    const { readFileSync } = await import('node:fs')
    const page = readFileSync(
      new URL('../../../ui/pages/SettingsPage.tsx', import.meta.url),
      'utf8'
    )
    expect(page).toContain('<SetRow t="Show the plan first" s={reasoningNote(settings)}>')
    expect(page).toContain('<SetRow t="Web research" s={webResearchNote(settings, isTauri())}>')
  })
})

describe('the card’s Claude Code lines', () => {
  const READY = {
    installed: true,
    version: '2.1.336 (Claude Code)',
    supported: true,
    loggedIn: true,
    authMethod: 'claude.ai',
  }

  it('say where Claude Code comes from, the command for each step, and to come back', () => {
    expect(claudeProbeFix(true, { ...READY, installed: false })).toBe(
      'Install Claude Code from code.claude.com/docs/en/setup, then come back to MEW.'
    )
    /* task 314: a probe that names no install points at the card, which shows the command
       for the install it names (claude-install-314.test.tsx) */
    expect(claudeProbeFix(true, { ...READY, supported: false })).toBe(
      'Update Claude Code to 2.1.221 or newer with the command under Use your Claude plan in Settings, then come back to MEW.'
    )
    expect(claudeProbeFix(true, { ...READY, loggedIn: false })).toBe(
      'Sign in to Claude Code with the command under Use your Claude plan in Settings, then come back to MEW.'
    )
    expect(claudeProbeFix(true, READY)).toBeNull()
    for (const line of Object.values(CLAUDE_PROBE_FIXES)) {
      expect(line).not.toContain('choose My plan again')
      expect(line.match(NEGATION)).toBeNull()
    }
  })

  it('word Claude Code’s sign-in: each kind it reports by name, anything else plainly', () => {
    expect(claudeSignedIn('claude.ai')).toBe('signed in with your Claude plan')
    /* task 208: the kinds Claude Code's auth status reports, by name */
    /* review round 3: a token from claude setup-token and an ANTHROPIC_AUTH_TOKEN both
       report 'oauth_token', so it claims no plan */
    expect(claudeSignedIn('oauth_token')).toBe('signed in with a token')
    expect(claudeSignedIn('api_key')).toBe('signed in with a Claude Console API key')
    expect(claudeSignedIn('api_key_helper')).toBe('signed in with the key from apiKeyHelper')
    expect(claudeSignedIn('third_party')).toBe('signed in through a cloud provider')
    for (const raw of ['subscription', 'a_later_method', 'toString', '', null, undefined])
      expect(claudeSignedIn(raw)).toBe('signed in')
    /* the route's own words come first (task 195) */
    expect(claudeSignedIn('api_key', 'signed in with the key in your environment')).toBe(
      'signed in with the key in your environment'
    )
  })
})
