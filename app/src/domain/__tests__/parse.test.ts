import { describe, expect, it } from 'vitest'
import { extractSeriesScope, inferTag, parseCommand } from '../parse'
import { dayKey } from '../time'

// Tuesday, June 9 2026 — the design's canonical day.
const NOW = new Date(2026, 5, 9, 9, 40)

describe('talk-to-schedule parser (the no-key floor)', () => {
  it('parses the acceptance-criterion sentence (acceptance #1)', () => {
    const out = parseCommand('block thursday morning for the deck, keep friday afternoon free', NOW)
    expect(out.kind).toBe('plan')
    expect(out.places).toHaveLength(1)
    expect(out.places![0]).toMatchObject({
      title: 'deck',
      tag: 'work',
      dayOffset: 2, // Tue → Thu
      startMin: 9 * 60,
      durationMin: 3 * 60,
      protected: true,
    })
    expect(out.frees).toHaveLength(1)
    expect(out.frees![0]).toMatchObject({ dayKey: '3', startMin: 13 * 60, endMin: 17 * 60 })
  })

  it('infers tags from the user’s own words', () => {
    expect(parseCommand('block 1h for a walk tomorrow', NOW).places![0].tag).toBe('private')
    expect(parseCommand('block 30m for dentist tomorrow', NOW).places![0].tag).toBe('health')
    expect(parseCommand('block an hour for rest tonight', NOW).kind).toBe('plan')
  })

  it('parses explicit times and durations', () => {
    const out = parseCommand('schedule review the spec tomorrow at 14:30', NOW)
    expect(out.places![0]).toMatchObject({ dayOffset: 1, startMin: 14 * 60 + 30 })
    const dur = parseCommand('block 90m for email triage today', NOW)
    expect(dur.places![0].durationMin).toBe(90)
  })

  it('keeps scheduling words out of titles', () => {
    const out = parseCommand('block 2h for spec review tomorrow at 9', NOW)
    expect(out.places![0]).toMatchObject({
      title: 'spec review',
      dayOffset: 1,
      startMin: 9 * 60,
      durationMin: 120,
    })
  })

  it('recognizes completions and moves', () => {
    expect(parseCommand('done with the deck', NOW)).toMatchObject({
      kind: 'complete',
      query: 'deck',
    })
    expect(parseCommand('move the deck to thursday at 9', NOW)).toMatchObject({
      kind: 'move',
      query: 'deck',
      toStartMin: 9 * 60,
    })
  })

  it('captures bare intentions for the when-&-where nudge', () => {
    expect(parseCommand('call the bank', NOW)).toMatchObject({
      kind: 'capture',
      title: 'call the bank',
    })
  })

  it('treats questions as chat', () => {
    expect(parseCommand('how is my week looking?', NOW).kind).toBe('chat')
  })

  it('recognizes clear / start-over asks with scope (mews + calendar events stay)', () => {
    expect(parseCommand('cleanup my calendar so that i could restart and plan', NOW)).toMatchObject(
      {
        kind: 'clear',
        scope: 'upcoming',
      }
    )
    expect(parseCommand('clear today', NOW)).toMatchObject({ kind: 'clear', scope: 'today' })
    expect(parseCommand('wipe this week and start fresh', NOW)).toMatchObject({
      kind: 'clear',
      scope: 'week',
    })
    expect(parseCommand('reset tomorrow please, the plan is wrong', NOW)).toMatchObject({
      kind: 'clear',
      scope: 'tomorrow',
    })
  })

  it('never turns conversation into tasks — greetings and acks are chat', () => {
    for (const text of ['hello pixie', 'hey', 'good morning', 'thanks', 'ok cool', 'how are you']) {
      expect(parseCommand(text, NOW).kind, text).toBe('chat')
    }
    // real intentions still capture
    expect(parseCommand('call the bank', NOW).kind).toBe('capture')
  })

  describe('edits (the user complaint: "put prod release for 45 mins, still has the full 1 hour")', () => {
    it('"make the prod release 45 mins" → edit durationMin 45', () => {
      const i = parseCommand('make the prod release 45 mins', NOW)
      expect(i).toMatchObject({ kind: 'edit', query: 'prod release', edit: { durationMin: 45 } })
    })

    it('"shorten the deck to 30m" → edit durationMin 30', () => {
      const i = parseCommand('shorten the deck to 30m', NOW)
      expect(i).toMatchObject({ kind: 'edit', query: 'deck', edit: { durationMin: 30 } })
    })

    it('"extend gym to 1.5h" → edit durationMin 90', () => {
      const i = parseCommand('extend gym to 1.5h', NOW)
      expect(i).toMatchObject({ kind: 'edit', query: 'gym', edit: { durationMin: 90 } })
    })

    it('"wake should be 6:00-6:30" → edit retimes the window', () => {
      const i = parseCommand('wake should be 6:00-6:30', NOW)
      expect(i).toMatchObject({ kind: 'edit', query: 'wake', edit: { startMin: 360, endMin: 390 } })
    })

    it('"make a plan for tomorrow" is NOT an edit', () => {
      const i = parseCommand('make a plan for tomorrow', NOW)
      expect(i.kind).not.toBe('edit')
    })
  })

  describe('name + time targeting and rename (#334 — "check name AND timestamp both")', () => {
    it('"rename the deck to q3 deck" → edit the title', () => {
      expect(parseCommand('rename the deck to q3 deck', NOW)).toMatchObject({
        kind: 'edit',
        query: 'deck',
        edit: { title: 'q3 deck' },
      })
    })

    it('a name+time rename pins the target with `at`', () => {
      expect(parseCommand('rename release at 19:45 to v1.2-rc', NOW)).toMatchObject({
        kind: 'edit',
        query: 'release',
        at: '19:45',
        edit: { title: 'v1.2-rc' },
      })
    })

    it('a name+time duration edit pins the target', () => {
      expect(parseCommand('make the release at 19:45 45 min', NOW)).toMatchObject({
        kind: 'edit',
        query: 'release',
        at: '19:45',
        edit: { durationMin: 45 },
      })
    })

    it('"done with the release at 19:45" pins which one is a mew', () => {
      expect(parseCommand('done with the release at 19:45', NOW)).toMatchObject({
        kind: 'complete',
        query: 'release',
        at: '19:45',
      })
    })

    it('a move reads the target time and the destination separately', () => {
      expect(parseCommand('move the release at 19:45 to friday', NOW)).toMatchObject({
        kind: 'move',
        query: 'release',
        at: '19:45',
        toDayKey: '3', // Tue → Fri
      })
    })
  })

  describe('targeted removal ("drop both and create afresh" must not wipe the day)', () => {
    it('"drop the prod release" → remove with the title query', () => {
      expect(parseCommand('drop the prod release', NOW)).toMatchObject({
        kind: 'remove',
        query: 'prod release',
      })
    })

    it('"remove both doc review blocks" strips the scaffolding and flags all', () => {
      expect(parseCommand('remove both doc review blocks', NOW)).toMatchObject({
        kind: 'remove',
        query: 'doc review',
        remove: { all: true },
      })
    })

    it('"cancel gym tomorrow" stays a removal, with time words stripped', () => {
      expect(parseCommand('cancel gym tomorrow', NOW)).toMatchObject({
        kind: 'remove',
        query: 'gym',
      })
    })

    it('a start time pins which one and stays out of the title (#105)', () => {
      const out = parseCommand('remove the sleep block 22:30-5', NOW)
      expect(out).toMatchObject({ kind: 'remove', query: 'sleep', remove: { at: '22:30' } })
      expect(out.query).not.toMatch(/22:30|:/) // the clock never leaks into the title
      expect(out.remove?.all).toBeFalsy() // a single pin is not "all"
    })

    it('a bare "drop the prod release" carries no opts — the executor will ask', () => {
      const out = parseCommand('drop the prod release', NOW)
      expect(out).toMatchObject({ kind: 'remove', query: 'prod release' })
      expect(out.remove).toBeUndefined()
    })
  })
})

