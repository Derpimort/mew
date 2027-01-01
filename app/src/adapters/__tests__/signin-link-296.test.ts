/* A browser sign-in's second way (task 296). Beside the tap that opens the
   system browser, "copy the sign-in link" puts the exact link on the
   clipboard, for whichever browser or profile holds the account. These rows
   run both sign-ins MEW starts through the system browser (Google Calendar
   and the ChatGPT plan) against a stand-in shell. No account, key or token is
   read, typed or stored: every answer below is made up here.
   - The link offered is the link opened: one line, fully percent-encoded,
     with the same parameters.
   - An answer from a second browser, made from the copied link alone,
     completes the sign-in through the same loopback.
   - The verifier, the code and every token stay off the link.
   - An expired or replayed link is refused as today, and leaves the chip. */

import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { OAUTH_PORTS, desktopShellReady } from '../desktop'
import { googleAccount } from '../calendar/google'
import { signInWithChatGpt } from '../chatgpt'
import {
  CHATGPT_SIGN_IN,
  GOOGLE_SIGN_IN,
  copySignInLink,
  publishSignInLink,
  shareableLink,
  signInLinkFor,
  signInLinks,
  subscribeSignInLinks,
} from '../signInLink'

type Emit = (e: { payload: unknown }) => void

interface BeginInput {
  redirectUri: string
  stateValue: string
  nonce: string
  challenge: string
}

interface ExchangeInput {
  code: string
  clientId: string | null
  redirectUri: string
  verifier: string
  nonce: string
}

/** The ChatGPT link as the shell's Rust builds it (mew-chatgpt `begin`):
    `query_pairs_mut`, form encoding, so a space is '+'. */
function rustBegin(i: BeginInput): string {
  const q = new URLSearchParams()
  q.append('client_id', 'dynamic_agent_client')
  q.append('response_type', 'code')
  q.append('redirect_uri', i.redirectUri)
  q.append('scope', 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct')
  q.append('resource', 'https://api.openai.com/v1')
  q.append('state', i.stateValue)
  q.append('nonce', i.nonce)
  q.append('code_challenge_method', 'S256')
  q.append('code_challenge', i.challenge)
  q.append('ext_agent_host_id', 'host-stand-in')
  q.append('agent_name_hint', 'MEW')
  return `https://auth.openai.com/api/accounts/authorize?${q.toString()}`
}

const ACCOUNT = { email: null, planUsage: true, storage: 'OS secret store' }

/** The shell at the window.__TAURI__ seam, as desktop.test.ts fakes it, with
    the two ChatGPT commands: chatgpt_begin answers the Rust link, and
    chatgpt_exchange records what reached it. */
function fakeShell() {
  const openedUrls: string[] = []
  const invokes: { cmd: string; args?: Record<string, unknown> }[] = []
  const listeners = new Map<string, Emit>()
  const t = {
    opener: {
      openUrl: async (url: string) => {
        openedUrls.push(url)
      },
    },
    core: {
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        invokes.push({ cmd, args })
        if (cmd === 'plugin:oauth|start') return OAUTH_PORTS[0]
        if (cmd === 'chatgpt_begin') return rustBegin(args as unknown as BeginInput)
        if (cmd === 'chatgpt_exchange') return ACCOUNT
        return undefined
      },
    },
    event: {
      listen: async (name: string, cb: Emit) => {
        listeners.set(name, cb)
        return () => listeners.delete(name)
      },
    },
  }
  const shell = {
    openedUrls,
    invokes,
    listeners,
    cmds: () => invokes.map((i) => i.cmd),
    /** a hit on the loopback, as the plugin reports it */
    answer: (url: string) => listeners.get('oauth://url')!({ payload: url }),
  }
  vi.stubGlobal('window', { __TAURI_INTERNALS__: {}, __TAURI__: t })
  return shell
}

/** The clipboard the chip writes to. */
function fakeClipboard() {
  const lines: string[] = []
  vi.stubGlobal('navigator', {
    clipboard: {
      writeText: async (text: string) => {
        lines.push(text)
      },
    },
  })
  return lines
}

/** One line (no space, tab or line break, nothing outside printable ASCII),
    and every query value fully percent-encoded: only unreserved characters
    and %XX, so a space is %20 and never '+'. */
