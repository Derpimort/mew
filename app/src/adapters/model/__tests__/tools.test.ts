import { describe, expect, it, vi } from 'vitest'
import { MEW_TOOLS, mewTools, runTool } from '../tools'
import type { ToolExecutor } from '../types'

/* The suggest_slots tool (#80, slice 2): schema registration + the runTool
   dispatch that parses/clamps args before handing them to the scoring oracle. */
describe('suggest_slots tool', () => {
  it('is registered, read-only, with title + durationMin required', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'suggest_slots')
    expect(tool).toBeDefined()
    expect((tool!.parameters as { required: string[] }).required).toEqual(['title', 'durationMin'])
  })

  it('dispatches parsed args to exec.suggestSlots', async () => {
    const suggestSlots = vi.fn(
      () => 'Best slots for "gym", highest first: tomorrow 07:00–08:00 (matches your rule).'
    )
    const exec = { suggestSlots } as unknown as ToolExecutor
    const out = await runTool(
      'suggest_slots',
      { title: 'gym', tag: 'health', durationMin: 60, dueMin: 780, window: 'morning' },
      exec
    )
    expect(suggestSlots).toHaveBeenCalledWith({
      title: 'gym',
      tag: 'health',
      durationMin: 60,
      dueMin: 780,
      window: 'morning',
    })
    expect(out).toContain('Best slots')
  })

  it('defaults an absent tag to work, clamps duration, drops an invalid window', async () => {
    const suggestSlots = vi.fn(() => 'ok')
    const exec = { suggestSlots } as unknown as ToolExecutor
    await runTool(
      'suggest_slots',
      { title: 'deep work', durationMin: 99999, window: 'midnight' },
      exec
    )
    expect(suggestSlots).toHaveBeenCalledWith({
      title: 'deep work',
      tag: 'work',
      durationMin: 600,
      dueMin: undefined,
      window: undefined,
    })
  })
})

/* plan_blocks gains an optional per-place `recurrence` (#159): the runTool
   dispatch parses freq/interval/until/count and the BYDAY CSV into a clean
   Rrule before handing the place to the executor — which expands it. */
describe('plan_blocks recurrence', () => {
  it('exposes a recurrence schema on each place (freq DAILY|WEEKLY)', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'plan_blocks')!
    const place = (
      tool.parameters as {
        properties: {
          places: {
            items: { properties: Record<string, { properties?: { freq?: { enum?: string[] } } }> }
          }
        }
      }
    ).properties.places.items.properties
    expect(place.recurrence).toBeDefined()
    expect(place.recurrence.properties!.freq!.enum).toEqual(['DAILY', 'WEEKLY'])
  })

  it('parses a weekly recurrence with a BYDAY CSV into an Rrule on the place', async () => {
    const plan = vi.fn<ToolExecutor['plan']>(() => 'ok')
    const exec = { plan } as unknown as ToolExecutor
    await runTool(
      'plan_blocks',
      {
        places: [
          {
            title: 'gym',
            tag: 'health',
            dayOffset: 0,
            startMin: 420,
            durationMin: 60,
            recurrence: { freq: 'WEEKLY', byday: 'MO,WE', count: 24 },
          },
        ],
      },
      exec
    )
    const places = plan.mock.calls[0][0].places
    expect(places[0].rrule).toEqual({ freq: 'WEEKLY', interval: 1, byday: ['MO', 'WE'], count: 24 })
  })

  it('drops a monthly recurrence (unsupported) while still placing the block', async () => {
    const plan = vi.fn<ToolExecutor['plan']>(() => 'ok')
    const exec = { plan } as unknown as ToolExecutor
    await runTool(
      'plan_blocks',
      { places: [{ title: 'rent', tag: 'work', dayOffset: 0, recurrence: { freq: 'MONTHLY' } }] },
      exec
    )
    const places = plan.mock.calls[0][0].places
    expect(places).toHaveLength(1)
    expect(places[0].rrule).toBeUndefined()
  })
})

/* The undo_last_action tool (#162): a no-param recovery that reverses the
   turn's last mutating tool. Schema registration + the runTool dispatch. */
