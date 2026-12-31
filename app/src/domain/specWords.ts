/* The console-edit reader, in its own module so the executors chunk carries its
   forms rather than the first load. */

import {
  budgetFromWords,
  clockMin,
  normalizeSpec,
  parseFlex,
  rangeMinutes,
  rankOf,
  UNIT_MIN,
} from './planPrefs'
import type { PrefPayload, PrefSpec } from './types'

function flexLength(raw: string): { minMin: number; maxMin: number } | null {
  const range = raw.match(
    /^(\d+(?:\.\d+)?)(?:\s*(h|hrs?|hours?|m|mins?|minutes?))?\s*(?:-|–|to)\s*(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)$/i
  )
  const one = raw.match(/^(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)$/i)
  if (!range && !one) return null
  if (range) {
    const [minMin, maxMin] = rangeMinutes(range[1], range[2], range[3], range[4])
    return { minMin, maxMin }
  }
  const minMin = UNIT_MIN(Number(one![1]), one![2])
  return { minMin, maxMin: minMin }
}

function flexFromWords(pref: PrefPayload): PrefSpec | undefined {
  const old = pref.spec?.t === 'flex' ? pref.spec : null
  const normalize = (raw: unknown) =>
    normalizeSpec(
      'flex',
      {
        ...(raw && typeof raw === 'object' ? raw : {}),
        ...(old?.skippable ? { skippable: true } : {}),
      },
      pref.value
    )
  const direct = parseFlex(`${pref.match} ${pref.value}`, pref.stated)
  if (direct?.spec?.t === 'flex') return normalize(direct.spec)
  const canonical = pref.value.match(
    /\bstarting between\s+([^\s,]+(?:\s*[ap]m)?)\s+and\s+([^\s,]+(?:\s*[ap]m)?)/i
  )
  if (canonical) {
    /* only the length clause before "starting between" and its two times make
       the spec; any other words before or after stay in the rule's text */
    const before = pref.value.slice(0, canonical.index).trim().replace(/,\s*$/, '')
    const length = flexLength(before.split(',').at(-1)?.trim() ?? '')
    const earliestStartMin = clockMin(canonical[1])
    const latestStartMin = clockMin(canonical[2])
    if (!length || earliestStartMin == null || latestStartMin == null) return undefined
    return normalize({ ...length, earliestStartMin, latestStartMin })
  }
  const window = pref.value.match(
    /^(?:starts?\s+|starting\s+)?(?:between\s+)?(\S+(?:\s*[ap]m)?)\s+(?:to|and)\s+(\S+(?:\s*[ap]m)?)$/i
  )
  if (!window || !old) return undefined
  const earliestStartMin = clockMin(window[1])
  const latestStartMin = clockMin(window[2])
  return normalize({
    minMin: old.minMin,
    maxMin: old.maxMin,
    earliestStartMin,
    latestStartMin,
  })
}

/** The structured rule an edited row's words express. Fields the words cannot
    carry stay only where their meaning is unchanged: a priority's tag, a flex
    rule's skippable flag, and a float's day assignment while its uses stay the
    same. Anchor fields stay when the edit leaves them silent. */
export function specFromWords(pref: PrefPayload): PrefSpec | undefined {
  if (pref.kind === 'priority') {
    const tag = pref.spec?.t === 'priority' ? pref.spec.tag : undefined
    return normalizeSpec(
      'priority',
      { rank: rankOf({ ...pref, spec: undefined }), ...(tag ? { tag } : {}) },
      pref.value
    )
  }
  if (pref.kind === 'anchor') {
    const time = pref.value.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm)?|noon|midnight)\b/i)
    const atMin = time ? clockMin(time[1]) : null
    const old = pref.spec?.t === 'anchor' ? pref.spec : null
    const duration = pref.value.match(
      /\bfor\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)\b/i
    )
    const tolerance = pref.value.match(
      /\bgive or take\s+(\d+(?:\.\d+)?)\s*(h|hrs?|hours?|m|mins?|minutes?)\b/i
    )
    return normalizeSpec(
      'anchor',
      {
        atMin,
        durationMin: duration ? UNIT_MIN(Number(duration[1]), duration[2]) : old?.durationMin,
        toleranceMin: tolerance
          ? UNIT_MIN(Number(tolerance[1]), tolerance[2])
          : (old?.toleranceMin ?? 0),
        weekendToleranceMin: old?.weekendToleranceMin,
      },
      pref.value
    )
  }
  if (pref.kind === 'budget') return budgetFromWords(pref.value)
  if (pref.kind === 'flex') return flexFromWords(pref)
  if (pref.kind === 'float') {
    const m = pref.value.match(/^(.+?),\s*(\S+(?:\s*[ap]m)?)\s*(?:-|–|to)\s*(\S+(?:\s*[ap]m)?)$/i)
    if (!m) return undefined
    const startMin = clockMin(m[2])
    const endMin = clockMin(m[3])
    const uses = m[1].split(/\s+or\s+/i).map((u) => u.trim())
    const old = pref.spec?.t === 'float' ? pref.spec : null
    const sameUses =
      old != null && old.uses.length === uses.length && old.uses.every((u, i) => u === uses[i])
    return normalizeSpec(
      'float',
      { startMin, endMin, uses, ...(sameUses && old ? { useByDay: old.useByDay } : {}) },
      pref.value
    )
  }
  if (pref.kind === 'if-then') {
    const m = pref.value.match(/^when\s+(.+?),\s*(.+)$/i)
    return m ? normalizeSpec('if-then', { when: m[1], then: m[2] }, pref.value) : undefined
  }
  if (pref.kind === 'ordering') {
    const m = pref.value.trim().match(/^(after|before)\s+(?:the\s+|my\s+)?(.+?)\s*$/i)
    if (!m || m[1].toLowerCase() !== 'after') return undefined
    return normalizeSpec('if-then', { when: `${m[2]} is done`, then: pref.match }, pref.value)
  }
  return undefined
}
