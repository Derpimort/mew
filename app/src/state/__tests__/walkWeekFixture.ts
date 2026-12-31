/* Task 107: the scenario walk's week, as its export left it (Thursday
   2027-01-07, 8:35): its 93 blocks and the 32 rules the walk kept, in
   neutral names. The walk asked its five questions of this week. The
   blocks keep the export's fields; a calendar event carries a link of its
   own id. Generated from the export, so nothing here is written by hand. */

import { dayKey } from '../../domain/time'
import type { Block, BlockStatus, MemoryEvent, PrefPayload, Tag } from '../../domain/types'

/** the walk's clock when it asked */
export const WALK_NOW = new Date(2027, 0, 7, 8, 35)

type Row = [string, string, Tag, string, number, number, BlockStatus, boolean, boolean?]
/* id, title, tag, day, start, end, status, protected, a calendar's event */
const ROWS: Row[] = [
  ['b1lwnkqarrvb', 'Sprint planning', 'work', '2026-12-28', 540, 600, 'done', false],
  ['bkx0azhnrrvb', 'Feature work — deep work', 'work', '2026-12-28', 600, 780, 'done', true],
  ['axq2i707rrvb', 'Code review', 'work', '2026-12-28', 840, 960, 'rolled', false],
  ['pgnumughrrvb', 'Run', 'private', '2026-12-28', 1020, 1080, 'done', true],
  ['2kw5l8burrvb', 'Sprint planning', 'work', '2026-12-29', 540, 600, 'done', false],
  ['yd1rksx2rrvb', 'Feature work — deep work', 'work', '2026-12-29', 600, 780, 'done', true],
  ['socbmkjarrvb', 'Code review', 'work', '2026-12-29', 840, 960, 'rolled', false],
  ['nj9nw4yorrvb', 'Run', 'private', '2026-12-29', 1020, 1080, 'done', true],
  ['xilbqzjsrrvb', 'Sprint planning', 'work', '2026-12-30', 540, 600, 'done', false],
  ['ujpl1832rrvb', 'Feature work — deep work', 'work', '2026-12-30', 600, 780, 'done', true],
  ['3lb1oiukrrvb', 'Code review', 'work', '2026-12-30', 840, 960, 'rolled', false],
  ['cm9gi00orrvb', 'Run', 'private', '2026-12-30', 1020, 1080, 'done', true],
  ['47wmq1z0rrvb', 'Sprint planning', 'work', '2026-12-31', 540, 600, 'done', false],
  ['86zsekm9rrvb', 'Feature work — deep work', 'work', '2026-12-31', 600, 780, 'done', true],
  ['2s80kxjnrrvb', 'Code review', 'work', '2026-12-31', 840, 960, 'rolled', false],
  ['tb1dz3w7rrvb', 'Run', 'private', '2026-12-31', 1020, 1080, 'done', true],
  ['3urx8atrrrvb', 'Sprint planning', 'work', '2027-01-01', 540, 600, 'done', false],
  ['5zx9nj3crrvb', 'Feature work — deep work', 'work', '2027-01-01', 600, 780, 'done', true],
  ['pwtycgr1rrvb', 'Code review', 'work', '2027-01-01', 840, 960, 'rolled', false],
  ['euaxurhkrrvb', 'Run', 'private', '2027-01-01', 1020, 1080, 'done', true],
  ['y2bzsuedrrvb', 'Sprint planning', 'work', '2027-01-02', 540, 600, 'done', false],
  ['9ejwmcavrrvb', 'Feature work — deep work', 'work', '2027-01-02', 600, 780, 'done', true],
  ['5g5azaxmrrvb', 'Code review', 'work', '2027-01-02', 840, 960, 'rolled', false],
  ['vw035uo1rrvb', 'Run', 'private', '2027-01-02', 1020, 1080, 'done', true],
  ['bsnywjnquphy', 'Personal time', 'private', '2027-01-04', 405, 495, 'open', false],
  ['lnnxmfzatith', 'team sync', 'work', '2027-01-04', 540, 720, 'open', false, true],
  ['ipbmbh39uphy', 'Lunch', 'private', '2027-01-04', 720, 780, 'open', false],
  ['flj7ns4auphy', 'Breather', 'rest', '2027-01-04', 780, 795, 'open', false],
  ['fckn4b2guphy', 'Gaming', 'work', '2027-01-04', 1005, 1050, 'open', false],
  ['r6nyq01huphy', 'Dinner', 'private', '2027-01-04', 1110, 1170, 'open', false],
  ['pzw2ksdrwabx', 'partner time', 'work', '2027-01-04', 1170, 1230, 'open', true],
  ['ax98sucyuphy', 'Evening float', 'work', '2027-01-04', 1230, 1275, 'open', false],
  ['y7sao482uv3p', 'Personal time', 'private', '2027-01-05', 405, 495, 'open', false],
  ['zsgal904tith', 'team sync', 'work', '2027-01-05', 540, 720, 'open', false, true],
  ['9zbdvqcuuv3p', 'Lunch', 'private', '2027-01-05', 720, 780, 'open', false],
  ['z0np0hivuv3p', 'Breather', 'rest', '2027-01-05', 780, 795, 'open', false],
  ['f256w1ghuv3p', 'Gaming', 'work', '2027-01-05', 1005, 1050, 'open', false],
  ['sg606vmyuv3p', 'Dinner', 'private', '2027-01-05', 1110, 1170, 'open', false],
  ['3h24662hwc4t', 'partner time', 'work', '2027-01-05', 1170, 1230, 'open', true],
  ['2mo216afwc4r', 'paperwork', 'work', '2027-01-05', 1230, 1275, 'open', true],
  ['qf0x4cb1uv3p', 'Evening float', 'work', '2027-01-05', 1275, 1320, 'open', false],
  ['2566d4i4yj5g', 'Paperwork', 'work', '2027-01-06', 330, 390, 'open', true],
  ['9hcu4h3vw1en', 'Personal time', 'private', '2027-01-06', 405, 495, 'open', false],
  ['k455avdgtith', 'team sync', 'work', '2027-01-06', 540, 720, 'open', false, true],
  ['g7pmllebtith', 'team sync', 'work', '2027-01-06', 720, 810, 'open', false, true],
  ['h9zvbe00w1en', 'Lunch', 'private', '2027-01-06', 810, 870, 'done', false],
  ['gc5pe45iw1en', 'Breather', 'rest', '2027-01-06', 870, 885, 'done', false],
  ['denyflbqw1en', 'Gaming', 'work', '2027-01-06', 1005, 1050, 'done', false],
  ['lk61wjjuw1en', 'Dinner', 'private', '2027-01-06', 1110, 1170, 'done', false],
  ['330c7uv7wh6y', 'partner time', 'work', '2027-01-06', 1170, 1230, 'open', true],
  ['qb7ex1kuw1en', 'Evening float', 'work', '2027-01-06', 1230, 1275, 'done', false],
  ['ug4p85m5w36w', 'Personal time', 'private', '2027-01-07', 405, 495, 'open', false],
  ['vrdl49tqtith', 'team sync', 'work', '2027-01-07', 540, 720, 'open', false, true],
  ['ja3tej8pw36w', 'Lunch', 'private', '2027-01-07', 720, 780, 'open', false],
  ['lh8jt77pw36w', 'Breather', 'rest', '2027-01-07', 780, 795, 'open', false],
  ['ruk40dfk0ily', 'client follow-ups', 'work', '2027-01-07', 810, 930, 'open', true],
  ['efzlk8bktith', 'team sync', 'work', '2027-01-07', 990, 1050, 'open', false, true],
  ['0gc9qr8lw36w', 'Gaming', 'work', '2027-01-07', 1050, 1095, 'open', false],
  ['nkv59ngrw36w', 'Dinner', 'private', '2027-01-07', 1110, 1170, 'open', false],
  ['33li18y8wj03', 'partner time', 'work', '2027-01-07', 1170, 1230, 'open', true],
  ['jn3y75j9wj02', 'paperwork', 'work', '2027-01-07', 1230, 1275, 'open', true],
  ['1nq4xhqlw36w', 'Evening float', 'work', '2027-01-07', 1275, 1320, 'open', false],
  ['i4l7sqrpw4yt', 'Personal time', 'private', '2027-01-08', 405, 495, 'open', false],
  ['ix4twb3wtith', 'team sync', 'work', '2027-01-08', 540, 720, 'open', false, true],
  ['iupojuch0nb2', 'fitness', 'work', '2027-01-08', 725, 785, 'open', true],
  ['ul34yy5vw4yt', 'Breather', 'rest', '2027-01-08', 795, 810, 'open', false],
  ['iempmmqc0ilt', 'report', 'work', '2027-01-08', 810, 930, 'open', true],
  ['swquumcaw4yt', 'Lunch', 'private', '2027-01-08', 930, 990, 'open', false],
  ['uwzxtzdtw4yt', 'Gaming', 'work', '2027-01-08', 1005, 1050, 'open', false],
  ['dyuul4mhw4yt', 'Dinner', 'private', '2027-01-08', 1110, 1170, 'open', false],
  ['h9uy0dtkwl00', 'partner time', 'work', '2027-01-08', 1170, 1230, 'open', true],
  ['2jr8j9ix0kyg', 'paperwork', 'work', '2027-01-08', 1230, 1410, 'open', true],
  ['hvdl0df60ilv', 'budget review', 'work', '2027-01-08', 1275, 1395, 'open', true],
  ['n5rsn3mrw6rd', 'Personal time', 'private', '2027-01-09', 405, 495, 'open', false],
  ['37vvirriwmui', 'paperwork', 'work', '2027-01-09', 540, 660, 'open', true],
  ['g3nle54cw6rd', 'Lunch', 'private', '2027-01-09', 660, 720, 'open', false],
  ['0ojr7v9zwmuj', 'Breather', 'rest', '2027-01-09', 720, 735, 'open', false],
  ['qx9k2td8wmui', 'partner time', 'work', '2027-01-09', 750, 930, 'open', true],
  ['4hzxnz1qw4yt', 'Evening float', 'work', '2027-01-09', 930, 975, 'open', false],
  ['jphek65w0kyg', 'Breather', 'rest', '2027-01-09', 975, 990, 'open', false],
  ['iqzct24aw6rd', 'Gaming', 'work', '2027-01-09', 1005, 1050, 'open', false],
  ['nxykczxdw6rd', 'Dinner', 'private', '2027-01-09', 1110, 1170, 'open', false],
  ['cvg5zjjdw6rd', 'Evening float', 'work', '2027-01-09', 1230, 1275, 'open', false],
  ['clijojdiw8jo', 'Personal time', 'private', '2027-01-10', 405, 495, 'open', false],
  ['jtlt1q04yj5f', 'Deep work I', 'work', '2027-01-10', 510, 600, 'open', true],
  ['4hpet4d1w8jo', 'Lunch', 'private', '2027-01-10', 660, 720, 'open', false],
  ['g345047mw8jo', 'Gaming', 'work', '2027-01-10', 1005, 1050, 'open', false],
  ['9nv080dww8jo', 'Dinner', 'private', '2027-01-10', 1110, 1170, 'open', false],
  ['agd91q9xwonw', 'partner time', 'work', '2027-01-10', 1170, 1230, 'open', true],
  ['ciekfsw7w8jo', 'Evening float', 'work', '2027-01-10', 1230, 1275, 'open', false],
  ['1iik0fmoyj5g', 'Deep work III', 'work', '2027-01-11', 390, 480, 'open', true],
  ['uccmzxkfyj5g', 'Deep work II', 'work', '2027-01-11', 510, 600, 'open', true],
  ['n59tjx3byj5g', 'Dinner', 'private', '2027-01-11', 1110, 1170, 'open', true],
]