describe('background + due grammar (attention model)', () => {
  it('round-trips the acceptance sentence: "swap iphone 3h in the background due 1pm"', () => {
    const out = parseCommand('swap iphone 3h in the background due 1pm', NOW)
    expect(out.kind).toBe('plan')
    expect(out.places).toHaveLength(1)
    expect(out.places![0]).toMatchObject({
      title: 'swap iphone',
      attention: 'background',
      due: 780,
      durationMin: 180,
    })
  })

  it('verb-led forms carry the cues too, with clean titles', () => {
    const out = parseCommand('block 2h for the data migration in the background due by 4pm', NOW)
    expect(out.places![0]).toMatchObject({
      title: 'data migration',
      attention: 'background',
      due: 16 * 60,
      durationMin: 120,
    })
  })

  it('"must finish by" reads as a due; no background cue stays focus', () => {
    const out = parseCommand('block 1h for the export, must finish by 3pm', NOW)
    expect(out.places![0]).toMatchObject({ title: 'export', due: 15 * 60 })
    expect(out.places![0].attention).toBeUndefined()
  })

  it('a bare verbless phrase without cues still becomes a capture, not a block', () => {
    expect(parseCommand('call the bank', NOW)).toMatchObject({ kind: 'capture' })
  })

  it('plain blocks stay exactly as before — no attention, no due', () => {
    const out = parseCommand('block thursday morning for the deck', NOW)
    expect(out.places![0].attention).toBeUndefined()
    expect(out.places![0].due).toBeUndefined()
  })
})

describe('remember — the floor learns standing rules', () => {
  it('"remember that gym is always at 7am" → structured time-default', () => {
    expect(parseCommand('remember that gym is always at 7am', NOW)).toEqual({
      kind: 'remember',
      pref: {
        kind: 'time-default',
        match: 'gym',
        value: 'starts 07:00',
        stated: 'gym is always at 7am',
      },
    })
  })

  it('duration, flexibility, and ordering shapes parse to their kinds', () => {
    expect(parseCommand('remember the standup always takes 15 min', NOW).pref).toMatchObject({
      kind: 'duration-default',
      match: 'standup',
      value: '15m',
    })
    /* PLANNER slice 2: the rule says what MEW does; "never moves" still reads */
    expect(parseCommand('remember that the walk never moves', NOW).pref).toMatchObject({
      kind: 'flexibility',
      match: 'walk',
      value: 'stays where it is',
    })
    expect(parseCommand('remember that the walk stays put', NOW).pref).toMatchObject({
      kind: 'flexibility',
      match: 'walk',
      value: 'stays where it is',
    })
    expect(parseCommand('remember review always comes before standup', NOW).pref).toMatchObject({
      kind: 'ordering',
      match: 'review',
      value: 'before standup',
    })
  })

  it('anything else lands as a verbatim fact', () => {
    const out = parseCommand('remember order lunch means the errand', NOW)
    expect(out.pref).toMatchObject({ kind: 'fact', value: 'order lunch means the errand' })
  })

  it('one-offs never become rules: "move gym to 8 today" stays a move', () => {
    expect(parseCommand('move gym to 8 today', NOW).kind).toBe('move')
  })

  it('"remember to <verb>" is a TODO, not a rule — it captures; "remember that" still rules', () => {
    expect(parseCommand('remember to call the bank', NOW)).toMatchObject({
      kind: 'capture',
      title: 'call the bank',
    })
    expect(parseCommand('remember that gym is always 7am', NOW)).toMatchObject({
      kind: 'remember',
      pref: { kind: 'time-default', match: 'gym', value: 'starts 07:00' },
    })
  })
})

describe('show insights — the read-only ask (#287)', () => {
  it('recognized in its plain forms, carrying no fields', () => {
    expect(parseCommand('show insights', NOW)).toEqual({ kind: 'insights' })
    expect(parseCommand('insights', NOW)).toEqual({ kind: 'insights' })
    expect(parseCommand('show me my insights?', NOW)).toEqual({ kind: 'insights' })
    expect(parseCommand('Show the insights.', NOW)).toEqual({ kind: 'insights' })
  })

  it('never becomes a capture, and prose around the word stays what it was', () => {
    expect(parseCommand('insights', NOW).kind).not.toBe('capture')
    /* questions about the week keep their chat path (templated replies) */
    expect(parseCommand("how's my week looking?", NOW).kind).toBe('chat')
    /* a real task that merely contains the word still captures */
    expect(parseCommand('write up the insights report', NOW).kind).toBe('capture')
  })
})

describe('conversational referents — grammar → sentinel (#320)', () => {
  it('deictic "it/that/this" with no other noun becomes the @referent sentinel', () => {
    expect(parseCommand('done with it', NOW)).toMatchObject({
      kind: 'complete',
      query: '@referent',
    })
    expect(parseCommand('delete that', NOW)).toMatchObject({ kind: 'remove', query: '@referent' })
    expect(parseCommand('drop that one', NOW)).toMatchObject({ kind: 'remove', query: '@referent' })
  })

  it('relative time shifts move the referent by signed minutes', () => {
    expect(parseCommand('move it 30 min earlier', NOW)).toEqual({
      kind: 'move',
      query: '@referent',
      relStartMin: -30,
    })
    expect(parseCommand('push it back an hour', NOW)).toEqual({
      kind: 'move',
      query: '@referent',
      relStartMin: 60,
    })
    expect(parseCommand('move it half an hour later', NOW)).toMatchObject({ relStartMin: 30 })
    expect(parseCommand('move the deck 15 min later', NOW)).toEqual({
      kind: 'move',
      query: 'deck',
      relStartMin: 15,
    })
  })

  it('a placement verb with a direction word stays a plan, never a relative move', () => {
    expect(parseCommand('block gym an hour later today', NOW).kind).toBe('plan')
  })

  it('"make it 45" / "make that 90 min" is an absolute duration on the referent', () => {
    expect(parseCommand('make it 45', NOW)).toEqual({
      kind: 'edit',
      query: '@referent',
      edit: { durationMin: 45 },
    })
    expect(parseCommand('make that 90 min', NOW)).toEqual({
      kind: 'edit',
      query: '@referent',
      edit: { durationMin: 90 },
    })
  })

  it('relative durations parse against the referent (longer/shorter/another/by)', () => {
    expect(parseCommand('make it longer', NOW)).toEqual({
      kind: 'edit',
      query: '@referent',
      edit: { relDurationMin: 15 },
    })
    expect(parseCommand('make it shorter', NOW)).toMatchObject({ edit: { relDurationMin: -15 } })
    expect(parseCommand('give it another 30', NOW)).toEqual({
      kind: 'edit',
      query: '@referent',
      edit: { relDurationMin: 30 },
    })
    expect(parseCommand('extend it by an hour', NOW)).toMatchObject({
      edit: { relDurationMin: 60 },
    })
    expect(parseCommand('shorten it by 15', NOW)).toMatchObject({ edit: { relDurationMin: -15 } })
    expect(parseCommand('make it 45 min longer', NOW)).toMatchObject({
      edit: { relDurationMin: 45 },
    })
  })

  it('positional targets encode as @after/@before/@next/@at sentinels', () => {
    expect(parseCommand('move the block after lunch to 4pm', NOW)).toEqual({
      kind: 'move',
      query: '@after:lunch',
      toDayKey: undefined,
      toStartMin: 16 * 60,
    })
    expect(parseCommand('move the one before the meeting to 2pm', NOW)).toMatchObject({
      kind: 'move',
      query: '@before:meeting',
      toStartMin: 14 * 60,
    })
    expect(parseCommand('move my next block to 3pm', NOW)).toMatchObject({
      kind: 'move',
      query: '@next',
      toStartMin: 15 * 60,
    })
    expect(parseCommand('move the 3pm to 4pm', NOW)).toMatchObject({
      kind: 'move',
      query: '@at:900',
      toStartMin: 16 * 60,
    })
  })

  it('"start it at 2 instead" retimes the referent to an absolute start', () => {
    expect(parseCommand('start it at 2 instead', NOW)).toEqual({
      kind: 'move',
      query: '@referent',
      toStartMin: 14 * 60,
    })
  })

  it('a NAMED target still resolves the ordinary way (no sentinel, no regression)', () => {
    expect(parseCommand('make the release 45 mins', NOW)).toEqual({
      kind: 'edit',
      query: 'release',
      edit: { durationMin: 45 },
    })
    expect(parseCommand('move the deck to thursday at 9', NOW)).toMatchObject({
      kind: 'move',
      query: 'deck',
    })
    expect(parseCommand('done with the walk', NOW)).toMatchObject({
      kind: 'complete',
      query: 'walk',
    })
  })
})

