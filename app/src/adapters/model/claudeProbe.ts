import type { AgentProbe } from '../desktop'

export function claudeNote(message: string): Error {
  return Object.assign(new Error(message), { mewNote: message })
}

export function claudeProbeFix(desktop: boolean, probe?: AgentProbe): string | null {
  if (!desktop) return 'Open MEW on your desktop to use your installed Claude Code.'
  if (!probe?.installed) return 'Install Claude Code, then choose My plan again.'
  if (!probe.supported) return 'Update Claude Code to 2.1.221 or newer, then choose My plan again.'
  if (!probe.loggedIn) return 'Open Claude Code and sign in, then choose My plan again.'
  return null
}

/* Fix lines Rust's claude_start answers with, passed to the user as written. Tauri rejects
   a command's Err(String) with the bare string, not an Error. */
export const CLAUDE_START_FIXES = [
  'Install Claude Code, then choose My plan again.',
  'Update Claude Code to 2.1.221 or newer, then choose My plan again.',
  'Open Claude Code and sign in, then choose My plan again.',
  'Turn on Local tool server in Settings, then try again.',
  'Choose a model under Use your Claude plan in Settings, then send your message again.',
]

export const CLAUDE_START_FIX =
  'Claude Code could not start. Restart MEW, then choose My plan again.'

export function claudeStartNote(error: unknown): Error {
  const message = typeof error === 'string' ? error : error instanceof Error ? error.message : ''
  return claudeNote(CLAUDE_START_FIXES.includes(message) ? message : CLAUDE_START_FIX)
}

export const CLAUDE_MCP_FIX =
  'Claude Code could not connect to MEW’s tool server. Turn Local tool server off and on in Settings, then try again.'
