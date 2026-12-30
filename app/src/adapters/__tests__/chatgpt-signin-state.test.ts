/* SEC 4: the ChatGPT sign-in hands the loopback the same state it sends to
   OpenAI, so only the hit that brings that state back can finish the sign-in.
   The loopback's own rule (a wrong or missing state leaves it waiting) is in
   desktop.test.ts; this file pins the ChatGPT side of the handshake. */

import { beforeEach, describe, expect, it, vi } from 'vitest'

const fake = vi.hoisted(() => ({
  awaited: [] as string[],
  begun: [] as string[],
  exchanged: [] as string[],
}))

vi.mock('../desktop', () => ({
  chatGptAccessToken: vi.fn(),
  chatGptSignOut: vi.fn(),
  chatGptStatus: vi.fn(),
  chatGptBegin: vi.fn(async ({ stateValue }: { stateValue: string }) => {
    fake.begun.push(stateValue)
    return 'https://auth.openai.com/oauth/authorize?x=1'
  }),
  chatGptExchange: vi.fn(async ({ code }: { code: string }) => {
    fake.exchanged.push(code)
    return { email: 'owner@example.com' }
  }),
  oauthLoopback: vi.fn(async (state: string, buildAuthUrl: (port: number) => Promise<string>) => {
    fake.awaited.push(state)
    await buildAuthUrl(1455)
    return `http://127.0.0.1:1455/auth/callback?code=good&state=${encodeURIComponent(state)}`
  }),
}))

import { signInWithChatGpt } from '../chatgpt'

beforeEach(() => {
  fake.awaited = []
  fake.begun = []
  fake.exchanged = []
})

describe('ChatGPT sign-in state', () => {
  it('waits on the loopback for the state it sends to OpenAI, fresh per sign-in', async () => {
    await signInWithChatGpt()
    await signInWithChatGpt()
    expect(fake.awaited).toHaveLength(2)
    expect(fake.awaited).toEqual(fake.begun)
    expect(fake.awaited[0].length).toBeGreaterThanOrEqual(32)
    expect(fake.awaited[1]).not.toBe(fake.awaited[0])
    expect(fake.exchanged).toEqual(['good', 'good'])
  })
})