function expectOneEncodedLine(url: string) {
  expect(url).toMatch(/^[\x21-\x7e]+$/)
  const query = url.slice(url.indexOf('?') + 1)
  expect(query).not.toContain('+')
  for (const pair of query.split('&')) expect(pair).toMatch(/^[\w.~%-]+=[\w.~%-]*$/)
}

const params = (url: string) => [...new URL(url).searchParams]

async function s256(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')
}

/** The Google account's calls, reading the bearer each one carries. */
function bearers() {
  const seen: string[] = []
  vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
    seen.push(new Headers(init?.headers).get('Authorization') ?? '')
    return new Response(JSON.stringify({ items: [] }), { status: 200 })
  })
  return seen
}

const settle = () => new Promise<void>((r) => setTimeout(r, 0))
/** microtasks only, for the rows on a fake clock */
const flush = async () => {
  for (let i = 0; i < 50; i++) await Promise.resolve()
}

/* googleAccount memoizes one account per client id: each sign-in gets its own */
let seq = 0
const freshId = () => `client-296-${++seq}`

const GOOGLE_SCOPE =
  'https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/calendar.events'

/* the shell's calls are in, as hydrate has them at a desktop boot */
beforeAll(async () => {
  fakeShell()
  expect(await desktopShellReady()).toBe(true)
  vi.unstubAllGlobals()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the sign-in link to copy', () => {
  it('is carried as one line, every value percent-encoded, with the parameters unchanged', () => {
    const formEncoded =
      'https://auth.example/authorize?scope=openid+profile&redirect_uri=http%3A%2F%2F127.0.0.1%3A17893%2Fauth%2Fcallback&state=a%2Bb&x=it%27s+(1)*!'
    const out = shareableLink(formEncoded)
    expect(out).toBe(
      'https://auth.example/authorize?scope=openid%20profile&redirect_uri=http%3A%2F%2F127.0.0.1%3A17893%2Fauth%2Fcallback&state=a%2Bb&x=it%27s%20%281%29%2A%21'
    )
    expect(params(out)).toEqual(params(formEncoded))
    expectOneEncodedLine(out)
    /* a link with no query comes back as it was */
    expect(shareableLink('https://accounts.google.com/x')).toBe('https://accounts.google.com/x')
  })

  it('puts the link itself on the clipboard, and answers false when the clipboard refuses', async () => {
    const lines = fakeClipboard()
    await expect(copySignInLink('https://auth.example/a?b=1')).resolves.toBe(true)
    expect(lines).toEqual(['https://auth.example/a?b=1'])
    vi.stubGlobal('navigator', {
      clipboard: {
        writeText: async () => {
          throw new Error('NotAllowedError')
        },
      },
    })
    await expect(copySignInLink('https://auth.example/a?b=1')).resolves.toBe(false)
    vi.stubGlobal('navigator', {})
    await expect(copySignInLink('https://auth.example/a?b=1')).resolves.toBe(false)
  })

  it("each door sees its own provider's newest link, and each wait takes back only its own", () => {
    const heard: number[] = []
    const off = subscribeSignInLinks(() => heard.push(signInLinks().length))
    const g1 = publishSignInLink('https://accounts.google.com/o?state=g1', 1)
    const c = publishSignInLink('https://auth.openai.com/a?state=c', 2)
    const g2 = publishSignInLink('https://accounts.google.com/o?state=g2', 3)
    expect(signInLinkFor(GOOGLE_SIGN_IN)?.url).toBe('https://accounts.google.com/o?state=g2')
    expect(signInLinkFor(CHATGPT_SIGN_IN)?.url).toBe('https://auth.openai.com/a?state=c')
    g2()
    expect(signInLinkFor(GOOGLE_SIGN_IN)?.url).toBe('https://accounts.google.com/o?state=g1')
    g2() // a second take-back changes nothing
    g1()
    c()
    expect(signInLinks()).toEqual([])
    expect(heard).toEqual([1, 2, 3, 2, 1, 0])
    off()
  })
})

