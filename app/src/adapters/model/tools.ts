/* Provider-neutral tool registry + dispatcher. Every conversational provider
   (Anthropic, OpenAI, …) advertises exactly these tools and routes calls
   through runTool — one schema, one executor path, identical behavior. */

import type { ToolExecutor } from './types'
import { gate } from './webGate'
import { tapOffer as tap, type OfferHost } from './offerTap'
export { offerDone } from './webGate'
import { normalizeRrule, type Rrule } from '../../domain/recurrence'
import {
  CLEAR_SCOPES,
  PREF_KINDS,
  type ClearScope,
  type PlanMode,
  type PrefKind,
} from '../../domain/types'
import { normalizeSpec, PLANNER_KINDS, specValueText } from '../../domain/planPrefs'
import { clampInt, optInt, parseListDay } from './ruleArgs'

/** A model's loose `recurrence` arg → a clean Rrule, or undefined. The byday
    arrives as a CSV ("MO,WE") here; normalizeRrule wants an array, so split
    first, then let it validate freq/interval/byday/until/count (#159). */
function parseRecurrence(raw: unknown): Rrule | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const o = raw as Record<string, unknown>
  const byday =
    typeof o.byday === 'string' ? o.byday.split(',') : Array.isArray(o.byday) ? o.byday : []
  return normalizeRrule({ ...o, byday }) ?? undefined
}

/** A model's `at` arg (a target block's start time) → a trimmed string or
    undefined. The executor's own clock parser (prefs.parseTimeValue) is the
    single authority on the value; here we only reject empties (#334). */
function atArg(raw: unknown): string | undefined {
  return typeof raw === 'string' && raw.trim() ? raw.trim() : undefined
}

/** A model's recurring-edit `scope` arg (#343) → one of the three scope words,
    or undefined (the executor then asks with chips on a series block). */
function recurScope(raw: unknown): 'this' | 'following' | 'series' | undefined {
  return raw === 'this' || raw === 'following' || raw === 'series' ? raw : undefined
}

export interface NeutralTool {
  name: string
  description: string
  parameters: Record<string, unknown> // JSON Schema (object)
}

const TAG_SCHEMA = { type: 'string', enum: ['work', 'private', 'health', 'rest'] } as const

/** #343: the recurring-edit scope for edit_block/remove_blocks (and
    move_task, task 161). Pass it only
    when the user's ask makes the scope explicit ("just this one", "from now on",
    "all of them"); omit it on a repeating block and the executor asks with
    this/following/series chips rather than guessing. */
const SCOPE_SCHEMA = {
  type: 'string',
  enum: ['this', 'following', 'series'],
  description:
    "For a recurring block only — how far the change reaches: 'this' = the one occurrence, 'following' = this and every later one (splits the series), 'series' = all of them. Omit unless the user made the scope explicit; the executor asks with chips otherwise.",
} as const

/** The plan-mode tool (#293), parameterized on the auto-offer floor: 'auto'
    offers the picker at three or more items, 'always' already at two (the
    Settings gear — mewTools() below swaps the wording; 'off' drops the tool).
    One builder so the two modes can never drift in anything but the floor. */
function proposeScenariosTool(threshold: 'three' | 'two'): NeutralTool {
  return {
    name: 'propose_scenarios',
    description:
      `Lay a multi-task ask out as named week-scenarios the user picks from — call it INSTEAD of plan_blocks when one message carries ${threshold} or more separate plannable items whose days and clock times are open ("deck, budget review, gym, inbox sweep this week"). Classify the batch into tasks and call ONCE with all of them: MEW renders 2–3 named placements as mini-week cards and the human picks; the pick places exactly the previewed blocks. Items the user pinned to an explicit day or time stay plan_blocks (their stated time is their judgment), and so does a one- or two-item ask. ` +
      `Chat-only: the week changes when the user picks. After calling it, END your turn: the pick (or their typed answer) arrives as the next user message.`,
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description:
            'One short line to sit above the cards, in your own voice ("three ways this week could hold it — pick the one that feels right"). Omit to let MEW phrase it.',
        },
        tasks: {
          type: 'array',
          description: 'The classified braindump — one entry per plannable item.',
          items: {
            type: 'object',
            properties: {
              title: {
                type: 'string',
                description:
                  'Short task title: the activity alone, with dates and times in their own fields',
              },
              tag: {
                ...TAG_SCHEMA,
                description:
                  'walks/meals/family → private; appointments → health; recovery → rest; else work',
              },
              durationMin: {
                type: 'integer',
                description:
                  'Minutes needed, when the user said so. Omit otherwise — MEW sizes the task from their own history.',
              },
              dueMin: {
                type: 'integer',
                description:
                  'Hard same-day deadline in minutes from midnight ("due by 1pm" = 780) — the task must END by then, today.',
              },
              window: {
                type: 'string',
                enum: ['morning', 'afternoon', 'evening'],
                description: "The user's stated time of day, if any — every scenario honors it.",
              },
            },
            required: ['title', 'tag'],
            additionalProperties: false,
          },
        },
      },
      required: ['tasks'],
      additionalProperties: false,
    },
  }
}

