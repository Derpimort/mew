/* The default model id per provider (PERF 14, task 203): the one place each
   id is written. The adapter entry (./index, in main) reads it here when a
   model field is empty; the provider contract (./contract) reads the same
   values into PROVIDER_CONTRACT.*.defaultModel. It binds no module at run
   time, so main carries these strings and nothing more. */
import type { ProviderKey } from './contract'

export const DEFAULT_MODEL: Readonly<Record<ProviderKey, string>> = {
  anthropic: 'claude-sonnet-5',
  openai: 'gpt-5.4-mini',
  ollama: 'llama3.2',
}
