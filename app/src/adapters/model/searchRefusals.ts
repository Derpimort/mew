/* PLANNER 4: the keys whose provider turned web search away this app session.

   The adapter records a refusal (webResearch.ts, in the lazy AI chunk); the
   Settings line reads it (contract.ts, in the first-paint bundle), so the
   record lives here, with no SDK import. A refusal holds until the app next
   opens; a new key asks the provider again. Settings re-renders through
   `subscribeSearchRefusals` + `searchRefusalsVersion`
   (useSyncExternalStore). */

export interface SearchRefusal {
  /** the reply has said so once */
  told: boolean
  /** the provider said web search is switched off for the key ("not
      enabled"), the one case an admin's setting answers */
  switchedOff: boolean
}

type Provider = 'anthropic' | 'openai' | 'ollama'

const refused = new Map<string, SearchRefusal>()
const listeners = new Set<() => void>()
let version = 0

/** One key's identity for the session: the provider and the key's last 8. */
export const searchKeyOf = (provider: Provider, apiKey = ''): string =>
  provider === 'ollama' ? provider : `${provider}:${apiKey.trim().slice(-8)}`

export function searchRefusalFor(provider: Provider, apiKey = ''): SearchRefusal | undefined {
  return refused.get(searchKeyOf(provider, apiKey))
}

/** Record the first refusal for a key; a later one keeps the first record. */
export function recordSearchRefusal(
  provider: Provider,
  apiKey: string,
  switchedOff: boolean
): void {
  const key = searchKeyOf(provider, apiKey)
  if (refused.has(key)) return
  refused.set(key, { told: false, switchedOff })
  version++
  listeners.forEach((l) => l())
}

export function subscribeSearchRefusals(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export const searchRefusalsVersion = (): number => version

/* The Claude plan route: the installed Claude Code runs the search, under the
   owner's own sign-in, so the record has one entry for it, beside the keys'.
   searchKeyOf gives 'ollama' or 'provider:…', so no key's entry is this one. */
const CLAUDE_PLAN = 'claude-plan'

export const claudePlanSearchRefusal = (): SearchRefusal | undefined => refused.get(CLAUDE_PLAN)

/** Record that Claude Code turned web search away this session (its own
    WebSearch answered with an error that says search is off or unavailable). */
export function recordClaudePlanSearchRefusal(switchedOff: boolean): void {
  if (refused.has(CLAUDE_PLAN)) return
  refused.set(CLAUDE_PLAN, { told: false, switchedOff })
  version++
  listeners.forEach((l) => l())
}

/** Test seam: forget this session's refusals. */
export function clearSearchRefusals(): void {
  refused.clear()
  version++
  listeners.forEach((l) => l())
}