describe('undo_last_action tool', () => {
  it('is registered, parameterless (no required args)', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'undo_last_action')
    expect(tool).toBeDefined()
    expect((tool!.parameters as { required: string[] }).required).toEqual([])
    expect((tool!.parameters as { properties: object }).properties).toEqual({})
  })

  it('dispatches to exec.undoLast and returns its summary verbatim', async () => {
    const undoLast = vi.fn(() => 'Undone — took back the three blocks I had just placed.')
    const exec = { undoLast } as unknown as ToolExecutor
    const out = await runTool('undo_last_action', {}, exec)
    expect(undoLast).toHaveBeenCalledTimes(1)
    expect(out).toBe('Undone — took back the three blocks I had just placed.')
  })

  it('ignores any stray args the model sends (no params to parse)', async () => {
    const undoLast = vi.fn(() => 'nothing to undo yet — I haven’t changed the week this turn.')
    const exec = { undoLast } as unknown as ToolExecutor
    const out = await runTool('undo_last_action', { query: 'gym', count: 3 }, exec)
    expect(undoLast).toHaveBeenCalledWith()
    expect(out).toMatch(/nothing to undo/i)
  })
})

/* propose_scenarios (#293): the plan-mode tool — schema registration, the
   runTool sanitize pass, and the mewTools planMode gear that re-advertises
   the registry per Settings without touching the executor. */
describe('propose_scenarios tool (#293)', () => {
  it('is registered chat-only with tasks required (title + tag per task)', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'propose_scenarios')
    expect(tool).toBeDefined()
    expect(tool!.description).toMatch(/INSTEAD of plan_blocks/)
    expect(tool!.description).toMatch(/END your turn/)
    const params = tool!.parameters as {
      required: string[]
      properties: { tasks: { items: { required: string[] } } }
    }
    expect(params.required).toEqual(['tasks'])
    expect(params.properties.tasks.items.required).toEqual(['title', 'tag'])
  })

  it('sanitizes loose args: trims, defaults tags, clamps durations, drops junk', async () => {
    const proposeScenarios = vi.fn(() => 'ok')
    const exec = { proposeScenarios } as unknown as ToolExecutor
    await runTool(
      'propose_scenarios',
      {
        prompt: '  three ways ',
        tasks: [
          { title: ' deck ', tag: 'work', durationMin: 9999, window: 'morning' },
          { title: 'gym', tag: 'bogus', dueMin: 780 },
          { title: '', tag: 'work' }, // dropped: empty title
          null,
        ],
      },
      exec
    )
    const [{ prompt, tasks }] = proposeScenarios.mock.calls[0] as unknown as [
      { prompt: string; tasks: { title: string }[] },
    ]
    expect(prompt).toBe('three ways')
    expect(tasks).toEqual([
      { title: 'deck', tag: 'work', durationMin: 600, due: undefined, window: 'morning' },
      { title: 'gym', tag: 'work', durationMin: undefined, due: 780, window: undefined },
    ])
  })

  it('an empty call never reaches the executor', async () => {
    const proposeScenarios = vi.fn(() => 'ok')
    const exec = { proposeScenarios } as unknown as ToolExecutor
    const out = await runTool('propose_scenarios', { tasks: [] }, exec)
    expect(proposeScenarios).not.toHaveBeenCalled()
    expect(out).toMatch(/to propose, the call needs at least one task/)
  })

  it("mewTools gears the registry: 'off' drops the tool, 'always' lowers the floor to two", () => {
    expect(mewTools('off').some((t) => t.name === 'propose_scenarios')).toBe(false)
    expect(mewTools('off').length).toBe(MEW_TOOLS.length - 1)
    const always = mewTools('always').find((t) => t.name === 'propose_scenarios')!
    expect(always.description).toMatch(/two or more separate plannable items/)
    // 'auto' (the default) IS the registry, three-item floor
    expect(mewTools()).toBe(MEW_TOOLS)
    expect(mewTools('auto').find((t) => t.name === 'propose_scenarios')!.description).toMatch(
      /three or more separate plannable items/
    )
  })
})

/* list_blocks (#333) — a READ-ONLY tool: schema registration + the runTool
   dispatch that resolves the loose `day` word/offset and clamps the tag before
   handing them to the executor's itemized readout. */