describe('recurring-edit scope words on the keyless floor (#343)', () => {
  it('lifts the scope word off the top and strips it from the remainder', () => {
    expect(extractSeriesScope('remove the gym just this one')).toEqual({
      scope: 'this',
      text: 'remove the gym',
    })
    expect(extractSeriesScope('standup should be 10:00-10:30 this and following')).toEqual({
      scope: 'following',
      text: 'standup should be 10:00-10:30',
    })
    expect(extractSeriesScope('drop the gym from now on')).toMatchObject({ scope: 'following' })
    expect(extractSeriesScope('make the gym 45 min across the whole series')).toMatchObject({
      scope: 'series',
    })
  })

  it('leaves a bare "all" alone — the remove grammar already reads it as the series', () => {
    expect(extractSeriesScope('remove all the gym').scope).toBeUndefined()
    expect(extractSeriesScope('block thursday for the deck').scope).toBeUndefined()
  })

  it('attaches seriesScope to a remove intent, with the scope phrase out of the query', () => {
    const out = parseCommand('remove the gym just this one', NOW)
    expect(out).toMatchObject({ kind: 'remove', query: 'gym', seriesScope: 'this' })
    expect(out.query).not.toMatch(/this one/)
  })

  it('attaches seriesScope to an edit intent and still parses the edit cleanly', () => {
    const out = parseCommand('standup should be 10:00-10:30 across the whole series', NOW)
    expect(out).toMatchObject({
      kind: 'edit',
      query: 'standup',
      seriesScope: 'series',
      edit: { startMin: 10 * 60, endMin: 10 * 60 + 30 },
    })
  })

  it('does not attach a scope to a non-edit/remove ask (only edit/remove carry it)', () => {
    // "just this one" strips but has nowhere to land on a plan ask — no seriesScope
    expect(parseCommand('block thursday for the deck', NOW).seriesScope).toBeUndefined()
  })
})

describe('granular ops — resize / duplicate / relative-move (#335)', () => {
  describe('resize (duration-only, keeps the start)', () => {
    it('"make the deck 30 min longer" → a NAMED relative resize (+30), not an absolute edit', () => {
      // the bug this fixes: durEdit would drop "longer" and set 30 absolute
      expect(parseCommand('make the deck 30 min longer', NOW)).toMatchObject({
        kind: 'resize',
        query: 'deck',
        resize: { relDurationMin: 30 },
      })
    })

    it('bare "make the deck shorter" defaults to −15', () => {
      expect(parseCommand('make the deck shorter', NOW)).toMatchObject({
        kind: 'resize',
        query: 'deck',
        resize: { relDurationMin: -15 },
      })
    })

    it('"shorten the review by 15" / "extend the standup by 20" → signed relative resize', () => {
      expect(parseCommand('shorten the review by 15', NOW)).toMatchObject({
        kind: 'resize',
        query: 'review',
        resize: { relDurationMin: -15 },
      })
      expect(parseCommand('extend the standup by 20', NOW)).toMatchObject({
        kind: 'resize',
        query: 'standup',
        resize: { relDurationMin: 20 },
      })
    })

    it('"resize standup to 45" → an absolute resize', () => {
      expect(parseCommand('resize standup to 45', NOW)).toMatchObject({
        kind: 'resize',
        query: 'standup',
        resize: { durationMin: 45 },
      })
    })

    it('a name+time handle pins which one to resize', () => {
      expect(parseCommand('make the release at 19:45 30 min longer', NOW)).toMatchObject({
        kind: 'resize',
        query: 'release',
        at: '19:45',
        resize: { relDurationMin: 30 },
      })
    })

    it('a scope word carries through to the resize (recurring)', () => {
      expect(parseCommand('make the gym 15 min longer across the whole series', NOW)).toMatchObject(
        {
          kind: 'resize',
          query: 'gym',
          seriesScope: 'series',
          resize: { relDurationMin: 15 },
        }
      )
    })

    it('no regression: referent "make it longer" and absolute "make the release 45 mins" stay edits', () => {
      expect(parseCommand('make it longer', NOW).kind).toBe('edit')
      expect(parseCommand('make the release 45 mins', NOW)).toMatchObject({
        kind: 'edit',
        query: 'release',
        edit: { durationMin: 45 },
      })
      // "shorten X to N" is absolute → stays an edit, not a resize-by
      expect(parseCommand('shorten the deck to 30m', NOW)).toMatchObject({
        kind: 'edit',
        edit: { durationMin: 30 },
      })
    })
  })

  describe('duplicate (copy to another day/time)', () => {
    it('"duplicate the deck to friday" → copy with a day offset (Tue→Fri = 3)', () => {
      expect(parseCommand('duplicate the deck to friday', NOW)).toMatchObject({
        kind: 'duplicate',
        query: 'deck',
        duplicate: { toDayOffset: 3 },
      })
    })

    it('"copy the standup to tomorrow" → toDayOffset 1', () => {
      expect(parseCommand('copy the standup to tomorrow', NOW)).toMatchObject({
        kind: 'duplicate',
        query: 'standup',
        duplicate: { toDayOffset: 1 },
      })
    })

    it('a source name+time and a destination time are read separately', () => {
      expect(parseCommand('clone the release at 19:45 to monday', NOW)).toMatchObject({
        kind: 'duplicate',
        query: 'release',
        at: '19:45',
        duplicate: { toDayOffset: 6 }, // Tue → next Mon
      })
      expect(parseCommand('duplicate the deck to friday at 9', NOW)).toMatchObject({
        kind: 'duplicate',
        query: 'deck',
        duplicate: { toDayOffset: 3, toStartMin: 9 * 60 },
      })
    })

    it('"copy the deck" with no destination carries an empty target (executor auto-places)', () => {
      const out = parseCommand('copy the deck', NOW)
      expect(out).toMatchObject({ kind: 'duplicate', query: 'deck' })
      expect(out.duplicate).toEqual({})
    })

    it('a referent source works too: "duplicate it to friday"', () => {
      expect(parseCommand('duplicate it to friday', NOW)).toMatchObject({
        kind: 'duplicate',
        query: '@referent',
        duplicate: { toDayOffset: 3 },
      })
    })
  })

  describe('relative-move (no absolute time)', () => {
    it('bare "push the deck later" → relmove later (no amount)', () => {
      expect(parseCommand('push the deck later', NOW)).toMatchObject({
        kind: 'relmove',
        query: 'deck',
        relmove: { direction: 'later' },
      })
    })

    it('"move it earlier" → relmove earlier on the referent', () => {
      expect(parseCommand('move it earlier', NOW)).toMatchObject({
        kind: 'relmove',
        query: '@referent',
        relmove: { direction: 'earlier' },
      })
    })

    it('"move the deck to the next free slot" → relmove next_free', () => {
      expect(parseCommand('move the deck to the next free slot', NOW)).toMatchObject({
        kind: 'relmove',
        query: 'deck',
        relmove: { direction: 'next_free' },
      })
    })

    it('"push the deck to the next day" / "bump the report a day later" → relmove next_day', () => {
      expect(parseCommand('push the deck to the next day', NOW)).toMatchObject({
        kind: 'relmove',
        query: 'deck',
        relmove: { direction: 'next_day' },
      })
      expect(parseCommand('bump the report a day later', NOW)).toMatchObject({
        kind: 'relmove',
        query: 'report',
        relmove: { direction: 'next_day' },
      })
    })

    it('no regression: an amount keeps it a move, an absolute destination stays a move', () => {
      expect(parseCommand('move the deck 15 min later', NOW)).toMatchObject({
        kind: 'move',
        query: 'deck',
        relStartMin: 15,
      })
      expect(parseCommand('move the deck to thursday at 9', NOW).kind).toBe('move')
    })
  })
})

