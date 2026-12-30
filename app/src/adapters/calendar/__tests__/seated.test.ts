/* One writer per profile (task 77, H5): seatedAccount puts the seat's check in
   front of the calendar's writes and passes every other call through. The
   account the app hands it is a GoogleAccount, a class: its calls live on the
   class, not on the object, and its token on the object. An object spread
   copies only the object's own fields, so a wrapper made by spreading the
   account loses authorize, listCalendars and listEvents, and every sync reads
   "sync hiccup: e.account.authorize is not a function" (a browser run with a
   Google stand-in found it). The unit stand-ins elsewhere are plain objects,
   whose calls are their own fields, so they kept passing.

   The stand-in records each argument a call gets: listEvents' window is two
   strings, so a wrapper that swapped them would pass typecheck.

   Neutral fixtures; nothing reaches Google. */

import { describe, expect, it, vi } from 'vitest'

/* google.ts reads the desktop shell only inside a sign-in; none runs here */
vi.mock('../../desktop', () => ({ isTauri: () => false, oauthLoopback: async () => '' }))

import { GoogleAccount } from '../google'
import { seatedAccount } from '../seated'
import type { CalendarAccount, PushEventBody, RemoteCalendar, RemoteEvent } from '../types'

/** An account shaped as GoogleAccount is: calls on the class, its token on the object. */
class ClassAccount implements CalendarAccount {
  private token: string | null = null
  readonly calls: string[] = []
  async authorize(interactive: boolean): Promise<void> {
    this.calls.push(`authorize ${interactive}`)
    this.token = 'signed-in'
  }
  async listCalendars(): Promise<RemoteCalendar[]> {
    this.calls.push(`listCalendars as ${this.token}`)
    return []
  }
  async listEvents(calId: string, timeMinISO: string, timeMaxISO: string): Promise<RemoteEvent[]> {
    this.calls.push(`listEvents ${calId} from ${timeMinISO} to ${timeMaxISO} as ${this.token}`)
    return []
  }
  async createEvent(calId: string, body: PushEventBody): Promise<string> {
    this.calls.push(`createEvent ${calId} ${body.title} as ${this.token}`)
    return 'event-1'
  }
  async updateEvent(calId: string, eventId: string, body: PushEventBody): Promise<void> {
    this.calls.push(`updateEvent ${calId} ${eventId} ${body.title} as ${this.token}`)
  }
  async deleteEvent(calId: string, eventId: string): Promise<void> {
    this.calls.push(`deleteEvent ${calId} ${eventId} as ${this.token}`)
  }
}

const BODY: PushEventBody = {
  title: 'Busy',
  dayKey: '2026-06-10',
  startMin: 10 * 60,
  endMin: 11 * 60,
  mewBlockId: 'block-1',
}
const held = async () => true
const moved = async () => false

describe('task 77 (H5): the seated account keeps every call of a class-made account', () => {
  it('GoogleAccount, the class the app hands it: every call is still there', () => {
    const seated = seatedAccount(new GoogleAccount('client'), held)
    expect({
      authorize: typeof seated.authorize,
      listCalendars: typeof seated.listCalendars,
      listEvents: typeof seated.listEvents,
      createEvent: typeof seated.createEvent,
      updateEvent: typeof seated.updateEvent,
      deleteEvent: typeof seated.deleteEvent,
    }).toEqual({
      authorize: 'function',
      listCalendars: 'function',
      listEvents: 'function',
      createEvent: 'function',
      updateEvent: 'function',
      deleteEvent: 'function',
    })
  })

  it('a sync’s reads reach the account, signed in by the same account, each argument as given', async () => {
    const account = new ClassAccount()
    const seated = seatedAccount(account, held)
    await seated.authorize(false)
    await seated.listCalendars()
    await seated.listEvents('home', '2026-06-08T00:00:00Z', '2026-06-29T00:00:00Z')
    await seated.authorize(true)
    expect(account.calls).toEqual([
      'authorize false',
      'listCalendars as signed-in',
      'listEvents home from 2026-06-08T00:00:00Z to 2026-06-29T00:00:00Z as signed-in',
      'authorize true',
    ])
  })

  it('a held seat writes; a moved one writes nothing and says so', async () => {
    const account = new ClassAccount()
    await seatedAccount(account, held).createEvent('home', BODY)
    await seatedAccount(account, held).updateEvent('home', 'event-1', BODY)
    await seatedAccount(account, held).deleteEvent('home', 'event-1')
    const gone = seatedAccount(account, moved)
    await expect(gone.createEvent('home', BODY)).rejects.toMatchObject({ name: 'SeatMoved' })
    await expect(gone.updateEvent('home', 'event-1', BODY)).rejects.toMatchObject({
      name: 'SeatMoved',
    })
    await expect(gone.deleteEvent('home', 'event-1')).rejects.toMatchObject({ name: 'SeatMoved' })
    expect(account.calls).toEqual([
      'createEvent home Busy as null',
      'updateEvent home event-1 Busy as null',
      'deleteEvent home event-1 as null',
    ])
  })
})
