import type { AgentProbe } from '../desktop'

export function claudeNote(message: string): Error {
  return Object.assign(new Error(message), { mewNote: message })
}

export function claudeProbeFix(desktop: boolean, probe?: AgentProbe): string | null {
  if (!desktop) return 'Open MEW on your desktop to use your installed Claude Code.'
  if (!probe?.installed) return 'Install Claude Code, then choose My plan again.'
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(probe.version ?? '')
  const supported =
    !!match &&
    (Number(match[1]) > 2 ||
      (Number(match[1]) === 2 &&
        (Number(match[2]) > 1 || (Number(match[2]) === 1 && Number(match[3]) >= 221))))
  if (!supported) return 'Update Claude Code to 2.1.221 or newer, then choose My plan again.'
  if (!probe.loggedIn) return 'Open Claude Code and sign in, then choose My plan again.'
  return null
}

export const CLAUDE_MCP_FIX =
  'Claude Code could not connect to MEW’s tool server. Turn Local tool server off and on in Settings, then try again.'