describe('remember — energy-fit standing rules (#321)', () => {
  it('"remember batch my admin" → the canonical admin-batch ordering rule', () => {
    expect(parseCommand('remember batch my admin', NOW)).toEqual({
      kind: 'remember',
      pref: { kind: 'ordering', match: 'admin', value: 'batch', stated: 'batch my admin' },
    })
  })

  it('"remember keep admin quick and dusted" → the same batch rule', () => {
    expect(parseCommand('remember keep admin quick and dusted', NOW).pref).toMatchObject({
      kind: 'ordering',
      match: 'admin',
      value: 'batch',
    })
  })

  it('"remember I do deep work anytime" → the deep-work flexibility rule', () => {
    expect(parseCommand('remember I do deep work anytime', NOW).pref).toMatchObject({
      kind: 'flexibility',
      match: 'deep work',
      value: 'anytime',
    })
  })

  it('"remember don\'t gate my mornings" → the same deep-work flexibility rule', () => {
    expect(parseCommand("remember don't gate my mornings", NOW).pref).toMatchObject({
      kind: 'flexibility',
      match: 'deep work',
      value: 'anytime',
    })
  })
})

describe('inbox capture lead-ins (#348)', () => {
  it('“add X to my list/inbox” captures just X', () => {
    expect(parseCommand('add milk to my list', NOW)).toMatchObject({
      kind: 'capture',
      title: 'milk',
    })
    expect(parseCommand('add call the bank to my inbox', NOW)).toMatchObject({
      kind: 'capture',
      title: 'call the bank',
    })
  })
  it('“remind me to/about X” captures just X (strips the lead-in)', () => {
    expect(parseCommand('remind me to call the plumber', NOW)).toMatchObject({
      kind: 'capture',
      title: 'call the plumber',
    })
    expect(parseCommand('remind me about the renewal', NOW)).toMatchObject({
      kind: 'capture',
      title: 'renewal', // cleanTitle strips the leading article
    })
  })
  it('never swallows a timed plan or a list readout', () => {
    // no "…to my list" tail → a timed ask stays the plan path, not the inbox
    expect(parseCommand('add lunch at 1pm', NOW).kind).not.toBe('capture')
    // a read-only readout is never a capture
    expect(parseCommand('list my blocks', NOW).kind).toBe('list')
  })
})

/* PLANNER slice 6: the day proposal by talk, keyless */
describe('the day proposal (PLANNER slice 6)', () => {
  const ask = (t: string) => parseCommand(t, NOW)
  it('"plan my day", "shape tomorrow" and "set up thursday" set the day', () => {
    expect(ask('plan my day')).toEqual({
      kind: 'proposeDay',
      proposeDay: { dayOffset: 0, apply: true },
    })
    expect(ask('plan out today')).toEqual({
      kind: 'proposeDay',
      proposeDay: { dayOffset: 0, apply: true },
    })
    expect(ask('shape tomorrow')).toEqual({
      kind: 'proposeDay',
      proposeDay: { dayOffset: 1, apply: true },
    })
    expect(ask('set up thursday')).toEqual({
      kind: 'proposeDay',
      proposeDay: { dayOffset: 2, apply: true },
    })
  })
  it('"propose today" and a chip\'s "propose today again" offer it', () => {
    expect(ask('propose today')).toEqual({
      kind: 'proposeDay',
      proposeDay: { dayOffset: 0, apply: false },
    })
    expect(ask('propose tomorrow again')).toEqual({
      kind: 'proposeDay',
      proposeDay: { dayOffset: 1, apply: false },
    })
  })
  it('"plan my week" stays the weekly ritual\'s ask', () => {
    expect(ask('plan my week').kind).not.toBe('proposeDay')
  })
  it('"plan my day: paperwork 1h, call the bank, gym" sets the day and carries every task, none dropped', () => {
    expect(ask('plan my day: paperwork 1h, call the bank, gym')).toEqual({
      kind: 'proposeDay',
      proposeDay: { dayOffset: 0, apply: true },
      places: [
        { title: 'paperwork', tag: 'private', durationMin: 60, protected: true },
        { title: 'call the bank', tag: 'work', protected: true },
        { title: 'gym', tag: 'health', protected: true }, // fitness is health (task 103)
      ],
    })
    /* each task takes the tag the classifier gives it anywhere; a time,
       "and" between two timed tasks, a dash and another day word read the
       same way */
    expect(ask('shape tomorrow - deck review at 3pm and reading 30m')).toEqual({
      kind: 'proposeDay',
      proposeDay: { dayOffset: 1, apply: true },
      places: [
        { title: 'deck review', tag: 'work', startMin: 15 * 60, protected: true },
        { title: 'reading', tag: 'private', durationMin: 30, protected: true },
      ],
    })
  })

  it('" and " splits braindump tasks only when each side carries its own time or length', () => {
    const titles = (t: string) => (ask(t) as { places: { title: string }[] }).places
    /* two timed tasks: two */
    expect(titles('plan my day: gym 1h and paperwork 30m')).toEqual([
      { title: 'gym', tag: 'health', durationMin: 60, protected: true },
      { title: 'paperwork', tag: 'private', durationMin: 30, protected: true },
    ])
    /* one task whose name holds "and": one */
    expect(titles('plan my day: call mom and dad')).toEqual([
      { title: 'call mom and dad', tag: 'work', protected: true },
    ])
    expect(titles('plan my day: lunch and learn 12:00')).toEqual([
      { title: 'lunch and learn', tag: 'private', startMin: 12 * 60, protected: true },
    ])
    /* commas, new lines and "then" split as a list does */
    expect(titles('plan my day: gym then paperwork\ncall the bank').map((p) => p.title)).toEqual([
      'gym',
      'paperwork',
      'call the bank',
    ])
  })
})

