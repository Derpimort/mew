/* A Google Calendar stand-in for sync cases: no Google account, no key, and nothing
   reaches Google. For one browser context it:
   - fakes Google Identity Services' token model (window.google.accounts.oauth2, which
     adapters/calendar/google.ts uses when it is already there, so the sign-in script is
     never loaded): a sign-in hands back a made-up access token at once;
   - answers https://www.googleapis.com/calendar/v3 itself: the calendar list, each
     calendar's event list (the events it holds: those MEW posted, and any a case put
     there with `seed`, an event made outside MEW), and every POST, PATCH and DELETE on
     /calendars/{id}/events, each recorded in order with its summary and its
     extendedProperties.private.mewBlockId;
   - aborts every request for https://accounts.google.com, and answers anything else on
     www.googleapis.com with a 404, so each request for either host is answered here.
   `unanswered()` lists any request for either host that did not get its answer here
   (a case ends by asserting it is empty).

   The made-up values are plain words, not the shape of a real client ID or token: the
   app does not check either's shape, and the repo is public. They are never stored
   outside the test's own throwaway browser profile. */

import type { BrowserContext, Request, Route } from '@playwright/test'

/** typed into Settings' "paste the client id" field by a case */
export const STAND_IN_CLIENT = 'stand-in-client'
/** what the fake sign-in hands back (in the page only) */
const STAND_IN_TOKEN = 'stand-in-token'
const API_PATH = '/calendar/v3'
const HOSTS = new Set(['accounts.google.com', 'www.googleapis.com'])

export interface StandInCalendar {
  id: string
  summary: string
  primary?: boolean
  accessRole: 'owner' | 'writer' | 'reader'
}

/** an event made outside MEW, as Google lists it: it carries no mewBlockId. Its times
    are the page's own wall time, with no offset (as a floating .ics time is), so the
    page reads them as written whatever zone the run is in */
export interface StandInEvent {
  id: string
  iCalUID: string
  summary: string
  start: { dateTime: string }
  end: { dateTime: string }
}

/** one POST, PATCH or DELETE on /calendars/{id}/events */
export interface CalendarWrite {
  method: 'POST' | 'PATCH' | 'DELETE'
  calId: string
  eventId: string
  /** the summary the request carried (PATCH and POST) */
  summary?: string
  /** extendedProperties.private.mewBlockId, as the request carried it */
  mewBlockId?: string
}

export interface GoogleStandIn {
  calendars: StandInCalendar[]
  /** every POST, PATCH and DELETE on an event, in the order they came */
  writes: CalendarWrite[]
  /** every request the stand-in answered or aborted, as "METHOD host/path" */
  calls: string[]
  /** the events each calendar holds now */
  events: Map<string, Map<string, Record<string, unknown>>>
  /** puts an event made outside MEW on a calendar: its event list holds it from then */
  seed(calId: string, event: StandInEvent): void
  /** the POSTs alone */
  creates(): CalendarWrite[]
  /** requests for either host that were not answered here (should be none) */
  unanswered(): string[]
}

/** the one writable calendar a case connects by default */
export const STAND_IN_CALENDAR: StandInCalendar = {
  id: 'stand-in-calendar',
  summary: 'Stand-in',
  primary: true,
  accessRole: 'owner',
}