describe('Google Calendar: a sign-in link any browser on this computer can finish', () => {
  it('the copied link is the link opened: one line, fully percent-encoded, the same parameters', async () => {
    const shell = fakeShell()
    const clip = fakeClipboard()
    const id = freshId()
    const signIn = googleAccount(id).authorize(true)
    await settle()
    expect(shell.openedUrls).toHaveLength(1)
    const link = signInLinkFor(GOOGLE_SIGN_IN)
    expect(link, 'a waiting Google sign-in offers its link').not.toBeNull()
    expect(await copySignInLink(link!.url)).toBe(true)
    expect(clip).toEqual([shell.openedUrls[0]])
    expectOneEncodedLine(clip[0])
    expect(params(clip[0])).toEqual(params(shell.openedUrls[0]))
    expect(params(clip[0])).toEqual([
      ['client_id', id],
      ['redirect_uri', `http://localhost:${OAUTH_PORTS[0]}`],
      ['response_type', 'token'],
      ['scope', GOOGLE_SCOPE],
      ['include_granted_scopes', 'true'],
      ['prompt', 'consent'],
      ['state', expect.stringMatching(/^[0-9a-f-]{36}$/)],
    ])
    expect(clip[0]).toContain(
      'scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fcalendar.readonly%20https%3A%2F%2F'
    )
    /* the default browser's answer still settles it, and the chip lets go */
    shell.answer(
      `http://localhost:${OAUTH_PORTS[0]}/?access_token=tok-a&expires_in=3599&state=${new URL(clip[0]).searchParams.get('state')}`
    )
    await signIn
    expect(signInLinks()).toEqual([])
  })

  it('an answer from a second browser, made from the copied link alone, completes the sign-in', async () => {
    const shell = fakeShell()
    const clip = fakeClipboard()
    const account = googleAccount(freshId())
    const signIn = account.authorize(true)
    await settle()
    const link = signInLinkFor(GOOGLE_SIGN_IN)
    expect(link, 'a waiting Google sign-in offers its link').not.toBeNull()
    expect(await copySignInLink(link!.url)).toBe(true)
    /* the second browser has the pasted line and nothing else MEW holds.
       Google sends it to the link's own redirect with the link's own state,
       and the landing page re-posts the fragment as a query. */
    const pasted = new URL(clip[0])
    shell.answer(
      `${pasted.searchParams.get('redirect_uri')}/?access_token=tok-second&token_type=Bearer&expires_in=3599&state=${pasted.searchParams.get('state')}`
    )
    await signIn
    const seen = bearers()
    await account.listCalendars()
    expect(seen).toEqual(['Bearer tok-second'])
    /* through the same loopback, which then closes, and the chip lets go */
    expect(shell.cmds()).toEqual(['plugin:oauth|start', 'focus_main_window', 'plugin:oauth|cancel'])
    expect(signInLinks()).toEqual([])
  })

  it('a Google sign-in waits ten minutes, as a ChatGPT one does; then an expired link is refused as today: the wait ends on time, the chip lets go, a late answer settles nothing', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2027, 0, 1, 12, 45, 10))
    const shell = fakeShell()
    const account = googleAccount(freshId())
    const signIn = account.authorize(true)
    const refused = expect(signIn).rejects.toThrow(/timed out after 600s/)
    await flush()
    const link = signInLinkFor(GOOGLE_SIGN_IN)
    expect(link, 'offered while the loopback waits').not.toBeNull()
    /* the chip's line reads this: when the loopback stops listening, ten
       minutes on (review m2: time to switch browsers and pass a second factor) */
    expect(link!.until).toBe(new Date(2027, 0, 1, 12, 55, 10).getTime())
    const emit = shell.listeners.get('oauth://url')!
    await vi.advanceTimersByTimeAsync(599_000)
    expect(signInLinkFor(GOOGLE_SIGN_IN), 'still on offer a second before').not.toBeNull()
    expect(shell.listeners.has('oauth://url'), 'still listening a second before').toBe(true)
    await vi.advanceTimersByTimeAsync(1_000)
    await refused
    expect(signInLinks()).toEqual([])
    expect(shell.listeners.has('oauth://url')).toBe(false)
    expect(shell.cmds()).toEqual(['plugin:oauth|start', 'plugin:oauth|cancel'])
    /* the copied link's answer, late: nothing listens, nothing settles */
    const sent = new URL(link!.url)
    emit({
      payload: `${sent.searchParams.get('redirect_uri')}/?access_token=tok-late&state=${sent.searchParams.get('state')}`,
    })
    await flush()
    await expect(account.listCalendars()).rejects.toThrow(/not signed in/)
  })

  it('a replayed link is refused as today: its answer settles nothing more, and the next sign-in offers its own link', async () => {
    const shell = fakeShell()
    const first = googleAccount(freshId()).authorize(true)
    await settle()
    const linkA = signInLinkFor(GOOGLE_SIGN_IN)
    expect(linkA, 'the first sign-in offers its link').not.toBeNull()
    const sentA = new URL(linkA!.url)
    const answerA = `${sentA.searchParams.get('redirect_uri')}/?access_token=tok-a&expires_in=3599&state=${sentA.searchParams.get('state')}`
    shell.answer(answerA)
    await first
    expect(signInLinks()).toEqual([])

    const next = googleAccount(freshId())
    let settled = false
    const second = next.authorize(true).finally(() => (settled = true))
    await settle()
    const linkB = signInLinkFor(GOOGLE_SIGN_IN)
    expect(linkB).not.toBeNull()
    expect(linkB!.url).not.toBe(linkA!.url)
    expect(signInLinks()).toHaveLength(1)
    /* the first link's answer again: the next sign-in does not take it */
    shell.answer(answerA)
    await settle()
    expect(settled).toBe(false)
    expect(signInLinkFor(GOOGLE_SIGN_IN)).toBe(linkB)
    const sentB = new URL(linkB!.url)
    shell.answer(
      `${sentB.searchParams.get('redirect_uri')}/?access_token=tok-b&expires_in=3599&state=${sentB.searchParams.get('state')}`
    )
    await second
    const seen = bearers()
    await next.listCalendars()
    expect(seen).toEqual(['Bearer tok-b'])
    expect(signInLinks()).toEqual([])
  })
})