export const MEW_TOOLS: NeutralTool[] = [
  {
    name: 'plan_blocks',
    description:
      'Place new time blocks on the week and/or protect windows as free, when the user asks to schedule, block, hold, add, or keep time free. One call carries the whole ask: count the items they named and include every one. Distinct phrases are distinct blocks ("order lunch" is an errand, "lunch" is the meal). Reserve it for things the user wants scheduled; a passing mention stays conversation.',
    parameters: {
      type: 'object',
      properties: {
        places: {
          type: 'array',
          description: 'Blocks to place.',
          items: {
            type: 'object',
            properties: {
              title: {
                type: 'string',
                description:
                  'Short block title: the activity alone, with dates and times in their own fields',
              },
              tag: {
                ...TAG_SCHEMA,
                description:
                  'walks/meals/family → private; appointments → health; recovery → rest; else work',
              },
              dayOffset: {
                type: 'integer',
                description:
                  'Days from today (0 = today). Resolve weekday words against the context date. Leave it out when the owner leaves the day open: MEW picks the day from their priorities, budgets and windows, and spreads several sessions of one activity (one place each) across the week; each such place is a new session. To re-plan a block already on the week, name its day.',
              },
              startMin: {
                type: 'integer',
                description:
                  'Start in minutes from midnight (9:00 = 540). Omit to auto-place in the first free slot.',
              },
              startStated: {
                type: 'boolean',
                description:
                  'True ONLY when startMin is a clock time the USER stated in their own words this turn ("dinner at 6"). Omit for a time YOU derived while packing or reshaping — MEW keeps derived meal times inside their healthy window and gap.',
              },
              durationMin: {
                type: 'integer',
                description:
                  'Duration in minutes. Default 60; "morning" = startMin 540, durationMin 180 unless the user says otherwise; "afternoon" ≈ 240 from 780.',
              },
              durationStated: {
                type: 'boolean',
                description:
                  'True ONLY when durationMin is a length the USER stated in their own words this turn ("30 min, exactly", "a two-hour block"). Omit for a length YOU chose or a default — MEW may then offer to size it to how the kind really runs, and a stated length stays exactly as stated.',
              },
              protected: {
                type: 'boolean',
                description:
                  'Default true — except short rests (≤20 min), which default false so reshaping can absorb them.',
              },
              attention: {
                type: 'string',
                enum: ['focus', 'background'],
                description:
                  'background = holds the clock while the user does other things (a 3h restore): it stays out of the Focus center, and slot search plans over it. Default focus.',
              },
              dueMin: {
                type: 'integer',
                description:
                  'Hard deadline in minutes from midnight, independent of the end time ("due by 1pm" = 780). MEW watches the latest start.',
              },
              allowOverlap: {
                type: 'boolean',
                description:
                  "Set true ONLY when the user said in their own words this turn that this block may overlap ('it is fine to overlap gaming', 'let it run over lunch'). Their blocks then stay put and the reply names the shared time, [fixed] and [calendar] blocks included, with a one-tap way back on screen. Set it only on the user's own words this turn; when you pick the time yourself, find a clear one.",
              },
              recurrence: {
                type: 'object',
                description:
                  'Make this a repeating block ("gym every Monday and Wednesday until end of August", "standup every weekday for 6 weeks"). dayOffset/startMin set the FIRST occurrence; MEW expands the rest itself, so one place with its rule covers every occurrence. Daily and weekly only.',
                properties: {
                  freq: {
                    type: 'string',
                    enum: ['DAILY', 'WEEKLY'],
                    description:
                      'DAILY repeats every day (or every N with interval); WEEKLY repeats on the byday weekdays.',
                  },
                  interval: {
                    type: 'integer',
                    description: 'Repeat every N days/weeks (default 1; "every other week" = 2).',
                  },
                  until: {
                    type: 'string',
                    description:
                      'Inclusive last date YYYY-MM-DD ("until end of August" = that year\'s 08-31). Omit for open-ended.',
                  },
                  count: {
                    type: 'integer',
                    description:
                      'Stop after this many occurrences ("for 12 weeks" with two weekdays = count 24, or use until). Omit for open-ended.',
                  },
                  byday: {
                    type: 'string',
                    description:
                      'WEEKLY only: comma-separated weekdays MO,TU,WE,TH,FR,SA,SU ("Monday and Wednesday" = "MO,WE"). Omit ⇒ repeats on the first occurrence\'s own weekday.',
                  },
                },
                required: ['freq'],
                additionalProperties: false,
              },
            },
            required: ['title', 'tag'],
            additionalProperties: false,
          },
        },
        frees: {
          type: 'array',
          description: 'Windows to keep free / protect from scheduling.',
          items: {
            type: 'object',
            properties: {
              dayOffset: { type: 'integer' },
              startMin: { type: 'integer', description: 'afternoon = 780' },
              endMin: { type: 'integer', description: 'afternoon ends 1020' },
            },
            required: ['dayOffset', 'startMin', 'endMin'],
            additionalProperties: false,
          },
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  proposeScenariosTool('three'), // the 'auto' default; mewTools() below regears it
  {
    name: 'complete_task',
    description:
      'Mark an existing block done (a mew) when the user says they finished, did, or completed something. The query is matched against block titles; when several share a title, pass `at` (its start time) to mark the right one.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few words from the block title, e.g. "deck"' },
        at: {
          type: 'string',
          description:
            'Start time of the intended block ("9:00", "9am") — pins which when several share the title',
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'uncomplete_task',
    description:
      'Open a done block again when the user asks to reopen it or undo its completion. Pass blockId from list_blocks when available; otherwise pass query with fromDayOffset or at as needed to identify exactly one. Its receipt counts the open block, and one undo_last_action call marks it done again.',
    parameters: {
      type: 'object',
      properties: {
        blockId: {
          type: 'string',
          description: 'Exact block id from list_blocks; takes priority over title matching',
        },
        query: {
          type: 'string',
          description: "A few words from the done block's title, with day or start if it repeats",
        },
        fromDayOffset: {
          type: 'integer',
          description: "The done block's day, days from today; past days use negative values",
        },
        at: {
          type: 'string',
          description:
            'Start time of the intended done block ("9:00", "9am") — pins which when several share the title',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'move_task',
    description:
      'Reschedule an existing block to another day and/or time when the user asks to move, push, or shift it. Omit the time to land in the first free slot.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few words from the block title' },
        toDayOffset: { type: 'integer', description: 'Target day, days from today' },
        toStartMin: { type: 'integer', description: 'Target start in minutes from midnight' },
        at: {
          type: 'string',
          description:
            "The block's CURRENT start time ('19:45', '7am') — pins which of several same-named blocks to move. Distinct from toStartMin (its new start).",
        },
        scope: SCOPE_SCHEMA,
        allowOverlap: {
          type: 'boolean',
          description:
            "Set true ONLY when the user said in their own words this turn that this block may overlap ('it is fine to overlap gaming', 'let it run over lunch'). Their blocks then stay put and the reply names the shared time, [fixed] and [calendar] blocks included, with a one-tap way back on screen. Set it only on the user's own words this turn; when you pick the time yourself, find a clear one.",
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'capture_intention',
    description:
      'Record a task the user mentioned while its time is still open ("I should call the bank"). MEW follows up to ask when it should live, so end your reply there and let the user pick the moment.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: "The intention, in the user's words" },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'edit_block',
    description:
      "Change an existing block in place — its start/end time, duration, title, tag, attention, or due — when the user asks to resize, shorten, extend, retime ('wake should be 6:00–6:30', 'make the release 45 minutes'), rename, retag, demote to background ('let it run'), or set a deadline. It changes ONLY the field(s) you pass on the ONE target and leaves its neighbors as they are (a rename touches just the title). Editing keeps the block's identity and history, so prefer it over re-creating; a rename or retime of a done block is fine and keeps its ✓. Events from connected calendars are taken over when edited (they detach from the calendar). For a REPEATING block, pass `scope` only if the user made the reach explicit ('just this one', 'from now on', 'all of them'); otherwise omit it and the executor asks just this one / this & following / the whole series.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few words from the block title' },
        at: {
          type: 'string',
          description:
            "The TARGET block's CURRENT start time ('19:45', '7am') — pins which of several same-named blocks to change. Distinct from startMin (its new start).",
        },
        startMin: { type: 'integer', description: 'New start, minutes from midnight' },
        endMin: { type: 'integer', description: 'New end, minutes from midnight' },
        durationMin: { type: 'integer', description: 'New duration in minutes (keeps the start)' },
        title: { type: 'string', description: 'New title' },
        tag: { ...TAG_SCHEMA, description: 'New tag' },
        attention: {
          type: 'string',
          enum: ['focus', 'background'],
          description:
            'background = holds the clock while the user does other things; focus = holds the user again',
        },
        dueMin: {
          type: 'integer',
          description: 'Hard deadline, minutes from midnight — independent of the end time',
        },
        scope: SCOPE_SCHEMA,
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'find_slot',
    description:
      "Find the first genuinely clear window for a task — checked against every time-holding block including tentative meetings. Call it whenever the user asks to 'find time' or gives a constraint ('before 5pm', 'in the morning'), then place exactly the window it returns. Read-only.",
    parameters: {
      type: 'object',
      properties: {
        durationMin: { type: 'integer', description: 'Minutes needed' },
        dayOffset: { type: 'integer', description: 'Day to search, days from today (default 0)' },
        notBeforeMin: {
          type: 'integer',
          description: 'Earliest acceptable start, minutes from midnight',
        },
        notAfterMin: {
          type: 'integer',
          description: 'Latest acceptable END, minutes from midnight ("before 5pm" = 1020)',
        },
      },
      required: ['durationMin'],
      additionalProperties: false,
    },
  },
  {
    name: 'suggest_slots',
    description:
      "Rank the best places to put a flexible task BEFORE scheduling or moving it: returns conflict-free candidate slots scored for time-of-day fit, breathing room around other work, and the user's standing rules. Read-only. Call it for any 'when should X go', 'fit X in', or reschedule decision, then plan_blocks (or move_task) the slot it ranks first. A same-day deadline (dueMin) confines the search to today.",
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short task title — what you intend to place' },
        tag: {
          ...TAG_SCHEMA,
          description:
            'walks/meals/family → private; appointments → health; recovery → rest; else work',
        },
        durationMin: { type: 'integer', description: 'Minutes needed (default 60)' },
        dueMin: {
          type: 'integer',
          description:
            'Optional same-day deadline, minutes from midnight — confines candidates to today',
        },
        window: {
          type: 'string',
          enum: ['morning', 'afternoon', 'evening'],
          description:
            'Optional preferred time of day — "tonight", "this evening" and "after dinner" are evening',
        },
      },
      required: ['title', 'durationMin'],
      additionalProperties: false,
    },
  },
  {
    name: 'get_planning_context',
    description:
      'Read what planning needs in one call: the user\'s ranked priorities, each weekly budget against the live week (done, planned, what reaches the floor and the target, what each day left is asked for), and for each day its calendar load and its fit — held time against the plannable hours, with every flexible piece at its shortest and at its longest ("has room at your minimums, with 30 min free; at your maximums it runs 2 hours over"), and any time a block holds past the hours or two blocks share, said first. A pure read: the week and the undo history stay exactly as they are. Call it before planning a day or a week, before proposing a plan, and when the user asks whether a day or the week fits or how a budget stands; then place with the other tools, giving way from the lowest priority first.',
    parameters: {
      type: 'object',
      properties: {
        dayOffset: {
          type: 'integer',
          description: 'The first day to read, days from today (default 0)',
        },
        span: {
          type: 'integer',
          description: 'How many days to read from dayOffset, 1–7 (default 1)',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'propose_day',
    description:
      "Shape one day against its calendar: the owner's standing shapes (anchors with a length, flex pieces, floats) around the day's meetings, then the meals and breathers, each piece where the day has room, with the day's fit and what a day over its maximums shortens. With apply true the day is set at once, one undo step, and the other ways to shape it wait as chips: use it when the owner asks you to plan, shape or set up the day in this message. With apply false (the default) the proposal posts as chips with previews and the week stays as it is until the owner taps one: use it to offer a day the owner has yet to ask for. Every piece lands in free air, around fixed-time blocks, calendar events and protected time.",
    parameters: {
      type: 'object',
      properties: {
        dayOffset: {
          type: 'integer',
          description: 'The day to shape, 0 to 6 days from today (default 0)',
        },
        apply: {
          type: 'boolean',
          description: 'true when the owner asked for the day in this message: set it now',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'analyze_day',
    description:
      "X-ray one day's shape before optimizing it: dead gaps, unbroken stretches past the ~90-minute focus ceiling, big meetings missing a post-buffer, and load vs the user's realistic best. Read-only. Call it when asked to optimize, tidy, or review a day, then fix the findings with the other tools.",
    parameters: {
      type: 'object',
      properties: {
        dayOffset: { type: 'integer', description: 'Day to analyze, days from today (default 0)' },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'remove_blocks',
    description:
      'Take a specific block off the week — when the user asks to drop, remove, delete, or cancel a named one ("drop the prod release"). By default this removes the single intended block. When several blocks share that title, pass `at` (its start time) to identify which one — resolve "the larger/earlier/morning one" to a clock time from the week context you already see. Set `all:true` ONLY when the user explicitly says "both/all/every" ("drop both prod release blocks"); for a recurring block, `all:true` also clears the whole repeating series ("cancel all my gym sessions"), while a single delete leaves the rest of the series in place. For a REPEATING block where the user left the reach of the delete open, omit `scope` — the executor asks just this one / this & following / the whole series; pass `scope` ("this"/"following"/"series") only when they made it explicit. For wiping a whole day or week, clear_blocks is the broom.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few words from the block title' },
        at: {
          type: 'string',
          description:
            'Start time of the one to remove ("22:30", "10am") — pins which when several share the title',
        },
        all: {
          type: 'boolean',
          description: 'Remove every match. Default false; set true on an explicit "both/all".',
        },
        dayOffset: {
          type: 'integer',
          description:
            "Days from today of the one to remove (0 = today). Pass it with `at` when the same title sits at the same time on several days, so only that day's block goes",
        },
        scope: SCOPE_SCHEMA,
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'clear_blocks',
    description:
      'Sweep a whole scope clean when the user asks to clear, clean up, wipe, or reset their calendar/week, or to start over and re-plan. For one or a few named blocks, reach for remove_blocks instead — this broom takes the whole scope. Done blocks (their mews) and events from connected calendars always survive a clear; the tool result tells you what was kept. Call this before re-planning when they ask for a fresh start.',
    parameters: {
      type: 'object',
      properties: {
        scope: {
          type: 'string',
          enum: [...CLEAR_SCOPES],
          description:
            '"today"/"tomorrow" = that day; "week" = the rest of this week; "upcoming" = everything from today forward (default for "clean up my calendar"); "morning" = today before 12:00; "afternoon" = today from 12:00 to 17:00',
        },
      },
      required: ['scope'],
      additionalProperties: false,
    },
  },
  {
    name: 'remember',
    description:
      "Keep a standing rule or correction the user stated, structured so MEW applies it from now on: corrections and standing rules ('always', 'every', 'X means Y', 'from now on'). A change for today alone is a move or an edit. Priorities: kind priority with the rank it takes, one call per priority you move; the others shift around it. Weekly budgets: kind budget. The shape of a day: anchor (a fixed point with a tolerance), flex (a length range starting anywhere in a window), float (time held for one of several uses), if-then (when one thing holds, do another). op forget lets a rule go by kind and match.",
    parameters: {
      type: 'object',
      properties: {
        op: {
          type: 'string',
          enum: ['set', 'forget'],
          description:
            'set keeps the rule (the default); forget lets it go — give its kind and match',
        },
        kind: {
          type: 'string',
          enum: [...PREF_KINDS],
          description:
            'time-default = when it usually starts · duration-default = how long it really takes · flexibility = whether it moves · ordering = what comes before/after what · fact = anything else durable · priority = its rank in what matters · budget = weekly time or sessions · anchor = a fixed point of the day · flex = a length range in a start window · float = time held for several uses · if-then = a conditional habit',
        },
        match: {
          type: 'string',
          description:
            'What the rule is about — "gym", "order lunch", "deep work", "personal time"',
        },
        value: {
          type: 'string',
          description:
            'The rule itself, said positively — "starts 07:00", "45m", "stays where it is", "before standup", "priority 1", "at least 21h a week"',
        },
        stated: { type: 'string', description: "The user's own words, verbatim" },
        spec: {
          type: 'object',
          description:
            'The structured rule for a planner kind; clock values are minutes from midnight. priority: rank (1 = first), tag. budget: unit (min or count), floor, target, cap, dailyFloorMin, days. anchor: atMin, durationMin, toleranceMin, weekendToleranceMin; the time the owner stops work each day is an anchor with match "work stop". flex: minMin, maxMin, earliestStartMin, latestStartMin, skippable. float: startMin, endMin, uses, useByDay. if-then: when, then.',
          properties: {
            rank: { type: 'integer', minimum: 1 },
            tag: { type: 'string', enum: ['work', 'private', 'health', 'rest'] },
            unit: { type: 'string', enum: ['min', 'count'] },
            floor: { type: 'number' },
            target: { type: 'number' },
            cap: { type: 'number' },
            dailyFloorMin: { type: 'number' },
            days: {
              type: 'array',
              items: { type: 'string', enum: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] },
            },
            atMin: { type: 'integer' },
            durationMin: { type: 'integer' },
            toleranceMin: { type: 'integer' },
            weekendToleranceMin: { type: 'integer' },
            minMin: { type: 'integer' },
            maxMin: { type: 'integer' },
            earliestStartMin: { type: 'integer' },
            latestStartMin: { type: 'integer' },
            skippable: { type: 'boolean' },
            startMin: { type: 'integer' },
            endMin: { type: 'integer' },
            uses: { type: 'array', items: { type: 'string' } },
            useByDay: {
              type: 'object',
              description: 'a weekday (mon…sun) to the use that day takes',
              additionalProperties: { type: 'string' },
            },
            when: { type: 'string' },
            then: { type: 'string' },
          },
          additionalProperties: false,
        },
      },
      required: ['kind', 'match'],
      additionalProperties: false,
    },
  },
  {
    name: 'query_brain',
    description:
      "Answer a HISTORY or entity question from what MEW has seen: 'how much time has X taken this week', 'how were my gym sessions last week', 'how much gym since August 1', 'what did the deck cost over the last three weeks', 'when did I last meet Y', 'what happened with Z'. Time sums come from real blocks of the stretch the question names — 'last week' / 'N weeks ago', 'the last N days|weeks|months', 'this|last month', 'in August', 'since <date>', 'between <date> and <date>', 'yesterday' reach back through kept history (the most recent year at most), the current week is the default stretch; recall comes from the brain. The live moment comes from the week context, which already says what's now and next.",
    parameters: {
      type: 'object',
      properties: {
        question: {
          type: 'string',
          description:
            "The question, naming the project/person/task it's about — keep the user's own time phrase ('last week', 'since August 1', 'the last three weeks') in it",
        },
      },
      required: ['question'],
      additionalProperties: false,
    },
  },
  {
    name: 'offer_choices',
    description:
      'Ask an enumerable question as clickable chips in the chat — one tool for both your questions ("which gym block?") and your offers ("15:00, 16:30, or pick for me?"). Use it whenever the user must choose among a few known answers, instead of asking in prose; chips are a shortcut beside the text box, and typing still works. 2–5 short options; give each a reply that is a complete ask you could act on next turn ("remove the 7:00 gym", a full ask rather than a bare "yes"). Chat-only: the week stays as it is. After calling it, END your turn: the pick arrives as the next user message.',
    parameters: {
      type: 'object',
      properties: {
        prompt: {
          type: 'string',
          description:
            'The question the chips answer — it renders as the chat line right above them, in your own voice',
        },
        options: {
          type: 'array',
          description: 'The tappable options, in display order (2–5).',
          items: {
            type: 'object',
            properties: {
              label: {
                type: 'string',
                description: 'Chip text — a few words ("the 7:00", "both", "pick for me")',
              },
              reply: {
                type: 'string',
                description:
                  'What a pick says as the user\'s next message — a complete, actionable ask ("remove the 7:00 gym"). Defaults to the label.',
              },
            },
            required: ['label'],
            additionalProperties: false,
          },
        },
      },
      required: ['prompt', 'options'],
      additionalProperties: false,
    },
  },
  {
    name: 'undo_last_action',
    description:
      'Reverse the most recent change to the week — the graceful "undo that" when the user catches a misclick or a wrong placement ("no, put it back", "that was wrong"): your last change this turn, or, when the user asks in the message right after, the last change of the turn before (a picked chip or a tap counts too). It rolls the blocks just placed/moved/removed back to how they were before that one call and drops any note logged with it; the tool result names what it took back ("removed the 3 blocks you just placed"). It takes back that one change, once: a second call leaves the week as it stands and its result says so, and an older change is yours to make back directly. Chat stays — your reply about the undone action remains as context.',
    parameters: {
      type: 'object',
      properties: {},
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'list_blocks',
    description:
      'See a day\'s (or the whole week\'s) blocks as an itemized list — each block\'s exact title, start–end, tag, and status, with a ✓ on the ones already done (a done block is still there, finished). Read-only. Call it whenever the user asks what\'s on ("show me today", "what\'s on this week", "what do I have at 3?"), and BEFORE editing, moving, or removing a block whose target is at all ambiguous: the exact title and start time it returns are what edit_block, move_task, and remove_blocks target by, so listing first is how you act on the right block instead of guessing by name.',
    parameters: {
      type: 'object',
      properties: {
        day: {
          type: 'string',
          description:
            "Which day to list: 'today' (default), 'tomorrow', 'week' for the seven days ahead, or a day offset as a string ('2' = two days out). Omit for today.",
        },
        tag: {
          ...TAG_SCHEMA,
          description: 'Optional filter — list only blocks of this tag.',
        },
      },
      required: [],
      additionalProperties: false,
    },
  },
  {
    name: 'resize_block',
    description:
      "Change an existing block's LENGTH while keeping its start time fixed — the dedicated resize. Reach for it when the user wants a block longer or shorter while its start stays put ('make the deck 30 min longer', 'give the review another 15', 'resize standup to 45'). Pass durationMin for an absolute length, or deltaMin for a relative change (+30 = longer, −15 = shorter). The start stays fixed and the end shifts, so this is cleaner than edit_block when only the duration changes. For a REPEATING block, pass scope only when the user made the reach explicit ('just this one', 'from now on', 'all of them'); otherwise omit it and the executor asks this one / this & following / the whole series. Target by a few words of the title, plus `at` (its current start) when several share the title.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few words from the block title' },
        at: {
          type: 'string',
          description:
            "The TARGET block's CURRENT start time ('19:45', '7am') — pins which of several same-named blocks to resize",
        },
        durationMin: {
          type: 'integer',
          description: 'New absolute length in minutes (keeps the start)',
        },
        deltaMin: {
          type: 'integer',
          description:
            'Relative change in minutes, signed: +30 makes it 30 min longer, −15 makes it 15 min shorter',
        },
        scope: SCOPE_SCHEMA,
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'duplicate_block',
    description:
      "Copy an existing block to another day and/or time — the original stays exactly where it is; the copy is a NEW, independent block with the same title, tag, length, and attention. Use it for 'duplicate the deck to friday', 'same as monday but on wednesday', 'put another standup at 4pm'. Give toDayOffset and/or toStartMin for where the copy lands; omit the time to keep the source's clock on the new day (or the next free slot when copying within the same day). Pass recurrence to make the copy a repeating series ('every weekday'), expanded and linked like a planned recurrence. Events from a connected calendar can be duplicated — the copy is yours to shape; the original calendar event is untouched. To RESCHEDULE something that already exists, use move_task or move_relative — this leaves a second block on purpose.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few words from the SOURCE block title' },
        at: {
          type: 'string',
          description:
            "The SOURCE block's CURRENT start time ('19:45', '7am') — pins which of several same-named blocks to copy",
        },
        toDayOffset: {
          type: 'integer',
          description:
            'Target day for the copy, days from today (0 = today). Omit to keep the source day.',
        },
        toStartMin: {
          type: 'integer',
          description:
            'Target start for the copy, minutes from midnight. Omit to keep the source clock time (or auto-place within the same day).',
        },
        recurrence: {
          type: 'object',
          description:
            "Make the copy a repeating block ('duplicate it every weekday', 'copy to mondays until August'). DAILY/WEEKLY only; MEW expands and links the occurrences itself, so one call with its rule covers every occurrence.",
          properties: {
            freq: { type: 'string', enum: ['DAILY', 'WEEKLY'] },
            interval: { type: 'integer', description: 'Every N days/weeks (default 1)' },
            until: { type: 'string', description: 'Inclusive last date YYYY-MM-DD' },
            count: { type: 'integer', description: 'Stop after this many occurrences' },
            byday: {
              type: 'string',
              description: 'WEEKLY only: comma-separated weekdays MO,TU,WE,TH,FR,SA,SU',
            },
          },
          required: ['freq'],
          additionalProperties: false,
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'batch_blocks',
    description:
      "ONE change over several blocks on one day (#75) — 'push everything after 3pm back an hour', 'move all of today's work to tomorrow'. Pick the blocks with a selector (dayOffset, afterMin/beforeMin on their START, tag, titleQuery — the same blocks list_blocks shows that day) and give ONE op: shift (deltaMin, + later / − earlier), move_to_day (toDayOffset, same clock) or set_tag (toTag, in place: 'tag all of tomorrow's calls as work'). Calendar events and fixed-time blocks move as asked (a calendar event becomes MEW's own copy; the calendar keeps the original), and a move whose new time sits over a fixed or calendar block lands there; the result names each overlap and puts a one-tap way back on screen. Done blocks keep their place and a calendar event keeps its tag; the result names each one. A repeating block waits for a scope: when the scope is left out, MEW asks which occurrences are meant and the blocks hold their places until the user answers; pass scope to act on it. A wide batch (3+ blocks, or any move to another day) is OFFERED first as a confirm listing exactly what moves: the week changes when the user says yes. Pass confirmCount and confirmToken ONLY when the user just said yes to MEW's batch offer: the yes ends '— yes, all N · TOKEN'; pass N and TOKEN verbatim. If the list changed meanwhile, the executor offers again. One undo reverses the whole batch. For a single block, use move_task or move_relative.",
    parameters: {
      type: 'object',
      properties: {
        dayOffset: {
          type: 'integer',
          description: 'The day to pick from, days from today (0 = today)',
        },
        afterMin: {
          type: 'integer',
          description: 'Pick blocks STARTING at or after this minute (15:00 = 900)',
        },
        beforeMin: { type: 'integer', description: 'Pick blocks starting before this minute' },
        tag: { ...TAG_SCHEMA, description: 'Pick only blocks of this tag' },
        titleQuery: {
          type: 'string',
          description: 'Pick only blocks whose title contains these words',
        },
        op: { type: 'string', enum: ['shift', 'move_to_day', 'set_tag'] },
        toTag: { ...TAG_SCHEMA, description: 'For set_tag: the tag every picked block takes' },
        deltaMin: {
          type: 'integer',
          description: 'For shift: minutes to move each block (+60 = an hour later, −30 = earlier)',
        },
        toDayOffset: {
          type: 'integer',
          description: 'For move_to_day: the target day, days from today',
        },
        confirmCount: {
          type: 'integer',
          description:
            "ONLY after the user said yes to MEW's batch offer: the number of blocks that offer named",
        },
        confirmToken: {
          type: 'string',
          description:
            "ONLY after the user said yes to MEW's batch offer: the token after the '·' in that yes, verbatim",
        },
        scope: {
          type: 'string',
          enum: ['this', 'following', 'series'],
          description:
            "Which occurrences of a repeating block the sweep means, when the user has said: 'this' just this one, 'following' this one and the ones after, 'series' the whole set. Leave it out and MEW asks with chips before it touches a series. A move_to_day only accepts 'this' — a series keeps its own days.",
        },
      },
      required: ['op'],
      additionalProperties: false,
    },
  },
  {
    name: 'merge_blocks',
    description:
      "Join the owner's same-tag blocks on ONE day into a single block (#74) — 'merge my two deck blocks', 'join the writing blocks tomorrow'. The earliest keeps its place and grows to span them all; the others go, and one undo brings them back. Name them by title (query); pass dayOffset for another day, or at (a block's CURRENT start) to merge that block with the next same-named one after it. Open, one-off parts of one block merge as the owner asked: a [calendar] part joins as MEW's own copy (the calendar keeps the original), and a fixed call, a [calendar] event or any other block in the span stays where it is while the merged block runs over it; the result names each overlap and puts a one-tap way back on screen. Parts merge within one day and one tag: for blocks with different tags, ask which tag first.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: "A few words from the blocks' shared title" },
        dayOffset: {
          type: 'integer',
          description:
            'The day, in days from today (0 = today). Omit for the soonest day with two.',
        },
        at: {
          type: 'string',
          description:
            "One block's CURRENT start time ('9:00', '2pm') — merges it with the next same-named block after it that day",
        },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    name: 'move_relative',
    description:
      "Nudge an existing block by a relative step — 'a bit earlier', 'push it later', 'move it to the next day', 'find it the next free slot'. Set direction: 'earlier'/'later' shift the start on the SAME day by amountMin (default 30); 'next_day' moves it one day later at the same clock time; 'next_free' relocates it to the soonest genuinely clear slot from now. When the user DOES give an absolute target ('move it to 3pm', 'to friday'), use move_task instead. The fixed and calendar blocks around it keep their times, and the next free slot always lands clear of them. Target by a few words of the title, plus `at` (its current start) when several share the title.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few words from the block title' },
        direction: {
          type: 'string',
          enum: ['earlier', 'later', 'next_day', 'next_free'],
          description:
            'earlier/later = shift the start on the same day; next_day = one day later, same time; next_free = the soonest clear slot from now',
        },
        amountMin: {
          type: 'integer',
          description: 'For earlier/later only: how many minutes to shift (default 30)',
        },
        at: {
          type: 'string',
          description:
            "The TARGET block's CURRENT start time ('19:45', '7am') — pins which of several same-named blocks to nudge",
        },
      },
      required: ['query', 'direction'],
      additionalProperties: false,
    },
  },
  {
    name: 'give_room',
    description:
      "Give the just-placed blocks of one kind ROOM — resize them longer, in place, by the factor the user's OWN completion history shows for that kind (deep work runs over; batched admin usually runs to plan). Call this ONLY to answer MEW's own 'your hour-plus work blocks tend to run long — want me to give <the named blocks> room?' offer (the user tapped 'give them room' or typed 'give my hour-plus work blocks room'; the older 'deep-work' wording means the same), or when the user explicitly asks to size a kind to how it really runs. Blocks whose length the user stated keep that length.",
    parameters: {
      type: 'object',
      properties: {
        focusClass: {
          type: 'string',
          enum: ['deep', 'admin', 'health'],
          description:
            "Which kind to give room: 'deep' (deep work), 'admin' (low-focus/errand/quick), or 'health'. Match the kind named in the offer.",
        },
      },
      required: ['focusClass'],
      additionalProperties: false,
    },
  },
  {
    name: 'split_block',
    description:
      "Split ONE existing block into two around a gap, leaving the gap free between the pieces ('split the deck around the 1pm call', 'split my focus block around 13:00-13:30'). The first piece keeps the block's start and ends where the gap opens; part 2 picks up where the gap closes and keeps the rest of the block's length, so the total is kept. Give EITHER aroundStartMin + aroundEndMin (a clock gap) OR aroundQuery (+ aroundAt) naming the block to split around on the same day, often a meeting or calendar event. A [calendar] event splits as MEW's own copy (the calendar keeps the original). Part 2 lands where the split puts it: a fixed, calendar or protected block there stays where it is, and the result names the overlap and puts a one-tap way back on screen; flexible blocks make room for focus work and are named for anything else. For a REPEATING block, pass scope only when the user made the reach explicit; otherwise omit it and the executor asks this one / this & following / the whole series. Target by a few words of the title, plus `at` (its current start) when several share the title.",
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'A few words from the title of the block to split' },
        at: {
          type: 'string',
          description:
            "The TARGET block's CURRENT start time ('12:00', '9am'): pins which of several same-named blocks to split",
        },
        aroundStartMin: {
          type: 'integer',
          description: 'Gap start in minutes from midnight (13:00 = 780); pair with aroundEndMin',
        },
        aroundEndMin: {
          type: 'integer',
          description: 'Gap end in minutes from midnight (13:45 = 825)',
        },
        aroundQuery: {
          type: 'string',
          description:
            "A few words from the title of the block to split around on the same day ('call', 'design sync'), instead of a clock gap",
        },
        aroundAt: {
          type: 'string',
          description:
            "That block's start time ('13:00', '1pm'): pins which of several same-named blocks to split around",
        },
        scope: SCOPE_SCHEMA,
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
]

/** The advertised registry under a planMode gear (#293): 'auto' is MEW_TOOLS
    itself, 'always' lowers propose_scenarios' floor to two items, 'off' drops
    the tool entirely — a model that can't see it can't call it, so 'off' IS
    the pre-picker behavior with no executor-side refusal choreography. */
export function mewTools(planMode: PlanMode = 'auto'): NeutralTool[] {
  if (planMode === 'off') return MEW_TOOLS.filter((t) => t.name !== 'propose_scenarios')
  if (planMode === 'always')
    return MEW_TOOLS.map((t) => (t.name === 'propose_scenarios' ? proposeScenariosTool('two') : t))
  return MEW_TOOLS
}

/** SEC 3: a call that leaves out a field its tool requires (an empty name
    counts as left out). Its tap changes nothing, and the owner reads that the
    change is missing a detail, in place of the words written for the model. */
export function callLacks(name: string, input: unknown): boolean {
  const required = (MEW_TOOLS.find((t) => t.name === name)?.parameters.required ?? []) as string[]
  const o = (input ?? {}) as Record<string, unknown>
  return required.some((k) => o[k] == null || (typeof o[k] === 'string' && !o[k].trim()))
}

/** SEC 3: the owner's tap on a searched turn's offer (offerTap.ts), with this
    module's runTool */
export const tapOffer = (host: OfferHost, msgId: string, choiceId: string) =>
  tap(host, { runTool, callLacks }, msgId, choiceId)

export async function runTool(name: string, input: unknown, exec: ToolExecutor): Promise<string> {
  /* SEC 5b (task 163): the model reads what the call says through the executor's door,
     with the outside text in it quoted */
  const call = () => callTool(name, input, exec)
  return exec.forModel ? exec.forModel(call) : call()
}

function callTool(name: string, input: unknown, exec: ToolExecutor): string | Promise<string> {
  /* SEC 3 (task 115): after a web result in this turn, a change is offered to the
     owner (webGate.ts); a read runs as usual */
  const gated = gate(name, input, exec)
  if (gated && 'offered' in gated) return gated.offered
  const o = ((gated ? gated.input : input) ?? {}) as Record<string, unknown>
  switch (name) {
    case 'plan_blocks': {
      const places = (Array.isArray(o.places) ? o.places : [])
        .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object')
        .filter((p) => typeof p.title === 'string' && (p.title as string).trim())
        .map((p) => ({
          title: String(p.title).trim(),
          tag: (['work', 'private', 'health', 'rest'] as const).includes(p.tag as never)
            ? (p.tag as 'work')
            : ('work' as const),
          dayOffset: optInt(p.dayOffset, 0, 13), // PLANNER 5: absent, MEW picks the day
          startMin: optInt(p.startMin, 0, 1439),
          startStated: p.startStated === true ? true : undefined,
          durationMin: optInt(p.durationMin, 15, 600),
          durationStated: p.durationStated === true ? true : undefined,
          protected: typeof p.protected === 'boolean' ? p.protected : undefined,
          attention: p.attention === 'background' ? ('background' as const) : undefined,
          due: optInt(p.dueMin, 0, 1439),
          rrule: parseRecurrence(p.recurrence),
          allowOverlap: p.allowOverlap === true ? true : undefined, // #49: only an explicit true
        }))
      const frees = (Array.isArray(o.frees) ? o.frees : [])
        .filter((f): f is Record<string, unknown> => !!f && typeof f === 'object')
        .map((f) => ({
          dayOffset: clampInt(f.dayOffset, 0, 13, 0),
          startMin: clampInt(f.startMin, 0, 1439, 13 * 60),
          endMin: clampInt(f.endMin, 0, 1439, 17 * 60),
        }))
      if (!places.length && !frees.length)
        return 'to place, the call needs at least one entry in places or frees'
      return exec.plan({ places, frees })
    }
    case 'complete_task':
      return exec.complete({ query: String(o.query ?? ''), at: atArg(o.at) })
    case 'uncomplete_task': {
      const blockId = atArg(o.blockId)
      const query = String(o.query ?? '').trim()
      if (!blockId && !query) return 'to reopen, pass blockId or query'
      return exec.uncomplete({
        blockId,
        query,
        at: atArg(o.at),
        fromDayOffset: optInt(o.fromDayOffset, -6, 6),
      })
    }
    case 'move_task':
      return exec.move({
        query: String(o.query ?? ''),
        toDayOffset: optInt(o.toDayOffset, 0, 13),
        toStartMin: optInt(o.toStartMin, 0, 1439),
        // relStartMin is omitted: a keyed tool call always sends an absolute target
        at: atArg(o.at),
        // #49: only an explicit true grants it; with none the field is absent and the
        // executor's default stands — the same call as before, without the positional
        // spread that used to be needed to leave one argument out of the middle
        ...(o.allowOverlap === true ? { allowOverlap: true } : {}),
        /* task 161: a new time for a series reaches the scope the call names */
        ...(recurScope(o.scope) ? { scope: recurScope(o.scope) } : {}),
      })
    case 'capture_intention':
      return exec.capture(String(o.title ?? ''))
    case 'edit_block': {
      const patch: Parameters<ToolExecutor['edit']>[0]['patch'] = {}
      const sm = optInt(o.startMin, 0, 1439)
      const em = optInt(o.endMin, 1, 1440)
      const dm = optInt(o.durationMin, 5, 720)
      if (sm != null) patch.startMin = sm
      if (em != null) patch.endMin = em
      if (dm != null) patch.durationMin = dm
      if (typeof o.title === 'string' && o.title.trim()) patch.title = o.title.trim()
      if ((['work', 'private', 'health', 'rest'] as const).includes(o.tag as never))
        patch.tag = o.tag as 'work'
      if (o.attention === 'background' || o.attention === 'focus') patch.attention = o.attention
      const due = optInt(o.dueMin, 0, 1439)
      if (due != null) patch.due = due
      return exec.edit({
        query: String(o.query ?? ''),
        patch,
        at: atArg(o.at),
        scope: recurScope(o.scope),
      })
    }
    case 'find_slot':
      return exec.findSlot({
        durationMin: clampInt(o.durationMin, 5, 600, 30),
        dayOffset: clampInt(o.dayOffset, 0, 13, 0),
        notBeforeMin: optInt(o.notBeforeMin, 0, 1439),
        notAfterMin: optInt(o.notAfterMin, 1, 1440),
      })
    case 'suggest_slots': {
      const win = (['morning', 'afternoon', 'evening'] as const).includes(o.window as never)
        ? (o.window as 'morning')
        : undefined
      const tag = (['work', 'private', 'health', 'rest'] as const).includes(o.tag as never)
        ? (o.tag as 'work')
        : 'work'
      return exec.suggestSlots({
        title: String(o.title ?? '').trim(),
        tag,
        durationMin: clampInt(o.durationMin, 5, 600, 60),
        dueMin: optInt(o.dueMin, 0, 1439),
        window: win,
      })
    }
    case 'analyze_day':
      return exec.analyze(clampInt(o.dayOffset, 0, 13, 0))
    case 'propose_day':
      /* PLANNER slice 6: only an explicit true sets the day */
      return exec.proposeDay({
        dayOffset: clampInt(o.dayOffset, 0, 6, 0),
        apply: o.apply === true,
      })
    case 'get_planning_context':
      /* PLANNER slice 3: read-only, so out-of-range values clamp to the
         nearest day the read can answer for */
      return exec.planningContext({
        dayOffset: clampInt(o.dayOffset, 0, 13, 0),
        span: clampInt(o.span, 1, 7, 1),
      })
    case 'remove_blocks': {
      const at = atArg(o.at)
      const all = o.all === true
      const scope = recurScope(o.scope)
      /* #62: out of range is IGNORED, never clamped — a clamped 14 would pin day
         13 and remove a block nobody named; unpinned, a repeated time asks */
      const d = o.dayOffset
      const dayOffset =
        typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 13 ? d : undefined
      return exec.remove({
        query: String(o.query ?? ''),
        at,
        all,
        ...(scope ? { scope } : {}),
        ...(dayOffset != null ? { dayOffset } : {}),
      })
    }
    case 'clear_blocks': {
      /* task 78 (m7): a scope it cannot read clears nothing; the owner names it */
      if (!CLEAR_SCOPES.includes(o.scope as never))
        return 'Say which to clear: today, tomorrow, the rest of this week or everything upcoming.'
      return exec.clear(o.scope as ClearScope)
    }
    case 'remember': {
      const kind = PREF_KINDS.includes(o.kind as PrefKind) ? (o.kind as PrefKind) : 'fact'
      const match = String(o.match ?? '').trim()
      const value = String(o.value ?? '').trim()
      /* PLANNER slice 2: op forget lets the rule go (every kind with that
         match when the kind is left out) */
      if (o.op === 'forget') {
        if (!match) return 'name the rule to forget by its match'
        return exec.forget({ ...(PREF_KINDS.includes(o.kind as PrefKind) ? { kind } : {}), match })
      }
      const spec = normalizeSpec(kind, o.spec, value)
      /* a planner rule sent as a spec alone keeps its words from the spec */
      const words = value || (spec ? specValueText(spec) : '')
      if (!match || !words) return 'to remember, the rule needs a subject and a value'
      return exec.remember({
        kind,
        match,
        value: words,
        stated: String(o.stated ?? '').trim() || `${match} ${words}`,
        ...(spec ? { spec } : {}),
        ...(PLANNER_KINDS.includes(kind) ? { source: 'stated' as const } : {}),
      })
    }
    case 'query_brain': {
      const question = String(o.question ?? '').trim()
      if (!question) return 'to look up, the call needs a question'
      return exec.queryBrain(question)
    }
    case 'propose_scenarios': {
      const prompt = String(o.prompt ?? '').trim()
      const tasks = (Array.isArray(o.tasks) ? o.tasks : [])
        .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object')
        .filter((t) => typeof t.title === 'string' && (t.title as string).trim())
        .map((t) => ({
          title: String(t.title).trim(),
          tag: (['work', 'private', 'health', 'rest'] as const).includes(t.tag as never)
            ? (t.tag as 'work')
            : ('work' as const),
          durationMin: optInt(t.durationMin, 15, 600),
          due: optInt(t.dueMin ?? t.due, 0, 1439),
          window: (['morning', 'afternoon', 'evening'] as const).includes(t.window as never)
            ? (t.window as 'morning')
            : undefined,
        }))
      if (!tasks.length) return 'to propose, the call needs at least one task'
      return exec.proposeScenarios({ prompt, tasks })
    }
    case 'offer_choices': {
      const prompt = String(o.prompt ?? '').trim()
      const options = (Array.isArray(o.options) ? o.options : [])
        .filter((c): c is Record<string, unknown> => !!c && typeof c === 'object')
        .filter((c) => typeof c.label === 'string' && (c.label as string).trim())
        .slice(0, 5) // a hand of chips, not a menu — five is the law (#254)
        .map((c) => {
          const label = String(c.label).trim()
          const reply =
            typeof c.reply === 'string' && (c.reply as string).trim()
              ? String(c.reply).trim()
              : label
          return { label, reply }
        })
      if (!prompt || !options.length)
        return 'to offer, the call needs a prompt and at least one option'
      return exec.offerChoices({ prompt, options })
    }
    case 'undo_last_action':
      return exec.undoLast()
    case 'list_blocks': {
      const tag = (['work', 'private', 'health', 'rest'] as const).includes(o.tag as never)
        ? (o.tag as 'work')
        : undefined
      return exec.listBlocks({ day: parseListDay(o.day), tag, forModel: true })
    }
    case 'resize_block': {
      const durationMin = optInt(o.durationMin, 5, 720)
      const relDurationMin = optInt(o.deltaMin, -600, 600)
      if (durationMin == null && relDurationMin == null)
        return 'to resize, pass a durationMin or a deltaMin'
      return exec.resize({
        query: String(o.query ?? ''),
        resize: { durationMin, relDurationMin },
        at: atArg(o.at),
        scope: recurScope(o.scope),
      })
    }
    case 'duplicate_block':
      return exec.duplicate({
        query: String(o.query ?? ''),
        toDayOffset: optInt(o.toDayOffset, 0, 13),
        toStartMin: optInt(o.toStartMin, 0, 1439),
        rrule: parseRecurrence(o.recurrence),
        at: atArg(o.at),
      })
    case 'batch_blocks': {
      const selector = {
        dayOffset: optInt(o.dayOffset, 0, 13),
        afterMin: optInt(o.afterMin, 0, 1439),
        beforeMin: optInt(o.beforeMin, 1, 1440),
        tag: (['work', 'private', 'health', 'rest'] as const).includes(o.tag as never)
          ? (o.tag as 'work')
          : undefined,
        titleQuery:
          typeof o.titleQuery === 'string' && o.titleQuery.trim() ? o.titleQuery.trim() : undefined,
      }
      const confirmCount = optInt(o.confirmCount, 1, 500)
      const confirmToken =
        typeof o.confirmToken === 'string' && o.confirmToken.trim()
          ? o.confirmToken.trim()
          : undefined
      /* #75 slice 3: which occurrences of a repeating block the sweep means */
      const scope = (['this', 'following', 'series'] as const).includes(o.scope as never)
        ? (o.scope as 'this' | 'following' | 'series')
        : undefined
      if (o.op === 'shift') {
        const deltaMin = optInt(o.deltaMin, -720, 720)
        if (!deltaMin) return 'to shift, pass deltaMin (+ later, − earlier)'
        return exec.batch({
          selector,
          op: { kind: 'shift', deltaMin },
          confirmCount,
          confirmToken,
          scope,
        })
      }
      if (o.op === 'move_to_day') {
        const toDayOffset = optInt(o.toDayOffset, 0, 13)
        if (toDayOffset == null) return 'to move to another day, pass toDayOffset'
        return exec.batch({
          selector,
          op: { kind: 'moveToDay', toDayOffset },
          confirmCount,
          confirmToken,
          scope,
        })
      }
      if (o.op === 'set_tag') {
        const toTag = (['work', 'private', 'health', 'rest'] as const).includes(o.toTag as never)
          ? (o.toTag as 'work')
          : undefined
        if (!toTag) return 'to tag, pass toTag (work, private, health or rest)'
        return exec.batch({
          selector,
          op: { kind: 'setTag', tag: toTag },
          confirmCount,
          confirmToken,
          scope,
        })
      }
      return 'to batch, give op as shift, move_to_day or set_tag'
    }
    case 'merge_blocks':
      return exec.merge({
        query: String(o.query ?? ''),
        dayOffset: optInt(o.dayOffset, 0, 13),
        at: atArg(o.at),
      })
    case 'move_relative': {
      const dirs = ['earlier', 'later', 'next_day', 'next_free'] as const
      const direction = dirs.includes(o.direction as never)
        ? (o.direction as (typeof dirs)[number])
        : null
      if (!direction) return 'to move, pass a direction (earlier, later, next_day, next_free)'
      return exec.relativeMove({
        query: String(o.query ?? ''),
        direction,
        amountMin: optInt(o.amountMin, 5, 600),
        at: atArg(o.at),
      })
    }
    case 'split_block': {
      const query = String(o.query ?? '')
      const startMin = optInt(o.aroundStartMin, 0, 1439)
      const endMin = optInt(o.aroundEndMin, 1, 1440)
      const aroundQuery = typeof o.aroundQuery === 'string' ? o.aroundQuery.trim() : ''
      const opts = { at: atArg(o.at), scope: recurScope(o.scope) }
      if (startMin != null && endMin != null) {
        if (endMin <= startMin)
          return 'to split around a clock gap, aroundEndMin comes after aroundStartMin'
        return exec.split({ query, around: { startMin, endMin }, ...opts })
      }
      if (aroundQuery)
        return exec.split({ query, around: { query: aroundQuery, at: atArg(o.aroundAt) }, ...opts })
      return 'to split, pass aroundStartMin + aroundEndMin, or aroundQuery'
    }
    case 'give_room': {
      const classes = ['deep', 'admin', 'health'] as const
      const focusClass = classes.includes(o.focusClass as never)
        ? (o.focusClass as (typeof classes)[number])
        : null
      if (!focusClass) return 'to size, name the kind (deep, admin, or health)'
      return exec.giveRoom(focusClass)
    }
    default:
      return `unknown tool: ${name}`
  }
}
