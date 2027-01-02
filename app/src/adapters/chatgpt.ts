import {
  chatGptAccessToken,
  chatGptBegin,
  chatGptExchange,
  chatGptSignOut,
  chatGptStatus,
  oauthLoopback,
  type ChatGptAccount,
  type ChatGptSignOutResult,
} from './desktop'
import { setChatGptPlanIssue } from './model/planState'

export { chatGptStatus }
export type { ChatGptAccount }

function randomValue(bytes = 32): string {
  const value = crypto.getRandomValues(new Uint8Array(bytes))
  return btoa(String.fromCharCode(...value))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

export async function signInWithChatGpt(): Promise<ChatGptAccount> {
  const state = randomValue()
  const nonce = randomValue()
  const verifier = randomValue(64)
  const challenge = await pkceChallenge(verifier)
  let redirectUri = ''
  const callback = await oauthLoopback(
    state,
    async (port) => {
      redirectUri = `http://127.0.0.1:${port}/auth/callback`
      return await chatGptBegin({ redirectUri, stateValue: state, nonce, challenge })
    },
    600_000
  )
  const returned = new URL(callback)
  if (returned.searchParams.get('state') !== state) {
    throw new Error('ChatGPT sign-in could not be verified; choose Continue with ChatGPT again.')
  }
  if (returned.searchParams.has('error')) {
    throw new Error('ChatGPT sign-in was not completed; choose Continue with ChatGPT when ready.')
  }
  const code = returned.searchParams.get('code')
  if (!code) {
    throw new Error('ChatGPT returned no sign-in code; choose Continue with ChatGPT again.')
  }
  return await chatGptExchange({
    code,
    clientId: returned.searchParams.get('client_id'),
    redirectUri,
    verifier,
    nonce,
  })
}

export interface ChatGptModel {
  slug: string
  label: string
}

export async function listChatGptModels(): Promise<ChatGptModel[]> {
  const access = await chatGptAccessToken().catch((error: unknown) => {
    if (error instanceof Error && error.message.includes('saved session expired')) {
      setChatGptPlanIssue('signed-out')
    }
    throw error
  })
  if (!access) return []
  const response = await fetch('https://api.openai.com/v1/models', {
    headers: { Authorization: `Bearer ${access.token}` },
  })
  if (!response.ok) {
    throw new Error('The ChatGPT model list did not answer; try again shortly.')
  }
  const body = (await response.json()) as {
    models?: { slug?: unknown; display_name?: unknown; visibility?: unknown }[]
  }
  return (body.models ?? [])
    .filter(
      (model): model is { slug: string; display_name: string; visibility: 'list' } =>
        typeof model.slug === 'string' &&
        typeof model.display_name === 'string' &&
        model.visibility === 'list'
    )
    .map((model) => ({ slug: model.slug, label: model.display_name }))
}

export async function signOutOfChatGpt(): Promise<ChatGptSignOutResult | null> {
  return await chatGptSignOut()
}