describe('ChatGPT plan: a sign-in link any browser on this computer can finish', () => {
  it('the copied link is the link opened: one line, fully percent-encoded, the same parameters', async () => {
    const shell = fakeShell()
    const clip = fakeClipboard()
    const signIn = signInWithChatGpt()
    await vi.waitFor(() => expect(shell.openedUrls).toHaveLength(1))
    const begun = shell.invokes.find((i) => i.cmd === 'chatgpt_begin')!
      .args as unknown as BeginInput
    const link = signInLinkFor(CHATGPT_SIGN_IN)
    expect(link, 'a waiting ChatGPT sign-in offers its link').not.toBeNull()
    expect(await copySignInLink(link!.url)).toBe(true)
    expect(clip).toEqual([shell.openedUrls[0]])
    expectOneEncodedLine(clip[0])
    expect(params(clip[0])).toEqual(params(shell.openedUrls[0]))
    expect(params(clip[0])).toEqual(params(rustBegin(begun)))
    expect(clip[0]).toContain('scope=openid%20profile%20email%20offline_access%20')
    expect(clip[0]).toContain(
      `redirect_uri=http%3A%2F%2F127.0.0.1%3A${OAUTH_PORTS[0]}%2Fauth%2Fcallback`
    )
    shell.answer(`${begun.redirectUri}?error=access_denied&state=${begun.stateValue}`)
    await expect(signIn).rejects.toThrow(/not completed/)
    expect(signInLinks()).toEqual([])
  })

  it('an answer from a second browser completes it, and the verifier never leaves MEW', async () => {
    const shell = fakeShell()
    const clip = fakeClipboard()
    const signIn = signInWithChatGpt()
    await vi.waitFor(() => expect(shell.openedUrls).toHaveLength(1))
    const link = signInLinkFor(CHATGPT_SIGN_IN)
    expect(link, 'a waiting ChatGPT sign-in offers its link').not.toBeNull()
    expect(await copySignInLink(link!.url)).toBe(true)
    const pasted = new URL(clip[0])
    shell.answer(
      `${pasted.searchParams.get('redirect_uri')}?code=code-second&state=${pasted.searchParams.get('state')}`
    )
    await expect(signIn).resolves.toEqual(ACCOUNT)
    const exchange = shell.invokes.find((i) => i.cmd === 'chatgpt_exchange')!
      .args as unknown as ExchangeInput
    expect(exchange.code).toBe('code-second')
    expect(exchange.redirectUri).toBe(pasted.searchParams.get('redirect_uri'))
    /* the code challenge is on the link; its verifier stayed in MEW */
    expect(await s256(exchange.verifier)).toBe(pasted.searchParams.get('code_challenge'))
    for (const line of [...clip, ...shell.openedUrls]) {
      expect(line).not.toContain(exchange.verifier)
      expect(line).not.toContain('code-second')
    }
    expect(signInLinks()).toEqual([])
  })
})