describe('list_blocks tool', () => {
  it('is registered, read-only, with NO required args (defaults to today)', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'list_blocks')
    expect(tool).toBeDefined()
    expect((tool!.parameters as { required: string[] }).required).toEqual([])
    // the description names it read-only and points the model at name+time targeting
    expect(tool!.description).toMatch(/Read-only\./)
    expect(tool!.description).toMatch(/before editing, moving, or removing/i)
  })

  it("resolves the day word: 'today'→0, 'tomorrow'→1, 'week'→'week', a numeric string→offset", async () => {
    const listBlocks = vi.fn(() => "here's today: - 9:00–10:00 deep work [work]")
    const exec = { listBlocks } as unknown as ToolExecutor

    await runTool('list_blocks', { day: 'today' }, exec)
    expect(listBlocks).toHaveBeenLastCalledWith({ day: 0, tag: undefined, forModel: true })
    await runTool('list_blocks', { day: 'tomorrow' }, exec)
    expect(listBlocks).toHaveBeenLastCalledWith({ day: 1, tag: undefined, forModel: true })
    await runTool('list_blocks', { day: 'week' }, exec)
    expect(listBlocks).toHaveBeenLastCalledWith({ day: 'week', tag: undefined, forModel: true })
    await runTool('list_blocks', { day: '2' }, exec)
    expect(listBlocks).toHaveBeenLastCalledWith({ day: 2, tag: undefined, forModel: true })
    // an omitted day defaults to today
    await runTool('list_blocks', {}, exec)
    expect(listBlocks).toHaveBeenLastCalledWith({ day: 0, tag: undefined, forModel: true })
  })

  it('passes a valid tag and drops an invalid one', async () => {
    const listBlocks = vi.fn(() => 'ok')
    const exec = { listBlocks } as unknown as ToolExecutor
    await runTool('list_blocks', { day: 'today', tag: 'health' }, exec)
    expect(listBlocks).toHaveBeenLastCalledWith({ day: 0, tag: 'health', forModel: true })
    await runTool('list_blocks', { day: 'today', tag: 'bogus' }, exec)
    expect(listBlocks).toHaveBeenLastCalledWith({ day: 0, tag: undefined, forModel: true })
  })
})

/* Granular calendar ops (#335): resize_block / duplicate_block / move_relative —
   schema registration + the runTool dispatch that parses/clamps args before
   handing them to the executor. */
describe('resize_block tool (#335)', () => {
  it('is registered with query required and both durationMin + deltaMin', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'resize_block')
    expect(tool).toBeDefined()
    expect((tool!.parameters as { required: string[] }).required).toEqual(['query'])
    const props = (tool!.parameters as { properties: Record<string, unknown> }).properties
    expect(props.durationMin).toBeDefined()
    expect(props.deltaMin).toBeDefined()
    expect(tool!.description).toMatch(/keeping its start|start time fixed/i)
  })

  it('dispatches an absolute duration to exec.resize (clamped)', async () => {
    const resize = vi.fn(() => 'Updated — deck is now 9:00–10:30 (90 min).')
    const exec = { resize } as unknown as ToolExecutor
    await runTool('resize_block', { query: 'deck', durationMin: 90, at: '9:00' }, exec)
    /* one named object since #165 — the same four values */
    expect(resize).toHaveBeenCalledWith({
      query: 'deck',
      resize: { durationMin: 90, relDurationMin: undefined },
      at: '9:00',
      scope: undefined,
    })
  })

  it('dispatches a signed delta as relDurationMin, and carries the recurring scope', async () => {
    const resize = vi.fn(() => 'ok')
    const exec = { resize } as unknown as ToolExecutor
    await runTool('resize_block', { query: 'gym', deltaMin: 30, scope: 'series' }, exec)
    expect(resize).toHaveBeenCalledWith({
      query: 'gym',
      resize: { durationMin: undefined, relDurationMin: 30 },
      at: undefined,
      scope: 'series',
    })
  })

  it('an empty call (no duration, no delta) never reaches the executor', async () => {
    const resize = vi.fn(() => 'ok')
    const exec = { resize } as unknown as ToolExecutor
    const out = await runTool('resize_block', { query: 'deck' }, exec)
    expect(resize).not.toHaveBeenCalled()
    expect(out).toMatch(/to resize, pass a durationMin or a deltaMin/)
  })
})