/* A time range the owner states lands where it says: each form, on today,
   tomorrow, a weekday and a date, with and without "for <title>". Read as
   { dayKey, startMin, endMin, title } from NOW (Tuesday, June 9, 9:40).
   Before task 71's fix every case in this table read wrong (64 of 64): the
   range forms lost their time or kept it in the title, and the verbless
   forms went to chat or to the inbox.
   Already right then: a start with "at" behind the verb, pinned below as
   the two "already right" cases. The last case here, words that only look
   like a time, read right before and after. */
describe('the keyless floor reads a stated time where it says', () => {
  const keyOf = (offset = 0) => dayKey(new Date(2026, 5, 9 + offset))
  const landed = (text: string) => {
    const out = parseCommand(text, NOW)
    return out.kind === 'plan'
      ? out.places!.map((p) => ({
          dayKey: keyOf(p.dayOffset),
          startMin: p.startMin,
          endMin: p.startMin! + (p.durationMin ?? 60),
          title: p.title,
        }))
      : out
  }
  const DAYS: [string, string][] = [
    ['today', keyOf(0)],
    ['tomorrow', keyOf(1)],
    ['friday', keyOf(3)],
    ['on june 15', keyOf(6)],
  ]
  /* the form, where the title goes ("…" before the day, or "for" after it), the span */
  const FORMS: [string, number, number][] = [
    ['block 14:00 to 15:00', 840, 900],
    ['14:00-15:00', 840, 900],
    ['from 2 to 3pm', 840, 900],
    ['2pm to 3:30pm', 840, 930],
    ['at 14:00 for 1h', 840, 900],
    ['1h at 2pm', 840, 900],
    ['14-15', 840, 900],
  ]
  const TABLE = FORMS.flatMap(([form, startMin, endMin]) =>
    DAYS.flatMap(([day, key]) => [
      [`${form} ${day} for paperwork`, key, startMin, endMin] as const,
      [`${form} paperwork ${day}`, key, startMin, endMin] as const,
    ])
  )
  it.each(TABLE)('"%s" -> %s %i-%i paperwork', (text, key, startMin, endMin) => {
    expect(landed(text)).toEqual([{ dayKey: key, startMin, endMin, title: 'paperwork' }])
  })

  it.each([
    ['block 1h at 2pm for paperwork', keyOf(0), 840, 900],
    ['block paperwork at 14:00 friday', keyOf(3), 840, 900],
  ] as const)('already right before the fix: "%s" -> %s %i-%i', (text, key, startMin, endMin) => {
    expect(landed(text)).toEqual([{ dayKey: key, startMin, endMin, title: 'paperwork' }])
  })

  it.each([
    ['block 12pm to 1pm for lunch', 720, 780, 'lunch'],
    ['block 12am to 1am for backup', 0, 60, 'backup'],
    ['block backup at 12am for 1h', 0, 60, 'backup'],
    ['block review at 12pm for 30m', 720, 750, 'review'],
    ['block 11-1 for lunch', 660, 780, 'lunch'],
    ['block 20th of june 9:00-10:00 for taxes', 540, 600, 'taxes'],
  ] as const)(
    '12 am, 12 pm, a bare range and a day-month date: "%s"',
    (text, startMin, endMin, title) => {
      const [p] = landed(text) as {
        dayKey: string
        startMin: number
        endMin: number
        title: string
      }[]
      expect({ startMin: p.startMin, endMin: p.endMin, title: p.title }).toEqual({
        startMin,
        endMin,
        title,
      })
    }
  )

  it('a range past midnight runs into the next day, one piece on each', () => {
    expect(landed('block 23:00 to 01:00 tomorrow for deploy')).toEqual([
      { dayKey: keyOf(1), startMin: 1380, endMin: 1440, title: 'deploy' },
      { dayKey: keyOf(2), startMin: 0, endMin: 60, title: 'deploy' },
    ])
  })

  it('an end before the start by more than half a day is asked about, in one line', () => {
    expect(parseCommand('block 15:00 to 14:00 today for paperwork', NOW)).toEqual({
      kind: 'chat',
      reply:
        '"15:00 to 14:00" ends before it starts. Did you mean 14:00–15:00? "block 14:00 to 15:00 for paperwork" puts it there.',
    })
  })

  it('words that only look like a date or a range stay the title', () => {
    expect(parseCommand('block 3 marbles', NOW).places![0].title).toBe('3 marbles')
    expect(parseCommand('block 1-2h for reading', NOW).places![0]).toMatchObject({
      title: 'reading',
      durationMin: 120,
    })
    expect(parseCommand('block 1-2h for reading', NOW).places![0].startMin).toBeUndefined()
  })
})

/* Near misses (review of #287): phrasings next to the forms above, each read
   as [dayOffset, startMin, durationMin, title] from NOW (Tuesday, June 9).
   Each row states the reading meant; the PR says which rows read wrong at
   b011598 and on the RC. */
describe('the keyless floor reads the near misses as meant', () => {
  const read = (text: string) => {
    const out = parseCommand(text, NOW)
    return out.kind === 'plan'
      ? out.places!.map((p) => [
          p.dayOffset ?? null,
          p.startMin ?? null,
          p.durationMin ?? null,
          p.title,
        ])
      : out.kind
  }
  const today = new Date(2026, 5, 9).getTime()
  const on = (m: number, d: number) =>
    Math.round((new Date(2027, m - 1, d).getTime() - today) / 864e5)

  it.each([
    ['block 2-3 hours for the deck', [[null, null, 180, 'deck']]],
    ['block 2 to 3 hours for review', [[null, null, 180, 'review']]],
    ['block 5 to 7 minutes for stretching', [[null, null, 7, 'stretching']]],
  ] as const)('a length with a unit after a space stays a length: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['block 14:00 to 15:00 june 12 for paperwork', [[3, 840, 60, 'paperwork']]],
    ['14:00-15:00 june 15 paperwork', [[6, 840, 60, 'paperwork']]],
    ['block 9:30 may 3 for gardening', [[on(5, 3), 570, null, 'gardening']]],
  ] as const)('a date right after a clock time is read: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['block 10am to 2 for deep work', [[null, 600, 240, 'deep work']]],
    ['block 9am to 1 for deep work', [[null, 540, 240, 'deep work']]],
    ['block 11:30 to 1 for lunch', [[null, 690, 90, 'lunch']]],
    ['block 10pm to 11 for reading', [[null, 1320, 60, 'reading']]],
    [
      'block 9pm to 2 for deploy',
      [
        [null, 1260, 180, 'deploy'],
        [1, 0, 120, 'deploy'],
      ],
    ],
  ] as const)('a bare end hour is the half of the day after the start: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    [
      'block 7 to 1 for the party',
      [
        [null, 1140, 300, 'party'],
        [1, 0, 60, 'party'],
      ],
    ],
    ['block 22:00 to 0:00 for deploy', [[null, 1320, 120, 'deploy']]],
    ['block 11pm to 12am for deploy', [[null, 1380, 60, 'deploy']]],
  ] as const)('every piece ends by midnight: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['block 1h at 9 may run long', [[null, 540, 60, 'may run long']]],
    ['block 1h at 9 may 3 for gardening', [[on(5, 3), 540, 60, 'gardening']]],
    ['block 1h on 9 may for gardening', [[on(5, 9), null, 60, 'gardening']]],
    ['block the 9th of may for gardening', [[on(5, 9), null, null, 'gardening']]],
  ] as const)(
    '"may" after a number is a month with "on", an ordinal or "of": "%s"',
    (text, want) => {
      expect(read(text)).toEqual(want)
    }
  )

  it.each([
    ['block 2pm today for paperwork', [[0, 840, null, 'paperwork']]],
    ['block 14:00 for paperwork', [[null, 840, null, 'paperwork']]],
    ['block paperwork 2pm tomorrow', [[1, 840, null, 'paperwork']]],
    ['block 9:30am tomorrow for standup', [[1, 570, null, 'standup']]],
  ] as const)('one clock time said without "at" is the start: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['block 1h for the 3pm call prep', [[null, null, 60, '3pm call prep']]],
    ['block deck 3h in the background due 1pm', [[null, null, 180, 'deck']]],
    ['block paperwork before 5pm', [[null, null, null, 'paperwork before 5pm']]],
  ] as const)(
    'a time in the title, or after due or before, keeps its meaning: "%s"',
    (text, want) => {
      expect(read(text)).toEqual(want)
    }
  )

  it.each([
    'shift the deck to 3-4',
    'shift the deck to 3pm-4pm',
    'read chapters 2-3 tonight',
    'review pages 10-12',
  ])(
    'without a verb, a range after "to" or plain numbers inside the words go to the inbox: "%s"',
    (text) => {
      expect(read(text)).toBe('capture')
    }
  )
})

