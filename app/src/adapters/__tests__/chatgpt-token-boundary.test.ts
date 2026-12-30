import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../domain/types'
import { stripSecrets } from '../storage-port'

describe('ChatGPT credential storage boundary', () => {
  it('has no refresh or ID token field in Settings or the webview account contract', () => {
    expect(
      Object.keys(DEFAULT_SETTINGS).filter((key) => /chatgpt.*(token|secret)/i.test(key))
    ).toEqual([])
    const desktop = readFileSync(new URL('../desktop.ts', import.meta.url), 'utf8')
    const account = desktop.match(/export interface ChatGptAccount \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(account).toContain('email:')
    expect(account).toContain('planUsage:')
    expect(account).toContain('storage:')
    expect(account).not.toMatch(/refresh|idToken|accessToken|token:/i)
  })

  it('allows only the ChatGPT sign-in host and exact usage URL', () => {
    const capabilities = JSON.parse(
      readFileSync(
        new URL('../../../../desktop/src-tauri/capabilities/default.json', import.meta.url),
        'utf8'
      )
    ) as {
      description: string
      permissions: { identifier?: string; allow?: { url?: string }[] }[]
    }
    const urls = capabilities.permissions
      .filter((permission) => permission.identifier === 'opener:allow-open-url')
      .flatMap((permission) => permission.allow?.map((entry) => entry.url) ?? [])
      .filter((url): url is string => typeof url === 'string')
    expect(urls).toContain('https://auth.openai.com/*')
    expect(urls).toContain('https://chatgpt.com/settings/usage')
    expect(urls.filter((url) => url.includes('chatgpt.com'))).toEqual([
      'https://chatgpt.com/settings/usage',
    ])
  })

  it('the OAuth and Settings paths never touch browser storage or backups', () => {
    for (const path of ['../chatgpt.ts', '../model/chatgptPlan.ts']) {
      const source = readFileSync(new URL(path, import.meta.url), 'utf8')
      expect(source).not.toMatch(/indexedDB|localStorage|sessionStorage|putSettings|exportJson/)
    }
    const backup = JSON.stringify(stripSecrets(DEFAULT_SETTINGS))
    expect(backup).not.toMatch(/refreshToken|idToken|chatgpt.*token/i)
  })
})