describe('duplicate_block tool (#335)', () => {
  it('is registered with query required and a recurrence schema (DAILY|WEEKLY)', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'duplicate_block')
    expect(tool).toBeDefined()
    expect((tool!.parameters as { required: string[] }).required).toEqual(['query'])
    const props = (
      tool!.parameters as {
        properties: { recurrence: { properties: { freq: { enum: string[] } } } }
      }
    ).properties
    expect(props.recurrence.properties.freq.enum).toEqual(['DAILY', 'WEEKLY'])
    expect(tool!.description).toMatch(/original (stays|is untouched|calendar event is untouched)/i)
  })

  it('dispatches the destination and a parsed recurrence to exec.duplicate', async () => {
    const duplicate = vi.fn(() => 'Copied — deck now also lives friday at 9:00–10:00.')
    const exec = { duplicate } as unknown as ToolExecutor
    await runTool(
      'duplicate_block',
      { query: 'deck', at: '9:00', toDayOffset: 3, recurrence: { freq: 'WEEKLY', byday: 'MO,WE' } },
      exec
    )
    /* one named object since #165, with the opts bag flattened in — same values */
    expect(duplicate).toHaveBeenCalledWith({
      query: 'deck',
      toDayOffset: 3,
      toStartMin: undefined,
      rrule: { freq: 'WEEKLY', interval: 1, byday: ['MO', 'WE'] },
      at: '9:00',
    })
  })

  it('drops a monthly (unsupported) recurrence while still copying', async () => {
    const duplicate = vi.fn<ToolExecutor['duplicate']>(() => 'ok')
    const exec = { duplicate } as unknown as ToolExecutor
    await runTool(
      'duplicate_block',
      { query: 'deck', toDayOffset: 1, recurrence: { freq: 'MONTHLY' } },
      exec
    )
    /* the opts bag is flattened into duplicate's one named object (#165), so its
       fields are read off that object rather than off a second position */
    const [args] = duplicate.mock.calls[0]
    expect(args.rrule).toBeUndefined()
    expect(args.toDayOffset).toBe(1)
  })
})

describe('plan_budget tool (task 169)', () => {
  it('is registered with the name required, described in the positive voice', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'plan_budget')
    expect(tool).toBeDefined()
    expect((tool!.parameters as { required: string[] }).required).toEqual(['title'])
    expect(tool!.description).toMatch(/'plan paperwork this week'/)
    expect(
      tool!.description.match(/\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi)
    ).toBeNull()
  })

  it('dispatches the name to exec.planBudget, the week words left out', async () => {
    const planBudget = vi.fn(async () => 'Work: 12h planned this week — within your cap of 20h.')
    const exec = { planBudget } as unknown as ToolExecutor
    expect(await runTool('plan_budget', { title: ' paperwork ' }, exec)).toBe(
      'Work: 12h planned this week — within your cap of 20h.'
    )
    expect(planBudget).toHaveBeenLastCalledWith({ title: 'paperwork' })
    await runTool('plan_budget', { title: 'paperwork this week' }, exec)
    expect(planBudget).toHaveBeenLastCalledWith({ title: 'paperwork' })
  })

  it('a missing name asks for it, and the executor stays out of it', async () => {
    const planBudget = vi.fn(async () => 'ok')
    const exec = { planBudget } as unknown as ToolExecutor
    expect(await runTool('plan_budget', {}, exec)).toBe(
      "to plan a budget's week, name it ('paperwork')"
    )
    expect(await runTool('plan_budget', { title: ' this week' }, exec)).toMatch(/name it/)
    expect(planBudget).not.toHaveBeenCalled()
  })
})