/* Task 73: the first sentences owners type, read keyless (board 3420; rulings
   3509 and 3687). The store tests in keyless-floor-73.test.ts follow each one
   through to the week. */
describe('task 73: what owners type first', () => {
  it('a bare "forget that" or "forget it" asks which rule to let go', () => {
    expect(parseCommand('forget that', NOW)).toEqual({ kind: 'forget' })
    expect(parseCommand('forget it', NOW)).toEqual({ kind: 'forget' })
    expect(parseCommand('forget lunch', NOW)).toEqual({
      kind: 'forget',
      forget: { match: 'lunch' },
    })
  })

  it.each(['work is my top priority', 'work matters most', 'work comes first'])(
    '"%s" puts work first, as said',
    (text) => {
      expect(parseCommand(text, NOW)).toEqual({
        kind: 'priorities',
        priorities: { op: 'move', match: 'work', to: 1 },
      })
    }
  )

  it('"put work first" is the same move, read from a rank said alone', () => {
    expect(parseCommand('put work first', NOW)).toEqual({
      kind: 'priorities',
      priorities: { op: 'move', match: 'work', to: 1, named: false },
    })
  })

  it.each(['partner time', 'personal time', 'family time'])('"%s" is personal time', (title) => {
    expect(parseCommand(`plan ${title} 2h tomorrow`, NOW).places![0]).toMatchObject({
      title,
      tag: 'private',
    })
  })

  it('"next friday" said on a Friday is a week on, with "next" out of the title (ruling 3509)', () => {
    const at = (y: number, m: number, d: number) => new Date(y, m - 1, d, 10)
    const read = (text: string, now: Date) => parseCommand(text, now).places![0]
    /* said on Friday 1 January 2027: Friday 8 January */
    expect(read('block review next friday at 14:00', at(2027, 1, 1))).toEqual(
      expect.objectContaining({ title: 'review', dayOffset: 7, startMin: 840, aWeekOn: true })
    )
    /* on any other day it is the coming Friday, as the parser read it before:
       Thursday 31 December -> tomorrow, Monday 28 December -> Friday 1 January */
    for (const [now, offset] of [
      [at(2026, 12, 31), 1],
      [at(2026, 12, 28), 4],
    ] as const) {
      const p = read('block review next friday at 14:00', now)
      expect([p.title, p.dayOffset, p.aWeekOn]).toEqual(['review', offset, undefined])
    }
    /* a plain "friday" said on a Friday is today */
    expect(read('block review friday at 14:00', at(2027, 1, 1)).dayOffset).toBe(0)
  })

  it('"add" asks for a new block, "block" may reuse one by the name (ruling 3687)', () => {
    expect(parseCommand('add paperwork 1h tomorrow', NOW).places![0].fresh).toBe(true)
    expect(parseCommand('block paperwork 1h tomorrow', NOW).places![0].fresh).toBeUndefined()
  })
})

/* Ruling 3988 (reviewer-gate's yellow on #287, 3984): a dot before the
   minutes with am/pm, a bare single hour, and the root tags (day-one table,
   board 4032: A-tags). From NOW, Tuesday, June 9. */
describe('ruling 3988: a dotted time, a bare hour, and the root tags', () => {
  const read = (text: string) =>
    parseCommand(text, NOW).places!.map((p) => [
      p.dayOffset ?? null,
      p.startMin ?? null,
      p.durationMin ?? null,
      p.title,
      p.halfDay ?? false,
    ])

  it.each([
    ['block paperwork at 2.30pm', [[null, 870, null, 'paperwork', false]]],
    ['block 2.30pm today for paperwork', [[0, 870, null, 'paperwork', false]]],
    ['block 2.30pm to 3.30pm for paperwork', [[null, 870, 60, 'paperwork', false]]],
  ] as const)('a dot before the minutes, with am/pm, is a clock time: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['block gym at 7', [[null, 1140, null, 'gym', true]]],
    ['block paperwork tomorrow at 4', [[1, 960, null, 'paperwork', true]]],
    ['block review at 1 for 30m', [[null, 780, 30, 'review', true]]],
  ] as const)('a bare hour from 1 to 7 is the afternoon, marked as a guess: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['block paperwork at 9', [[null, 540, null, 'paperwork', false]]],
    ['block lunch at 12', [[null, 720, null, 'lunch', false]]],
    ['block paperwork at 7am', [[null, 420, null, 'paperwork', false]]],
  ] as const)('an hour from 8, or am/pm, reads as said: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each(['fitness', 'workout', 'exercise', 'partner time', 'personal time'])(
    '%s is personal, never work',
    (title) => {
      expect(inferTag(title)).not.toBe('work')
    }
  )
})

/* Round of #287 (round-287.md, item 1): a polite lead-in before the block
   verb reads as the verb form. From NOW, Tuesday, June 9. */
