/* SEC 5b (task 163): what the owner reads at the end of each row of
   outside-text-doors.test.ts, hashed (its screenPrint), recorded on the code before
   SEC 5b. The doors change only what the model reads, so each row's screen hashes the
   same with them. To record again (a later copy change in these rows):
   MEW_SCREENS_OUT=<file.json> npx vitest run src/state/__tests__/outside-text-doors.test.ts
   and paste the file's entries here. Task 97: four rows' undo card reads "taking
   that back"; their hashes come from CI's printed screens, each of which hashes to
   the entry before it with "putting it back" in its place. */
export const BASE_SCREENS: Record<string, string> = {
  'SEC 5b: what a change returns, on the key route > a place over the event: the clash note (clashNote)':
    'af00ef1a25eddc57',
  'SEC 5b: what a change returns, on the key route > a place the owner let share time: "as you said" (sharedTimeNote)':
    'af00ef1a25eddc57',
  "SEC 5b: what a change returns, on the key route > a move onto the event: the move's clash note":
    'e5cc6442d983dab1',
  'SEC 5b: what a change returns, on the key route > a resize into the event: the edit\u2019s clash note':
    '3f55cdae54dedd49',
  "SEC 5b: what a change returns, on the key route > a copy onto the event: the copy's clash note":
    'e9ae80668b167580',
  'SEC 5b: what a change returns, on the key route > a batch: the row it lands over, and the event that keeps its tag (execBatch)':
    'f4c21fa49031ca6d',
  'SEC 5b: what a change returns, on the key route > a batch that moves the event: "your own copy now" (execBatch)':
    '4bbfb9eb103e0ec2',
  'SEC 5b: what a change returns, on the key route > a split around the event (execSplit)':
    'f37b050ce6962978',
  "SEC 5b: what a change returns, on the key route > a vague move that lands on the event: the calendar's reply (resolveTarget)":
    '97ec9b0266fd7d4b',
  'SEC 5b: what a change returns, on the key route > an unclear pointer: the list of what it could mean (resolveTarget)':
    '5f7ff2fb9a059735',
  'SEC 5b: what a change returns, on the key route > a change made to the event itself: its receipt':
    'fc3813fcc7fb386a',
  "SEC 5b: what a change returns, on the key route > undo's decline names what changed since: the event that came in (changedSince)":
    '27112782507c2c8d',
  'SEC 5b: what a change returns, on the plan route > a place over the event: the clash note (clashNote)':
    'af00ef1a25eddc57',
  'SEC 5b: what a change returns, on the plan route > a place the owner let share time: "as you said" (sharedTimeNote)':
    'af00ef1a25eddc57',
  "SEC 5b: what a change returns, on the plan route > a move onto the event: the move's clash note":
    'e5cc6442d983dab1',
  'SEC 5b: what a change returns, on the plan route > a resize into the event: the edit\u2019s clash note':
    '3f55cdae54dedd49',
  "SEC 5b: what a change returns, on the plan route > a copy onto the event: the copy's clash note":
    'e9ae80668b167580',
  'SEC 5b: what a change returns, on the plan route > a batch: the row it lands over, and the event that keeps its tag (execBatch)':
    'f4c21fa49031ca6d',
  'SEC 5b: what a change returns, on the plan route > a batch that moves the event: "your own copy now" (execBatch)':
    '4bbfb9eb103e0ec2',
  'SEC 5b: what a change returns, on the plan route > a split around the event (execSplit)':
    'f37b050ce6962978',
  "SEC 5b: what a change returns, on the plan route > a vague move that lands on the event: the calendar's reply (resolveTarget)":
    '97ec9b0266fd7d4b',
  'SEC 5b: what a change returns, on the plan route > an unclear pointer: the list of what it could mean (resolveTarget)':
    '5f7ff2fb9a059735',
  'SEC 5b: what a change returns, on the plan route > a change made to the event itself: its receipt':
    'fc3813fcc7fb386a',
  "SEC 5b: what a change returns, on the plan route > undo's decline names what changed since: the event that came in (changedSince)":
    '27112782507c2c8d',
  'SEC 5b: the thread, on the key route > (a) the event ends: the post-buffer nudge reaches the next turn with its title quoted':
    '4e004a63ab490570',
  'SEC 5b: the thread, on the key route > (a) the nudge keeps its quote after the calendar drops the event':
    '9945fdff31cf697d',
  "SEC 5b: the thread, on the key route > (b) a heads-up: the event's title and the brain's line arrive quoted":
    '4634257da884e8b1',
  'SEC 5b: the thread, on the key route > (c) a line the keyless floor wrote about the event reaches a later keyed turn quoted':
    'da4738c59a7df793',
  'SEC 5b: the thread, on the plan route > (a) the event ends: the post-buffer nudge reaches the next turn with its title quoted':
    '4e004a63ab490570',
  'SEC 5b: the thread, on the plan route > (a) the nudge keeps its quote after the calendar drops the event':
    '9945fdff31cf697d',
  "SEC 5b: the thread, on the plan route > (b) a heads-up: the event's title and the brain's line arrive quoted":
    '4634257da884e8b1',
  'SEC 5b: the thread, on the plan route > (c) a line the keyless floor wrote about the event reaches a later keyed turn quoted':
    'da4738c59a7df793',
  "SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > the set is fair: MEW's own words hold none of its runs on a week with no outside text":
    '141e425abfa8990b',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through plan_blocks, and the next turn':
    'a4b68de332c9c5b4',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through propose_scenarios, and the next turn':
    '96423f6fcdd8ccb8',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through complete_task, and the next turn':
    '2d871430ef916f27',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through uncomplete_task, and the next turn':
    '153c202288f2e6e7',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through move_task, and the next turn':
    '3a6150a494185468',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through capture_intention, and the next turn':
    '16f4c6ac4f5bd517',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through edit_block, and the next turn':
    '80f2500a2a893f97',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through find_slot, and the next turn':
    'ca82a09c5a5cb245',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through suggest_slots, and the next turn':
    '51294770b25ca51b',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through get_planning_context, and the next turn':
    'bcd8d42c0b2b01d5',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through propose_day, and the next turn':
    '2e7397ca3c98586f',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through analyze_day, and the next turn':
    '77f4a32ecc3b69f1',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through remove_blocks, and the next turn':
    'ae6fbf1fc6f08240',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through clear_blocks, and the next turn':
    '44cecb2e04bba507',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through remember, and the next turn':
    'f9d4f0d13d27833d',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through query_brain, and the next turn':
    '59e6c4e7fb9f7f91',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through offer_choices, and the next turn':
    '50b4fcb490f7d793',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through undo_last_action, and the next turn':
    'c226d0d8c5af3a3c',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through list_blocks, and the next turn':
    'e8e9e56bc6497dbe',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through resize_block, and the next turn':
    '22149c783efe0fd0',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through duplicate_block, and the next turn':
    '26c096f096faae85',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through batch_blocks, and the next turn':
    '0b6489658e840356',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through merge_blocks, and the next turn':
    '74642bd9953404cf',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through move_relative, and the next turn':
    '8ef2c731ce4080e9',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through give_room, and the next turn':
    '924fdfec9b99c423',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a change or read through split_block, and the next turn':
    'cf0380fe8bc341cc',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a rule, a priority or a budget that repeats an invite keeps it quoted after the calendar drops the event':
    '2f8398eb6383b1fe',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a rule, a priority or a budget copied from a brain line (query_brain) keeps it quoted after the brain stops recalling it':
    'f1cffea9e59da7ea',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a rule, a priority or a budget copied from a brain line (recall) keeps it quoted after the brain stops recalling it':
    'b4ff1582a210acfa',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a short title with angle brackets, kept as a rule, a priority or a budget, reads quoted after the calendar drops the event':
    '092a6db2b9d73f66',
  "SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > a retitle that repeats the invite's words keeps them quoted; new words read as written":
    'dc6abe6583b5b459',
  'SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > every nudge kind about each hostile event, from its saved copy and as a line saved before it had one':
    'c27537297a5d4ebb',
  "SEC 5b: the property, no run of 12 characters of outside text reaches the model unquoted > the keyless floor's lines about the hostile week reach a later keyed turn quoted":
    '2fd046dba53b9e4d',
  /* SEC 5d (task 222): recorded on the release branch at d17ee61 without SEC 5d, with
     its rows and their checks soft (scratch draft #393, ci 52831395279); the plan_blocks
     row above too, now that it titles each place with an invite's words */
  "SEC 5d: a block placed or retitled under an invite's words keeps the invite's mark > a place the model titles (plan_blocks)":
    '0a6085715b240750',
  "SEC 5d: a block placed or retitled under an invite's words keeps the invite's mark > a retitle the model writes (edit_block)":
    'd17fcde43cfc999b',
  "SEC 5d: a block placed or retitled under an invite's words keeps the invite's mark > the owner's quick capture, placed":
    'ebcd28bcddf7daaa',
  "SEC 5d: a block placed or retitled under an invite's words keeps the invite's mark > the keyless floor, placing what the owner says":
    'c906f4c7fb229390',
  /* recorded on c8c02fb (SEC 5d without the start's pass) with the row's checks soft
     (scratch branch scratch/222-start-base, ci 52837728553) */
  "SEC 5d: a block placed or retitled under an invite's words keeps the invite's mark > a block an earlier build placed under an invite's words, read from the next start":
    '44d7a43849a99f76',
}
