import type { LiveNow } from '../../domain/liveNow'
import { fmtTime } from '../../domain/time'

export interface NowPanelModel {
  kind: 'running' | 'gap' | 'clear'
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
      eyebrow: `NOW · ${fmtTime(nowMin)}`,
      title: titleOf(current.title),
      range: `${fmtTime(current.startMin)} – ${fmtTime(current.endMin)}`,
      timeLeft: `${durationLabel(live.minutesLeft ?? current.endMin - nowMin)} left`,
      nextLine: live.next
        ? `Next: ${titleOf(live.next.title)} at ${fmtTime(live.next.startMin)}`
        : 'Nothing scheduled after this block',
    }
  }
  if (live.next) {
    const next = live.next
    return {
      kind: 'gap',
      eyebrow: `NEXT · ${fmtTime(nowMin)}`,
      title: titleOf(next.title),
      range: `${fmtTime(next.startMin)} – ${fmtTime(next.endMin)}`,
      timeLeft: `in ${durationLabel(next.startMin - nowMin)}`,
      nextLine: 'Open space until then',
    }
  }
  return {
    kind: 'clear',
    eyebrow: 'TODAY',
    title: live.headline,
    range: 'The rest of today',
    timeLeft: 'open time',
    nextLine: `${live.doneToday} mew${live.doneToday === 1 ? '' : 's'} today`,
  }
}