/** the walk's week as blocks */
export const walkBlocks = (): Block[] =>
  ROWS.map(([id, title, tag, day, startMin, endMin, status, isProtected, event]) => ({
    id,
    title,
    tag,
    dayKey: day,
    startMin,
    endMin,
    status,
    protected: isProtected,
    calendarRefs: [],
    estimateSource: 'user',
    ...(event ? { external: { calId: 'work', eventId: id } } : {}),
  }))

/* the rules, each with the time it was kept */
const PREFS: [number, PrefPayload][] = [
  [
    1799024402592,
    {
      kind: 'priority',
      match: 'paperwork',
      value: 'priority 2',
      stated: 'my priorities are fitness, paperwork, work, personal time',
      spec: { t: 'priority', rank: 2 },
      source: 'stated',
    },
  ],
  [
    1799024402592,
    {
      kind: 'priority',
      match: 'fitness',
      value: 'priority 1',
      stated: 'my priorities are fitness, paperwork, work, personal time',
      spec: { t: 'priority', rank: 1 },
      source: 'stated',
    },
  ],
  [
    1799024402592,
    {
      kind: 'priority',
      match: 'work',
      value: 'priority 3',
      stated: 'my priorities are fitness, paperwork, work, personal time',
      spec: { t: 'priority', rank: 3 },
      source: 'stated',
    },
  ],
  [
    1799024402593,
    {
      kind: 'priority',
      match: 'personal time',
      value: 'priority 4',
      stated: 'my priorities are fitness, paperwork, work, personal time',
      spec: { t: 'priority', rank: 4 },
      source: 'stated',
    },
  ],
  [
    1799024403965,
    {
      kind: 'time-default',
      match: 'fitness',
      value: 'starts 05:45',
      stated: 'fitness is always at 5:45',
    },
  ],
  [
    1799024405331,
    { kind: 'duration-default', match: 'fitness', value: '60m', stated: 'fitness takes 60 min' },
  ],
  [
    1799024406698,
    {
      kind: 'flexibility',
      match: 'fitness',
      value: 'stays where it is',
      stated: 'fitness stays put',
    },
  ],
  [
    1799024408067,
    {
      kind: 'time-default',
      match: 'work',
      value: 'starts 08:20',
      stated: 'work is always at 8:20',
    },
  ],
  [
    1799024409429,
    {
      kind: 'time-default',
      match: 'work stop',
      value: 'starts 16:45',
      stated: 'work stop is always at 16:45',
    },
  ],
  [
    1799024410799,
    {
      kind: 'fact',
      match: 'I stop work at 16:45',
      value: 'I stop work at 16:45',
      stated: 'I stop work at 16:45',
    },
  ],
  [
    1799024412163,
    {
      kind: 'time-default',
      match: 'dinner',
      value: 'starts 18:45',
      stated: 'dinner is always at 18:45',
    },
  ],
  [
    1799024413531,
    {
      kind: 'flex',
      match: 'lunch',
      value: '45–60 min, starting between 11:00 and 13:30',
      stated: 'lunch between 11:00 and 13:30 for 45-60 min',
      spec: { t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: 660, latestStartMin: 810 },
      source: 'stated',
    },
  ],
  [
    1799024414899,
    {
      kind: 'flex',
      match: 'gaming',
      value: '45 min, starting between 16:45 and 18:00',
      stated: 'gaming between 16:45 and 18:00 for 45 min',
      spec: { t: 'flex', minMin: 45, maxMin: 45, earliestStartMin: 1005, latestStartMin: 1080 },
      source: 'stated',
    },
  ],
  [
    1799024416265,
    { kind: 'ordering', match: 'gaming', value: 'after work', stated: 'gaming comes after work' },
  ],
  [
    1799024417631,
    { kind: 'fact', match: 'gaming', value: 'gaming is skippable', stated: 'gaming is skippable' },
  ],
  [
    1799024419022,
    {
      kind: 'flex',
      match: 'evening float',
      value: '45 min, starting between 20:30 and 21:15',
      stated: 'evening float between 20:30 and 21:15 for 45 min',
      spec: { t: 'flex', minMin: 45, maxMin: 45, earliestStartMin: 1230, latestStartMin: 1275 },
      source: 'stated',
    },
  ],
  [
    1799024422873,
    {
      kind: 'budget',
      match: 'personal time',
      value: 'at least 21h a week',
      stated: 'at least 21h of personal time a week',
      spec: { t: 'budget', unit: 'min', floor: 1260 },
      source: 'stated',
    },
  ],
  [
    1799024424241,
    {
      kind: 'budget',
      match: 'personal time',
      value: 'about 25h a week',
      stated: 'about 25h of personal time a week',
      spec: { t: 'budget', unit: 'min', target: 1500 },
      source: 'stated',
    },
  ],
  [
    1799024425627,
    {
      kind: 'flex',
      match: 'personal time',
      value: '60–90 min, starting between 6:45 and 7:15',
      stated: 'personal time between 6:45 and 7:15 for 60-90 min',
      spec: { t: 'flex', minMin: 60, maxMin: 90, earliestStartMin: 405, latestStartMin: 435 },
      source: 'stated',
    },
  ],
  [
    1799024426988,
    {
      kind: 'budget',
      match: 'gaming',
      value: 'at least 3 sessions a week',
      stated: 'at least 3 sessions of gaming a week',
      spec: { t: 'budget', unit: 'count', floor: 3 },
      source: 'stated',
    },
  ],
  [
    1799024428355,
    {
      kind: 'budget',
      match: 'gaming',
      value: 'at most 4 sessions a week',
      stated: 'at most 4 sessions of gaming a week',
      spec: { t: 'budget', unit: 'count', cap: 4 },
      source: 'stated',
    },
  ],
  [
    1799024429724,
    {
      kind: 'budget',
      match: 'paperwork',
      value: 'at least 3.5h a week',
      stated: 'at least 3.5h of paperwork a week',
      spec: { t: 'budget', unit: 'min', floor: 210 },
      source: 'stated',
    },
  ],
  [
    1799024431090,
    {
      kind: 'time-default',
      match: 'paperwork',
      value: 'starts 20:30',
      stated: 'paperwork is always at 20:30',
    },
  ],
  [
    1799024432465,
    {
      kind: 'ordering',
      match: 'partner time',
      value: 'after dinner',
      stated: 'partner time comes after dinner',
    },
  ],
  [
    1799024433838,
    {
      kind: 'budget',
      match: 'partner time',
      value: 'at least 7h a week',
      stated: 'at least 7h of partner time a week',
      spec: { t: 'budget', unit: 'min', floor: 420 },
      source: 'stated',
    },
  ],
  [
    1799024435205,
    {
      kind: 'duration-default',
      match: 'partner time',
      value: '60m',
      stated: 'partner time takes 60 min',
    },
  ],
  [
    1799024436571,
    {
      kind: 'fact',
      match: "if there's no gap between 12:00 and 13:3",
      value: "if there's no gap between 12:00 and 13:30, lunch is at 11:00",
      stated: "if there's no gap between 12:00 and 13:30, lunch is at 11:00",
    },
  ],
  [
    1799025606247,
    {
      kind: 'budget',
      match: 'personal time',
      value: 'at least 21h a week',
      stated: 'at least 21h of personal time a week',
      spec: { t: 'budget', unit: 'min', floor: 1260 },
      source: 'stated',
    },
  ],
  [
    1799025607607,
    {
      kind: 'budget',
      match: 'gaming',
      value: 'at least 3 sessions a week',
      stated: 'at least 3 sessions of gaming a week',
      spec: { t: 'budget', unit: 'count', floor: 3 },
      source: 'stated',
    },
  ],
  [
    1799236810813,
    {
      kind: 'flex',
      match: 'lunch',
      value: '45–60 min, starting between 11:00 and 13:30',
      stated: 'lunch between 11:00 and 13:30 for 45-60 min',
      spec: { t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: 660, latestStartMin: 810 },
      source: 'stated',
    },
  ],
  [
    1799237103626,
    {
      kind: 'flex',
      match: 'lunch',
      value: '30 min, starting between 12:00 and 13:00',
      stated: 'lunch between 12:00 and 13:00 for 30 min',
      spec: { t: 'flex', minMin: 30, maxMin: 30, earliestStartMin: 720, latestStartMin: 780 },
      source: 'stated',
    },
  ],
  [
    1799237110942,
    {
      kind: 'flex',
      match: 'lunch',
      value: '45–60 min, starting between 11:00 and 13:30',
      stated: 'lunch between 11:00 and 13:30 for 45-60 min',
      spec: { t: 'flex', minMin: 45, maxMin: 60, earliestStartMin: 660, latestStartMin: 810 },
      source: 'stated',
    },
  ],
]

/** the walk's rules as the memory log keeps them, oldest first */
export const walkMemory = (): MemoryEvent[] =>
  PREFS.map(([ts, pref], i) => ({
    id: `walk-rule-${i}`,
    ts,
    kind: 'preference',
    dayKey: dayKey(new Date(ts)),
    pref,
  }))