describe('round of #287: a polite ask is the ask', () => {
  const read = (text: string) => {
    const out = parseCommand(text, NOW)
    return out.kind === 'plan'
      ? out.places!.map((p) => [
          p.dayOffset ?? null,
          p.startMin ?? null,
          p.durationMin ?? null,
          p.title,
        ])
      : out.kind
  }

  it.each([
    ['may I block 14:00 to 15:00 for paperwork', [[null, 840, 60, 'paperwork']]],
    ['can I block 14:00 to 15:00 for paperwork', [[null, 840, 60, 'paperwork']]],
    ['please block 14:00 to 15:00 for paperwork', [[null, 840, 60, 'paperwork']]],
    ['can you block 2pm today for paperwork', [[0, 840, null, 'paperwork']]],
    ['could you schedule paperwork tomorrow at 10', [[1, 600, null, 'paperwork']]],
    ['I want to block paperwork tomorrow at 10', [[1, 600, null, 'paperwork']]],
    ["I'd like to add paperwork at 14:00 tomorrow", [[1, 840, null, 'paperwork']]],
    ["let's plan paperwork tomorrow at 10", [[1, 600, null, 'paperwork']]],
  ] as const)('"%s" reads as the verb form', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it('"may I block 14:00 to 15:00" reads exactly as "block 14:00 to 15:00" does', () => {
    expect(parseCommand('may I block 14:00 to 15:00', NOW)).toEqual(
      parseCommand('block 14:00 to 15:00', NOW)
    )
  })

  it.each([
    ["may I ask what's on at 14:00", 'capture'],
    ['can you believe it is 15:00', 'chat'],
  ] as const)('guard: "%s" keeps its reading', (text, kind) => {
    expect(read(text)).toBe(kind)
  })
})

/* Review of #292 (comment 8211830465): a stated morning, a question, the
   personal phrases, and "at 2.30". Each row was red on 0a291dd. */
describe('review of #292: a stated morning, a question, and the phrases', () => {
  const read = (text: string) =>
    parseCommand(text, NOW).places!.map((p) => [
      p.dayOffset ?? null,
      p.startMin ?? null,
      p.durationMin ?? null,
      p.title,
      p.halfDay ?? false,
    ])

  it.each([
    ['block gym at 7 tomorrow morning', [[1, 420, null, 'gym', false]]],
    ['block gym at 6 in the morning', [[null, 360, null, 'gym', false]]],
    ['block gym at 6 this morning', [[null, 360, null, 'gym', false]]],
    ['block gym at 7 a.m.', [[null, 420, null, 'gym', false]]],
  ] as const)('a stated morning is the morning: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['block paperwork at 2.30', [[null, 870, null, 'paperwork', true]]],
    ['block paperwork at 4:30', [[null, 990, null, 'paperwork', true]]],
    ['block paperwork tomorrow at 1.15', [[1, 795, null, 'paperwork', true]]],
    ['block paperwork at 9.30', [[null, 570, null, 'paperwork', false]]],
  ] as const)('a time with minutes from 1 to 7 reads as a bare hour does: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['block paperwork at 4:30am', [[null, 270, null, 'paperwork', false]]],
    ['block gym at 7 in the evening', [[null, 1140, null, 'gym', true]]],
  ] as const)('guard: "%s" keeps its reading', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    'what matters most',
    'what comes first',
    'who comes first',
    'nothing matters most',
    'does work come first',
    'what is my top priority',
    'it comes first',
  ])('a question or a pronoun moves no priority: "%s"', (text) => {
    const out = parseCommand(text, NOW)
    expect(out.kind === 'priorities' ? out.priorities!.op : out.kind).not.toBe('move')
  })

  it('guard: "family comes first" still puts family first', () => {
    expect(parseCommand('family comes first', NOW)).toEqual({
      kind: 'priorities',
      priorities: { op: 'move', match: 'family', to: 1 },
    })
  })

  it.each(['partner meeting', 'personal development plan', 'partner review'])(
    '"%s" is work',
    (title) => {
      expect(inferTag(title)).toBe('work')
    }
  )

  it.each([
    'partner time',
    'personal time',
    'me time',
    'me-time',
    'time with my partner',
    'time with partner',
  ])('"%s" is personal', (title) => {
    expect(inferTag(title)).toBe('private')
  })
})

/* Review of #292 at c86bc85 (comment 8212802202) and ruling 4329: a time
   written another way, and a lead-in on a question. Each row was red on
   c86bc85, or is a guard kept with it. */
describe('review of #292, round 2: the same time written another way, a lead-in on a question', () => {
  const read = (text: string) => {
    const out = parseCommand(text, NOW)
    return out.kind === 'plan'
      ? out.places!.map((p) => [
          p.dayOffset ?? null,
          p.startMin ?? null,
          p.durationMin ?? null,
          p.title,
          p.halfDay ?? false,
        ])
      : out.kind
  }

  it.each([
    ['add gym at 07:30', [[null, 450, null, 'gym', false]]],
    ['block gym at 06:15 tomorrow', [[1, 375, null, 'gym', false]]],
    ['add gym at 05:00', [[null, 300, null, 'gym', false]]],
  ] as const)('a zero-padded hour is said as meant: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['schedule run at 7:30 a.m.', [[null, 450, null, 'run', false]]],
    ['add run tomorrow at 6:45 a.m.', [[1, 405, null, 'run', false]]],
    ['add paperwork at 2.30 a.m.', [[null, 150, null, 'paperwork', false]]],
    ['block paperwork at 2.30 a.m.', [[null, 150, null, 'paperwork', false]]],
    ['block gym at 7 p.m.', [[null, 1140, null, 'gym', false]]],
    /* verbless: placed at the morning time said (task 93), at no evening time */
    ['run tomorrow at 6:45 a.m.', [[1, 405, null, 'run', false]]],
    ['paperwork at 2.30 a.m.', [[null, 150, null, 'paperwork', false]]],
  ] as const)('a.m. and p.m. with dots read as am and pm: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  it.each([
    ['can I add something?', 'chat'],
    ['can you schedule something for me', 'chat'],
    ['could you block some time for me tomorrow', 'chat'],
    ['can I block tomorrow afternoon?', 'chat'],
    ['can you add up my hours this week', 'chat'],
    ['can I plan around the dentist at 3?', 'chat'],
    ['can you add a reminder to call mum', 'chat'],
    ['please add eggs', 'capture'],
    /* the wider lead-ins on a question */
    ['would you add something?', 'chat'],
    ['will you plan around the dentist at 3?', 'chat'],
    ['hey can you add up my hours this week', 'chat'],
    ['ok can I block tomorrow afternoon?', 'chat'],
    ['please can you schedule something for me', 'capture'],
    ['pls add something', 'capture'],
    ['I want to block 1h for paperwork tomorrow', 'capture'],
    ["I'd like to add paperwork 1h tomorrow", 'capture'],
  ] as const)(
    'a lead-in with no real title and time reads as it did before: "%s"',
    (text, kind) => {
      expect(read(text)).toBe(kind)
    }
  )

  it.each([
    ['can you add gym at 7 tomorrow?', [[1, 1140, null, 'gym', true]]],
    ['can we block 14:00 to 15:00 for review', [[null, 840, 60, 'review', false]]],
    ['I need to block paperwork at 10', [[null, 600, null, 'paperwork', false]]],
    ['I would like to add gym at 18:00', [[null, 1080, null, 'gym', false]]],
    ['may I block 14:00 to 15:00 for paperwork', [[null, 840, 60, 'paperwork', false]]],
    ['could we block 14:00 to 15:00 for review', [[null, 840, 60, 'review', false]]],
    ['would you block 14:00 to 15:00 for review', [[null, 840, 60, 'review', false]]],
    ['will you schedule review at 10?', [[null, 600, null, 'review', false]]],
    ['please can you add gym at 18:00', [[null, 1080, null, 'gym', false]]],
    ['pls add gym at 18:00', [[null, 1080, null, 'gym', false]]],
    ['ok add gym at 18:00 tomorrow', [[1, 1080, null, 'gym', false]]],
    ['can you block out 14:00 to 15:00 for review', [[null, 840, 60, 'review', false]]],
  ] as const)('a lead-in before a real title and a time is the ask: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })
})

/* Review of #292 at aab12ed (comment 8213874516) and the manager's ruling
   4473: the table of spellings one time comes in (space or none, dots or
   none, caps, zero pad), and one lead-in as a statement, a question and a
   choice. Written before the fix. */
