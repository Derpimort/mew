/* The calendar's network side, one chunk loaded on first calendar use (PERF 1):
   the Google account, the two-way sync run and the .ics reader. The store
   reaches it through import() alone (state/store.ts, `calendarLive`); the pure
   merge and the load-time repairs stay eager in merge.ts. */

export { googleAccount } from './google'
export { runSync } from './sync'
export { icsToRemoteEvents } from './ics'
export { seatedAccount } from './seated'
