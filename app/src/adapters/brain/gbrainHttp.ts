/* gbrain HTTP adapter — speaks MCP JSON-RPC against `gbrain serve` (v0.42:
   POST /mcp behind a bearer API key, GET /health open). One lazy initialize
   handshake per session (the streamable transport hands back an
   Mcp-Session-Id); every data call is `tools/call` on the core operations:
   put_page, add_timeline_entry, add_link, query. All of it optional-path:
   3s timeouts, every failure swallowed to one logged warning + a health flip —
   the brain must never block the week. The logger redacts the sidecar URL and
   bearer token, so "keys never leave the device" holds even in the console. */

import {
  BrainCursorError,
  BrainRejected,
  BrainToolError,
  type BrainChange,
  type BrainPage,
  type BrainPort,
  type BrainRecordPage,
  type PrefPayload,
  type RecallOpts,
} from './types'
import { logger } from '../logger'
import { parsePrefBody } from './senses'

const TIMEOUT_MS = 3000
const SYNC_TIMEOUT_MS = 10_000
const PAGE_LIMIT = 100
const CURSOR_LOOKBACK_MS = 60_000
/** after a handshake that failed, the next waits this long (task 97) */
const HANDSHAKE_BACKOFF_MS = 5_000
/** the longest snippet or plain line a recall hands the prompt */
const RECALL_SNIPPET = 120
/* A refusal that a resend would only repeat. At the pin (eefe8b5) gbrain sends
   two: the error code invalid_params, and the content gate, which arrives as
   internal_error with this message prefix (ContentSanityBlockError is a plain
   Error, and dispatch wraps any such as internal_error). Every other
   internal_error is retried. */
const PERMANENT_TOOL_ERRORS = new Set(['invalid_params'])
const CONTENT_GATE_PREFIX = 'Content rejected by sanity gate:'
const log = logger.withContext('brain')

export interface GbrainConfig {
  /** read per call so settings changes apply without rebuilding the port */
  url(): string
  token(): string
  enabled(): boolean
}