describe('move_relative tool (#335)', () => {
  it('is registered with query + direction required (enum of the four nudges)', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'move_relative')
    expect(tool).toBeDefined()
    expect((tool!.parameters as { required: string[] }).required).toEqual(['query', 'direction'])
    const dir = (tool!.parameters as { properties: { direction: { enum: string[] } } }).properties
      .direction
    expect(dir.enum).toEqual(['earlier', 'later', 'next_day', 'next_free'])
  })

  it('dispatches a valid direction + amount to exec.relativeMove', async () => {
    const relativeMove = vi.fn(() => 'Moved — deck now lives today at 8:30.')
    const exec = { relativeMove } as unknown as ToolExecutor
    await runTool(
      'move_relative',
      { query: 'deck', direction: 'earlier', amountMin: 30, at: '9:00' },
      exec
    )
    expect(relativeMove).toHaveBeenCalledWith({
      query: 'deck',
      direction: 'earlier',
      amountMin: 30,
      at: '9:00',
    })
  })

  it('an invalid direction never reaches the executor', async () => {
    const relativeMove = vi.fn(() => 'ok')
    const exec = { relativeMove } as unknown as ToolExecutor
    const out = await runTool('move_relative', { query: 'deck', direction: 'sideways' }, exec)
    expect(relativeMove).not.toHaveBeenCalled()
    expect(out).toMatch(/pass a direction/)
  })
})

/* get_planning_context (PLANNER slice 3) — a READ-ONLY tool: priorities, the
   budget ledger, and each day's calendar load and fit in one read. */
describe('get_planning_context tool (PLANNER slice 3)', () => {
  it('is registered, read-only, with no required args, and described in the positive voice', () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'get_planning_context')
    expect(tool).toBeDefined()
    expect((tool!.parameters as { required: string[] }).required).toEqual([])
    expect(tool!.description).toMatch(/the week and the undo history stay exactly as they are/i)
    expect(tool!.description).toMatch(
      /has room at your minimums, with 30 min free; at your maximums it runs 2 hours over/
    )
    /* says what to do, with no negation words (the slice 0 ratchet's regex) */
    expect(
      tool!.description.match(/\b(never|not|no|without|nothing|neither|nor|cannot)\b|\w+n't/gi)
    ).toBeNull()
  })

  it('the tool count is 26 with it, propose_day (PLANNER slice 6) and plan_budget (task 169)', () => {
    expect(MEW_TOOLS).toHaveLength(26)
  })

  it('dispatches a clamped day and span to exec.planningContext', async () => {
    const planningContext = vi.fn(() => 'Priorities, in order: 1 fitness')
    const exec = { planningContext } as unknown as ToolExecutor
    expect(await runTool('get_planning_context', {}, exec)).toBe('Priorities, in order: 1 fitness')
    expect(planningContext).toHaveBeenLastCalledWith({ dayOffset: 0, span: 1 })
    await runTool('get_planning_context', { dayOffset: 2, span: 7 }, exec)
    expect(planningContext).toHaveBeenLastCalledWith({ dayOffset: 2, span: 7 })
    await runTool('get_planning_context', { dayOffset: 40, span: 0 }, exec)
    expect(planningContext).toHaveBeenLastCalledWith({ dayOffset: 13, span: 1 })
  })
})

/* task 161 round 2 (B2): a keyed move carries the recurring scope, as #343's
   edit, remove, resize, split and batch do */
describe('move_task tool: the recurring scope', () => {
  it('has the scope in its schema, and dispatches it to the executor', async () => {
    const tool = MEW_TOOLS.find((t) => t.name === 'move_task')!
    expect(
      (tool.parameters as { properties: Record<string, unknown> }).properties.scope
    ).toMatchObject({
      enum: ['this', 'following', 'series'],
    })
    const move = vi.fn(() => 'ok')
    const exec = { move } as unknown as ToolExecutor
    await runTool('move_task', { query: 'gym', toStartMin: 1200, scope: 'following' }, exec)
    expect(move).toHaveBeenCalledWith(
      expect.objectContaining({ query: 'gym', toStartMin: 1200, scope: 'following' })
    )
    await runTool('move_task', { query: 'gym', toStartMin: 1200, scope: 'everything' }, exec)
    expect(move).toHaveBeenLastCalledWith(expect.not.objectContaining({ scope: expect.anything() }))
  })
})
