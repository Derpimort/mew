/* Live contract for the record codec (MEMORY S1) — requires a running
   `gbrain serve --http` at the pin (desktop/gbrain.version) and is env-gated
   so CI never depends on it:
   MEW_BRAIN_LIVE=1 MEW_BRAIN_URL=http://127.0.0.1:3131 MEW_BRAIN_TOKEN=gbrain_… \
     npx vitest run records-live

   It speaks MCP directly, not through the BrainPort: the point is the bytes
   recordMarkdown hands put_page, and the port's ingest writes its own
   frontmatter. The putRecord case goes through the shipping port (S2) the
   outbox (S3) sends with. */

import { describe, expect, it } from 'vitest'
import type { MemoryEvent, PrefPayload } from '../../../domain/types'
import { createGbrainHttp } from '../gbrainHttp'
import { eventsOf, parseRecord, type MemRecord } from '../records'
import { recordHash, recordMarkdown, recordOf, renderRecord, stateRecord } from '../recordRender'

const LIVE = process.env.MEW_BRAIN_LIVE === '1'
const URL_ = (process.env.MEW_BRAIN_URL ?? 'http://localhost:3131').replace(/\/$/, '')
const TOKEN = process.env.MEW_BRAIN_TOKEN ?? ''

/** the smallest MCP client that does the job: one session, tools/call */
function mcp() {
  let session: string | null = null
  let id = 0
  const post = async (body: unknown) => {
    const res = await fetch(`${URL_}/mcp`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${TOKEN}`,
        ...(session ? { 'Mcp-Session-Id': session } : {}),
      },
      body: JSON.stringify(body),
    })
    session ??= res.headers.get('mcp-session-id')
    const text = await res.text()
    const data =
      text.startsWith('event:') || text.includes('\ndata:')
        ? text
            .split('\n')
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
            .join('')
        : text
    return (data ? JSON.parse(data) : {}) as {
      result?: { isError?: boolean; content?: { type: string; text?: string }[] }
      error?: unknown
    }
  }
  return async (name: string, args: Record<string, unknown>): Promise<unknown> => {
    if (!session) {
      await post({
        jsonrpc: '2.0',
        id: ++id,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'mew', version: '1.0' },
        },
      })
      await post({ jsonrpc: '2.0', method: 'notifications/initialized' })
    }
    const rpc = await post({
      jsonrpc: '2.0',
      id: ++id,
      method: 'tools/call',
      params: { name, arguments: args },
    })
    const text = rpc.result?.content?.find((c) => c.type === 'text')?.text ?? ''
    if (rpc.error || rpc.result?.isError)
      throw new Error(`${name}: ${text || JSON.stringify(rpc.error)}`)
    return JSON.parse(text)
  }
}

/** the fence text exactly as it sits in a body */
function fenceOf(body: string): string {
  const lines = body.split('\n')
  const open = lines.findLastIndex((l) => l === '```json')
  const close = lines.findIndex((l, i) => i > open && l === '```')
  return lines.slice(open + 1, close).join('\n')
}

describe.skipIf(!LIVE)('records, live on the pinned gbrain', () => {
  const call = mcp()
  /* a run-unique device, so every run writes fresh content */
  const by = `live-${Date.now().toString(36)}`
  const ts = Date.now()
  const day = '2026-12-29'
  const row = (id: string, kind: MemoryEvent['kind'], extra: Partial<MemoryEvent> = {}) =>
    ({ id: `${by}-${id}`, ts, kind, dayKey: day, ...extra }) as MemoryEvent
  const pref = {
    kind: 'time-default',
    match: `live gym ${by}`,
    value: '7:00',
    stated: 'gym on 2026-12-29 at 7:00, "quoted", ```json and <!-- timeline -->',
    spec: { t: 'anchor', atMin: 420, durationMin: 60, toleranceMin: 15 },
    source: 'stated',
  } as unknown as PrefPayload

  const records: MemRecord[] = [
    stateRecord(row('pref', 'preference', { pref }), by)!,
    stateRecord(
      row('forgot', 'forgotten_pref', {
        pref: { kind: 'fact', match: `live fact ${by}`, value: '', stated: '' },
      }),
      by
    )!,
    stateRecord(
      row('rule', 'learned_rule', {
        rule: { match: `7:00 ${by}`, durationMin: 90, tag: 'work', window: 'morning' },
      }),
      by
    )!,
    stateRecord(row('dismissed', 'dismissed_rule', { rule: { match: `email ${by}` } }), by)!,
    {
      rec: 'events',
      period: day,
      by,
      events: [
        row('done', 'completed', {
          title: 'Deep work',
          tag: 'work',
          startMin: 420,
          endMin: 480,
          plannedMin: 60,
          deep: true,
          /* the device it was created on, kept with the row */
          by,
        }),
        row('rolled', 'rolled', { title: '2026-12-29 review', startMin: 600, endMin: 630 }),
        row('drift', 'drift'),
        row('int', 'interruption'),
        row('nudge', 'nudge_outcome', { nudgeType: 'guard', outcome: 'accepted' }),
        row('kept', 'rest_kept'),
        row('skipped', 'rest_skipped'),
        row('gate-title', 'completed', { title: 'Access Denied', startMin: 420 }),
      ],
    },
    recordOf(
      row('week', 'weekly_summary', {
        dayKey: '2026-11-02',
        summary: { completed: 9, rolled: 2, deepMin: 180, restKept: 3, restSkipped: 1, drifts: 1 },
      }),
      by
    )!,
    { rec: 'chat_digest', day: '2026-12-28', lines: ['you: gym at 7:00'], ts, by },
    /* text gbrain's junk gate would refuse, written as a person might type it */
    stateRecord(
      row('gate', 'preference', {
        pref: {
          kind: 'fact',
          match: `captcha required ${by}`,
          value: 'verify you are human',
          stated: 'access denied\nplease complete the security check',
        },
      }),
      by
    )!,
    /* two spellings one slugify apart land on two pages */
    stateRecord(row('dw1', 'learned_rule', { rule: { match: `deep work ${by.slice(5)}` } }), by)!,
    stateRecord(row('dw2', 'learned_rule', { rule: { match: `deep-work ${by.slice(5)}` } }), by)!,
  ]

  it('a typed record survives put/get on the pinned gbrain', async () => {
    const health = await fetch(`${URL_}/health`).then((r) => r.json())
    console.log('gbrain health:', JSON.stringify(health))

    for (const rec of records) {
      const page = renderRecord(rec)
      await call('put_page', { slug: page.slug, content: recordMarkdown(page) })
      const got = (await call('get_page', { slug: page.slug })) as {
        type: string
        title: string
        tags: string[]
        compiled_truth: string
      }
      /* byte for byte inside the fence, and the whole body apart from gbrain's trim */
      expect(fenceOf(got.compiled_truth), page.slug).toBe(fenceOf(page.body))
      expect(got.compiled_truth, page.slug).toBe(page.body.trim())
      /* a log page lists its rows by time then id, so compare as sets */
      const back = parseRecord(got.compiled_truth)
      expect(back, page.slug).toStrictEqual(parseRecord(page.body))
      const byId = (a: MemoryEvent, b: MemoryEvent) => (a.id < b.id ? -1 : 1)
      expect([...eventsOf(back!)].sort(byId), page.slug).toStrictEqual(
        [...eventsOf(rec)].sort(byId)
      )
      expect(got.title, page.slug).toBe(page.title)
      expect(got.type, page.slug).toBe(page.type)
      expect([...got.tags].sort(), page.slug).toEqual([...page.tags].sort())
      console.log(
        `ok ${page.slug} · ${eventsOf(rec).length} row(s) · fence ${fenceOf(page.body).length} bytes`
      )
    }
  }, 60_000)

  it('an S1-rendered page goes through putRecord and reads back exact', async () => {
    /* the outbox's path (MEMORY S3): the shipping port's putRecord writes,
       its getPage reads back. Every record above, through the port this time */
    const port = createGbrainHttp({ url: () => URL_, token: () => TOKEN, enabled: () => true })
    for (const rec of records) {
      const page = renderRecord(rec)
      await port.putRecord(page)
      const got = await port.getPage(page.slug)
      expect(got, page.slug).not.toBeNull()
      const body = got!.body ?? ''
      expect(body, page.slug).toBe(page.body.trim())
      expect(fenceOf(body), page.slug).toBe(fenceOf(page.body))
      /* the hash the outbox keeps for this page is the hash of what landed */
      expect(recordHash(body), page.slug).toBe(page.hash)
      expect(parseRecord(body), page.slug).toStrictEqual(parseRecord(page.body))
      expect(got!.title, page.slug).toBe(page.title)
      expect(got!.type, page.slug).toBe(page.type)
      expect([...(got!.tags ?? [])].sort(), page.slug).toEqual([...page.tags].sort())
      /* sending the same bytes again changes nothing a reader sees */
      await port.putRecord(page)
      expect((await port.getPage(page.slug))!.body, page.slug).toBe(body)
    }
    console.log(`ok ${records.length} pages through putRecord/getPage, each sent twice`)
  }, 60_000)

  it('the shipping port reads an active v1 pref and skips a retired one', async () => {
    const port = createGbrainHttp({ url: () => URL_, token: () => TOKEN, enabled: () => true })
    const listed = await port.listPrefs()
    /* listPrefs sees 30 pages at most; the pages above were written last, so
       on a busy brain they are in that window only when it holds few prefs */
    const mine = listed.filter((p) => p.match.endsWith(by))
    const gate = eventsOf(records[7])[0].pref!
    const byMatch = (a: PrefPayload, b: PrefPayload) => (a.match < b.match ? -1 : 1)
    /* both active prefs, exact (gate phrases included); the retired one skipped */
    expect([...mine].sort(byMatch)).toStrictEqual([gate, pref].sort(byMatch))
  }, 30_000)
})
