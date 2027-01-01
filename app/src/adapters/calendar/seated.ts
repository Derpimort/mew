/* One writer per profile (task 77, H5): the calendar's writes, each made only
   once storage says this tab holds the seat. An event is created, moved or
   deleted by the tab that writes the week, never by one that woke still
   thinking it does. One that finds the seat moved is not made: the tab
   follows (`held` sees to that), and the sync stops there with nothing to
   say. In the calendar chunk (live.ts), with the calls it wraps. */
import type { CalendarAccount } from './types'

export function seatedAccount(
  account: CalendarAccount,
  held: () => Promise<boolean>
): CalendarAccount {
  const seated =
    <A extends unknown[], R>(call: (...a: A) => Promise<R>) =>
    async (...a: A): Promise<R> => {
      if (!(await held()))
        throw Object.assign(new Error('the writer seat is held by another tab'), {
          name: 'SeatMoved',
        })
      return call(...a)
    }
  /* each call named, not spread: GoogleAccount's calls live on its class,
     and a spread copies only the object's own fields, none of them */
  return {
    authorize: (interactive) => account.authorize(interactive),
    listCalendars: () => account.listCalendars(),
    listEvents: (calId, timeMinISO, timeMaxISO) =>
      account.listEvents(calId, timeMinISO, timeMaxISO),
    createEvent: seated(account.createEvent.bind(account)),
    updateEvent: seated(account.updateEvent.bind(account)),
    deleteEvent: seated(account.deleteEvent.bind(account)),
  }
}
