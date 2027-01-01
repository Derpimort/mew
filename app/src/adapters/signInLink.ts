/* A browser sign-in's link, held while its loopback waits (desktop only), so
   the owner can copy it into whichever browser or profile holds the account:
   "copy the sign-in link", beside the tap that opened the system browser
   (task 296).

   It holds what the browser was sent and nothing more: the state and, for a
   code flow, the code challenge. The verifier, the code and every token stay
   where they are (the verifier in the sign-in's own closure in chatgpt.ts,
   the code and the tokens in the loopback's answer and the shell). The link
   lives here in memory alone: in no store, log or backup. oauthLoopback
   offers it and takes it back when its wait ends, on an answer, an error or
   the time-out, so a link whose loopback has closed is never offered. */

export interface SignInLink {
  /** the link the browser was sent: one line, fully percent-encoded */
  readonly url: string
  /** its host, so a door shows only its own provider's link */
  readonly host: string
  /** when its loopback stops listening (epoch ms) */
  readonly until: number
}

/** The hosts of the two sign-ins MEW starts in the system browser. */
export const GOOGLE_SIGN_IN = 'accounts.google.com'
export const CHATGPT_SIGN_IN = 'auth.openai.com'

const NONE: readonly SignInLink[] = Object.freeze([])
let links: readonly SignInLink[] = NONE
const listeners = new Set<() => void>()

function changed(): void {
  for (const fn of [...listeners]) fn()
}

/** RFC 3986's unreserved characters stay; every other byte is %XX. */
function encode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )
}

/** The link as one line with every query value fully percent-encoded (a
    space is %20, never '+'), the same parameters in the same order: what a
    clipboard, a chat or a note carries across unchanged. A link with no
    query comes back as it was. */
export function shareableLink(url: string): string {
  const q = url.indexOf('?')
  if (q < 0) return url
  const h = url.indexOf('#', q)
  const query = url.slice(q + 1, h < 0 ? undefined : h)
  const pairs = [...new URLSearchParams(query)].map(([k, v]) => `${encode(k)}=${encode(v)}`)
  return `${url.slice(0, q)}?${pairs.join('&')}${h < 0 ? '' : url.slice(h)}`
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return ''
  }
}

/** Offer a sign-in's link until its loopback stops listening. The answer
    takes back this link only: another sign-in's stays. */
export function publishSignInLink(url: string, until: number): () => void {
  const link: SignInLink = Object.freeze({ url, host: hostOf(url), until })
  links = Object.freeze([...links, link])
  changed()
  return () => {
    if (!links.includes(link)) return
    const rest = links.filter((l) => l !== link)
    links = rest.length ? Object.freeze(rest) : NONE
    changed()
  }
}

/* A chat card whose tap started a browser sign-in (the calendar cleanup
   card's "sign in and remove" and "try again"), held while that tap's work
   runs. The card shows the chip only while its own tap is held, so a link
   offered for a Settings tap does not show on a card nobody tapped. */
const NO_DOORS: readonly string[] = Object.freeze([])
let doors: readonly string[] = NO_DOORS

/** Hold a card as the door of the sign-in its tap starts, until the returned
    let-go runs (once; later calls do nothing). */
export function holdSignInDoor(door: string): () => void {
  doors = Object.freeze([...doors, door])
  changed()
  let held = true
  return () => {
    if (!held) return
    held = false
    const i = doors.indexOf(door)
    const rest = [...doors.slice(0, i), ...doors.slice(i + 1)]
    doors = rest.length ? Object.freeze(rest) : NO_DOORS
    changed()
  }
}

/** Every card held as a sign-in's door (a stable snapshot between changes). */
export const signInDoors = (): readonly string[] => doors

/** Every link on offer, oldest first (a stable snapshot between changes). */
export const signInLinks = (): readonly SignInLink[] => links

export function subscribeSignInLinks(fn: () => void): () => void {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}

/** The newest link on offer for a provider's host, or null. */
export function signInLinkFor(host: string, all: readonly SignInLink[] = links): SignInLink | null {
  for (let i = all.length - 1; i >= 0; i--) if (all[i].host === host) return all[i]
  return null
}

/** Put the link on the clipboard. The write starts in the tap's own turn (a
    webview asks for a user gesture). False when the webview refuses it: the
    chip then shows the link in a field, to copy by hand. */
export async function copySignInLink(url: string): Promise<boolean> {
  const clipboard = typeof navigator === 'undefined' ? undefined : navigator.clipboard
  if (!clipboard?.writeText) return false
  try {
    await clipboard.writeText(url)
    return true
  } catch {
    return false
  }
}