/** Install the stand-in on `context`, before its first page loads. */
export async function googleStandIn(
  context: BrowserContext,
  calendars: StandInCalendar[] = [STAND_IN_CALENDAR]
): Promise<GoogleStandIn> {
  const events = new Map(calendars.map((c) => [c.id, new Map<string, Record<string, unknown>>()]))
  const writes: CalendarWrite[] = []
  const calls: string[] = []
  const seen: Request[] = []
  const answered = new Set<Request>()
  let n = 0

  /* Google Identity Services' token model, faked in the page before any script runs */
  await context.addInitScript((token: string) => {
    const oauth2 = {
      initTokenClient(cfg: {
        callback: (r: { access_token: string; expires_in: number }) => void
      }) {
        return {
          requestAccessToken() {
            setTimeout(() => cfg.callback({ access_token: token, expires_in: 3600 }), 0)
          },
        }
      },
    }
    ;(window as unknown as { google?: unknown }).google = { accounts: { oauth2 } }
  }, STAND_IN_TOKEN)

  /* every request for either host, as the page sends it */
  context.on('request', (req) => {
    if (HOSTS.has(new URL(req.url()).hostname)) seen.push(req)
  })

  /* the sign-in host: nothing is loaded from it (the fake above stands in) */
  await context.route(
    (url) => url.hostname === 'accounts.google.com',
    async (route) => {
      calls.push(`ABORTED ${route.request().method()} ${new URL(route.request().url()).host}`)
      await route.abort('blockedbyclient')
      answered.add(route.request())
    }
  )

  /* the calendar API */
  await context.route(
    (url) => url.hostname === 'www.googleapis.com',
    async (route: Route) => {
      const req = route.request()
      const url = new URL(req.url())
      const method = req.method()
      calls.push(`${method} ${url.host}${url.pathname}`)
      const cors = {
        'access-control-allow-origin': req.headers()['origin'] ?? '*',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      }
      const json = (status: number, body: unknown) =>
        route.fulfill({
          status,
          headers: cors,
          contentType: 'application/json',
          body: JSON.stringify(body),
        })
      try {
        if (method === 'OPTIONS') await route.fulfill({ status: 204, headers: cors })
        else if (!url.pathname.startsWith(`${API_PATH}/`))
          await json(404, { error: 'not the stand-in' })
        else {
          const path = url.pathname.slice(API_PATH.length)
          const m = /^\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/.exec(path)
          const cal = m ? events.get(decodeURIComponent(m[1])) : undefined
          const eventId = m?.[2] ? decodeURIComponent(m[2]) : undefined
          if (method === 'GET' && path === '/users/me/calendarList')
            await json(200, { items: calendars })
          else if (!m || !cal) await json(404, { error: 'no such calendar' })
          else if (method === 'GET' && !eventId) await json(200, { items: [...cal.values()] })
          else if (method === 'POST' && !eventId) {
            const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>
            const id = `stand-in-event-${++n}`
            const event = { ...body, id, status: 'confirmed', iCalUID: `${id}@stand-in` }
            cal.set(id, event)
            writes.push({ method, calId: decodeURIComponent(m[1]), eventId: id, ...said(body) })
            await json(200, event)
          } else if (method === 'PATCH' && eventId) {
            const body = JSON.parse(req.postData() ?? '{}') as Record<string, unknown>
            const was = cal.get(eventId)
            writes.push({ method, calId: decodeURIComponent(m[1]), eventId, ...said(body) })
            if (!was) await json(404, { error: 'no such event' })
            else {
              cal.set(eventId, { ...was, ...body })
              await json(200, cal.get(eventId))
            }
          } else if (method === 'DELETE' && eventId) {
            const was = cal.get(eventId)
            writes.push({
              method,
              calId: decodeURIComponent(m[1]),
              eventId,
              ...(was ? said(was) : {}),
            })
            cal.delete(eventId)
            await route.fulfill({ status: was ? 204 : 410, headers: cors })
          } else await json(400, { error: 'not a call the stand-in knows' })
        }
      } catch (err) {
        calls.push(`FAILED ${method} ${url.pathname}: ${String(err)}`)
        await route.abort('failed')
      }
      answered.add(req)
    }
  )

  return {
    calendars,
    writes,
    calls,
    events,
    seed(calId, event) {
      const cal = events.get(calId)
      if (!cal) throw new Error(`the stand-in holds no calendar ${calId}`)
      cal.set(event.id, { ...event, status: 'confirmed' })
    },
    creates: () => writes.filter((w) => w.method === 'POST'),
    unanswered: () => seen.filter((r) => !answered.has(r)).map((r) => `${r.method()} ${r.url()}`),
  }
}

/** what an event body says of itself: its summary and the MEW block it carries */
function said(body: Record<string, unknown>): Pick<CalendarWrite, 'summary' | 'mewBlockId'> {
  const ext = body.extendedProperties as { private?: { mewBlockId?: unknown } } | undefined
  const id = ext?.private?.mewBlockId
  return {
    ...(typeof body.summary === 'string' ? { summary: body.summary } : {}),
    ...(typeof id === 'string' ? { mewBlockId: id } : {}),
  }
}
