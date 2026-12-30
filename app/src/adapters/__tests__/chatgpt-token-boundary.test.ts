import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from '../../domain/types'
import { stripSecrets } from '../storage-port'
import { openUrlEntries, openerAllows } from './openerScope'

/* the desktop adapter: desktop.ts and the shell's calls it loads inside the
   shell (desktopShell.ts, PERF 6) */
const desktopSource = () =>
  ['../desktop.ts', '../desktopShell.ts']
    .map((file) => readFileSync(new URL(file, import.meta.url), 'utf8'))
    .join('\n')

describe('ChatGPT credential storage boundary', () => {
  it('has no refresh or ID token field in Settings or the webview account contract', () => {
    expect(
      Object.keys(DEFAULT_SETTINGS).filter((key) => /chatgpt.*(token|secret)/i.test(key))
    ).toEqual([])
    const desktop = desktopSource()
    const account = desktop.match(/export interface ChatGptAccount \{([\s\S]*?)\}/)?.[1] ?? ''
    expect(account).toContain('email:')
    expect(account).toContain('planUsage:')
    expect(account).toContain('storage:')
    expect(account).not.toMatch(/refresh|idToken|accessToken|token:/i)
  })

  it('the desktop opener reaches the ChatGPT sign-in host and usage page in the default browser only', () => {
    /* the scope is every http(s) address (chat links open in the browser,
       SEC 3); what the ChatGPT flow itself opens stays fixed in the desktop adapter */
    expect(openerAllows('https://auth.openai.com/oauth/authorize?client_id=x')).toBe(true)
    expect(openerAllows('https://chatgpt.com/settings/usage')).toBe(true)
    expect(openUrlEntries().every((entry) => entry.app == null)).toBe(true)
    const desktop = desktopSource()
    expect(desktop.match(/https:\/\/chatgpt\.com[^'"`\s]*/g)).toEqual([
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
