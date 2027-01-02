import type { LiveNow } from '../../domain/liveNow'
import type { Block } from '../../domain/types'
import { fmtDowLong, fmtShortDate, fmtTime } from '../../domain/time'
import { blocksForDay, isAllDay } from '../../domain/week'

export interface NowPanelModel {
  kind: 'running' | 'gap' | 'clear'
  /** the block the panel names (its title opens that block's card); none on a
      clear day */
  blockId?: string
  eyebrow: string
  title: string
  range: string
  timeLeft: string
  nextLine: string
}

export function durationLabel(minutes: number): string {
  const whole = Math.max(0, Math.round(minutes))
  const hours = Math.floor(whole / 60)
  const mins = whole % 60
  if (hours === 0) return `${mins}m`
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`
}

const titleOf = (title: string) => title.split('—')[0].trim()

export function nowPanelModel(live: LiveNow, nowMin: number): NowPanelModel {
  if (live.current) {
    const current = live.current
    return {
      kind: 'running',
      blockId: current.id,
      eyebrow: `NOW · ${fmtTime(nowMin)}`,
      title: titleOf(current.title),
      range: `${fmtTime(current.startMin)} – ${fmtTime(current.endMin)}`,
      timeLeft: `${durationLabel(live.minutesLeft ?? current.endMin - nowMin)} left`,
      nextLine: live.next
        ? `Next: ${titleOf(live.next.title)} at ${fmtTime(live.next.startMin)}`
        : 'Open time after this block',
    }
  }
  if (live.next) {
    const next = live.next
    return {
      kind: 'gap',
      blockId: next.id,
      eyebrow: `NEXT · ${fmtTime(nowMin)}`,
      title: titleOf(next.title),
      range: `${fmtTime(next.startMin)} – ${fmtTime(next.endMin)}`,
      timeLeft: `in ${durationLabel(next.startMin - nowMin)}`,
      nextLine: `Open time until ${fmtTime(next.startMin)}`,
    }
  }
  return {
    kind: 'clear',
    eyebrow: 'TODAY',
    title: live.headline,
    range: 'The rest of today',
    timeLeft: 'open time',
    nextLine: live.doneToday ? `${live.doneToday} mew${live.doneToday === 1 ? '' : 's'} today` : '',
  }
}

export function offDayPanelModel(
  blocks: Block[],
  viewDayKey: string,
  relation: 'past' | 'future'
): NowPanelModel {
  const day = blocksForDay(blocks, viewDayKey).filter((block) => !isAllDay(block))
  const date = `${fmtDowLong(viewDayKey)} · ${fmtShortDate(viewDayKey)}`.toUpperCase()
  const first = day[0]
  if (!first) {
    return {
      kind: 'clear',
      eyebrow: date,
      title: 'A clear day.',
      range: relation === 'future' ? 'Open time all day' : '',
      timeLeft: '',
      nextLine: relation === 'future' ? 'Room for whatever you choose.' : '',
    }
  }
  return {
    kind: 'gap',
    blockId: first.id,
    eyebrow: date,
    title: titleOf(first.title),
    range: `${fmtTime(first.startMin)} – ${fmtTime(first.endMin)}`,
    timeLeft: 'on this day',
    nextLine: `${day.length} block${day.length === 1 ? '' : 's'} on this day`,
  }
}
