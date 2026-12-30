/* The tools whose call leaves the week, the inbox, memory and settings as they
   are: reads, and the chat-only offers whose pick is the owner's own tap
   (offer_choices and propose_scenarios post chips, and the tap acts). propose_day
   sets the day with apply, so it stays with the changes. One list for the MCP
   annotations (SEC 4) and the web gate (SEC 3): a new tool counts as a change
   until it is listed here. */
export const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
  'find_slot',
  'suggest_slots',
  'get_planning_context',
  'analyze_day',
  'query_brain',
  'list_blocks',
  'offer_choices',
  'propose_scenarios',
])
