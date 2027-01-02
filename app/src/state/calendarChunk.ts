/* The calendar chunk's entry (PERF 1, PERF 7): the calendar's network side
   (adapters/calendar/live.ts) and the calendar and settings actions' bodies
   (calendarActions.ts), loaded together on first calendar use. The store
   reaches it through import() alone (store.ts, `calendarLive`). */

export * from '../adapters/calendar/live'
export * as actions from './calendarActions'