export function createGbrainHttp(cfg: GbrainConfig): BrainPort {
  let sessionId: string | null = null
  let rpcId = 0
  let warned = false
  /* task 97 (N1a): one handshake at a time. Switching the brain on reaches
     it from many callers at once: they share the one under way, and after
     one fails, the next waits a moment. Both are for one address and key:
     a changed one tries at once */
  let shaking: { to: string; done: Promise<void> } | null = null
  let failed: { to: string; at: number } | null = null
  const target = () => `${cfg.url()}\n${cfg.token()}`

  const warnOnce = (err: unknown) => {
    sessionId = null // a fresh session next time the brain comes back
    if (!warned) {
      warned = true
      log.warn('unreachable', { note: 'running without it' }, err)
    }
  }

  const post = async (
    body: unknown,
    extraHeaders: Record<string, string> = {},
    timeoutMs = TIMEOUT_MS
  ): Promise<{ res: Response; rpc: { result?: unknown; error?: unknown } }> => {
    const ctl = new AbortController()
    const t = setTimeout(() => ctl.abort(), timeoutMs)
    try {
      const res = await fetch(`${cfg.url().replace(/\/$/, '')}/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${cfg.token()}`,
          ...(sessionId ? { 'Mcp-Session-Id': sessionId } : {}),
          ...extraHeaders,
        },
        body: JSON.stringify(body),
        signal: ctl.signal,
      })
      /* Keep the abort timer armed through the body read, not just headers. */
      return { res, rpc: res.ok ? await parseRpc(res) : {} }
    } finally {
      clearTimeout(t)
    }
  }

  /** The streamable transport answers JSON or a one-event SSE stream. */
  const parseRpc = async (res: Response): Promise<{ result?: unknown; error?: unknown }> => {
    const text = await res.text()
    if (text.startsWith('event:') || text.includes('\ndata:')) {
      const data = text
        .split('\n')
        .filter((l) => l.startsWith('data:'))
        .map((l) => l.slice(5).trim())
        .join('')
      return JSON.parse(data || '{}')
    }
    return text ? JSON.parse(text) : {}
  }

  const handshake = async (timeoutMs: number): Promise<void> => {
    const { res } = await post(
      {
        jsonrpc: '2.0',
        id: ++rpcId,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'mew', version: '1.0' },
        },
      },
      {},
      timeoutMs
    )
    if (!res.ok) throw new Error(`initialize ${res.status}`)
    sessionId = res.headers.get('mcp-session-id')
    /* the spec wants the notification before tool calls; best-effort */
    await post({ jsonrpc: '2.0', method: 'notifications/initialized' }, {}, timeoutMs).catch(
      () => {}
    )
  }

  const ensureSession = (timeoutMs = TIMEOUT_MS): Promise<void> => {
    if (sessionId) return Promise.resolve()
    const to = target()
    if (shaking?.to === to) return shaking.done
    const since = failed?.to === to ? Date.now() - failed.at : null
    if (since !== null && since >= 0 && since < HANDSHAKE_BACKOFF_MS)
      return Promise.reject(new Error('initialize waits a moment after one that failed'))
    const done = handshake(timeoutMs).then(
      () => {
        failed = null
      },
      (err: unknown) => {
        failed = { to, at: Date.now() }
        throw err
      }
    )
    const mine = { to, done }
    shaking = mine
    const settle = () => {
      if (shaking === mine) shaking = null
    }
    void done.then(settle, settle)
    return done
  }

  const unwrapRpc = (
    name: string,
    rpc: { result?: unknown; error?: unknown }
  ): { result?: unknown; error?: unknown } => {
    if (rpc.error) {
      const e = rpc.error as { code?: unknown; message?: unknown }
      const code = `jsonrpc:${String(e.code ?? 'unknown')}`
      const message = `${name}: ${String(e.message ?? JSON.stringify(rpc.error)).slice(0, 200)}`
      if (e.code === -32602) throw new BrainRejected(code, message)
      throw new BrainToolError(code, message)
    }
    /* MCP tool failures arrive in-band: HTTP 200, isError in the result */
    const r = rpc.result as
      { isError?: boolean; content?: { type: string; text?: string }[] } | undefined
    if (r?.isError) {
      const text = r.content?.[0]?.text ?? 'tool error'
      let code = 'tool_error'
      let message = text
      try {
        const e = JSON.parse(text) as { error?: unknown; message?: unknown }
        if (typeof e.error === 'string') code = e.error
        if (typeof e.message === 'string') message = e.message
      } catch {
        /* older brains send plain text; it remains retryable */
      }
      const full = `${name}: ${message.slice(0, 200)}`
      if (
        PERMANENT_TOOL_ERRORS.has(code) ||
        (code === 'internal_error' && message.startsWith(CONTENT_GATE_PREFIX))
      )
        throw new BrainRejected(code, full)
      throw new BrainToolError(code, full)
    }
    warned = false
    return rpc
  }

  const call = async (
    name: string,
    args: Record<string, unknown>,
    timeoutMs = TIMEOUT_MS
  ): Promise<unknown> => {
    await ensureSession(timeoutMs)
    const first = await post(
      {
        jsonrpc: '2.0',
        id: ++rpcId,
        method: 'tools/call',
        params: { name, arguments: args },
      },
      {},
      timeoutMs
    )
    if (first.res.status === 404 || first.res.status === 400) {
      sessionId = null // expired session: one retry with a fresh handshake
      await ensureSession(timeoutMs)
      const retry = await post(
        {
          jsonrpc: '2.0',
          id: ++rpcId,
          method: 'tools/call',
          params: { name, arguments: args },
        },
        {},
        timeoutMs
      )
      if (!retry.res.ok) throw new Error(`${name} ${retry.res.status}`)
      return unwrapRpc(name, retry.rpc)
    }
    if (!first.res.ok) throw new Error(`${name} ${first.res.status}`)
    return unwrapRpc(name, first.rpc)
  }

  const textOf = (rpc: unknown): string =>
    (rpc as { result?: { content?: { type: string; text?: string }[] } }).result?.content?.find(
      (c) => c.type === 'text'
    )?.text ?? ''

  const frontmatter = (page: BrainPage): string => {
    const lines = ['---']
    if (page.type) lines.push(`type: ${page.type}`)
    if (page.tags?.length) lines.push(`tags: [${page.tags.join(', ')}]`)
    lines.push('---', '')
    return lines.join('\n')
  }

  /* The same wire shape as S1's recordMarkdown: JSON scalars are safe YAML. */
  const recordMarkdown = (page: BrainRecordPage): string =>
    [
      '---',
      `type: ${JSON.stringify(page.type)}`,
      `title: ${JSON.stringify(page.title)}`,
      `tags: [${page.tags.map((tag) => JSON.stringify(tag)).join(', ')}]`,
      '---',
      '',
      page.body,
    ].join('\n')

  return {
    async ingest(page: BrainPage) {
      if (!cfg.enabled()) return false
      /* a graph write that needs a page the brain hasn't met yet stubs it
         once and retries; and no single failure takes down its siblings.
         Whether all of them landed is the answer (task 147) */
      let landed = true
      const missed = () => {
        landed = false
      }
      const stubAnd = async (slug: string, retry: () => Promise<unknown>) => {
        const type = slug.split('/')[0]
        await call('put_page', {
          slug,
          content: `---\ntype: ${type}\n---\n# ${slug.split('/').slice(1).join('/')}\n`,
        })
        await retry()
      }
      try {
        if (page.body != null) {
          await call('put_page', { slug: page.slug, content: frontmatter(page) + page.body })
        }
        for (const t of page.timeline ?? []) {
          try {
            await call('add_timeline_entry', { slug: t.slug, date: t.date, summary: t.summary })
          } catch {
            await stubAnd(t.slug, () =>
              call('add_timeline_entry', { slug: t.slug, date: t.date, summary: t.summary })
            ).catch(missed)
          }
        }
        for (const to of page.links ?? []) {
          try {
            await call('add_link', { from: page.slug, to })
          } catch {
            await stubAnd(to, () => call('add_link', { from: page.slug, to })).catch(missed)
          }
        }
      } catch (err) {
        warnOnce(err)
        return false
      }
      return landed
    },

    async putRecord(page: BrainRecordPage): Promise<void> {
      if (!cfg.enabled()) throw new Error('brain is not enabled')
      if (typeof page.body !== 'string' || !page.body.trim())
        throw new BrainRejected('invalid_record', 'putRecord requires a non-empty body')
      try {
        await call('put_page', { slug: page.slug, content: recordMarkdown(page) }, SYNC_TIMEOUT_MS)
      } catch (err) {
        if (!(err instanceof BrainRejected)) warnOnce(err)
        throw err
      }
    },

    async restorePage(slug: string): Promise<void> {
      if (!cfg.enabled()) throw new Error('brain is not enabled')
      try {
        await call('restore_page', { slug }, SYNC_TIMEOUT_MS)
      } catch (err) {
        /* nothing to bring back: a put creates the page */
        if (err instanceof BrainToolError && err.code === 'page_not_found') return
        if (!(err instanceof BrainRejected)) warnOnce(err)
        throw err
      }
    },

    async listChanged(after?: string, opts?: { includeDeleted?: boolean; tag?: string }) {
      if (!cfg.enabled()) throw new Error('brain is not enabled')
      try {
        const bySlug = new Map<string, BrainChange>()
        const afterMs = after ? Date.parse(after) : undefined
        if (after && !Number.isFinite(afterMs)) throw new Error('invalid brain cursor')
        let updatedAfter =
          afterMs === undefined
            ? undefined
            : new Date(Math.max(0, afterMs - CURSOR_LOOKBACK_MS)).toISOString()
        for (;;) {
          const args: Record<string, unknown> = {
            tag: opts?.tag ?? 'mew-record',
            sort: 'updated_asc',
            limit: PAGE_LIMIT,
          }
          if (updatedAfter) args.updated_after = updatedAfter
          if (opts?.includeDeleted) args.include_deleted = true
          const listed = textOf(await call('list_pages', args, SYNC_TIMEOUT_MS))
          const raw = JSON.parse(listed || '[]') as unknown
          if (!Array.isArray(raw)) throw new Error('list_pages returned a non-array')
          const batch = raw.map((entry) => {
            const e = entry as {
              slug?: unknown
              updated_at?: unknown
              updatedAt?: unknown
              deleted_at?: unknown
              deletedAt?: unknown
            }
            const updatedAt = e.updated_at ?? e.updatedAt
            if (typeof e.slug !== 'string' || typeof updatedAt !== 'string')
              throw new Error('list_pages returned an invalid page')
            const deletedAt = e.deleted_at ?? e.deletedAt
            return {
              slug: e.slug,
              updatedAt,
              deletedAt: typeof deletedAt === 'string' ? deletedAt : null,
            }
          })
          for (const page of batch) {
            const prior = bySlug.get(page.slug)
            if (!prior || prior.updatedAt < page.updatedAt) bySlug.set(page.slug, page)
          }
          if (batch.length < PAGE_LIMIT) break
          const last = batch[batch.length - 1].updatedAt
          const previous = batch.findLast((page) => page.updatedAt < last)?.updatedAt
          /* Strict `updated_after` needs an overlap to reach ties split by the
             100-page cap. A whole page at one timestamp has no cursor that can
             resume it; fail rather than silently dropping the unseen tail. */
          if (!previous) {
            throw new BrainCursorError(
              'list_pages cannot page 100 records with identical updated_at'
            )
          }
          updatedAfter = previous
        }
        const pages = [...bySlug.values()].sort(
          (a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.slug.localeCompare(b.slug)
        )
        const last = pages[pages.length - 1]?.updatedAt
        const cursor =
          last && (afterMs === undefined || Date.parse(last) > afterMs) ? last : (after ?? null)
        return { pages, cursor }
      } catch (err) {
        if (!(err instanceof BrainCursorError)) warnOnce(err)
        throw err
      }
    },

    async getPage(slug: string): Promise<BrainPage | null> {
      if (!cfg.enabled()) throw new Error('brain is not enabled')
      try {
        const raw = textOf(await call('get_page', { slug }, SYNC_TIMEOUT_MS))
        if (!raw) throw new BrainToolError('invalid_response', 'get_page returned an empty reply')
        let env: unknown
        try {
          env = JSON.parse(raw)
        } catch {
          return { slug, body: raw }
        }
        if (env == null)
          throw new BrainToolError('invalid_response', 'get_page returned null instead of a page')
        if (typeof env === 'string') return { slug, body: env }
        const e = env as {
          slug?: string
          type?: string
          title?: string
          tags?: string[]
          compiled_truth?: string
          content?: string
          body?: string
          updated_at?: string
          updatedAt?: string
          deleted_at?: string | null
          deletedAt?: string | null
        }
        const body = e.compiled_truth ?? e.content ?? e.body
        if (body == null)
          throw new BrainToolError('invalid_response', 'get_page returned no page body')
        return {
          slug: e.slug ?? slug,
          type: e.type,
          title: e.title,
          tags: e.tags,
          body,
          updatedAt: e.updated_at ?? e.updatedAt,
          deletedAt: e.deleted_at ?? e.deletedAt ?? null,
        }
      } catch (err) {
        if (err instanceof BrainToolError && err.code === 'page_not_found') return null
        warnOnce(err)
        throw err
      }
    },

    async getTimeline(slug: string) {
      if (!cfg.enabled()) return null
      try {
        const raw = JSON.parse(
          textOf(await call('get_timeline', { slug }, SYNC_TIMEOUT_MS)) || '[]'
        )
        if (!Array.isArray(raw)) throw new Error('get_timeline returned a non-array')
        return raw.map((entry) => {
          const e = entry as { date?: unknown; summary?: unknown }
          if (typeof e.date !== 'string' || typeof e.summary !== 'string')
            throw new Error('get_timeline returned an invalid entry')
          return { slug, date: e.date, summary: e.summary }
        })
      } catch (err) {
        warnOnce(err)
        return null
      }
    },

    async recall(question: string, opts?: RecallOpts): Promise<string[] | null> {
      if (!cfg.enabled()) return []
      const limit = opts?.limit ?? 5
      const scope = opts?.scope ?? 'mew'
      /* the namespaces MEW itself writes — the read ops carry no tag filter
         (verified against the pinned gbrain), so MEW-scope is enforced here;
         the 'mew' tag senses stamps is the hook for a server-side filter later */
      const MEW_PAGES = /^(task|week|pref|person|project)\//
      /* MEW scope drops foreign pages *after* the fetch, so a brain busy with
         other agents' pages could return an all-foreign top-N and starve MEW's
         own recall to zero. Over-fetch in MEW scope so enough MEW pages survive
         the filter to fill `limit`; 'all' keeps every page, so the base limit
         already suffices and the wire call stays lean. */
      const fetchLimit = scope === 'all' ? limit : Math.min(limit * 5, 50)
      /* results arrive as a JSON array or plain lines; both become short
         citable lines for the context block. MEW pages keep "slug — snippet";
         a foreign page (whole-brain scope only) is attributed "snippet · via
         slug" so the model can cite where it came from. */
      /* Every line lands inside the prompt's <brain-recall> block, so its
         angle brackets become ‹ › (a page cannot close the block or open a
         tag of its own), and each snippet or plain line is one line of at
         most RECALL_SNIPPET characters. */
      const inert = (line: string) => line.replace(/</g, '‹').replace(/>/g, '›')
      const short = (text: string) => text.replace(/\s+/g, ' ').slice(0, RECALL_SNIPPET)
      const toLines = (text: string): string[] => {
        try {
          const arr = JSON.parse(text) as unknown
          if (Array.isArray(arr)) {
            return arr
              .map((hit) => {
                if (typeof hit === 'string') return short(hit)
                const h = hit as {
                  slug?: string
                  title?: string
                  snippet?: string
                  content?: string
                  summary?: string
                }
                const snippet = short(h.snippet ?? h.summary ?? h.title ?? h.content ?? '')
                if (!h.slug) return snippet
                if (MEW_PAGES.test(h.slug)) return `${h.slug} — ${snippet}`
                if (scope !== 'all') return '' // foreign page in MEW scope: never surfaces
                return `${snippet} · via ${h.slug}`
              })
              .filter(Boolean)
              .map(inert)
          }
        } catch {
          /* not JSON — fall through to line splitting */
        }
        return text
          .split('\n')
          .map((l) => l.trim())
          .filter((l) => l && !l.startsWith('#'))
          .map((l) => inert(short(l)))
      }
      try {
        let lines = toLines(textOf(await call('query', { query: question, limit: fetchLimit })))
        if (!lines.length) {
          /* embeddings may be absent (keyless brains) — keyword search still serves */
          lines = toLines(textOf(await call('search', { query: question, limit: fetchLimit })))
        }
        return lines.slice(0, limit)
      } catch (err) {
        warnOnce(err)
        return null // didn't answer ≠ answered empty — recall honesty (#249)
      }
    },

    async listPrefs(): Promise<PrefPayload[]> {
      if (!cfg.enabled()) return []
      try {
        const listed = textOf(await call('list_pages', { tag: 'preference', limit: 30 }))
        let slugs: string[] = []
        try {
          const arr = JSON.parse(listed) as unknown
          if (Array.isArray(arr)) {
            slugs = arr
              .map((e) => (typeof e === 'string' ? e : ((e as { slug?: string }).slug ?? '')))
              .filter((sl) => sl.startsWith('pref/'))
          }
        } catch {
          slugs = listed
            .split('\n')
            .map((l) => l.trim())
            .filter((l) => l.startsWith('pref/'))
        }
        const out: PrefPayload[] = []
        for (const slug of slugs.slice(0, 30)) {
          const raw = textOf(await call('get_page', { slug }))
          /* get_page wraps the page in a JSON envelope; the markdown body
             lives in .content (fall back to the raw text for older shapes) */
          let body = raw
          try {
            const env = JSON.parse(raw) as {
              compiled_truth?: string
              content?: string
              body?: string
            }
            body = env.compiled_truth ?? env.content ?? env.body ?? raw
          } catch {
            /* raw markdown already */
          }
          const pref = parsePrefBody(body)
          if (pref) out.push(pref)
          else log.warn('pref/malformed', { slug, note: 'skipping malformed pref page' })
        }
        return out.reverse() // list is oldest-first; newest belongs on top
      } catch (err) {
        warnOnce(err)
        return []
      }
    },

    async links(slug: string): Promise<string[]> {
      if (!cfg.enabled()) return []
      try {
        const rpc = await call('get_links', { slug })
        const text =
          (
            rpc as { result?: { content?: { type: string; text?: string }[] } }
          ).result?.content?.find((c) => c.type === 'text')?.text ?? ''
        const arr = JSON.parse(text || '[]') as unknown
        if (!Array.isArray(arr)) return []
        /* engine shapes vary across versions — accept strings or objects
           carrying the target under any of its observed names */
        return arr
          .map((l) =>
            typeof l === 'string'
              ? l
              : ((l as { to?: string; to_slug?: string; target_slug?: string; slug?: string }).to ??
                (l as { to_slug?: string }).to_slug ??
                (l as { target_slug?: string }).target_slug ??
                (l as { slug?: string }).slug ??
                '')
          )
          .filter(Boolean)
      } catch (err) {
        warnOnce(err)
        return []
      }
    },

    async health(): Promise<boolean> {
      if (!cfg.enabled()) return false
      try {
        const ctl = new AbortController()
        const t = setTimeout(() => ctl.abort(), TIMEOUT_MS)
        const res = await fetch(`${cfg.url().replace(/\/$/, '')}/health`, { signal: ctl.signal })
        clearTimeout(t)
        if (res.ok) warned = false
        return res.ok
      } catch {
        return false
      }
    },
  }
}
