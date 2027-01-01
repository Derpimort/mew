/* Rows first: the link a browser sign-in opened, held while its loopback
   waits. This stand-in holds nothing yet; the rows beside it say what it
   must hold. */

export interface SignInLink {
  /** the link the browser was sent: one line, fully percent-encoded */
  readonly url: string
  /** its host, so a door shows only its own provider's link */
  readonly host: string
  /** when its loopback stops listening (epoch ms) */
  readonly until: number
}

export const GOOGLE_SIGN_IN = 'accounts.google.com'
export const CHATGPT_SIGN_IN = 'auth.openai.com'

const NONE: readonly SignInLink[] = Object.freeze([])

export function shareableLink(url: string): string {
  return url
}

export function publishSignInLink(_url: string, _until: number): () => void {
  return () => {}
}

export const signInLinks = (): readonly SignInLink[] => NONE

export function subscribeSignInLinks(_fn: () => void): () => void {
  return () => {}
}

export function signInLinkFor(
  _host: string,
  _all: readonly SignInLink[] = NONE
): SignInLink | null {
  return null
}

export async function copySignInLink(_url: string): Promise<boolean> {
  return false
}
