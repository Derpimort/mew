# Changelog

All notable changes to MEW are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and MEW's desktop builds use [Calendar Versioning](https://calver.org/) — `YYYY.M.PATCH`, a valid
[semver](https://semver.org/spec/v2.0.0.html) so the updater keeps ordering releases — from 2026.9.0
on (releases up to 0.7.0 used SemVer). The scheme is spelled out in [`.github/RELEASES.md`](.github/RELEASES.md).
Voice stays positive by design: this log names what MEW gained and what it learned to do better — never what you failed to do.

Versions track the desktop shell (`desktop/src-tauri/tauri.conf.json`); the web app ships from the
same tree (`app/dist`, dockerized) and rides the same notes. How releases are cut lives in
[`.github/RELEASES.md`](.github/RELEASES.md).

> **Issue numbers in sections below `[2026.9.0]` point at a different repository.** MEW was
> migrated from `Derpimort/mew-archive` (a private, maintainer-only repo) and these notes
> kept the predecessor's numbering, so a `#NNN` in any section below `[2026.9.0]` means
> `mew-archive#NNN` — not this repo's issue of that number. This repo's own counter has since
> passed most of them, so those citations resolve to unrelated live issues and pull requests here
> rather than to nothing. `[2026.9.0]` and later are this repo's own numbers and are correct as
> written. Released sections are left exactly as they were published; see #195.

## [Unreleased]

## [2027.1.0] — 2027-01-02

MEW 2027.1.0 answers the known issues named in 2026.12.1. A turn on your ChatGPT plan that fails
says why, in plain words. A research turn reads what its searches bring back, and the sources
under a reply name only the pages it drew on, in one "sources" chip. Links under a reply open in
your default browser, with a "copy link" chip beside each one. "Use your Claude plan" says which
Claude Code MEW found and gives the command that updates or signs in that install. "Download a
copy" on the desktop shows where the file went. Settings names MEW's version. And on Windows the
setup is one click: no pages, no admin prompt, and MEW opens when it is done.

Two of these answers, the ChatGPT plan turn and the research reply, come from reading the code and
the providers' documentation, and have not yet met a real round trip.

> **How to update:** at its next start MEW downloads 2027.1.0 and says "v2027.1.0 is
> downloaded and ready". Choose "restart now", and MEW opens again as 2027.1.0, with your
> week as it was. On Windows, an install from the `.msi` (in Program Files) first asks for
> administrator approval, and one from the setup `.exe` asks nothing; on Linux, the system asks
> for your password. If you decline, start MEW again: it offers the update once more.

### Added

- Google Calendar and ChatGPT plan sign-ins finish in any browser on this computer: beside the tap
  that opens your browser, "copy the sign-in link" copies the exact link, for whichever browser or
  profile holds your account. The line beside it says until when the link works. A Google sign-in
  now waits ten minutes for you, as a ChatGPT one does, and a tap from Settings or a chat card while
  it waits joins it: one link, and one answer finishes both.
- Settings names MEW's version on its last line ("MEW 2027.1.0"), so you can tell at a glance
  which build you are running and say so in a bug report. The desktop app reads it from itself;
  the web app carries the version it was built as.
- Every other place the desktop app opens your browser offers "copy link" beside it too: a link
  in a reply, each page in its sources list, ChatGPT's usage page, Claude Code's setup page, your
  provider's keys page and the Google Cloud console. It copies exactly the address that tap opens.
  In a reply the chip stays out of the way until you point at a link or reach it with Tab, so a
  reply full of links still reads as a reply; in a list or on a card it is always there.

### Changed

- Tapping or dragging a block in the Week does less work behind the scenes.
- Installing MEW on Windows is one click: run the setup and MEW opens when it is done. No pages to click through and no admin prompt; it installs just for you, and installing over an earlier MEW keeps your week and settings. If MEW is open, setup says so first: OK closes it and setup goes on, and quitting MEW from its tray icon before you run setup takes a backup first.
- The sources under a reply are one "sources · 5" chip now, closed until you want them. Tap it,
  or press Enter or Space, and it opens in place into a list: each page's title as its link, its
  site and path ("pmc.ncbi.nlm.nih.gov › articles › PMC6534416"), and a short line from the page
  when the search returned one (the words a search on your Anthropic key cited, or an evidence
  paper's finding). A page sent without a title shows its address in readable form. Escape closes
  the list and keeps your place.
- The Week shows whole on a window under 1236 px wide: there the chat folds behind the "chat"
  toggle in the top row, as it does under 860 px, and the toggle counts what MEW says meanwhile.
  What you typed or were offered waits in it, and Focus keeps the chat beside it. A chat you open
  there folds again when you widen the window, or when you leave the Week at 860 px or wider
  (narrower, Focus folds the chat too, so an open one stays open). A jump to a chat message
  ("nudge in chat", a notice, a search hit) opens it on that message. With the chat open under
  1199 px, the Week gives way to a line saying it shows whole with the chat closed, with a tap that
  closes it; the block you chose is still chosen. Under 747 px the line says Focus fits, with a tap
  that opens it. A short block's title reads whole under the now line, and a 45-minute preview
  shows its title whole, as the placed block does.
- When a full day asks a lower-priority or skippable piece to make room, the piece now gives only
  the time you asked for and keeps the rest where it is, as long as what it keeps is at least its
  shortest length (its own minimum, or half an hour). Until now it gave all its time: a one-off
  waited in your inbox, a series skipped that day. The reply says how much it gave and what it
  keeps; one tap gives it back whole, and "undo that" takes it all back. A piece that would keep
  less still gives all its time, as before.
- "Move gym to friday from now on" (or "to fridays across the whole series") moves a weekly
  series to its new weekday, with a receipt that says from when and how many; "undo that" takes
  it back, and a "just this one" chip keeps only the one you named on the new day. "Update
  standup to 9h30" could be a length or a time: where both fit, MEW changes nothing and offers
  both as chips; where only one fits, it acts on that one and says why. "Change focus from 9h
  to 11h" still sets the range, with a chip for 11 hours long; when Focus runs 9 hours now, both
  readings are chips. A range wholly outside your hours, as in "make focus from 1h to 2h", is
  read as the length, and MEW says why.
- A year of history joins your brain faster: each changed day updates only its own rows, and each
  short turn lands with one memory update and one storage write, so your next send starts sooner.
- While MEW researches, the line beside its dots says what it is doing: "searching: focus block
  length studies…" in the search's own words, then "reading what came back · 5 pages…", then
  "writing the answer…". A search that comes back empty, or that the provider turns away (busy,
  this turn's searches used, unavailable), says so and no more, until the next step shows. The line
  stays up under a first "let me look that up" reply until the answer is done, and it is never
  saved with the chat.

### Fixed

- "Uncheck", "untick" and "remove the mew from …" open a finished block again, as "reopen" and
  "it's not done" do: the block keeps its time, and its mew comes off. A connected model is told
  these words too, so it can open the block again.
- Working rows leave trailing courtesy words out of block names, and putting data back counts only
  your own chat messages, not MEW's notes.
- Settings reads true in four small places: the Model picker shows a model's whole name, every
  "reload MEW" is the same quiet button, the Serve key's value reads in the key field's own look,
  and in the desktop app the Brain row says that off means nothing leaves this device.
- A restore's way back whose copy in Documents/MEW reads cut off, as a write stopped partway
  leaves it, now ends at the start or tap that finds it, with one line: the way back has ended,
  the file stays untouched where it is (named), and, with your gbrain and memory kept on this
  device, your rules go to your brain again. A copy that is out of reach for now is read again, as
  before, and of two way backs only the one whose copy is cut off ends.
- A restore or "put it back" brings in exactly the copy it was asked for, even when you make a
  change just as it begins: no row from before slips in, and none it holds goes missing. That change
  goes with the copy being replaced, and the copy kept to go back to was taken a moment before the
  change landed, so it lacks the change too (after a removal, it still holds the row).
- After a restore, "bring it back", or a put-back that set something aside, MEW now also tells you
  about a change you made as it began that is in neither copy: one saved just after the copy to go
  back to was taken, or one still on its way as the import started. The line no longer says "after
  3 seconds", since such a change can land sooner.
- A memory change made just before a reload, a tab hand-over, a window close or exit, an update
  restart, or a close journal's "bring them in" is saved on this device before MEW goes on, waiting
  up to 3 seconds, or 1.5 seconds on a shell exit so its backup keeps the second half.
- The last day MEW ran offers the same one open block its live close-loop would have offered at the
  next start, once, including after a weekend. A start inside quiet hours holds it until they end;
  a block done, moved or removed meanwhile gets none, and MEW's own meals and breathers, optional,
  all-day and calendar blocks stay out.
- A fresh profile restoring a backup reuses its local brain's backfill mark when that brain holds
  a page in the marked window. An empty or unreachable brain receives its history once.
- On the desktop, links open in your default browser: a link in a reply or in the sources under
  it, the keys page in the key setup, and the console links in the tour. Clicking one did nothing.
  Cmd-click and Alt-click open them too. When a link does not open, a note where you clicked it
  says so, with the address and a "copy link" chip to paste it into your browser.
- In Focus with the chat open on a window 800 to 859 px wide, "close chat" in the top row stays
  on one line, as it does in the Week.
- On the desktop, "download a copy" in the chat and "download" in Settings save the copy and say
  where it went. MEW writes the file itself into Downloads (Documents/MEW on a computer without
  one) as `mew-backup-<day>.json`; a second copy that day becomes `mew-backup-<day> (2).json`, so a
  file already there stays as it is. Where you tapped, a line names the file and its folder, with
  "show in folder" to open the folder with the copy selected; Settings shows the whole path too.
  When the system refuses the copy, the line gives its reason and the tap stays for another try.
  Like every backup the copy carries no key, and on macOS and Linux only your account can read it.
- In the Week, the summary's "nudge in chat" opens the nudge its words name: "thu wants a kinder
  shape" opens the nudge about Thursday's load, even when a newer nudge waits below it. When no
  such nudge waits, the line reads "something is waiting" and opens the newest nudge.
- A research turn reads what its searches bring back. On an Anthropic key each search answers in
  a result of its own that the reply reads and cites, a search that fails says so on the line
  beside the dots, and the turn gets all three of its searches. The sources under a reply list
  only the pages it cites or links, or the evidence-table papers it names; a reply that drew on
  none shows no sources.
- When a turn on your ChatGPT plan fails, MEW says why in plain words, with the one next step: not
  signed in, the sign-in expired or could not be renewed, no connection, the plan's usage limit,
  the plan not available for the account, a model the plan can't run, OpenAI busy, or a request
  OpenAI refused, with its own short reason. It used to say "the model was out of reach just now"
  or "your API key was rejected", beside a tip to connect a model you had connected; that tip now
  stays out. No token, id or email goes into the line or the log; the log keeps which kind of
  failure it was, with OpenAI's status and code.
- When Claude Code is missing, too old or signed out, "Use your Claude plan" in Settings says
  which Claude Code MEW found and where, and gives the one command that updates or signs in that
  install (in PowerShell on Windows, in a terminal elsewhere), with a chip that copies it. MEW now
  also finds Claude Code in the folders its installers use when it is outside MEW's PATH, and when
  there are two, the card says which one MEW runs. Come back to MEW and the card checks again and
  clears itself. On the desktop, the key setup now says the keys page opens in your browser.

### Under the hood

- The Focus view proof reads each reveal chip once its fade has finished, not after a fixed
  240 ms. One slow frame right after a hover or a focus had left the fade part-way in about one
  CI run in a hundred, and the proof failed with nothing wrong on screen. The day view proof's
  focused day step now waits for its fade the same way.

## [2026.12.1] — 2027-01-01

### Added

- MEW can update itself from this version on: it checks at launch, downloads a new version quietly,
  and asks in chat before it installs (on Linux, the new `.deb` also asks for your password).
  After "restart now", MEW opens again on the new version by itself.
  Coming from 2026.12.0, install 2026.12.1 by hand this once.
- "Plan my week" places what you ask for and what your budgets still ask, from now to Sunday.
  "Plan my week: paperwork 4h, gaming 3 sessions, partner time long block, personal time 21h"
  puts each amount on the days your rules allow, by your priorities: paperwork on its days, the
  evening floats its uses name, the sessions inside their cap on the days with the most room
  after work, one longer weekend block, the daily floors (after dinner when you said so). The
  reply names what each item came to, and anything the week has room for only in part, with how
  much. "Plan fitness this week" places just that. Each is one offer, your whole week or just
  what you asked, with a preview; one tap places it. A pick the week moved under comes back
  worked out afresh in the same reply, and a day plan keeps a capped session budget to its cap.
  "How are my budgets?" ends with one tap that plans what they still ask, as the same offer,
  and a day plan holds each budget's daily share ("partner time after dinner" lands there).
- A one-hour Week block keeps a readable title at laptop size. Resize grips are 24 px where there
  is room and share a tight band evenly, and a resize starts where it was pressed. The dock's
  "longer" and "shorter" chips step 15 minutes, with one receipt for consecutive taps.
- The Week dock now takes a calendar block over in place as your own copy, and splits any open timed
  block in two. "Split the walk in two", "split walk into two 30 min blocks" and "split stretch in
  half" work without a model key too. Each change posts a receipt, and put-back or one undo restores
  the block and its calendar link.
- Point at an option and see the day it would make. Hover or focus a chip in the chat or a plan
  card, and the Focus view draws what it adds and moves on the dial and in the day list, the Week
  grid shows it on its day, and a line at the foot of the panel says it in words ("tomorrow: Lunch
  12:00–13:00" for a change on another day). The picture goes as the pointer or focus leaves, and a
  tap lands the blocks where they were drawn, with a model connected and without. A time MEW picks
  at the tap is drawn as its window, a band from its earliest start to its latest end ("Paperwork
  moves to a time between 8:00 and 22:30"), and the tap lands inside it. The short Breather MEW's
  pacing adds after a long run of work arrives with the tap, beside what the picture drew.
- Tell MEW what matters most and it keeps the order: "priorities: fitness, paperwork, work",
  "put paperwork first", "what are my priorities?" and "forget paperwork" all work without a model
  key, and one undo brings back the last change. Weekly budgets ("at least 21h of personal time a
  week") and flexible shapes ("lunch between 11:00 and 13:30 for 45-60 min") are remembered the
  same way, MEW keeps up to 40 standing rules (up from 15), and a rule that said "never moves" now
  reads "stays where it is". A rank said alone ("put dinner last") moves what is already on the
  list and offers to add anything else, and "put paperwork at 22:00" moves the block by that name.
- Ask "does today fit?" and MEW measures the day against your hours, with every flexible piece at
  its shortest and at its longest: "has room at your minimums, filling your hours exactly; at your
  maximums it runs 2 hours over". Ask "how is personal time this week?" or "how are my budgets?" and it reads each budget
  against the week: what is planned and done, what still reaches your floor and target, and what
  each day left is asked for. Both work without a model key, and the model reads the same numbers
  before it plans. Asking changes nothing on your week.
- Focus pairs a smaller, fully interactive dial with a current-slot panel and a responsive,
  keyboard-readable day list that fits the available space. Readable is the default dial text mode,
  with labels that cannot fit hidden; the dial folds into the list below 680px of stage height. Dial
  size and list/panel/text modes can be tried with URL overrides. Focus offers auto, dial, list and
  panel modes on the device, down to a minimised panel strip. Rows open the same block actions by
  mouse or keyboard, the loose threads stay at hand in every mode, and at narrow widths the chat
  column folds behind a toggle that counts MEW's new messages.
- MEW can look up what research says, right inside a chat. With an Anthropic or OpenAI key it runs
  up to three web searches a turn, lists the pages it used under the reply, and says how strong the
  evidence is in plain words. It is on by default, and Settings → Web research switches it off; the
  line there says your provider runs each search, billed to your key per search plus the tokens its
  results add, and with the switch off it says what answers research questions instead. When your
  provider has web search switched off for your key, MEW answers from what it knows, says once
  where to switch it on, and the Settings line shows the same until you next open the app. Local
  models and keyless chat answer from a small built-in table of findings, each with its paper, so
  "is a 90-minute focus block better?" gets a straight answer either way, and a keyed answer that
  quotes one of those papers links it under the reply. OpenAI replies get room for 4,096 tokens so a searched answer
  finishes, and the morning brief's follow-through footnote now quotes what its study found.
- MEW picks the day when you leave it open. Ask for three sessions of personal time and they land
  on three days, inside your weekly cap whenever the days ahead have room. Placement follows
  your planner rules: a block lands near its usual time, starts inside its window, work after the
  time you stop work ranks low, and a day behind its daily floor comes first. When a pick goes past
  a cap or outside a window, MEW says so and puts the best slot your rules are happy with one tap
  away, with a preview. When a time you name lands on flexible work you rank higher, that block
  keeps its time, MEW says why ("personal time comes before paperwork in your priorities"), and
  offers to move the new block, drop the other, or keep both. A day MEW picks is always a new
  session; name the day to re-plan a block that is already on the week.
- MEW offers what it sees you do, and keeps it once you tap yes. When one area keeps taking a large
  share of the hours you finished these four weeks, it asks "16h of the 22h you finished these four
  weeks went to work, on 8 days — want me to keep work among your priorities?", and a yes adds it
  below every rank you set yourself. When one thing keeps following another, it offers to plan
  paperwork after partner time from now on; a call or meeting keeps its own time, so only what you
  chose to do next is offered. A yes on an offer you have since answered in your own words
  keeps yours. "Leave it off" or "keep it loose" keeps that offer quiet and says how to bring it
  back; "let me learn it" in Settings lets MEW offer it again. "Forget that" right after a yes lets
  the rule go, and one undo brings it back. An order you keep, told or tapped, holds when MEW plans:
  on a day with partner time, paperwork goes into the first free time after it ("after partner
  time, as you prefer"); a time you name stays where you put it, and if that is before partner time
  MEW says so and offers the slot after it as one tap. All of it works without a model key.
- Day-list rows and dial arcs light each other in both directions, including keyboard focus and off-screen rows,
  while the dial avoids extra renders and layout work. A lit arc shows its full title in a tinted chip that stays
  clear of the hour numerals and the clock, and a keyboard-focused item keeps its readout while the mouse
  passes over another. Moving from one arc to the next keeps the item lit across the gap between them, so
  the dial goes straight from one readout to the next, and the list waits a moment before it scrolls back.
- Each morning, after the brief, MEW proposes the day around its meetings: your standing shapes
  first (lunch somewhere between 11:00 and 13:30, an evening of personal time), then the meals and a
  breather, with how the day fits and which shape it shortens when the day runs over. The day
  changes when you tap "use this day" or one of up to two other shapes, "at your minimums" and
  "meals only", each with a preview, and one undo takes it back. "Plan my day" or "shape tomorrow"
  sets the day at once and keeps the other shapes one tap away, with or without a model key. The
  meals and breather MEW used to place on its own each morning now come as this proposal and land
  on your tap.
- "Propose today again" on a day MEW already set says what is set and offers the other shapes, as
  a tap on the morning proposal does; each one swaps out MEW's pieces and leaves what you placed
  yourself, and any piece carried or moved there from another day, and one undo brings the first
  shape back. When the day planner is a reload away, its line carries the "reload MEW" chip.
- On the desktop, Settings can connect an eligible ChatGPT plan: you sign in with OpenAI in your
  browser, the renewal stays in protected storage on this device, and MEW's tools run through the
  plan.
- Change a rule about a kind of block and MEW counts the ones already placed from now to the end
  of the week that sit outside it: "5 lunches this week sit outside that", with one tap to fit them
  to it (drawn first, each kept on its own day, one undo step) or to leave them. "Plan thursday"
  names a block outside a rule in the same way, and says the day already holds what your rules ask
  only when it does. Settings' Lunch and Dinner rows show a meal rule you taught, its start and
  length, as yours, and a tap there changes that same rule. A rule changed there or in the memory
  console shows the same count right under it, with the same two taps.
- An order you teach holds both ways, and from the inbox too. "Stretch before run" places stretch
  to end as the run starts, and the line says so ("before run, as you prefer"); a time you name
  past the run holds, with the slot before it one tap away. On a day whose run has started, stretch
  lands after it, the line says when the run is, and the next day's slot before the run is one tap
  away; when the run opens your hours, the line says that. "Place it" on an inbox capture follows
  your rules the way a typed ask does: an order, a usual time, a window, a weekly budget and your
  work stop.
- By keys, the first Tab goes to a "to chat" link, so the chat input is one Tab and Enter from any
  load. The chat input shows a clear edge while you type, and a done or past block in the Week shows
  its focus ring at full strength. A screen reader hears what each button is about ("keep as is:
  Thursday's plan", "done: Inbox sweep"), finds the page's main area, its views and headings, and
  hears Done, Open again, Remove and Hold or Release from the Week's block card said in the Week.
  When MEW asks the same thing again, only the newest card's buttons answer, and the "↓ new" button
  says it shows the new messages. In the Week, Shift+Alt with up or down moves a block's start, a
  block with focus shows its card beside it, and at the week's edge the same Shift+arrow again takes
  a block on to the next or last week. The block card's Move moves the block at once and offers two
  other free times, each showing its move in the Week before you choose it.
- The desktop app hosts a guarded local tool server, with an off switch in Settings; Claude Code
  reaches MEW's tools through it.

### Changed

- With a year of history, MEW's 5-second clock stays light. The numbers your week reads (your
  realistic best, the carry-over, the insights, and which of your rules the last two weeks run
  against) are worked out once a day, and again when your history or your rules change, for the
  clock, the Week, the dial and Settings alike. The look for a habit or a week shape to offer runs
  again once something it reads has changed. The Inbox's offers are found once a minute, so each
  keystroke in the Inbox reads the list already made, and the clock's Inbox offer looks for a slot
  only while an item still waits for today's offer.
- With a year of history, "plan my week" and the Inbox's offers read each day of the week once
  as they look for a slot, so they stay quick however long your history grows. A start reads MEW's
  tables in one round: whether older chat waits comes from the same read as the newest chat.
- On a laptop-sized window the conversation keeps its room, and the companion's stage gives way
  first: a smaller picture, framed as at every other size with the whole face in view, clear of its
  tag, the live row and its name. On the Focus dial, the label an option draws while you point at
  it reads at 11 px at every dial size, inside the Focus pane and clear of the hour numerals, and
  the name a block shows when you point at it stays inside the dial's edge.
- "later — an empty week" at the end of the first-run steps now gives an empty week of your own:
  the demo week, its three weeks of sample history and what MEW said about it make way, and MEW
  says the week is yours and open. A profile that already holds something of yours (a block you
  moved, an inbox item, a rule) keeps everything. The key step says what is true: MEW plans keyless
  right now, a model is optional, and Settings connects one whenever you like. In the desktop app
  that is your Claude plan, your ChatGPT plan or a key of your own; on the web, a key of your own.
- The desktop window now goes down to 520 × 360, as small as the Focus view holds, so MEW can sit
  beside your work as a strip with what is on now. The Week shows in any size of window, and on a
  window too narrow for the whole week it says that Focus fits the window, with a tap that opens it.
  Settings stacks its cards in one column, and the first-run tour scrolls inside its card on a
  short window.
- MEW keeps your place for the keyboard. A dialog takes focus when it opens and holds it until
  it closes, so a key never acts on the page behind it. Escape closes the top layer only, and focus
  goes back to what opened it: the Week block, the "settings" link, the rule's "edit". A chip tap
  hands focus to the chat input, a Week action keeps it on the block or its neighbour, and a rule
  you let go from the memory console leaves a line in chat with "undo that".
- With no model key, a time you state lands where you said it. "Block 14:00 to 15:00 today for
  paperwork" holds 14:00–15:00, and so do "14:00-15:00", "from 2 to 3pm", "2pm to 3:30pm", "at
  14:00 for 1h", "1h at 2pm", "14-15" and "block 2pm today", for today, tomorrow, a weekday or a
  date ("june 15"). "10am to 2" ends at 14:00, a range past midnight runs on into the next day, an
  end before its start gets one question, and a time that has already passed today lands as asked
  with tomorrow one tap away.
- Text that someone else wrote reaches MEW's model as a quote that names where it came from, in
  the week the model reads with each message and in what its planning tools return. A
  calendar's event reads as `[calendar "Work"] "Quarterly review"` and a line your brain recalls
  as `[brain] "…"`, so a newline, a quote mark or a tag in an invite's title stays inside its
  quote, and the model takes what to do from your own message. Your own blocks, every screen and
  MEW's answers without a model read every title as written.
- That quote now holds wherever a calendar's title or a recalled line reaches the model: in what a
  change says back ("Moved — … now lives Friday", a clash, a split, a batch), in the earlier
  messages a later turn carries (a heads-up's recalled lines included), and for an event MEW took as
  your own copy by moving, editing, splitting, merging or copying it, or kept when its calendar was
  disconnected, whose title someone else still wrote (until it is renamed in new words). A standing
  rule saved from now on that repeats an event's title or a recalled line reads it quoted too, after
  the event or the line is gone. A short title of plain words such as "Lunch", or one your own
  blocks also carry, reads as written in MEW's own sentences. What you read on screen is unchanged.
- A block placed or renamed under an invite's words keeps that quote as well, whoever chose the
  words (the model, a chip, or you): a "Vendor review — prep notes" block beside the invite reads
  to the model as the invite's for as long as the block stands, after the invite is gone too. It
  still plans and gives way like any of your own pieces, and what you read on screen is the same.
  A block an earlier version placed that way takes the quote at the next start, while its invite
  is still in your week.
- An ask now lands even when the day you named is full. "Block 1h for taxes today" at 22:00 holds
  tomorrow morning and puts 22:00–23:00 beside it as one tap, saying it runs 30 minutes past your
  usual end; that tap moves the same block, and one undo brings it back. Moves, copies, the inbox,
  the next free slot and the slot finders work the same way. An ask for "tonight" with tonight
  full lands tomorrow evening and says why, with the earliest free time one tap away. "Tonight"
  and MEW's own routines, breathers and plan picks follow your plannable hours when your day ends
  before 18:30.
- A full day is planned by your priorities. When you name no time and the day you name has no room
  inside your hours (for work, none before your work stop), the ask takes the time of a skippable or
  lower-priority piece on that day. That piece waits in your inbox (a repeating one skips just that
  day), the reply names it, and a tap named for it ("put reading back") stays on screen to bring it
  back as it was; otherwise the ask goes to the nearest day with room, and the late slot waits
  beside it as the one tap. Every block MEW places past your work stop, or past the end or before
  the start of your day, says so; a time you name says it even before MEW's planner has loaded, and
  the other options of a plan with several tasks say it once the planner is in. Every slot MEW
  offers beside an ask is still ahead, clear of your anchors and of what the same reply placed or
  offered. "Does Friday fit?" counts the time blocks hold past your hours and the time two blocks
  share, and says it first ("runs 1h 30m past 22:00, and paperwork and budget review share 2
  hours"); "does my week fit?" answers for each day ahead and the budgets still short of their
  floor; and the fit reads as a plan, to the quarter hour ("Today has room: about 8 hours free
  around your blocks").
- A time you name now lands where you said, even over a meeting, a calendar event or your protected
  rest, typed or dragged. MEW names what it shares time with and puts "put it back" (or the nearest
  clear time) one tap away. A calendar event you drag becomes your own copy, your calendar stays as it
  was, and "put it back" or undo brings the event back, following your calendar again. A block you
  drag onto a protected block lands there and the protected block stays where it is. A meal you
  move outside its usual window lands there, the reply names the window, and "put it back" waits;
  a meal the model times outside its window lands as placed, with its in-window slot one tap away.
  MEW's own picks still go around all of these.
- A merge, split or batch you ask for now lands as asked. Merging across a meeting or a calendar
  event joins the parts and the meeting stays where it is; a calendar event you split or batch-move
  becomes your own copy while your calendar stays as it was; and a batch move onto a meeting lands
  there. Each time MEW names what the block shares time with and puts "put it back" one tap away:
  its preview shows the week as it stood, the tap takes back what the change did (a calendar event
  comes back linked to your calendar) while what you changed since stays, and one undo takes back
  the whole change. MEW's own picks still go around all of these.
- Condensed chat days now stay on this device, travel in backups, and restore without a brain.
  Digests the brain already holds come home the next time MEW connects to it, and restoring a
  backup from an earlier version keeps the ones on this device.
- On the desktop, MEW now keeps its memory in its brain. The first launch saves a copy of memory as
  it is to Documents/MEW/mew-backup-before-brain.json, then moves every rule and day of history in:
  rules an earlier MEW wrote there are upgraded in place, a rule only the brain holds becomes yours
  here, and one line says what moved. Every change is saved on the device first and reaches the
  brain as soon as it answers, so the week plans as before while the brain is away, and a move cut
  off partway picks up where it stopped. Settings shows where memory is kept and how many changes
  are waiting, with one switch to keep it on this device, and offers back for 30 days a rule whose
  page was deleted in the brain. A device joining the brain later weighs such a page by date: a delete
  newer than its own change lets the rule go there too, and a newer change brings the page back. A
  copied profile takes its own device id once it sees the other copy writing, so both machines' days
  reach the brain. A restore says when the brain's pages match the backup. With your own gbrain connected, MEW asks once
  whether to keep memory there.
- On desktop, Model access → My plan can run MEW through your installed Claude Code, signed in by you.
  MEW tools still go through the same confirmed actions, and Stop leaves completed changes in place.
  The Web research switch decides whether Claude Code may search the web; with it on, MEW asks for
  general searches, up to three a turn, and lists the pages under the reply. The card offers its
  models once Claude Code is ready, says where to install it and which command updates it or signs
  it in, and checks again when you come back to MEW.
- A restore now keeps a way back. MEW saves your data as it is just before it imports a backup (on
  the desktop to Documents/MEW/mew-backup-before-restore.json, replaced by the next restore; in the
  browser until a reload), and one tap on "put it back" returns your data and your brain's pages to
  how they stood, and the next sync keeps them that way. The chip stays ready while you keep
  chatting, and typing "undo the restore" does the same, as does "put it back" while that chip is
  the newest way back on screen. Another device's history
  in that backup stays whole: each device decides about its own events. When anything changed
  since the restore, the tap says what it would set aside and takes one more tap; it keeps a copy
  of that first (on the desktop in Documents/MEW/mew-backup-before-put-back.json; in the browser
  until that tab is reloaded or closed), and one tap brings it back and says what came back. A file
  that is not a backup leaves everything as it was, the way back included, and MEW says so in one line.
- MEW's instructions to the model, the description of every action it can take, and the answers
  actions hand back now say what to do rather than what to avoid: "I'm looking for "deck" to move —
  say it the way it reads on the week?" where it used to report a miss, and "Read-only" on every
  lookup. Tests read the instructions, every description and the answers each action gives across
  a sample week, and the planner behaves as before. The drift check-in's footnote now quotes what
  its study found.
- Your brain's pages now give MEW only what belongs on them: a day's page that day's events, a
  week's page that week's summaries. A rule comes in only from its own page, with the line that
  names it and "keep what I had" one tap away, so a rule you let go stays let go. An event that
  another device's page
  lists under this device's name stays that page's, and lines recalled from the brain reach the
  model as plain text, at most 120 characters each.
- A restore brings your data and choices and leaves this device's connections as they are: its
  model keys and brain token, whether its brain is connected and keeps your memory, and its brain
  and Ollama addresses. A backup's capture shortcut comes along when it holds Ctrl, Alt or Cmd. The
  restore line names the backup's address where this device kept its own, and Settings is where you
  change it; a device with no brain of its own takes the backup's address, ready to switch on with
  its token. Sources under a reply link web pages, and every file MEW creates in Documents/MEW from
  now on is readable by your account alone.
- On desktop, a link in a reply or in the sources under it opens in your default browser. MEW
  opens only http and https links this way. The desktop's content policy names one Google
  address, the Calendar API, since sign-in runs in your browser, and the file holding your ChatGPT
  sign-in is set to owner-only access each time MEW writes it.
- Ticking a block done, dropping it on another time or day, or deleting it now saves only the blocks
  that changed. Before, every change saved every block MEW has ever held, so with a year of history
  (about 5,000 blocks) each tick or drop saved all 5,000 and the page paused while it did. A restore,
  an import and the first start still save everything, as they replace it all.
- Settings rows, the calendar table and the thread list are set apart by spacing, and the chat
  column by tinted, rounded surfaces, in place of divider lines. Every chip is one tinted, rounded
  target 24 px tall: a nudge's main choice solid, its others, the choices under a question, a plan
  option's pick, stop and cancel in a quieter tint that deepens on hover. A chosen option in
  Settings and in the Focus/Week switch has a solid ring around it, and keyboard focus draws its
  ring outside that one, so a focused choice shows both. The Focus/Week switch tells a screen
  reader which view is chosen, and the time under each label on a hovered dial reads at 6.4:1 or
  better in Carbon.
- A turn that reads the web now offers its changes for your tap. From its first search result on,
  each change MEW would make to your week, inbox, rules or settings arrives as one line with a
  "do it" chip, and a rule is named word for word; your tap makes exactly that change, with its
  receipt and one undo. A link in that reply opens when it points to a page the search returned,
  and any other shows its address as plain text. Every other turn works as it did, on your key and
  on your Claude plan alike.
- On the desktop, chatting keeps MEW quick. A chat line alone reaches the backup in
  Documents/MEW within ten minutes, or when you close the window, reload MEW or restart it for an
  update; a change to your week, memory or settings still goes within 30 seconds and takes the chat
  with it. Each day keeps one dated copy:
  a start later the same day updates mew-backup.json alone.
- The lines that read too faint now read at 4.5:1 or better in both themes: the "threads" label
  and the thread box's group heads, "companion · vector", the Week's hour labels and its dock hint,
  the "#" science line under a nudge, the search palette's group heads, and the day list's past
  rows, which stay quieter than the coming ones by colour in place of fading. Every text size under
  10 px goes to 10 px, with room for its letters: a short Week block shows its whole title and lets
  its time go, and "MIN LEFT" on the first-run dial sits clear of the needle. Re-importing a
  calendar that is already in the week now says "its 2 events in this window are already in the
  week, up to date", and how many of them stay off the week where you removed them. Two half-hour
  blocks back to back keep a line of space between them.
- A key or a Claude sign-in token typed into the command palette's capture, the inbox's box or a
  rule's text in Settings stays out of your inbox, your rules and your backups, as it does in chat:
  the line there says so, and entering the same text again saves it as typed.

### Fixed

- After "Your latest changes are held in this window", "Saved: everything from this window is on
  this device now" waits until every change on its way has landed, one you made meanwhile
  included. If this device refuses that one too, nothing says it was saved; on the desktop, the
  copy MEW kept for you stays offered.
- Quick-capture's place-now takes each title's tag from its words and your rules, as chat does.
  A keyless "block X at ..." keeps X as typed, including a leading day-part word or "for" inside
  the title; quotes around a whole title come off, quotes inside a longer title stay, and the
  receipt names the stored title.
- A restore you start while another one is landing (a second file, the start's offer of your
  backup, a held copy's "bring them back", or "bring it back") waits for the first. Each restore's
  "put it back" then brings back the week from before it, and the copy kept from before the earlier
  restore is the one MEW last wrote.
- With your memory kept on this device and a brain connected, "put it back" after a restore also
  takes back a rule the restore sent once MEW had restarted, and a rule the brain took while its
  answer was lost. So a rule only the backup had stops shaping your week on those paths too.
- If you turn on "keep memory in your brain" between a restore and "put it back", the put-back
  keeps the rules MEW last read from your brain and lets go of the ones the backup brought. A
  put-back that MEW finishes at the next start waits until its saved copy opens, so it still takes
  back the backup's rules.
- On the desktop, the line after "download a copy" says what MEW did: it handed the system a copy
  to save as `mew-backup-<day>.json`, holding the window as it is now (or, when this device reads
  nothing, what the window shows), and to look for it in Downloads before you reload MEW. In the
  browser, which shows its own download, the line stays as it was.
- Two calendar blocks once joined by title and time come apart when the calendars show they are two
  different meetings. The followed block keeps its id, your done mark, tag, and protection; the
  other opens beside it with the same tag and protection, and a second pull leaves them there.
  A meeting whose calendar has not yet given it an id stays joined.
- Keyless reopen requests accept a trailing "please", "pls" or "thanks". "Reopen all of them" and
  "reopen both" reopen the consecutive completions or chooser options just named, with each one's
  day and time and one undo to complete them again. "All of them" takes the whole run, while "both"
  asks unless exactly two were named; a new day or an unrelated line clears the list. An empty list
  brings a titled chooser with up to five names and a count of the rest, instead of a capture.
- With your memory kept in the brain, a change you make just before a restore, a put-back or
  "bring it back" is in the copy MEW keeps first: the import waits up to 3 seconds for its save.
  If it is still being saved then, the import goes on, and its line says that the copy kept for
  "put it back" or "bring it back" lacks the change, and so does your data here.
- Remembering a rule MEW already holds keeps one row and says so, with casing or spacing alone
  making no second rule and no second brain page. A keyless note gets the same true receipt, with
  no undo promise when nothing changed; a forgotten or changed rule can still be remembered anew.
- With a model key, "reopen X" opens that done block again, as it does without a key, and
  "undo that" marks it done again.
- Typing a chip's own words after its offer is answered does the act that still applies: keep memory
  in your brain, make a kept note a to-do, use the shown day, or keep what you had. Acknowledgments
  get one line, and answered offers name where that answer sits. Series and
  rescue offers quote the chip's own command to type next. The labels and one-weekday series shapes
  in MEW's no-chip backstop read as conversation, never as Inbox items or standing rules.
- With your memory kept in the brain, a restore made while the brain is away says that what the
  brain holds beyond the backup comes back here as well, and "put it back" counts only what you
  changed since the restore, also after MEW restarts, so with only the brain's entries and its
  lines about them back, a tap puts back at once.
- With your memory kept on this device and a brain connected, "put it back" after a restore also
  takes back from the brain the rules the restore sent it, so a rule only the backup had stops
  shaping your week. If the brain is away then, the rule stays out here, and the brain lets it go
  once it answers.
- On the desktop, two copies MEW keeps at the same moment each get their own file in Documents/MEW:
  an earlier backup kept as you start fresh and your changes kept in the folder from the "changes
  kept" card, or two such copies of your changes kept at once. Before, the second could take the
  first one's name and replace it.
- A priority that ranks nothing says so in the memory console: "I read no priority rank in these
  words, so I keep them as a note." Negated last-place phrases keep their ordinary rank, a later
  unnegated first-place phrase counts, and a keyless typed replacement list lets go of every
  priority it omits, ranked or not.
- The day-load "move <block> to <day> <time>" chip names its exact move, shows it before the tap,
  and offers put-back and undo. The landing follows your plannable hours and meeting buffer. It
  never trims a block you said stays put, an anchored block or a calendar event; when nothing
  on that day can move, the line names what stays.
- Quitting MEW from the tray or the app menu, or installing an update on Windows, waits for a
  change still on its way to the device's copy, so the backup it writes holds that change. A change
  to your week, captures, chat or settings still on its way when the quit can wait no longer goes
  into that backup as it was sent, and so does one in every backup, download and kept copy. On the
  web, a browser that keeps
  MEW's copy only as space allows is named on Settings' Backup & restore row, with a copy to
  download. When the OS keeps the OS-wide capture key as you turn it off or
  change it, the key stays with MEW, and Settings names it, with the switch to release it again.
- A rule MEW keeps in your own words now shapes your plans: a weekly budget in words ("fitness 3
  sessions a week"), an ordering with a verb ("paperwork comes after the walk"), and a priority in
  words with no number, as a model or a memory console edit can keep one. Gym kept as "above all"
  goes first, in your plans, in "what are my priorities" and in the memory console; beside a
  priority you numbered 1 the two tie in your plans, and the newer is listed first. "Gym is not my
  top priority" or "gym matters least" places gym after your numbered
  priorities, and with none numbered it stays a note, unranked. "What are my rules" and "what do you
  know about me?" name a weekly series made in plain talk ("team sync tuesdays 10:00") as a
  repeating block, with "each weekday" or "every day" when it covers them.
- A block that needs to move to tomorrow starts its search at the opening of your plannable day
  (08:00 by default), in both the move itself and its shift option, so a free 08:00–09:00 hour is
  used.
- On the web, Brain says, "The desktop app reaches your gbrain; here MEW uses on-device memory"
  when the desktop's own policy reaches that address, with its download one tap away. Any other
  blocked address is named as outside this build's connection policy, and the page asks only an
  address its own policy allows.
- Passing remarks such as "back at 3" and "I have a check-up at 10" keep their ordinary capture
  or plan reading; only an actual move ask changes a block's time.
- A move with a number in its title reads the amount beside the direction word: "push Sprint 2
  review back 30" moves Sprint 2 review by 30 minutes, and "push it back 2 hrs" reads two hours.
  A number right after "the", as in "push the 3 later", stays the target.
- A keyless "move lunch to 1" reads 13:00 and "move gym to 7" reads 19:00, while 9, 11, 13 and
  an explicit am/pm read as written. A bare hour outside your hours asks before anything moves.
- A meal you taught MEW is placed by that rule everywhere MEW places a meal, whichever way you
  taught it: a time ("lunch is always at 11am"), a window ("lunch between 11:00 and 11:45 for 45
  min"), or a time with a length that the model kept for you. "Add lunch", the morning's day
  proposal, a week's options and a lunch moved to make room for new work all keep to it, and the
  newest rule holds. A block placed near a taught lunch time says "it sits near your usual 11:00 for
  lunch, and lunch still fits at 11:15–12:00". In Settings, the Lunch and Dinner rows show a taught
  time and keep their own length. An untaught meal keeps its usual window.
- With a brain connected and your memory kept on this device, two notes you teach MEW that start
  alike for their first 64 characters each keep a page of their own in the brain. The second one
  used to take the first one's page, and letting either go let the other go there too. A note's
  page from an earlier version stays its page, and the move into the brain takes each note.
- With this device refusing writes and its localStorage refusing too, "reload MEW" now waits: one
  line says your latest changes live in this window and offers "download a copy", says how that copy
  comes back after the reload, and has its own "reload MEW" for when you choose. On the desktop a
  copy of its own is written first and named (`Documents/MEW/mew-backup-held-<day>.json`); every
  backup leaves it as it is, and each start offers every such copy back, the newest first, each with
  the time it was written, until you bring it back or keep it in the folder.
- On the desktop, while this device refuses writes, the copy kept for a reload holds the newest
  window: each write of it takes its turn, and a change you make while it is written goes in too,
  so "reload MEW" goes once your latest changes are in the file. When this device refuses the copy
  too, the page stays and a line says so, with "download a copy". Closing the window or quitting
  MEW keeps that copy as well, and the next start offers it back. The storage line names that
  copy, which each backup brings up to date while changes wait; once everything is saved, the copy
  moves to a kept name in the folder and its lines read "saved on this device". When a restore
  lands or another tab takes over first, the copy stays in the folder, and the next start offers it.
- On the desktop, "restart now" on an update keeps that copy first while this device refuses
  writes, and the update goes once the copy is written; when this device refuses the copy too, the
  page stays with the same line and "download a copy". After "download a copy", one line says what
  the copy holds.
- With your memory kept in the brain, a change still being saved as a restore or a put-back starts
  (a block ticked done a moment before, say) no longer lands in the copy that comes in.
- A shape's piece put back by its chip is a set piece on its own day again, after a drag or a
  named-time ask over held time. A piece that never had that mark gets none.
- Editing a standing rule in Settings now changes what MEW plans from it: the new words set the rule's
  shape, or if they give no planner reading the row keeps them as a note and says so ("I read no
  weekly budget in these words, so I keep them as a note."). "Undo that" takes back the change on
  the Week and keeps both the edited words and the new rule's shape.
- Disconnecting a calendar whose sign-in or event deletes fail keeps MEW's record of the events it
  sent there and offers a one-tap "try again" that signs in and retries only the cleanup. A true
  sign-out keeps the record too and offers "sign in and remove", or "leave them" to leave the
  events and forget the record; with no events to remove, disconnect skips the sign-in and its
  messages.
- Ask MEW about your plan before you add a model key. "What are my rules" lists them by kind
  (priorities, fixed times, flexible pieces, budgets, floats, then the rest), each as the memory
  console words it. "Why is paperwork there?" or "why is budget review at 21:15 on friday?" says
  what placed the block: your ask, the rule it follows, what its landing cost, or a move you made.
  "Why did you move lunch?" names the move MEW made and offers its way back again while it still
  applies. A block placed before this kept no reason, so the answer gives the rule it sits by.
- When new work lands on a block MEW never moves to make room (a standing time such as "gym is
  always at 9am"), the block stays where it is and MEW's reply says where it sits. At 9:00 the reply
  says "gym keeps its usual time". Anywhere else it says "gym stays at 10:00 (off its usual 9:00)",
  as a moved block's reply names the usual time it leaves. A block whose rule gives it room either
  side, sitting inside that room, gets "fitness stays at 17:50, near its usual 17:45".
- A card's button typed while the card is open does what the button does ("not now", "yes,
  always", "Done", "bring it back"), and MEW says which card the words answered; with two open
  cards that share a button, the newest answers and the others stay open. A plan's shape typed
  by name ("front-loaded") picks it. A Done or +15 whose block can no longer take it (a Done whose
  block is already done, a +15 whose block has begun) leaves your words to read as they do with no
  card, and a question ("done?") stays a question.
- A meeting in two calendar files you import (.ics) is one block that names both, as it is for two
  Google calendars, and so is a meeting in a file and on a Google calendar you connect. Two blocks
  a week already holds for one such meeting become one on the next import or pull, the one you
  marked done kept. A meeting moved on both calendars is one block again once both say so, and
  meanwhile the import says where the other copy stays. It also says when one of its events joins
  a meeting already in the week, and a calendar you remove leaves the meeting on the other one.
- A meeting in a calendar file you import (.ics) and one on a Google calendar you connect are
  matched by the meeting's own ID: two meetings at one time under one title stay two, in either
  order, and one meeting the two calendars name differently is one block. A Google meeting already
  in your week is matched by title and time until its next pull.
- A time or a length you said for something ("gym is always at 9am", "deck review takes 90 min")
  holds when you capture it for later, as it does when you add it by name. The Inbox offers it at
  that time, on the first day it is free, for that length, and says it is your standing rule; "place
  at" lands it there. When a rule of yours names the capture (a time or a length you said for it,
  or a planner rule such as your work stop), the when-and-where card after a capture in chat and
  the "place" beside a loose thread offer what the Inbox offers, and the card's tap places the
  length it offered.
- Typing "put it back" takes the newest way back on screen: a drag's, a move's or a merge's, as
  tapping it does. "Undo the restore" still reaches a restore's way back. Typed words also reach a
  chip that is still live under newer ones, so "send them too" or "end it where it was" typed does
  what its chip does.
- Day-one questions get real answers before you add a model key. "What's next?" and "am I free at
  3pm?" name the block and the free time around it; "help" offers four working asks, one tap each,
  plus "undo that" when a change can be taken back. "That's wrong" and "wrong day" keep your words
  out of the inbox and offer undo only when it can act, with tomorrow and a day pick for the wrong
  day. "Split deep work in half", "clear my afternoon" and "swap fitness and paperwork" act in one
  undoable step, and the day readout names what is done and counts what's left. "Stop suggesting
  that" quiets the last suggestion's kind; "undo that" on the next message opens it again.
- A work stop you say in plain words ("I stop work at 16:45") holds wherever MEW moves work for
  you, as the same stop taught through a model does: a move to another day, a block moved aside to
  make room, and the plans MEW offers end your work by it, and a drop past it asks before it stays
  there. "Plan my week" reads it as the end of your working day and offers your two habits beside
  it. Said in both ways, the newer one holds. A time you gave a length and a weekly count ("gym is
  always at 9am", "gym 3 times a week, 60 min") keeps its place when new work lands on it, on the
  days it stands, as it does in the day's plan, and so does one in your priorities when the new work
  ranks above it.
- An order that puts something after another says true words at the end of your day too. When the
  thing it follows closes your hours, MEW places it earlier and says so ("before run, since run
  closes your hours"); when the run ends past your hours, or leaves less time than the item needs,
  the line gives the run's end. A calendar event's meeting buffer counts in that time, as it does
  when MEW looks for room, and when the item's own deadline comes first, the line names the deadline.
  "Your hours after it are full" stays for hours your blocks hold.
- After MEW starts again, the chat reads in the order you saw it. An offer MEW made while it was
  answering you comes back under the reply it followed, and lines said in the same moment keep
  their order. Lines saved before this version stay in the order they were saved, and a line said
  while your clock is behind the chat's last line (a clock set back, say) is placed by its own time.
- The chat stays at its newest line through a whole reply. When lines landed within a moment of each
  other (your line, a step's card, a long reply and an offer after it), the chat could stop
  following and leave the newest lines below the view, with the "↓ new" button up. While you point
  at or focus an option, a line MEW posts by itself waits below it, so the option and its picture
  stay where they are; once you move away, the chat goes to its newest line. Your own line and MEW's
  answer to it still come into view while you point at an option.
- The sample week MEW starts you with stays on this device. Connecting a calendar no longer sends
  its blocks there as Busy: the calendar gets what you add, and any sample block you move, resize,
  rename or mark done, which makes it yours. A sample week an earlier MEW started you with is told
  apart the same way, block by block. A sample block an earlier version already sent keeps its
  event until you change or remove the block, and one you take off your calendar stays off. When
  you add a calendar while the sample is there, MEW says so in one line.
- A rule you say in plain words, before you connect a model, is kept as a rule. "Fitness is my top
  priority, then paperwork, then work", "lunch is 45 minutes, any time between 11:00 and 13:30", "I
  stop work at 16:45", "fitness 3 times a week, 40 min" and "paperwork after partner time" each set
  the same rule their longer forms set, and MEW says what it kept and that "undo that" takes it
  back. "Team sync tuesdays 10:00" sets up the weekly series and names the length it gave each one.
  A line that reads like a standing rule and fits none of these is kept in your words, with "make
  it a to-do" one tap away. "What are my rules" lists them all.
- Quiet hours now hold MEW's offers as they hold its nudges. A rule MEW noticed in what you do,
  a rough draft of the coming week and a time for an inbox item, found overnight, wait for your
  morning and are offered once when quiet hours end, true for the week as it is then. The weekly
  review that comes due on a Friday evening inside quiet hours arrives on Saturday morning.
- A list you type in chat lands on the day it names, also before you add a model key.
  "tomorrow: paperwork 1h, fitness 40 min", "tonight: partner time", a list of tasks with their
  lengths, and "I need to do paperwork, fitness and team sync today" each go in the way "plan my
  day: …" does, every task at the length you gave or your usual one, and "undo that" takes all of
  it back in one step. A block MEW places inside the window you gave a meal says so, and where the
  meal still fits that day.
- The first things you say to MEW do what they say, also before you add a model key. "done", "I
  finished paperwork" and "paperwork is done" mark the block done (a bare "done" is the block you
  were just talking about, once it has started), and "fitness at 6pm", "team sync tomorrow at 10"
  and "I have a dentist appointment on friday at 10am" place the block at that time, as "block
  fitness at 6pm" does.
- More of your first sentences work before you add a model key. "make it 4pm", "push paperwork to
  tomorrow", "reschedule the dentist to next monday" and "I'll do fitness tomorrow instead" move the
  block; "add paperwork this afternoon" places it inside the afternoon at its usual length, and so
  does a morning or an evening said with its day ("add reading tomorrow evening"); "skip fitness
  today" takes it off the day; "what should I do today?" offers a plan for the day and "help me
  plan my day" plans it; "what fits today?" checks the day; "I'm running late, push everything by
  30 minutes" and "push everything back 30 min" move what is still to come today and leave what has
  started where it is; "free up tomorrow morning" keeps it free and names what still sits in it;
  and "plan this week" opens the week's plan.
- The events MEW puts on your calendar stay there once their week has passed, as a record of
  your weeks. A block you remove takes its event with it, and a block you move further out than the
  three weeks MEW syncs gets its event on its new day once that day is within them. A block you
  bring forward from a past week gets its event at its new time, and that past week keeps its old
  event as its record.
- A finished block opens again in one tap. Its card, in the Week dock too, offers "Open again", and
  typing "reopen spec review" or "undo done on spec review" does the same, also before you add a
  model key. MEW says what opened, and "undo that" marks it done again. "undo that" right after a
  Done takes it back, also when MEW has posted a line since. A nudge offers Done for a block of
  today's that has started, and +15 for one still to come. Checking off a block of another day
  counts for that day ("That's a mew for Monday"), and each day's count holds what stays done. A
  Done on a nudge for a block still to come says when the block starts and leaves it open. Your
  brain's page for the block's day records a reopen under that day, and a reopen made while the
  brain is away reaches it once it is back. A typed reopen reaches a block done earlier this week
  too, and when two match, MEW asks which day. What a Done offers next (pulling in the next block, a
  short break) settles once that block is open again.
- "Undo that" takes back exactly what the last change did. A rule you saved in Settings, a day
  synced from another device or the overnight summary made since stays; the evening's "move it to
  tomorrow" tap is a change of its own that undo takes back; un-checking a block takes back its own
  completion, also on disk; a rule your brain changed has its own "keep what I had" tap and leaves
  your undo in place; and a clear asks which part of the week to clear when the scope it got is
  unclear.
- After you sign in to Google from the desktop app, the browser's address bar and back button hold
  no sign-in token: the page the browser lands on clears its own address before it hands the
  sign-in to MEW.
- An OpenAI key works on the web build. Settings offered OpenAI there, but the page's security
  policy did not let MEW reach OpenAI, so the key never tested as working and every turn got the
  answer MEW gives without a model. The desktop app already reached it.
- A restore keeps this device's own switches: how it reaches its models (a key or a plan, and the
  plan's model) and whether its tool server runs stay as they are here, and a backup from a MEW made
  before web research leaves this device's choice. A backup that carries web research brings its
  choice. The restore's line names the settings that stayed.
- The last edit before MEW closes is kept: a drag, a done, a delete or a typed command made just as
  the tab or window closes is there at the next start. A command still waiting on a model's reply is
  offered again, as "You asked "…" just before MEW closed.", with one chip that asks it again and
  one that lets it go; one whose tools had changed your week is told what ran instead. Edits saved
  by another version of MEW wait aside for 7 days, with a chip that brings them in and one that lets
  them go, and a restore lands as the backup holds it, with those last edits kept in its way back. A
  reload or a navigation away during a model's reply says nothing of it and offers the command again
  at the next start, and a busy local model is said to have been retried only when a retry went out.
  Keys and tokens stay out of what is kept. With MEW open in more than one tab, the tab that writes
  your week is the one that brings those last edits in.
- A restore lands whole while MEW keeps working. A Settings change, a calendar you disconnect, a
  nudge or a new day's series fill that comes while it lands is laid on the restored settings and
  week, once, and a calendar sync waits for it and then runs on the restored calendars. A desktop
  start says a backup offer still owed again only on the untouched sample week; on a week you have
  changed since, the file is first kept under a dated name, and that copy is what MEW offers. A
  start finds an offer still open however long the chat has grown since.
- A second restore made while the first one's "put it back" is still offered keeps the way back to
  what you had before the first. MEW keeps that copy under its own name (on the desktop in
  Documents/MEW/mew-backup-before-earlier-restore.json; in the browser until that tab is reloaded or
  closed), the second restore's line says where it is, and "put back the earlier copy" returns it,
  with the usual one more tap that names what it sets aside; where your brain keeps your memory, the
  pages both restores brought there go too. Putting back the second restore leaves the first one's
  "put it back" ready, and a third restore keeps the copy from before the first.
- On the desktop, MEW runs once. Opening it again while it sits in the tray (the Start menu, a
  shortcut, the Dock, or the installer's "run now") brings the running window forward, and your
  brain keeps one MEW reading and writing it.
- Quitting MEW from the tray or the macOS app menu writes the backup that waits first, then stops
  MEW's brain and Claude Code, so nothing of MEW's keeps running after it. On Windows, installing an
  update does the same before the installer starts. A Windows shutdown or a Quit from the macOS Dock
  stops them too, and there the backup is the copy MEW last wrote. On Windows, ending MEW from Task
  Manager ends its brain and Claude Code with it.
- The sample history MEW 2026.9 and 2026.12 started each new profile with stays on this device when
  your memory moves into your brain. The move, a second device joining the same brain and the
  catch-up at connect leave those entries out; the overnight summary keeps them as they are; every
  backup keeps them. One line at the move says how many entries stay, and "send them too" sends
  them. MEW knows them by the exact entries that version wrote, so your own history goes as before.
- With your Claude plan chosen in Settings, Settings says what Claude Code runs on and where those
  turns are billed: your plan, an Anthropic API key or auth token in your environment, or the
  gateway you set. When a key in your environment sits above your plan's sign-in, or above a token
  Claude Code signs in with, one tap runs Claude Code here on that sign-in, with that key set aside
  for it alone, and one tap takes it back.
  The choice is this computer's own: a restore keeps it, and a backup carries none.
- Settings also names a Claude Console API key, a key from apiKeyHelper and a cloud provider when
  Claude Code reports one, with where those turns are billed and the step in Claude Code that puts
  them on your plan. A token sign-in is named as a token, with where each kind of token is billed.
- Dates hold at the day's edges. A copy downloaded from Settings carries your own day in its name.
  An overnight event from your calendar holds the next morning until it ends, the way a range you
  type past midnight does, and one delete takes all of it, with one undo to bring it back. An hour
  asked for at 23:30 reads 23:30–0:30 in both of MEW's lines. On a Sunday night before the clocks
  change, "the coming week" is the one that starts the next morning. A clock set back a day leaves
  MEW's day as it is, and the dial's date line and the day picker each read in one language.
- "Put it back" after MEW moved a block to make room, or after a merge, split or batch you asked
  for, takes back what that change did and keeps what you changed since: a new name, a tag,
  protection, a deadline or a series edit stays, and the receipt names it. What a merge set on the
  block it kept (protection, a deadline, a focus setting, a tentative mark) goes back with its slot.
  A calendar copy you renamed since stays your own copy, so the next sync keeps your name, and the
  receipt says your calendar keeps the original. When you have edited a piece the change added, the
  way back says the week has moved on and leaves it as it is. "Undo that" after the tap returns to
  just before it.
- A move of a repeating block to a new time takes the reach you name. "Move gym on thursday to 20:00
  from now on" (or "this and following") moves that Thursday and every one after it, "across the
  whole series" moves them all, and "just this one" or a named day moves that one day while the rest
  keeps its time; a move to another day, or "30 min later", moves the one block. The reply names the
  reach and how many blocks moved, a move with neither asks which once, with three taps, and "undo
  that" takes the whole move back. Without a model connected, "Add gym every wednesday at 7am" makes
  gym a weekly series on Wednesdays at 7:00, as typed: the reply says how far it runs, "undo that"
  takes it back, and one tap keeps just that Wednesday instead. "Every day", "every weekday" and a
  bound such as "for 4 weeks" read the same way. "Every other wednesday" (or "every second
  wednesday", said back as every other), "every two weeks", "every 2nd week" and "each wednesday"
  are offered first: one tap makes the series, the other holds just that day. "Every 1st monday" or
  "every last friday" holds the coming Monday or Friday once and says so, as "every month" does, and
  the title keeps its own name.
- Disconnecting a Google calendar removes MEW's events there from this week and the two after it,
  one event at a time, and earlier ones stay as the calendar's own history: a sync that runs at the
  same moment leaves that calendar to the disconnect, which cleans it up and, once every delete has
  gone through, forgets it.
- A budget named for a kind of time counts every block of that kind. "At most 20h of work a week"
  counts each block in your work area, whatever its name, so "how are my budgets?" reads the week
  you planned ("work: 31h planned this week"), and the plan's "hour-plus work block" count reads
  the same blocks. A new work block that takes the week past your cap says so, with a slot next
  week one tap away. A block you tagged yourself counts where you put it, the time MEW keeps apart
  from work stays apart, and health, life and rest budgets read their kind the same way. A budget
  named for a thing ("paperwork", "gym") counts the blocks by that name, as before, and it is the
  one the planner weighs for them: a gym session meets your gym limit.
- A MEW left open overnight opens the morning with lines that are true that morning. Yesterday's
  brief, wrap and debrief stay with yesterday, a heads-up or check-in from earlier that morning posts
  while its moment still holds, and Sunday's invite to shape the coming week gives way to Monday's
  fresh start. The day's proposal and the brief are drawn when quiet hours end. An offer made in the
  night or earlier that morning is made again from the week as it is at 8:30: the carry-over names
  today and a time still free, its receipt keeps to the morning, a starter goes to a block still on
  the week at a time still ahead, and a tap once that time has gone offers the next free one. One
  offer of a kind speaks once.
- When MEW moves a block to make room for a new one, the block lands where its own rules hold:
  lunch stays in its lunch window, deep work ends by your work stop, and a block with a usual time
  keeps that time, with the shared time named. The line that moved a block carries "put Lunch
  back": one tap puts it back in its slot, keeping what you changed since, while the new block
  keeps its time, and one undo takes that back. An
  "instead" option names what its tap would move before you tap it, and dragging a block away from
  its usual time asks once: "keep it at 12:05 today?" with "just today" and "put it back", in the
  same one message as the move. A move that takes a block off its usual time says the time it
  leaves, and undoing a put-back names the blocks it returns.
- The sample week's history stays the sample's. Past the eight-week mark it is let go, so the weekly
  summaries MEW keeps (and sends to your brain) count your own days alone. A day's story stays owed
  until the brain takes its timeline entry: a brain that answers yet refuses that write gets the
  story at the next connect, once. Once the sample week is yours, MEW lets go of its print on the
  web as on the desktop, so later changes skip that check.
- On the desktop, the offer to bring back your earlier backup comes with the reload its line
  promises: when the offer's words were still on their way at the first start, the next start says
  the offer once, with its two answers. The line for a way back that is out of reach just now reads
  the same wherever MEW says it. After a put-back, its line comes first, then the card for the
  earlier backup it kept.
- "The whole series" and "this & the ones after" act on that series alone: a one-off block with the
  same name stays where it is. A series' receipt is one or two lines whatever its length ("gym, the
  whole series: 53 blocks through Jun 14"). Breathers for a new series go into today and the week on
  screen. A series that lands on another series or on something that stays put is said once, with
  the days, and one tap moves those days to the nearest free time; a day full around it is named as
  keeping its time, and a span into the next year carries its years. "Across the whole series" with
  a day named that holds a one-off leaves that one-off where it is and says how to take each.
- Signing out of ChatGPT clears the saved sign-in at once, even while a renewal waits on a network
  that stops answering, so quitting MEW right after leaves this device signed out. A renewal or a
  sign-in that ends after a sign-out saves nothing, in this window or in a second MEW window, and a
  renewal leaves alone a sign-in that another window saved meanwhile. Signing out waits at most 3
  seconds for OpenAI to confirm the revoke; past that, Settings asks you to confirm in ChatGPT and
  the revoke goes on in the background.
- The desktop app holds firmer against other programs on your computer: a Google or ChatGPT
  sign-in finishes only on the reply that carries the code MEW sent, Claude Code reads each message
  you send as your own words, and MEW's local tool server closes a slow connection after a short
  wait.
- When a day holds a repeating block and a one-off of the same name, "which do you mean?" keeps
  what it named: "both" takes exactly those two blocks and leaves the rest of the series and that
  name's blocks on other days where they are, and "undo that" brings back the two. Each time chip
  carries the day you named, so "just this one" takes that day's block and "this and following"
  starts there. A removal receipt that runs into next year says the year ("through Jun 14, 2027"),
  and "✓ taking it off" or "✓ moving it" shows only when a block went or moved.
- When a repeating block lands on another one, the offer to move it names the time each day
  really gets. A day you dragged keeps its own place, so the receipt lists each time with its days
  ("Moved — gym to 20:00–21:00 on Monday Jan 4 and Monday Jan 18, and to 20:30–21:30 on Monday
  Jan 11"), and the rest of the series keeps its own time. A tap moves only what is still ahead: a
  block under way stays, and today's lands at or after the time you tap; when today's free time has
  passed, the receipt says so and today keeps its time. A repeat you make or copy says the year it
  runs through when that is next year ("through Jan 3, 2028").
- With no model key, a line that says two things does both. "Add fitness at 7am and paperwork
  at 3pm" holds both blocks in one receipt with one undo, "block focus 9-11 then 1-3" puts the
  second span one tap away, and "move standup and lunch to tomorrow" moves both. "Add gym at 6
  or 7" offers both times as taps and places nothing until you pick one, and "add gym at 6 if
  I'm free" holds it when the time is free, or says what holds it and offers the nearest free
  time. "On the 3rd" is the next 3rd, named as a date in the receipt, "1h30", "1h30m" and "1:30h"
  are lengths ("shorten focus to 1:30h" too), and "at 11h30", "at 14:30h" and "at 14:30 hrs"
  are 11:30 and 14:30. "Change focus to 14h" moves Focus to 14:00, and "change focus from 9h
  to 11h", "from 9h30 to 11h30" or "from 9:30 to 11:30" gives it that span. A plan's activity row shows the day and span the block really got. A
  time your rules set that has already passed today goes to the next free time, with
  tomorrow at that time one tap away. A question MEW leaves with you names the block it read in
  it, one tap away. The rest of a line sits under its receipt, and its tap places beside the
  line's own block. "Bring it back" is the tap on a way back on screen; with none, the week stays
  as it is, and "undo that" is offered when there is a change to take back. The part of MEW that
  reads these lines loads as it starts; if it has yet to arrive, such a line gets a "reload MEW"
  tap that brings it, and your week stays as it is.
- A ChatGPT-plan reply still at work when you sign out stops at its next step: MEW reads the sign-in
  for every request it sends, so nothing goes to OpenAI after the sign-out. What the reply already
  changed stays and one undo takes it back, and its last line says "Your ChatGPT plan is signed out.
  Choose Continue with ChatGPT in Settings to sign in again."
- "Put it back" keeps its copy of what you changed since the restore. Once it has brought back
  your earlier data, the copy it kept first stays as it was; until then, your next tap keeps a
  fresh copy, with anything you changed in between, and asks first when something changed. Either
  way, "bring it back" returns all of your changes.
- A put-back cut off before it brought back your earlier data leaves everything you did since as
  it is: the next start lets that put-back go and offers "put it back" again, and a tap keeps a
  fresh copy first. One cut off after it is finished from there, with brain records on or off, and
  its line offers "bring it back". The week on screen is always the data underneath it, a backup
  offer that came back with your earlier data reads as answered, also at the start that finishes
  the put-back, and when a step has to wait, MEW says so in one line and tries that step again a
  minute later.
- A way back stays yours while its copy is out of reach. When the copy from before a restore (or
  the one a put-back kept) is in Documents/MEW and out of reach for now, because another program
  holds it, its permissions changed or it is a cloud file while you are offline, "put it back" and
  "bring it back" stay offered, a tap says the copy is out of reach just now, and the next tap or
  start reads it again. And while a put-back's last step waits, the week on screen stays as you
  left it: what you move or remove meanwhile stays that way, and is saved along with your next
  change.
- MEW's count of how much work rolls over keeps working across the new year. From Monday 4 January
  it would have read the four weeks before as empty for a month, and with more than a year of
  history it mixed each week with the same week a year earlier. Weeks are now told apart by date.
- A backup MEW says it keeps stays kept. A restore, a put-back, "bring it back" and a yes to the
  start-up offer keep this device's own backup state and keep count of what your brain was already
  sent, and a backup due while one of them lands is written once it has landed. So when a copy of
  mew-backup.json is owed, it is kept under a dated name before anything is written over it, MEW
  says once where it is kept, and your brain gets each day's history once, also when you restore
  onto a new profile that uses the same brain. Putting back a restore brings back the offer of your
  earlier backup as it stood before the restore, with that copy, and a sample week put back stays
  the sample week, off your brain and off your backup.
- Restoring keeps your brain and your week safe. A restore made while brain memory is switched off,
  or one cut off partway, finishes the next time MEW starts with it on, and every rule made since the
  backup comes back from your brain. A saved row missing a field MEW reads is kept aside on this
  device while everything else loads, and one line says how many.
- With your brain connected, a new device's sample week stays on that device. Its demo history,
  MEW's lines about it and its evening story never reach your brain, whether the backup offer is
  open, declined, accepted or never made. Once the week is yours, what you do reaches your brain as
  before, and the sample rows stay out. The evening's story waits here until your brain answers,
  then goes once, to the brain it was written for, and your rules reach your brain once even when
  it answers MEW's page check in a form MEW does not read.
- A standing time you taught is on every day it applies. Fitness taught as "always at 5:45", "takes
  60 min" and ranked first is now in "plan my day", "propose tomorrow" and "plan <weekday>" at
  5:45–6:45, and the reply that completes it says so ("So I hold 5:45 for fitness each day"). A
  taught time with a length stands like this once the thing matters to you: it is in your
  priorities, you said it stays put, or it has a budget. A work thing stands on your work days and
  the rest of your life every day, and the reply says which ("So I hold 14:00 for sprint planning on
  your work days"). A thing is work when you put it in your work area, else by its name. A budget
  keeps to its days and its count, and letting go of one of its parts says the daily hold has ended,
  with the blocks already placed left where they are. With a day that begins at 8:00 the proposal
  says so, and "start my day at 5:45" is one tap away. When something already holds 5:45, the reply
  says what holds it and offers the nearest free hour in one tap. Dinner taught at 18:45 is proposed
  at 18:45, and when the evening holds something then, dinner takes the nearest free hour on either
  side, inside your dinner window first and then anywhere in your day, and the line names where it
  went and what holds the hour from 18:45, with its hours. The time a proposal says is left to spare
  counts everything that shape places, meals and breathers included. A meeting that runs past your
  work stop is named in the day's proposal, with what waits for it.
- After a reinstall, "bring it back" brings back your own week. When the desktop app starts on an
  empty profile and offers the backup it found in Documents/MEW, it holds that backup and restores
  the very copy it offered. While the demo week is untouched, it writes no backup over yours and
  your brain waits for your answer. Once you start planning in the demo week, MEW keeps your backup
  in the same folder as `mew-backup-kept-<date>.json`, says so, and "bring it back" restores that
  copy. "Start fresh" keeps it the same way, and your brain gets none of the demo's history. A
  backup that does not open at first (a cloud file still offline) stays as it is, with "try again
  now" one tap away, and MEW offers it as soon as it opens.
- Every Settings switch now tells a screen reader what it switches, by the title written beside it, and
  each choice such as My key / My plan says which option is chosen. Settings
  stacks into one column on a narrow window, so every card shows whole, and a row whose controls
  don't fit beside its text (the Brain row with My gbrain chosen) puts them on their own line
  inside its card. In the Week view, the Focus/Week switch and the inbox and settings links share
  one row, and on a window shorter than the week the week starts below that row and scrolls, so
  the row stays clear of every day header from 1366x768 up. In Pet white, the labels a hovered
  dial shows are solid, so they read at 4.6:1 or better instead of 2.4:1.
- With no model key, MEW understands the first things you type. A bare "forget that" asks which rule
  to let go, with the newest one tap away, and adds nothing to your inbox. "Work is my top
  priority", "work matters most" and "put work first" put work first, say so, and "undo that" puts
  the order back. "Your usual" now means your own finished history: partner time you have finished
  at 18:00 three times lands at 18:00. "Plan paperwork and partner time" makes two blocks
  when you have used both names. "Next friday" said on a Friday is the Friday a week on, with today
  one tap away, and "add" always makes a new block, with moving the one already there one tap away.
  A list typed into the first-run "plan my day" box ("paperwork 1h, fitness 40 min, …") now lands on
  today, as the same words after "plan my day:" do in chat. "Block gym at 7" holds 19:00 and says
  so, with 7:00 one tap away; "at 7 tomorrow morning", "at 7:30 a.m." and "at 07:30" stay in the
  morning; "2.30pm" and "7:30p.m." read as 14:30 and 19:30. "May I block …", "could you schedule …"
  and "let's plan …" read as the ask itself when they name a block and a time; a question such as
  "can I add something?", or one that offers a choice ("… at 6pm or 7pm?"), gets the reply it always
  did, and "please" or "to my calendar" stays out of the block's name. A day, a time or a length
  after a comma belongs to the ask ("add gym at 6pm, tomorrow", "…, for 45 mins"), and "an hour",
  "half an hour" and "2 hrs" read as lengths ("an hour of piano" is piano, for an hour; "the one
  hour challenge" keeps its name). A block more than this week away says its date
  ("Tuesday 15 June", with the year when it is another year's), and tool rows write weekdays as
  receipts do.
- The day proposal and "plan my day: …" leave each task once. A shape tapped after you put your own
  gym on that day lands no second gym, and the line names the one already there; the tap reads the
  day exactly as the proposal did, so a gym you already finished counts, an all-day "Fun run" event
  leaves a run's shape free to land, and an evening float is held by its own rule. A list sent while
  the day planner is a reload away still lands each task or keeps it in your inbox, and a task that
  re-plans a block such as "Q3 deck — deep work" leaves no inbox copy of it.
- A side chip on a day proposal ("start my day at 5:45", "fitness at 6:30") keeps the proposal's
  shapes one tap away: "undo that" takes the chip back and offers the shapes again, and a chip that
  places one piece says so ("Fitness 6:30–7:30 is placed tomorrow; the rest of tomorrow's shape
  waits for "use this day"").
- Switching "Where memory is kept" off and on again keeps every rule in step with your brain. While
  it is off, a rule you change still reaches a brain MEW has moved into, now as the same page MEW
  keeps there, and a launch with nothing changed writes nothing, also past 30 rules. Before, those
  writes used the older page format (and from 31 rules on, each launch rewrote a few), so switching
  back on left those pages as they were and kept later changes to their rules on the device. A page
  an older MEW writes over a rule now reads as an older copy of it: the newer change wins and the
  page is brought up to date, including pages an earlier build left as they were.
- With the switch off and a brain connected, "undo that" after telling MEW a rule, or after "yes,
  always" on a rule MEW offered, now takes the rule back on the brain too. Before, the brain kept
  the copy MEW had just sent, so the rule went on placing blocks after MEW said it took it back, or
  came back when you switched on again. A rule that only the brain held before gets its earlier
  value back. If the brain does not answer at the time, the undo still holds on this device: a rule
  it took back stays out and the brain's copy is let go later, at the next launch or when you switch
  back on, and a rule it set back to an earlier value keeps that value when you switch back on.
- A repeating block keeps going past its first year. Each time MEW starts, and again each new day,
  every series you keep reaches 52 weeks ahead, as far as a series made today, so a weekly gym slot
  made 53 weeks ago is still there next week. An occurrence you deleted or moved stays as you left
  it, a series with an end date or a count ends where it says, and a series you removed whole, or
  cleared everything ahead of, stays that way. The first start that fills a series made before this
  update says so once, with how many blocks and through which day, and "end it where it was" (or
  "undo that" right after) takes them back off and ends the series there. A day you removed from
  such a series, one of its last ones too, stays removed.
- With your Claude plan, a change you ask for lands once. When Claude Code stops before finishing
  a turn, ends it with an error, sends a reply MEW can't read, or its model, start or Local tool
  server needs a fix, MEW handles the message itself and its note now says the change is done and
  names it ("it's done: Paperwork changed"), with the fixing step and what your next message does
  ("your next message starts it fresh"). Before, the note asked you to send the message again, and
  sending it moved a block a second time or put a second copy in your inbox.
- Calendar sync keeps one copy of everything. A meeting on two of your calendars is one block that
  names both (long names end in an ellipsis on the card and show in full on hover), and two blocks
  an earlier sync made for it become one. A sync cut off partway picks up the event it already
  created instead of adding a second, and a calendar event you move while a sync is fetching stays
  yours.
- MEW open in two tabs keeps one week. Before, a tab left open put back what you deleted
  or moved in the other, its reminders rewrote settings you changed there, both placed meals, and
  both synced your calendar. Now one tab writes and any other shows your week as it stands, to
  scroll, read and switch between Focus and Week, with a line that says so and one tap, "use MEW
  here", to write from that tab instead; a restore or a put-back under way finishes first. Close
  the writing tab and the next one takes over, and a tab that slept while another took over writes
  nothing over it, here, in your calendar or in your brain. In a browser, the way back from a
  restore or a put-back is kept in the tab where you made it: one tap there brings it back, also
  after another tab has written, and the other tabs say where it is. After updating MEW in a
  browser, reload any other MEW tab that was left open.
- Your week stays safe when this device's storage has trouble. A change the device turns away is
  held in the window and saved again after 1, 5 and 15 seconds, then every half minute. If that
  keeps happening, MEW says so once, with one tap that keeps a copy (on the desktop, the backup in
  Documents/MEW already holds everything in the window), and says so again once saving works. If
  the copy on this device is cleared while MEW is open, everything on screen goes back into it,
  also when the browser takes a while to give it back. If it is out of reach at the start, MEW
  keeps it exactly as it is, shows one line and "try again now", which asks for it again and opens
  your week once it answers. Backups, and the copy kept before a restore, are written whole,
  through a temp file renamed into place, and only you can read them on macOS and Linux; a way back
  whose copy is out of reach keeps its tap and says so. A chat line now reaches the backup too,
  with the next change or within ten minutes, and a dated copy keeps going while a backup that is
  out of reach is held (under the next free name when an earlier install wrote today's). A cut-off
  copy from before the brain
  is written again, an export is one snapshot, and the restore in Settings says what happened when
  a file is out of reach, or when a restore stops before it
  changes anything, and what the window holds then keeps saving. What MEW says about backups is
  worded positively throughout, the lines from a reinstall's backup offer included, and a path or
  the name MEW keeps its capitals in a card.
- What you keep apart from work now stays apart from work. Gaming, partner, family and personal
  time, me-time, paperwork, housework, chores and an evening float count as life, and fitness, the
  gym, yoga, a run and a swim count as health ("Run payroll" and "Release dry run" stay work); a
  priority that names an area gives it. A rule you teach keeps every tag as it is: "team review at
  14:00" leaves Team review as work. A day of a 3-hour team sync, an hour of paperwork, 45 minutes
  of gaming, an hour with your partner and an evening float counts 3 hours of work in every place
  that counts: the plan's reply, the morning brief, "against your usual", the deep-work hours and
  the right-size offer, which now names work blocks only. Blocks saved before as work move once your
  rule names them, and MEW says so in one line with "put them back" one tap away; "undo that" after
  the rule takes those moves back with it, and your usual and your best stop counting past sessions
  of them as work. A block you tagged yourself keeps its tag, also when you tag a block that already
  had it. Training, exercise, a workout and fitness count as health, and gaming and games as life,
  however you write them ("Workout - legs", "Football training", "Training run", "Exercise the dog",
  "Gaming - Elden Ring"). A work block that names one, such as "Training plan for new hires",
  "Exercise the release checklist", "Security training" or "Compliance training", stays work, also
  once you teach a rule of the same name. The line that says what now counts apart from work names
  the blocks it moved ("I count training apart from work now: leg training"), up to three and then
  how many more, and "put them back" names what it puts back.
- A restore or a "put it back" tapped while your brain is syncing holds as you chose it. The sync
  that was running stops at its next day or page, and the restore or put-back begins once it has
  stopped, so what the put-back set aside stays aside and what the restore left out stays out.
- A backup whose week and history are empty restores as it is: the week stays empty, and the inbox
  on screen is the one the backup holds. "Put it back" after a restore does the same for a week you
  had cleared. Every later start keeps it as you restored it, and a calendar it syncs with gets your
  own blocks only. A first start still brings the sample week, with an inbox kept from before it in
  view.
- A window where MEW is open in another window, and which cannot read your week, says so: "Your
  week did not read in this tab", with the one tap that reads it here and makes this window the one
  that writes it, and the line goes once your week reads. A window that opens that way, with no
  week on screen yet, shows the line a week out of reach shows, in place of the loading screen
  ("Your week on this device is out of reach just now"), and its "try again now" reads your week in
  that window, which then writes it.
- The Focus dial's hover look follows the pointer all the way off the dial. Close a card and move
  away in the same moment, and the dial's callouts and focus chip settle back as the pointer
  leaves, just as they do when you move off the dial any other way.
- Your last edits before MEW closed come back whole with the reload MEW offers to lay them in. A
  setting or a block you change in the meantime keeps your newer change, and each edit you left as
  it was comes back beside it, down to a single meal plan among your meals. A list you change in the
  meantime, such as your connected calendars, keeps your newer list.
- MEW keeps the theme you chose for its next start, so a new window or a reload paints it from the
  very first frame, the opening curtain included: white opens in white, and carbon in carbon.
- "bring it back" after a put-back asks first when anything changed since the put-back, the way the
  put-back asks: it names what it would set aside and keeps a copy of that (on the desktop in
  Documents/MEW/mew-backup-before-restore.json; in the browser until that tab is reloaded or
  closed), and one tap on "put it back" returns it. Once the desktop app reloads or restarts, it
  asks first each time, in general words. Chat lines that came with a backup count as part of it,
  whatever clock stamped them, so a put-back asks only about lines said after the restore.
  Switching your brain on starts one connection at a time, and after one fails the next waits a few
  seconds. The undo's step card reads "taking that back", and the restore line names keys once.

### Under the hood

- The type check in CI now reads the end-to-end tests as well. Playwright strips their types when
  it runs them, so a wrong type in one passed unseen. The one there was, a test's copy of a stored
  rule that required a detail MEW keeps optional, is fixed by its type alone.
- The boot curtain moves in CSS: its letters and its wipe draw the same frames on the same
  curve, with prefers-reduced-motion as before, and nothing on the first screen waits for
  Motion. Its exit machinery (AnimatePresence) leaves the first load, the four curtain
  variants MEW never showed go, and Motion's animation features load once the curtain has
  lifted, after the first screen's largest paint.
- The release check reads the desktop updater's public key on a promotion and on a tag. While
  the key is empty or still the placeholder, the check says that build updates by a fresh
  download; run with a signing key set, it stops the release instead and names the file to copy
  the public key from. In release CI the check sees the signing key once desktop.yml passes it to
  the two release-check steps; until then every CI run reads as one without a signing key, and
  the release goes ahead with the fresh-download line.
- MEW's first load is about 46 KB lighter again: the part that reads your lines on MEW's own
  rules (the command grammar, its replies and the check on a choice tapped a day later) now
  loads as MEW opens, right after the first screen. A line sent or a choice tapped while it
  loads waits for it and then acts once. One cut off on its way gets a chat line saying a reload
  brings it, with the "reload MEW" chip; the choice stays ready for the same tap, and your week
  stays as it is.
- MEW's first load is about 81 KB lighter again: what MEW runs when a line or a tap changes your
  week (a move, an edit, a plan, a split, a clear, done, undo, a memory kept) now loads while MEW
  opens, right after the first screen. A line sent or an offer tapped before it is in waits for it
  and then acts once. One cut off on its way gets a line saying a reload brings it, with the "reload
  MEW" chip: the line you sent stays in the chat, a tapped choice stays ready for the same tap, and
  your week stays as it is.
- MEW's first load is about 2 KB lighter again: what the calendar settings do (importing an .ics
  file, connecting Google and adding a calendar, a calendar's visibility and default tag, and
  removing a calendar) now loads with the calendar connection, when the Settings calendar card
  opens or at its first use. A tap made while it loads acts once it is in, and the card's
  calendar controls hold until then, so one tap is one step. One cut off on its way leaves the
  setting as it was, and the calendar card says that a reload brings it, with the "reload MEW"
  chip; a connect or a sync cut off that way reads there whole too, the card's "synced" time
  stays the last sync that ran, and that sync runs as soon as the connection arrives, right after
  the tap that brought it, with the calendars and visibility as that tap left them. Removing a
  calendar while it is cut off keeps the calendar and its events in the week until the reload
  brings it.
- MEW's first load is about 4.5 KB lighter again: the model MEW uses for each provider when
  Settings name none now comes from a small file of its own, so the providers' request rules
  (token limits, headers and the like) load with the parts that use them: model calls, web
  research and Settings.
- The test suite gives the same result at any hour in any time zone: a test that starts MEW again
  keeps the test's own clock, where it had taken the real one, which made eight tests fail on CI
  every morning from 08:30 UTC.
- The brain-replay test that failed about one CI run in eight now passes every run: two earlier
  scenarios' memory saves finished late and landed in its data, and now each scenario's save
  finishes within that scenario.
- The day planner's braindump test waits for its own second load of the planner, so it passes every
  run.
- The UI proofs set MEW up only once it has opened its saved data. The onboarding proof had needed
  a second try about one CI run in three, and now passes on the first. Each proof that sets MEW up
  waits for MEW to say it is ready, and stops with a clear message if it never does.
- The main-bundle CI budget rises from 440 KB to 520 KB, making room for the planner, brain
  memory, plan access and the Focus view.
- MEW's first load is about 26 KB lighter. The calendar connection and its .ics reader, the
  command palette, the weekly review and a new profile's sample week now load the first time
  they are used. Keys typed while the palette is on its way land in it. A part cut off on its
  way gets one chat line saying a reload brings it and what stays as it is, with a "reload
  MEW" chip that finishes saving before it reloads; a new profile cut off from its sample
  week starts on an empty page and gets the sample on a later start while the page is still
  empty, settings kept.
- MEW's first load is about 13 KB lighter again. The brain connection, the pages MEW writes to
  the brain and their record format now load the first time a brain is used, and with a brain on
  they load while MEW opens. A profile with the brain off keeps the lighter load. What MEW sends
  the brain while they arrive waits its turn and goes once, in the order it was said. If they are
  cut off on their way, the Brain row in Settings says a reload brings the brain, with its
  "reload MEW" button under the line, and MEW plans from your on-device memory meanwhile, asking
  for them again after a short pause. Once they arrive, the history and rules the brain missed,
  blocks finished meanwhile included, reach it once, and the reload line in the chat reads as
  answered.
- MEW's first load is about 15 KB lighter again: the Week's columns load in the moment after
  MEW first paints, while it starts in Focus, so the switch to the Week stays instant. A tap
  on Week while they are on their way keeps Focus on screen and shows the Week once they
  arrive. A Week cut off on its way says so at the foot of the stage, over Focus, with a
  "reload MEW" chip that finishes saving before it reloads.
- The web's first load is about 5 KB lighter: the desktop app's own calls (backups, the tray,
  updates, sign-in, Claude Code) now load only inside the desktop app, at its start. If they
  are cut off there, MEW says a reload brings them, with the "reload MEW" chip, and keeps an
  existing backup on disk as it is until a start that reads it. On the desktop a restore starts
  only once its way back is on disk; until then the week stays as it is, and the place you
  restored from says what the restore waits for.
- MEW's first load is about 1.6 KB lighter: the answers to the desktop's backup offer ("bring it
  back", "start fresh" and "try again now") load in their own part, at the desktop app's start. A
  tap made while they are on their way waits for them and acts once. If they are cut off, the offer
  stays open and one chat line says a reload brings them, with the "reload MEW" chip.
- On the desktop, the window stays smooth while MEW checks its memory against the brain, even with
  a year of it. The check now reads each day's own entries instead of the whole year for every day,
  and lets the window take a turn every few weeks of days. On a synthetic year it went from about
  2 s in one go to about 50 ms in all, in steps of about 12 ms.
- On the desktop, each backup is about a third smaller and the disk sees half the writes. A backup
  is now one compact line of data. Documents/MEW gets the day's dated copy with the first backup of
  the day, and mew-backup.json keeps up after it: a change to your week, memory or settings within
  30 seconds, and chat within ten minutes. A backup goes only after a
  change to what it holds, so an hour with MEW open and nothing changing writes none. A backup
  written by an earlier MEW, in the roomier layout, restores as before.
- Every option MEW offers in chat now carries a picture of what picking it would do to the week:
  the blocks it adds, moves, resizes or removes, the blocks it renames, retags or marks done, or a
  plain flag when MEW works the change out only once the option is picked, ready for the dial and
  the day list to show on hover. The chat tools also run through one shared door now, with a way
  to wait for MEW's turn to finish, so other apps can drive MEW with exactly the tools a chat turn
  uses, and a new check keeps the wording MEW's model reads moving toward plain "here is what to
  do" guidance.
- MEW has one page format for everything it remembers. Standing rules with their full detail,
  learned rules, forgets, each day's log and each week's summary all render to a gbrain page, with
  readable lines on top and the exact record in one JSON block, and read back exactly. Dates and
  times like 2026-12-29 and 7:00 stay as written, and an older MEW on the same brain still reads
  every rule this one keeps.
- Brain sync gains acknowledged record writes, complete change-feed pagination, and page reads that
  recognise a missing page.
- MEW can keep its brain in step with what it remembers: each memory change is saved on the device
  together with a note that its page needs sending, and the page goes once the brain answers. Ten
  quick edits send one page, a change made while the brain is away goes the moment it is back, and a
  launch after a crash or a quit sends whatever was still waiting. Restoring a backup sends the
  restored memory afresh and leaves alone whatever the backup lacks. It runs when your brain keeps
  MEW's memory, and loads only then.
- MEW can take what changes in its brain as its own memory. An edit made in the brain, by hand or
  by another agent, reaches placement after the next sync, with one line saying what changed and
  "keep what I had" beside it. A page deleted in the brain is let go here too, and that tap brings
  it back on both sides. A brain that was reset gets every rule again, a page that does not read is
  left exactly as it is and named once, and an older MEW leaves a newer brain as it is.
  A restore or an
  undo is the newest change, so it reaches the brain over an older edit made there. Every rule then
  applies when MEW places a block, while the model's prompt carries a set number of them.
- Event history syncs as exact per-device day pages. Weekly summaries keep one deterministic identity and fold
  each night's new events into the week's totals, so retries and restores preserve the whole week.
- Events follow you across devices and brains: days with no origin page are adopted, removals use revisioned
  marks, and MEW reads one merged day without duplicate history.
- A copied profile used on separate days takes its own device id the first time it reads a page the
  other copy wrote under their shared id, weeks before either copy folds that week. Each machine then
  folds only its own blocks, so the week's totals hold on both, also when one folds while its brain is away.
- The docs now state the brain law as MEW works: it works keyless and while the brain is away,
  keeps a complete copy of its memory on the device and plans from it, and on desktop the brain is
  where memory is kept. ARCHITECTURE.md gains a short _Where memory lives_ section with the data
  flow, and the README shows how to read and edit MEW's pages in gbrain.
- The app's animation runtime is now Motion 15.0.3, and its layout and drag code loads only when needed,
  making the first download smaller.
- The desktop app builds on Windows and macOS again. The Focus view's panel component and its data
  module had names that differed only in case, which those systems read as one file, so the data
  module is now `nowPanelModel.ts`. A new lint check fails whenever two names in one folder differ
  only in case, so Linux CI catches this before a desktop build does.
- The end-to-end test that closes the day picker by pressing empty dial space now finds that space
  from the page itself. The Focus view's day list had moved under the fixed spot it used to press,
  so the test failed though a press anywhere outside the picker still closes it.
- MEW's live brain tests now run in CI. A new job builds the pinned gbrain and starts a fresh brain
  for each live test file, so the move, the outbox, the reconcile, the records and the round trip
  are proven on every pull request that changes the brain code, and by hand on any branch. The job
  fails if a test skips, so a missing brain cannot pass for a green one.
- Moving memory into the brain can be rehearsed on a copy of a backup first, with one command
  (`app/scripts/rehearse-brain-move.mjs`). It restores the copy into a throwaway profile, moves it
  into a throwaway gbrain at the pin, and checks that nothing was lost, doubled or written twice:
  the local copy, one brain page per record with every week's totals, a quiet second launch, the
  switch off and on, the same backup restored again, and the move's receipts. It shows counts,
  kinds, dates and verdicts only, only reads the backup, and removes the brain and the profile at
  the end, also when a check fails.
- Pull requests get their UI proofs back sooner. The proofs now run in three groups side by side,
  all against one shared build, and the check that gates a merge keeps its name. The Lighthouse
  job now keeps its reports, and its command-line tool is pinned to an exact release, with
  everything it installs held to releases at least a week old. The desktop check on a release pull
  request now refuses a Rust lockfile that does not already match what builds.
- MEW's first load is about 7 KB lighter, and MEW asks for four scripts before its first screen
  where it asked for twenty-two: the code MEW needs from the first screen ships as one file. Each
  part that loads on first use keeps its own file, exactly as before, and the build check holds
  both: it fails when a part that loads on first use moves into the first load, and when the first
  screen asks for more scripts than these four.
- The build check counts the scripts MEW loads before its first screen from the build's own map of
  what loads what, and asks for one preload link for each of them and for them alone, so a build
  that drops those links, or preloads a screen MEW opens later, shows up as the slower start it is.
- The Week stays quick on a long history. Moving the pointer over the grid redraws only the time
  marker and the hover card, a drag works out where it lands once per frame, and the command
  palette folds what it searches once, so each keystroke reads only the new text. An Enter typed
  right after Ctrl+K, while the palette is still on its way, runs the row the text selects, in
  the order it was typed.

## [2026.12.0] — 2027-01-01

**The first published release since 0.7.0.** Everything under 2026.9.0 below ships in it for the
first time — 2026.9.0 reached main on 2026-09-18 and was never published on its own.

### Under the hood
- Eight planned app dependency updates land together: Dexie 4.4.6, globals 17.11.0, lint-staged 17.4.1,
  lucide-react 1.34.0, Vite 8.3.7, the Vite React plugin 6.1.1 and Zustand 5.0.15, with TypeScript ESLint
  already at 8.73.0 from the security sweep.
- The app's dependencies are clear of every known security advisory again. Twenty-nine had built up
  against ten packages, and the scan that stands in front of a release was failing on them. Each
  package moved to the lowest version that clears it. Two small helpers in the lint tooling that
  came along are held at slightly older releases, because their newest ones were less than a week
  old; the two pins lift once those have aged. Only one of the ten is in the app you run: the
  validation library behind model calls, which loads only when a model call runs. Its fix makes
  that part about 22 KB larger, so its size ceiling moved from 620 to 640 KB; what a first visit
  downloads is unchanged. The rest are build, test and lint tooling, plus a network client the app
  never bundles.
- The release notes now hold their own links together: every version in this file has to carry its
  compare link at the bottom, the Unreleased link has to point at the newest release, no version may
  be listed twice, and a version heading the check cannot read is named rather than quietly skipped.
  Publishing a version is a three-part hand edit and only two parts were ever checked, so the third
  could be missed and the new version would read as plain text among links while every gate stayed
  green.
- The release procedure now checks the one step that closes the issues. The promotion's description
  carries the list un-fenced, which is what GitHub actually reads, and a guard reads the link set
  back from GitHub while the pull request is still open — so a fenced or short block is caught
  before the merge instead of leaving shipped work looking unfinished. Clearing the pre-filled
  squash box is still welcome and no longer the thing the release depends on.
- Two rules MEW already followed are now held by tests rather than by care. Every action the model
  can take is checked to read every detail it was handed — including where one action builds the
  work for another, where nothing was slipping through but nothing was holding it shut either. And
  the rule for choosing between two blocks that share a name is pinned from both sides: when the
  time you name matches nothing, the question is about the soonest day instead of offering the
  same clock twice, and two blocks on the same day stay a real question rather than a silent pick.
- A trial build of the desktop app now keeps its installers. A manual run of the desktop workflow
  offers the Windows, macOS and Linux installers for download for a week, each named for its
  platform and version, so a release candidate can be installed and tried before it is tagged. A
  tagged release builds and publishes exactly as before.
- The Rust libraries bundled into the desktop app are clear of every known RustSec vulnerability
  again: eighteen across eight libraries, among them the TLS stack the app checks for updates over.
  Six of them sat in an archive reader the Windows updater only uses for a zip-wrapped installer
  format MEW never ships, so that reader is no longer built in at all. The shell's Tauri core also
  takes its 2.11.6 patch, which closes a high-severity advisory in Tauri's own access checks on
  calls from the webview (GHSA-w28w-mhc8-qvjv).
- Three security advisories that came out on 29 December are cleared, so the scan in front of a
  release passes again. The desktop app's Linux D-Bus libraries, zbus and zvariant, move to their
  patched releases, together with the two companion crates those releases require. The lint
  tooling's pattern matcher, minimatch, moves to 11.0.25 with the two small helpers it needs; one of
  them was held a step back by the age pin from the last advisory sweep, and that pin moves up to the
  version the fix asks for. These releases are less than a week old, which the security fix
  justifies; nothing else in either lockfile changed version.
- A fourth advisory, published on 31 December against the same Linux D-Bus library, is cleared the
  same way: zbus moves to 5.19.3, together with the companion crate released alongside it. The fix
  stops a deadlock that could keep a D-Bus service from answering calls. This release is less than a
  week old, which the security fix justifies; nothing else in the lockfile changed version.
- The desktop shell and installer builder move to Tauri 2.13.1, bringing the latest tray and window
  fixes plus corrected per-machine MSI registry handling.
- A trial build now opens the Linux app it made instead of stopping at the installer. The `.deb` is
  installed into a clean Ubuntu container with nothing but the libraries it declares, launched, and
  read from inside its own webview: the run fails unless the window comes up showing MEW's week, and
  it names what it did not find — an empty page, a page without its styles, a boot screen that never
  lifts, any panel showing its error fallback, or a window that never paints. The same check runs
  locally with one command. It covers Linux only; the Windows and macOS installers are still tried
  by hand.

## [2026.9.0] — 2026-09-18

### The dial on any day
- The Focus dial shows any day, not just today: step through the days from the date line above the
  clock and see that day's blocks on the same calm face — a lived day wears its full wash, a day
  ahead stays clear, and the centre names the day with its blocks, committed hours and mews. One
  click brings you back to today, where the live countdown belongs, and a day picked in Week carries
  across. On a lived day the card keeps Done, Hold and Remove; a day ahead keeps Hold and Remove, so
  a mew is only ever counted once it's done.
- The date above the dial opens a day picker: a small month calendar that lands on the day you're
  viewing, with today marked. Pick with a click or from the keyboard alone — arrows move by day and
  week, Page Up and Page Down by month, Enter shows the day — and Escape simply closes the calendar,
  leaving the dial exactly as it was.
- The day-progress wash now holds when half the day is complete: the morning disk stays filled from
  noon on, and a lived day shows its whole wash.

### Toward dragging on the dial
- The Focus dial can now read any point on its face back as a time of day, to the minute, on either
  half of the clock, and a drop there lands on the same five-minute grid the week uses. It's the
  groundwork for sliding a block around the clock; nothing on screen changes yet.

### All-day entries are labels on the day
- Holidays, time off and birthdays now arrive from Google and ICS calendars as all-day entries, a
  fact about the day rather than a 0:00–23:59 block on it; a span covers every day it names.
- The Week shows them on a strip above 0:00 — one continuous chip for a Monday-to-Wednesday
  out-of-office, packed neatly when several share a day.
- The Focus dial shows today's all-day entries as pill badges above the centre; a holiday labels the
  day and never becomes a wedge or takes the countdown.

### The evening exists
- MEW now plans inside the hours you actually keep: placement, suggestions and free-slot searches
  read your **plannable hours** rather than stopping at 18:30, and when nothing fits inside them MEW
  says so plainly and names the free time past them. Its own morning scaffold and the weekly ritual
  keep the classic day.
- **Plannable hours** have their own row in Settings → Nudges & notifications, independent of quiet
  hours: two 24h fields on a five-minute grid, steppable from the keyboard and named for screen
  readers.
- Auto-placement lands on human times: a slot asked for at 10:07 opens at 10:30, or at the next
  quarter that still fits, and every placement path stays on the five-minute grid. Times you name
  yourself are kept exactly.
- A time MEW picks for you is always still ahead of you. When what you ask for no longer fits in
  today's hours, MEW says so, names the free time past them and offers tomorrow's first opening as
  a choice, and a breather is only ever tucked into time still to come.
- Say "tonight", "this evening" or "after dinner" and MEW places it in the evening: from 18:30,
  inside your plannable hours, and after your dinner when you said so. The title keeps only the
  task, and when the evening is full MEW offers tomorrow evening.

### Placing from your inbox leaves a receipt
- When you place something from your inbox or the loose-threads rail, the conversation now shows its
  receipt like any other placement, and "undo that" right after takes the block back and returns
  the item to your inbox. Where it lands is exactly as before.

### Your stated lengths hold through the plan picker
- A length you say in your own words ("block 90 min for the quarterly report") now stays exactly
  that length when you pick a plan from the picker. MEW only offers to give room to the blocks you
  didn't size yourself, and a plan it re-offers after the week moved keeps the lengths it already
  showed you.
- Asking again for a block you already have ("block 30 min for a walk") moves it at the length you
  said, into a slot that fits that length, so it never lands over the next block. Without a length it
  keeps its own.

### The room offer says what it would change
- When MEW offers to give your work more room, it now names the blocks it would resize ("(inbox
  sweep, errands)") and calls the kind what it is: hour-plus work. The count that comes with a new
  block uses the same words ("That's your 2nd hour-plus work block this week"), so a routine inbox
  sweep isn't called a deep-work block one message before the offer. "Give them room" changes
  exactly the blocks it named, and the confirmation names them too.

### Overlap on your say-so
- Tell MEW an overlap is fine ("put the email sweep at 2, it's fine to overlap gaming") and it
  places the block exactly there, leaves your flexible block where it is, and says the two share
  that time. Meetings, calls and calendar events are still never covered: MEW names them and asks
  for another time.

### Split a block around a meeting
- Say "split the deck around the 1pm call" (or give the time, "around 13:00-13:45") and the block
  becomes two with that time free between them, keeping its whole length: the first part ends as
  the call starts and part 2 picks up when it ends. A calendar event is never split itself, a
  repeating block asks this one, the ones after or the whole series first, and part 2 lands only
  where it fits: a fixed or protected block there leaves everything as it is, and MEW names it.
- The "split around it" choice MEW offers when a meeting lands on your work now runs the same
  split, and part 2 keeps the block's own flexibility.
- A split choice picked after midnight checks its day first, like every other choice: one named for
  a weekday ("… on thursday") still splits that day's block, and one for "today" leaves everything
  as it is and says when it was offered.

### Merge two blocks into one
- Say "merge my two deck blocks" (or "join the writing blocks tomorrow") and MEW joins them into one
  block, from the first start to the last end, and one "undo that" brings both back. MEW merges
  only your own blocks with the same tag, across free time: when a call, a calendar event, a done
  block or any other block sits between them, MEW names it and everything stays as it is, and
  calendar events, done blocks, repeating blocks and blocks with different tags keep their shape.
  Two different blocks that share a word ("Deck polish" and "Deck review") stay as they are too,
  and MEW names both, so a merged block never loses one of its names.
- A block you split merges back: "merge my two deck polish blocks" joins Deck polish and Deck
  polish (part 2) into one Deck polish again. While the meeting you split around still sits between
  them, MEW names it and both pieces stay.

### Change several blocks at once, with a yes first
- Say "push everything after 3pm back an hour" or "move all of today's work to tomorrow" and MEW
  lines it up in one go. When it touches three or more blocks, or moves anything to another day,
  MEW first shows the day, exactly which blocks move where, which stay put and what they would share
  time with, and nothing changes until you say yes. Your yes moves exactly that list: if the week
  changes first, MEW shows you the new one. One "undo that" puts them all back. Calendar events,
  fixed calls and done blocks keep their place, and so does any block whose new time would sit over
  one.
- Retag a set of blocks the same way: "tag all of tomorrow's calls as work" shows the list first and
  changes only the tags, never a time. Calendar events and done blocks keep their tags. "Between 2
  and 5pm" picks the blocks that start in that window, for any of these changes.
- A repeating block is asked about rather than assumed: a change that reaches one asks which
  occurrences you mean — just this one, this and the ones after, or the whole series — and nothing
  moves until you answer, not even the one-off blocks beside it. Your answer travels with your yes,
  so confirming acts instead of asking again. Moving a run onto a single day is the one thing it
  won't do, since a series keeps its own days: there, "just this one" moves that occurrence and the
  rest stay where they are.

### A real choice when a block can't make way
- When new work lands on one of your own flexible blocks and that block has nowhere clean to go, MEW
  now asks with up to three tappable choices: move the work to its next clean slot, drop the
  flexible block, or keep both. Nothing moves until you pick, and every choice does exactly what it
  says, with or without a model key.

### The drop choice names its day
- When a block can't make way and MEW offers to drop it, that choice now names the day ("remove the
  Groceries today at 14:00"). So it shows up even when the same block sits at the same time on
  another day, and picking it removes only the one you're looking at. A drop picked on a later day
  (after midnight, "today" is a new day) checks again first: it runs only while it still points at
  the block it was offered for, and otherwise MEW names that block and everything stays as it is.

### Removing one block removes one block
- "Remove the lunch at 12:00" now takes off exactly one Lunch. When the same block sits at the same
  time on several days, MEW asks which day with tappable choices ("today 12:00", "thursday 12:00")
  and changes nothing until you pick. Naming the day ("remove the lunch on thursday at 12:00") goes
  straight to that one, and "all" still means all.
- The question names its all-choice in the choice's own words: "both" for two blocks, "all of
  them" for three or more.
- Answer that question in words too: typing "all of them", "both", "the thursday one" or a choice's
  own label does exactly what tapping that choice does, and never lands in your inbox. A count that
  doesn't fit — "both" when three are ahead — changes nothing and asks again, choices and all, so the
  next word you say still lands.

### Say the day your way when removing
- "Remove the lunch this thursday", "remove thursday's lunch" and "remove the lunch next thursday at
  12:00" now find the block. The day phrase is read as the day, so only the title is looked up, and
  when the same time repeats across days MEW still asks which with day choices.

### Say the day your way when moving, too
- "Move the gym on wednesday to 15:00" now lands on Wednesday's gym. The day words removing has read
  all along — today, tomorrow, on thursday, thursday's gym, the gym this thursday — point a move at a
  block too, and they do it through the one reader both verbs share, so a phrase that addresses a
  block keeps addressing it whichever verb you reach for. A weekday at the front of a title stays the
  title's: "move the friday demo to 10:00" is still about the demo of that name.
- And when the day you named holds nothing by that name, MEW says the day back to you — it couldn't
  find the gym on Wednesday — so you can see which day it looked at and say it another way. Removing
  names the day the same way.

### Undo takes back what MEW just did
- Say "undo that" right after MEW changes your week (something you typed, asked a connected model
  for, or picked from a choice) and that change comes back: a moved block returns, a split block is
  whole again, a removed lunch is back. It works without a connected model too, and "undo that"
  never lands in your inbox as a thought. Undo takes back the latest change, in your very next
  message.
- And MEW now tells you what it put back, in the words of the thing that changed: a block that moved
  goes back where it was, a length you changed comes back as a length, a name as a name, and a tag as
  a tag. Tagging a few blocks and taking it back reads "put two tags back" — never "back where they
  were", for blocks that never moved.
- And a standing rule you take back is named too: "undo that" after "remember that gym starts at 7"
  now reads "took back the rule about gym", where it used to trail off into nothing. The rule itself
  always came back — only the sentence was empty.
- And forgetting a rule can be taken back as well: "undo that" right after letting one go brings it
  back, and says which one. Letting go of a rule MEW never had changes nothing and costs you nothing
  — your last real change is still the one waiting to be undone.
- And that holds for the rules MEW works out for itself, not just the ones you tell it: letting one
  go from the memory console, or saying "yes, always" to one, is taken back by "undo that" too. MEW
  names which kind came back — "what I'd picked up about deep work" for one it noticed, against "the
  rule about gym" for one you told it — so the two never read as the same thing. And taking one back
  leaves the rest of your week exactly where it is.

### Ask about any stretch of time
- Ask MEW about any stretch of your history, not just one week: "since August 1", "the last three
  weeks", "this month", "in March", "between Aug 3 and Aug 17" or "yesterday" all answer with real
  sums from your own blocks, on this device, with or without the brain connected. A very long
  stretch is answered for its most recent year, and "last week" reads just as before.

### What you tell MEW sticks
- A standing rule you tell MEW while its brain is away keeps applying once the brain is back, and
  MEW passes it along to the brain exactly once. A rule you forget stays forgotten with the brain
  on. And "what I've picked up about you" now shows your rhythm by energy: where your deep work,
  admin and health blocks actually get finished.

### Rules from your brain are yours to see and let go
- The memory console now lists every standing rule MEW applies, including ones that live only in
  your brain (told on another device, or seeded there), each with a quiet "from your brain" mark.
  Forget works on them like any other rule, and it sticks. With the brain off, the list is exactly
  what's on this device.

### The loose-threads rail holds your own work
- The rail beside your week lists your own loose ends only: once its time has passed, a lunch or a
  breather MEW placed for you never turns up there as something that slipped, waiting for you to
  tick it off or pick it back up. A meal you asked for yourself still does.

### The weekly review's roll really moves your work
- Rolling carried work forward now moves it: the block lands on the same weekday next week and
  leaves this week's carried list, so it's never offered twice, and one "undo that" brings the whole
  roll back. A repeating block rides with its own series instead of doubling, a block already
  planned next week stays exactly where it is, and a day with no room keeps the work carried and
  says so.
- The review offers only your own unfinished work to roll: the breathers MEW tucks in for pacing and
  the meals it places for you stay out of the list, since next week gets its own. A meal or a rest
  you asked for yourself still rolls.
- The evening's close-the-loop works the same way: a lunch or dinner MEW placed for you never counts
  as unfinished work, so it doesn't keep your day from clearing and MEW never offers to move it to
  tomorrow. A meal you named yourself still does.

### Midnight means the same day to every part of a turn
- In the first seconds after midnight, "remove the Groceries on thursday" removes Thursday's
  Groceries. Each turn, typed or tapped, now starts from one clock, so the words you use, the choice
  checks, the tools that act and the model's view of your week all agree on what today is.

### Type what a choice says, or tap it — either way it does the same thing
- The question MEW asks when several blocks share a name now reads exactly what its choices read:
  "2 'lunch' blocks ahead — tomorrow 12:00 or thursday 12:00?" instead of describing them in words
  the choices did not carry. Each choice names its day whenever the blocks sit on different days, so
  you can tell which one you are answering about, and typing any of those words works.
- And typed the way you would say it: when MEW asks which of two blocks you mean, the answer can be
  the time on its own — the same words the question used — or the choice without the day it carries
  in brackets. If the words fit more than one choice, MEW asks again rather than guessing.
- Whatever MEW puts on screen as choices, typing one of them word for word now does exactly what
  tapping it does: "roll to tomorrow" when a meeting lands on your work, "tomorrow 9:15" when today
  has no room left, "do it" on a change MEW is about to make, "just this one" when a repeating block
  is split. Before, only a remove question read typed answers; elsewhere the words on screen did
  nothing, and some of them quietly became thoughts in your inbox. A typed choice goes through the
  same checks as a tap, so one offered yesterday still says so instead of acting on the wrong day,
  and it only counts while those choices are still live and the words are the whole message.

### Every choice keeps the day it was offered
- The one-tap choices MEW offers (shift, split or roll around a meeting, trim a heavy day, shift new
  work to its next clean slot, pick which of two same-named blocks you meant, or apply an edit to
  just this one of a repeating block) keep the day they were offered. Picked after midnight, a
  choice checks first: it acts while it still reaches the same block on the same day and time, and
  otherwise MEW says which day it was offered on and everything stays as it is. A choice named for a
  weekday ("move it to thursday") keeps working the next day.

### Recurring events keep their own clock
- Weekly and fortnightly ICS series now walk their event's own time zone, so "every Monday 09:00"
  stays a Monday wherever you are, a clock-change night never doubles an occurrence, and a date-only
  UNTIL keeps the series' last day.

### Straight talk when a reply drops
- When the connection to the model drops after a reply has begun, MEW names it for what it is — "the
  connection to the model hiccuped" — and answers the turn itself. Whatever already streamed stays
  exactly as it arrived, and nothing is sent twice behind your back.

### Replies written for you
- Every reply MEW speaks without a connected model is written for you alone: a captured thought
  reads just `Captured "call the bank".`, and an overlap a batch change leaves names the block and
  that it's flexible. A connected model still gets its own guidance behind the scenes.

### Each rest gets its one gentle ask
- When work is set to run over a walk, a lunch or an evening off, MEW asks once about that rest
  and remembers it, across a restart too. A second rest that day still gets its own ask, even
  while the first one's question stands, and tomorrow starts fresh.
- When you place work over a rest, the reply names the time it runs over ("it runs over your
  evening walk 18:00–18:45"), so a rest you chose to keep is never covered without a word. The
  rest stays where it is.
- Moving several blocks at once, changing a block and copying one say it the same way: work that
  lands on a protected rest names that rest ("it runs over your evening walk"), and only a truly
  flexible block is called flexible.

### Versioning by the calendar
- MEW's desktop now names its releases by the calendar: `YYYY.M.PATCH`, so this cycle ships as
  `2026.9.0` from the `v2026.09-rc1` branch. The Windows installer carries the matching MSI-safe
  `26.9.0`, and the release guard checks the shape, the MSI mapping and the tag before any build or
  tag — documented in `.github/RELEASES.md`.
- The release guard now names a tag exactly as it was given, and when a tag and the config disagree
  it spells out both ways forward: re-tag from the config, or bump the config (and the MSI version)
  to the tag. It also runs as its own workflow, so a desktop-only change no longer waits on the
  app's typecheck, tests and lint.

### A bundle budget every PR can see
- The size budgets now run on every PR into `develop` and the release candidate: the quick gate
  builds the app and checks each chunk against its ceiling, so a heavier download shows up on the PR
  that caused it, long before release day.

### Screenshots that hold on any weekday
- The canonical screenshot gate now runs on one pinned calendar day, so it passes the same way on a
  Monday as on a Wednesday, and the canon screenshots regenerate identically whenever it runs.
  `SHOOT_DATE` probes another day when you want to look.
- The day view, day picker and all-day proofs run on that same pinned day too, and keep passing on
  whatever date `SHOOT_DATE` probes — month ends and a four-week February included.

### Feature proofs that run again
- The desktop self-update, desktop backup and restore, loose-threads rail, and Google sign-in proofs
  run green again with no API key, on the same pinned day and shared harness as the canon gate.
  Their screenshots are current, and the Google sign-in proof runs fully offline.

### Under the hood
- Every action MEW can take now carries the details of your ask in one piece. They used to travel
  as a row of unlabelled values, and one at the end of the row could be dropped on the way without
  anything noticing — the ask read correctly, the week saved correctly, and the thing you asked for
  simply did not happen. That is the fault that made "move the gym on wednesday" ignore the day you
  named, and it could have happened to any detail of any action. A test now reads the code itself to
  keep it that way, so the next detail anyone adds arrives where it was sent.
- Two more chip families are held by tests: typing "keep both" or "drop Groceries" when MEW offers
  those choices, and "give them room" or "leave as-is" when it offers to resize, each does exactly
  what tapping would — the acknowledgment changes nothing, the action changes only what the chip
  named, and neither ever lands in your inbox. And when two choices read the same way, MEW asks
  again rather than picking a third one for you.
- The two newest things in this release are now held together with everything else: a sweep over a
  repeating run is asked about before anything moves, its list is read back row by row against the
  week, and taking it back says what actually came back — a length, a name or a move, each in its
  own words. Two journeys, each proven to fail if the fix it guards is removed.
- A test that sits outside its group now fails the lint gate instead of running quietly: such a
  test still passes, it just reports without the name that tells you which behaviour broke. The
  check is a small script with no new dependency, so the release's proven set of packages is
  untouched.
- One more detail of a change that spans days is held by tests: when the blocks that STAY put are
  the ones on other days, each still reads with its own day, so the list you approve can be checked
  against your week afterwards.
- The wiring between what MEW understands and what it does is now held by a test of its own: every
  tool MEW can run is checked to be handed every detail it was given. A detail that gets read
  correctly and stored correctly and then quietly dropped in between is the kind of fault that
  looks like MEW ignoring you for no reason, and it used to pass every check we had. The test
  reads the code itself rather than a list someone has to keep up to date, and adds no new package.
- Two of the visual proofs that check MEW on a real screen can run again. One had been blocked by
  the welcome tour standing in front of the dial it was trying to photograph; the other was checking
  for words MEW has since improved, and announced a fault that its own evidence showed wasn't
  happening. Nothing about MEW changed — the proofs had drifted away from it, and now they agree
  again.
- Tonight's newest features are now held together, not only one at a time: four journeys run a split
  pair through a batch shift, answer a remove ask in words, retag a day holding a calendar event and
  a repeating block, and take a week MEW helped build through the weekly review — each step checking
  both the week and what MEW said. The one thing they found that reads wrong is filed as #149.
- Two more details of the loose-threads rail are held by tests: a lunch or breather MEW placed for
  you can never be carried forward, so it never turns up in the rail as a follow-up waiting on you,
  and a follow-up you have finished leaves the rail instead of sitting there.
- Six more details of tonight's work are now held by tests: a breather MEW tucks in for pacing
  still reads as flexible, a rest you said never moves reads as fixed, a day holding nothing but
  MEW's own meals never reads as clear, a re-planned lunch keeps the length you said and stays
  inside its window, a block you allowed to share time is judged on that same length, and a reply
  carrying both a note and a question puts the statement first and the question last.
- A reply that ends by asking you something ends with its question mark, never "?.", and a question
  stands as its own sentence after the notes before it.
- Every dependency lockfile is clean of known advisories: vitest 4.1, the post-quantum X-Wing key
  exchange under noble 0.7.1, the current ai-sdk providers and the patched Rust crates — with the
  same wire behaviour as before, held by pinned tests.
- The bundle gate now measures everything MEW loads eagerly — the entry plus the chunks it pulls in
  at start — as one sum against one ceiling, and the gate's own policy tests run in CI, so a heavier
  start can't hide in a side chunk.
- Two quiet details are now held by tests: the day picker keeps the dial's day selected while the
  arrow keys move through the month, and a remembered rule with none of your words shows just where
  it came from.
- MEW opens on about 43 KB less code: the connected-model instructions and the class-merging helper
  used by Settings now load only when those are used, not with every start.
- The check that keeps the connected-model instructions off the start-up path now has the time it
  needs on a busy test runner, so it can only fail for a real reason.
- The release notes guard themselves: a check in CI fails any change that repeats a section or a
  bullet in these notes, so what you read here is written once.
- Three more midnight details are held by tests: a choice picked in the first seconds after
  midnight, before MEW's clock catches up, checks against the new day, a choice that lengthens a
  block checks its day too, and a "done" choice keeps pointing at the block it was offered for even
  once that block is done.
- An item you place from your inbox is saved the way it shows, now held by tests: after a reload its
  block is still in your week, and after "undo that" the item is back in your inbox with no block
  left behind.
- Tonight's changes are now proven together, not only one by one: journey tests walk one week
  through an out-of-office label, an evening plan, a block split around a meeting, lunches removed
  across midnight, the room offer, rolling forward and the dial on a past day. The gaps they found
  are filed, each held by a test that flips when it's fixed.

## [0.7.0] — 2026-08-12

**Calm connections.** The first release cut from the open repo. The connected calendar
stops stealing attention: nothing opens your browser except your own click, a paused sync
says so kindly, and the pixels you see — in the app and in this repo — are the current truth.

### A calmer Google connection
- Silent re-auth never opens the system browser again. When the desktop sign-in expires,
  sync pauses honestly — one kind line in chat, a `sync paused — google needs a fresh
  sign-in` state in Settings — and resumes the moment you click **reconnect**. The browser
  opens only as the direct result of that click.
- Disconnecting a calendar while signed out no longer pops a browser either; the cleanup
  waits politely and the events stay safe on the remote calendar.

### Steadier under the pointer
- A week-grid press now claims the pointer properly: a stray text selection can no longer
  hijack drag-to-reschedule mid-gesture (the drag used to freeze armed), and click-to-focus
  for the keyboard's roving tab stop is preserved.

### The open house
- MEW is open source (MIT). The repo's public face was rebuilt for it: README with live
  screenshots, an agent operating guide (AGENTS.md/CLAUDE.md), and a history scrubbed for
  publication.
- Supply chain trued up: all OSV advisories cleared from the lockfile, the playwright
  toolchain aligned end to end, Rust security patches landed, and the CI gates run green
  from a cold public clone — keylessly.
- The screenshot canon is current-UI only: the living set regenerates deterministically,
  the sync-pause state is pinned visually in the gate, and every retired shot left the tree.

## [0.6.0] — 2026-07-18

**gbrain, working.** v0.5 made MEW the daily companion; v0.6 makes the memory earn its keep —
it learns you and stops making you repeat yourself — and grows a full calendar command surface
and a weekly rhythm around it. Every new capability offers first and waits for your yes.

### gbrain, working
- Learns your task rules from repetition and offers once, then remembers forever.
- A confirmed rule resolves the full task spec deterministically on every placement path — keyless too.
- On-device memory is the always-on floor; the brain sidecar self-heals and reports its status honestly.
- A memory console to see — and correct or forget — everything MEW knows about you.

### The weekly rhythm
- Energy-aware scheduling learned from what you actually finish (never a textbook curve); admin batched; your stated rules always win.
- Estimate correction: MEW notices the kinds of work you book short and offers to give them room — one calm voice per placement.
- A weekly review that celebrates your mews and rolls the unfinished flexible work *you pick* into next week.
- Week-scaffolding: MEW drafts next week the way your weeks usually go — a proposal you accept, tweak, or discard, never auto-filled.

### Calendar command surface
- Read-only `list_blocks` — MEW's eyes on the calendar.
- Surgical single-block edits by name + time, and propose-then-confirm deletion of done blocks instead of refusing.
- Recurring-edit scope — just this one / this & following / the whole series.
- Granular ops: resize, duplicate, relative-move.
- Drag-to-reschedule on the week grid — move and edge-resize, routed through the executor.
- Quick-capture inbox: capture intents that hold no time; gbrain offers to place them when a slot fits.
- Conversational context across turns — referents, positional and relative edits, keyless too.

### Calmer under real use
- Meals stay sane when a reshape places them at an explicit time.
- Your own flexible blocks drift out of the way of new explicit work in the same pass.
- A correction is one acknowledgment and one reshape sweep — no flailing.
- The protect-rest nudge reads clean and fires once.

### Under the hood
- Onboarding, the plan picker, Settings, and the inbox lazy-load off the entry chunk.

## [0.5.0] — 2026-07-17

**The daily companion.** v0.3 made MEW smart; v0.4 made it trustworthy; v0.5 makes it the
thing that actually runs your day — desktop-native presence, daily rituals, and an
intelligence layer that earns its keep every morning.

### Added

- **Plan mode.** Braindump a big week and MEW lays out two or three named ways to hold it —
  *protected mornings*, *spread even*, *front-loaded* — as compact mini-week cards you pick
  from. What you pick is exactly what lands: a preview is a quote, never re-guessed.
- **Morning brief & evening wrap.** A three-line brief opens the day (its shape, the first
  block, the one thing to watch); a kind wrap closes it (what got done, what's waiting for
  tomorrow, one thing worth noticing). Once a day, restart-proof, and it never keeps a guilt
  list — rolled work is *waiting*, not failed.
- **Weekly planning ritual.** Sunday evening (or "plan my week" anytime) MEW pulls your
  calendar, asks two or three quick questions, and shapes the week around your meetings using
  your own best hours — through the same picker, so you choose the shape.
- **Rescue my afternoon.** When an inbound meeting lands on planned work, MEW says so and
  offers one-tap chips — *shift*, *split around it*, *roll to tomorrow*. Your meeting never
  moves; MEW's own block does.
- **Fed and paced, without asking.** MEW now knows what a meal is: lunch lands at lunchtime,
  dinner in the evening, a real stretch apart — and each morning it quietly places the meals
  and breathers your day was missing, so you stop re-typing them.
- **System-tray companion.** A state dot, a live tooltip showing your current block, quick
  actions, and closing the window minimizes to the tray — the hourly calendar sync keeps
  running while MEW is hidden.
- **Global quick-capture hotkey.** ⌘/Ctrl+Shift+C from anywhere drops a thought into MEW
  without switching windows; rebinds are shell-validated and a taken key stays kind.
- **Notification actions.** Native nudges carry *Done* and *+15 min*; clicking a nudge lands
  on its card where the same two actions live, so the loop closes on every platform.
- **The insights card.** "What MEW's noticed" surfaces the science it already computes — your
  best deep-work hours, your kindest day, one habit worth keeping — from local memory alone.
- **Meeting buffers.** An optional prep/decompress margin keeps MEW's own blocks off your
  meetings' edges (off by default; your calendar events never move).
- **The day-load meter.** When a day runs past your demonstrated throughput, MEW says so
  kindly at plan time and offers to keep it kind — a meter, never a red bar.
- **Keyboard-first week.** Focus, move, day-hop, and resize blocks entirely from the
  keyboard, through the same executor path as drag.
- **Tool-call activity cards.** Every action MEW takes shows as a small live card in the
  chat — a receipt of what actually changed, replayable on reload.
- **Onboarding v2 — the first five minutes.** A guided first run: paste keys (with test
  buttons), connect your calendar (loopback explained, redirect URIs copyable), then one
  guided "plan today." Every step is skippable and everything works keyless.

### Changed

- **Streaming that's actually alive.** Replies paint word by word as they arrive, and MEW
  shows an honest "thinking it through…" state instead of dead air before the first token.
- **The composer never locks.** Type mid-turn any time — Enter queues your message to send
  when the turn settles, and the stop button becomes *stop & send* when something's waiting.

### Fixed

- **The desktop sign-in page tells the truth.** After connecting your calendar, the loopback
  page is MEW-voiced, closes itself, and brings MEW back — and it no longer claims success
  when you decline consent.

## [0.4.0] — 2026-07-15

### Added

- Claude Sonnet 5 and GPT-5.6 join the model picker, and Sonnet 5 is the new default —
  near-Opus quality at a fraction of the price.
- Settings that are principles, not preferences, now wear a small padlock inside the toggle
  knob — with a tooltip that says, in plain words, why each one is welded on.

### Changed

- The Calendars card breathes: calendars carry their real names (your account address, never a
  generic "Primary"), the visibility chips and buttons grew into their labels, and the
  "what this calendar sees" preview now shows exactly what sync will send — events that came
  *in* from your calendars are counted on their own honest line instead.
- A fresh profile starts with no demo calendars — the connections you make are the only ones
  you see.

### Fixed

- Calendar sync heals itself. Blocks imported from a calendar you later removed are adopted
  back as MEW's own and flow out to your connected calendar again; events you delete on the
  calendar itself are noticed on the next sync and re-created from your week. Your plan in
  MEW stays the source of truth — no more items that exist in MEW but silently never reach
  Google.
- A sync update racing a remote deletion recovers by re-creating the event instead of
  stopping the whole run.
- "Show the plan first" speaks each Claude generation's thinking dialect (adaptive on 4.6+
  and the 5s, explicit budget before that) — reasoning turns no longer fail over silently on
  current models.
- Dial callouts never clip at the face's edge. At rest a long task trims tidily into the room
  it has; on hover or keyboard focus the full title wraps into stacked lines — nudging inward
  at 3 and 9 o'clock where the edge is tight — so the reveal actually reads.

## [0.3.0] — 2026-07-14

### Added

- Ask MEW about past weeks — "how much time did gym take last week" answers with real sums
  from your own history, with or without a brain connected (#251).
- Clickable choices in chat: when MEW asks which block you mean or offers options, it shows
  them as buttons you tap instead of typing — one surface for both its questions and its
  suggestions (#254).
- Notification click-to-focus: clicking a nudge toast brings MEW to the front and lands you on
  that nudge (#216).

### Changed

- The model layer now runs on the Vercel AI SDK — Ollama joins Anthropic and OpenAI through one
  unified adapter, the hand-rolled provider code is retired, and model failures explain
  themselves honestly per failure class (a rejected key points at Settings, a busy model reads
  "busy" only when a retry truly ran). Anthropic prompt caching trims cost and latency on the
  stable prompt prefix, and long tool chains end gracefully instead of stopping mid-step
  (#152, #153).
- Long chat histories stay fast: the session log renders the newest messages and pages older
  ones in on scroll ("· earlier ·"), boot hydrates only the newest page, and a streaming reply
  no longer re-renders history — typing stays smooth on months-old profiles. Old conversations
  condense into durable brain facts so the raw log can be pruned without losing what it meant
  (#255, #250).
- The built-in brain's state is visible end-to-end: Settings shows connected / starting /
  unavailable truthfully (sidecar included), and when the brain is off MEW says so plainly
  instead of implying recall ran. On connect it backfills recent history so past sessions
  become recallable, and a recall that times out reads as "didn't answer," never as empty
  (#252, #249).
- Pattern insights are presented as what they are — on-device analyses of your own history —
  and "brain recall" language is reserved for the brain (#252).

### CI / build

- The dial's keyboard-accessibility contract (arrow-key navigation, roving focus) now gates
  every release promotion, with failure screenshots shipped as artifacts (#256; resolves #253
  — the dial was never broken, the old check raced its own read).
- macOS joins the desktop release matrix, so the app + its bundled brain build for macOS
  alongside Linux and Windows (#249).

### Dependencies

- Routine refresh across the tree (Tauri toolchain, Vite, Dexie, lucide-react, tailwind,
  typescript-eslint, and a tauri-plugin-oauth security bump), and the motion family is pinned
  to the vendor chunk after its 12.41 re-export change moved code between bundles.

## [0.2.1] — 2026-07-09

### Changed

- The companion is now a serene static orb — it still wears mood (color), attention (glow) and
  rest (a gentle dim), with mood shifts easing smoothly; the always-on WebGL aurora and blob
  loops are gone, so typing stays cool and quiet and ~880 kB of three.js never ships (#231).
- Typing in the chat composer is calm: focus reads through the caret and a soft border lift —
  the thick focus ring (both of them: the card's and the app-wide one that out-specificed the
  composer's quiet styling) no longer paints (#231).

### Fixed

- The focus dial's inner ring sits further out, so the centre readout — countdown, meta and
  even long wrapped titles — always clears the drawn ring, and the dial's two rings sit closer
  for a fuller face (#232).
- The UI overlap gate now also proves the dial's centre text stays inside the drawn inner ring
  (and that the check itself engaged), so this class of overlap can't ship again (#232).

## [0.2.0] — 2026-06-25

### Added

- Accessibility, WCAG 2.2: the focus dial speaks ARIA and is fully keyboard-drivable; the chat
  announces MEW's replies via aria-live; focus moves predictably with visible rings throughout.
- Drag a block to reschedule it directly on the dial.
- A first-run onboarding flow that introduces MEW's positive, completion-only model.
- In-app API-key setup, so a key can be added without leaving the app (and still never leaves
  the device).
- Undo for AI actions — reverse a tool-driven change to the week in one step (#162, #213).
- Recurring blocks via RFC 5545 (rrule) (#159, #214).
- Native OS notifications for upcoming focus blocks.
- A command palette with global search and quick-capture (#215).

### Changed

- Lazy-load three.js: the main bundle drops from ~658KB to ~371KB, so first paint is quicker.
- Pet White theme tuned to meet AA contrast.
- README now links to the changelog under *Run it*.

### Security

- Tightened Content-Security-Policy on web and desktop (#198).
- A standing test asserts API keys never leave the device.
- Signed self-updater artifacts; `SECURITY.md` and a `security.txt` for responsible
  disclosure (#189).
- Dependabot plus a dependency-audit gate.

### Developer experience & infrastructure

- Two-tier gitflow CI: a fast typecheck + unit + lint gate on every PR, with the heavy
  build/e2e/Lighthouse/UI-overlap/audit suites gated to develop→main release promotions.
- Full-tree ESLint + Prettier are now a hard gate; husky pre-commit mirrors it.
- Playwright end-to-end smoke tests and Lighthouse CI.
- A bundle-size budget and vitest coverage thresholds.
- A structured logger replacing ad-hoc logging; Dexie schema migrated to v3.
- CONTRIBUTING and CODE_OF_CONDUCT guides (#197).
- Release notes: this `CHANGELOG.md` (Keep a Changelog format) seeded with v0.1.7–v0.1.9,
  plus [`.github/RELEASES.md`](.github/RELEASES.md) documenting how desktop and web releases
  are cut, and a maintainer hook to feed the `[Unreleased]` entry into each GitHub Release.

## [0.1.9] — 2026-06-19

### Added

- Unified model layer on the Vercel AI SDK: one `aiAdapter` serving both Anthropic and OpenAI
  behind `ModelPort`, so every provider speaks the same tool registry and the keyless
  deterministic parser floor stays intact (#151, #156).
- Live model-contract smoke gate in CI: hits the real provider APIs on release tags to catch
  request-shape drift (the kind of wrong parameter that mocked unit tests pass right over),
  and skips cleanly with a logged notice when no key secret is present (#149).

### Changed

- Per-provider adapter contract centralized, with default-config assertions guarding each
  provider's shipped request shape (#149).
- Dial polish from the image-#7 review: a larger, more visible inner ring, AM band that reads
  as filled, the full event title on hover, and a word-break fix for long titles (#155).
- Desktop shell bumped to 0.1.9 (#157).

## [0.1.8] — 2026-06-18

### Changed

- Focus dial redrawn as two rings (PM outer, AM inner) with a ring-aligned fill and a bottom
  readout, so today reads at a glance (#147).
- Honest model-failure copy: when a turn can't complete, MEW says so plainly instead of
  pretending it worked (#147).

### Fixed

- CI now guards the PR check against filename case-collisions — two paths that differ only in
  case coexist on case-sensitive Linux but collide on Windows, the class of break that hit the
  v0.1.7 release (#146).

## [0.1.7] — 2026-06-17

### Added

- Cancellable turns: a stop control (■ / Esc) while MEW is working, with the `AbortController`
  threaded through both the Anthropic and OpenAI adapters so cancelling actually stops the
  in-flight request (#136, #141).
- Transient-error resilience: model adapters retry with backoff on 429 / 5xx / network errors,
  wired through both providers for parity (#123, #134).
- Sanitized markdown rendering for MEW's replies — a safe subset, with MEW told it may use
  light markdown (the stale "literal asterisks" claim is gone) (#124, #133).
- Week-view side hover preview: a mini focus-clock with name and time that auto-sides so it
  never covers your blocks (#121).
- Self-hosted fonts plus a customizable interface-font setting, with tightened typography (#126).
- Error boundaries around the chat and stage panels so one failure can't take the view down (#125).
- Day-shaping help: a pacing rest auto-inserted into a long continuous work run (#111).

### Changed

- Chat turn UX overhaul: typing indicator, live working status, sticky / snap-to-stream
  scrolling, and a more robust composer (#128, #142).
- Scheduling honors explicit times — place first, then offer drift — ending the per-clash
  reactive loop (#107).
- Dial readout restacked: date over time, centred, with the time as the hero; legible on hover
  and clear of events (#106, #109).
- Overnight blocks lane by their drawn arc rather than raw end-minute, and cross-midnight blocks
  clip to today's wedge with a continuation cue (#108, #137).
- Dial AM/PM bands tiered by commitment: confirmed inside, background and rest outside (#135).
- `remove_blocks` drops the named block and asks before touching other same-titled blocks,
  rather than nuking them all (#110).
- Event nudges deferred until the assistant turn completes, and the loose-threads box stays
  open when a row acts (#113, #127).

### Fixed

- Renamed `markdown.ts` → `markdownParser.ts` to clear a Windows case-collision that broke the
  release build (#144).
- "Update later" no longer silently restores a backup; the retime `startMin` is now `const` (#138).

[Unreleased]: https://github.com/Derpimort/mew/compare/v2027.1.0...HEAD
[2027.1.0]: https://github.com/Derpimort/mew/compare/v2026.12.1...v2027.1.0
[2026.12.1]: https://github.com/Derpimort/mew/compare/v2026.12.0...v2026.12.1
[2026.12.0]: https://github.com/Derpimort/mew/compare/36f1736...v2026.12.0
[2026.9.0]: https://github.com/Derpimort/mew/compare/v0.7.0...36f1736
[0.7.0]: https://github.com/Derpimort/mew/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/Derpimort/mew/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Derpimort/mew/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Derpimort/mew/compare/26024e7...v0.4.0
[0.3.0]: https://github.com/Derpimort/mew/compare/v0.2.1...26024e7
[0.2.1]: https://github.com/Derpimort/mew/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Derpimort/mew/compare/v0.1.9...v0.2.0
[0.1.9]: https://github.com/Derpimort/mew/compare/v0.1.8...v0.1.9
[0.1.8]: https://github.com/Derpimort/mew/compare/v0.1.7...v0.1.8
[0.1.7]: https://github.com/Derpimort/mew/compare/v0.1.6...v0.1.7