describe('review of #292, round 3: the spelling table and the lead-in table', () => {
  const read = (text: string) => {
    const out = parseCommand(text, NOW)
    return out.kind === 'plan'
      ? out.places!.map((p) => [p.dayOffset ?? null, p.startMin ?? null, p.title])
      : out.kind
  }

  it.each([
    ['7:30pm', 1170],
    ['7:30 pm', 1170],
    ['7:30p.m.', 1170],
    ['7:30 p.m.', 1170],
    ['7:30 P.M.', 1170],
    ['7:30PM', 1170],
    ['7.30pm', 1170],
    ['7.30 p.m.', 1170],
    ['7pm', 1140],
    ['7 pm', 1140],
    ['7p.m.', 1140],
    ['7 p.m.', 1140],
    ['7P.M.', 1140],
    ['7:30a.m.', 450],
    ['7:30 a.m.', 450],
    ['7a.m.', 420],
    ['7 a.m.', 420],
    ['07:30', 450],
    ['07:30pm', 1170],
    ['19:30', 1170],
  ] as const)('"add gym at %s" holds %i, titled gym', (time, start) => {
    expect(read(`add gym at ${time}`)).toEqual([[null, start, 'gym']])
  })

  it('a glued p.m. with a day after it keeps both', () => {
    expect(read('add gym at 7:30p.m. tomorrow')).toEqual([[1, 1170, 'gym']])
  })

  it.each([
    /* one lead-in: a statement, a question, a choice */
    ['can you add gym at 6pm', [[null, 1080, 'gym']]],
    ['can you add gym at 6pm?', [[null, 1080, 'gym']]],
    ['can you add gym at 6pm or 7pm?', 'chat'],
    /* a choice, or a second clause after the time, is a question (ruling 4473) */
    ['can I add gym at 6pm or is the afternoon full?', 'chat'],
    ['can you add a meeting at 3pm or 4pm?', 'chat'],
    ['can you schedule gym at 6pm tomorrow, or is that too late?', 'chat'],
    ['could you add gym at 6pm if the evening is free?', 'chat'],
    ['can you add gym at 6pm so I can rest?', 'chat'],
    /* a time, a day or a length after a comma is the same ask (review of b68569f) */
    ['can you add deep work tomorrow at 9, 2 hours', [[1, 540, 'deep work']]],
    ['can you add gym at 6pm, tomorrow', [[1, 1080, 'gym']]],
    ['can you add gym at 6pm, 1h', [[null, 1080, 'gym']]],
    ['can you add gym at 6pm, 45 mins', [[null, 1080, 'gym']]],
    ['can you add gym tomorrow, at 6pm', [[1, 1080, 'gym']]],
    /* the plain ask too: the day after the comma is the block's (b68569f: today) */
    ['add gym at 6pm, tomorrow', [[1, 1080, 'gym']]],
    /* and the near misses: more than a spec after the comma is a second clause */
    ['can you add gym at 6pm, then remind me', 'chat'],
    ['can you add gym at 6pm, tomorrow is busy', 'chat'],
    ['can you add gym at 6pm, 2 hours if possible', 'chat'],
  ] as const)('a lead-in as a statement, a question or a choice: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })

  /* review of #292 at b0a4772: a part joins only what the parser reads in it,
     and the length is checked wherever the ask says one */
  const withLen = (text: string) => {
    const out = parseCommand(text, NOW)
    return out.kind === 'plan'
      ? out.places!.map((p) => [
          p.dayOffset ?? null,
          p.startMin ?? null,
          p.durationMin ?? null,
          p.title,
        ])
      : out.kind
  }
  it.each([
    /* the six rows of the review */
    ['add gym at 6pm, for 45 mins', [[null, 1080, 45, 'gym']]],
    ['add gym at 6pm for 45 mins', [[null, 1080, 45, 'gym']]],
    ['add lunch at 12, for an hour', [[null, 720, 60, 'lunch']]],
    ['add gym at 6pm, next week', [[null, 1080, null, 'gym']]],
    ['block focus 9-11, 1-3', [[null, 540, 120, 'focus']]],
    ['block deep work at 9, 10 and 11', [[null, 540, null, 'deep work']]],
    /* the lengths the earlier rows said, now checked */
    ['can you add gym at 6pm, 45 mins', [[null, 1080, 45, 'gym']]],
    ['can you add gym at 6pm, 1h', [[null, 1080, 60, 'gym']]],
    ['can you add deep work tomorrow at 9, 2 hours', [[1, 540, 120, 'deep work']]],
    /* the nearby phrasings */
    ['add lunch at 12 for an hour', [[null, 720, 60, 'lunch']]],
    ['add lunch at 12, for half an hour', [[null, 720, 30, 'lunch']]],
    ['add gym at 6pm, 2 hrs', [[null, 1080, 120, 'gym']]],
    ['add gym at 6pm, for 1 hour', [[null, 1080, 60, 'gym']]],
    ['add gym at 6pm, for 30 minutes', [[null, 1080, 30, 'gym']]],
    ['add gym at 6pm, on friday', [[3, 1080, null, 'gym']]],
    ['add gym, tomorrow at 6pm', [[1, 1080, null, 'gym']]],
    ['add gym at 6, in the morning', [[null, 360, null, 'gym']]],
    ['add gym at 6pm, tomorrow, 45 mins', [[1, 1080, 45, 'gym']]],
  ] as const)('a part after a comma joins only what the parser reads: "%s"', (text, want) => {
    expect(withLen(text)).toEqual(want)
  })

  /* review of #292 at 0acf6fe: a length takes its "of" with it, and "the one
     hour …" is a name */
  it.each([
    ['add an hour of piano at 7pm', [[null, 1140, 60, 'piano']]],
    ['block 45 mins of stretching tomorrow', [[1, null, 45, 'stretching']]],
    ['add 30 min of yoga at 6pm', [[null, 1080, 30, 'yoga']]],
    ['add one hour of reading', [[null, null, 60, 'reading']]],
    ['add half an hour of email at 3', [[null, 900, 30, 'email']]],
    ['add the one hour challenge at 5pm', [[null, 1020, null, 'one hour challenge']]],
    ['add the one hour challenge', [[null, null, null, 'one hour challenge']]],
    /* the nearby rows keep their reading */
    ['gym for one hour at 6pm', [[null, 1080, 60, 'gym']]],
    ['add an hour long call at 4pm', [[null, 960, 60, 'long call']]],
  ] as const)('a length leaves the title whole: "%s"', (text, want) => {
    expect(withLen(text)).toEqual(want)
  })

  it.each([
    ['can you add gym at 6pm please?', [[null, 1080, 'gym']]],
    ['add gym at 6pm please', [[null, 1080, 'gym']]],
    ['add gym at 6pm pls', [[null, 1080, 'gym']]],
    ['add gym at 6pm, thanks', [[null, 1080, 'gym']]],
    ['can I add gym at 6pm to the calendar?', [[null, 1080, 'gym']]],
    ['add gym at 6pm to my calendar', [[null, 1080, 'gym']]],
    ['block review at 10 on my calendar', [[null, 600, 'review']]],
    ['add gym in my calendar at 6pm', [[null, 1080, 'gym']]],
    ['add gym to my diary at 6pm', [[null, 1080, 'gym']]],
    /* "in my diary" can be what the block is about */
    ['add write in my diary at 9pm', [[null, 1260, 'write in my diary']]],
    /* the same words outside a block's title read as before */
    ['what is on my calendar today', 'list'],
    ['move paperwork to the week after', 'move'],
  ] as const)('a tail is out of the title on both paths: "%s"', (text, want) => {
    expect(read(text)).toEqual(want)
  })
})
