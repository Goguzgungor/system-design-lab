# Acceptance gate, round 2

Evaluated 2026-12-18 on the `gate2` integration worktree (commit `511bc7d`), production build,
port 3490, scratch `DATA_DIR`, in an isolated Playwright context. Question used: Design a Chat
System (WhatsApp), medium. One evaluation with `sonnet` and one follow-up answer.
Screenshots are in `docs/acceptance/round-2/`.

## 1. Verdict

**GOOD**

I would practise with this daily as it stands. The whole loop worked without a single failure:
pick a question, draw and write under the timer, finish, compare, get graded, answer a follow-up,
see it on the dashboard. Nothing was lost across four reloads, including reloads a few
milliseconds after typing a note and after adding canvas text. The browser logged no console
errors, no failed responses and no request to any host other than `localhost:3490` in the whole
session. Drawing behaves like plain Excalidraw, and the palette adds speed instead of friction.
The two reference solutions I read closely (chat system, rate limiter) are correct and at staff
depth, and every number I rechecked in the chat estimation holds. The grading was fair and
specific: it caught each flaw I planted, quoted my own words accurately, and invented nothing of
substance. What remains is polish. The two items I would fix first are a canvas that jumps
sideways when a component is dropped near its left edge, and a review page that goes stale if it
is reloaded while a follow-up answer is being graded. Neither loses data or misleads about a
grade.

Not exercised: the timer reaching zero, the two-tab conflict path, `opus`, and Turkish feedback.

## 2. Blocking issues

None.

## 3. Important improvements

In priority order.

1. **Dropping a component near the canvas's left edge scrolls the whole drawing.**
   - Steps: in a workspace that already has components, with nothing selected, drag a palette
     item and drop it within about 215 px of the canvas's left edge (I dropped DNS at x=440 at
     1440×900).
   - What happened: the view panned right by 247 px (`scrollX` went from 0 to 247) so the new
     box would clear the style panel. Everything already drawn moved with it; Client,
     Application Server, Load Balancer and Key-Value Store ended half hidden under the palette
     and Cache left the screen. See `64-drop-left-strip.png`, against `62-click-add-six.png`
     before. On an empty canvas the same thing looks like the box landing 240 px right of the
     cursor (`10-first-drop.png`).
   - What should happen: the drawing stays where it is. A left-to-right design naturally starts
     at the left edge, so this is hit early and often. Plain Excalidraw simply lets the panel
     overlap the shape; that is less surprising than the scene moving under the cursor.

2. **Reloading while a follow-up answer is being graded leaves the page stale.**
   - Steps: submit a follow-up answer, reload within a few seconds.
   - What happened: the page came back with "0 of 5 answered", my text in the box and an
     enabled "Submit answer" button, with no sign that grading was running. The server finished
     and wrote the grade to `followups.json` at 20:56:25, but the page still showed the
     ungraded state minutes later. A second manual reload showed "1 of 5 answered" and the
     grade. See `48-followup-grading.png`, `49-followup-graded.png` (stale) and
     `50-followup-graded-after-2nd-reload.png`.
   - What should happen: the same as the main evaluation, which survives a reload and updates
     by itself. As it is, the natural reaction is to press Submit again, which starts a second
     CLI call for the same answer (`POST .../followups` is a plain synchronous request with no
     in-flight state the page can read back).

3. **The clarifying questions are easy to miss, and missing them costs marks.** On a fresh
   attempt at 1440×900 the problem pane shows about nine lines, and the "Ask a clarifying
   question" button sits below the fold for any problem of ordinary length
   (`08-workspace-fresh-1440.png`); after a reload the pane scrolls back to the top and hides
   it again. The interviewer then holds "Only 2 of 7 clarifying questions were asked" against
   Requirements & scope. Keep the "n of 7 asked" line and the button pinned in view.

4. **Notes typed the natural way are restructured in the review.** I wrote a plain
   "Non-functional" line straight after a bullet list, with no blank line. In "Your notes" it
   is folded into the previous bullet ("Multi-device (phone + desktop) Non-functional"), and
   "Out of scope: …" is folded into the last one (`39-keypoints.png`, right column). Nobody
   adds blank lines under a timer. Render single newlines as breaks, or end a list at the
   first non-list line.

5. **The dense reference diagrams take work to read.** The chat reference has 18 boxes and 33
   edges. "Fit whole drawing" makes the labels unreadable (`32-compare-fit.png`), and the
   legible view shows about a third of it with long edges running off-screen
   (`31-compare-side.png`). Hover highlighting and the Components list help a lot
   (`37-reference-hover-node.png`). A way to show one flow at a time (write path, delivery,
   sync, media) would make the big references studyable at a glance.

6. **Small inaccuracies in the grading text.** None changed the outcome, but they are the kind
   of thing that erodes trust over time:
   - "group size handling … not scoped" under Requirements, although I had asked the group-size
     question and my notes say "<= 1024 members".
   - "the seq is assigned in the delivery worker, after the ack" is listed inside a gap; the
     reference also sequences after the ack.
   - Multi-device is marked Partial while its own text says "nothing in the design delivers it".
   - Inline group fan-out is a Major gap, yet "Chunked group fan-out tasks" appears under
     "Beyond the bar".
   - The gap "No server-side dedupe on retry" carries an "In the library: Client" link, which
     has nothing to do with it.

## 4. Minor polish

- The left panel's width is not remembered: I widened it to 520 px, and after a reload it was
  back at 300 px. Hidden/shown state is remembered.
- The same reference is laid out top-to-bottom in "Side by side" and left-to-right in "Focus"
  (`31-compare-side.png`, `33-reference-focus.png`). The README says it keeps its authored
  direction.
- Notes have spellcheck on, so `seq`, `Redis` and similar get red underlines (`15-notes.png`).
- Long labels wrap mid-word inside the database ellipses ("conversatio / ns",
  `13-renamed.png`).
- A question with a No hire, 49/100 attempt counts as "Solved 1/40". Revisit flags it, but the
  headline number reads better than the result.
- The Revisit card truncates the title ("Design a Chat System (Whats…") with room to spare
  (`52-dashboard-after.png`).
- A small grey scrollbar thumb sits at the right end of the reference-solution tab row at
  1440 px although the tabs fit (`40-reference-solution.png`).
- The paused state is only a dimmed timer, and the canvas and notes stay editable
  (`23-paused.png`).
- Narrow windows: at 820 px both side panels stay open, the canvas gets about 330 px and
  Excalidraw falls back to its mobile toolbar (`27-workspace-820.png`). Nothing overflows.
  Collapsing the palette below about 900 px would help.
- Unknown question and attempt URLs show a good "not found" page but answer HTTP 200.
- Widening the left panel does not shift the canvas view, so the drawing slides under the
  palette (`23-paused.png`).

## 5. What works well

- Saving: autosave lands in about 1.1 s, Cmd+S in about 0.1 s, drafts survive an immediate
  reload, and zoom and scroll come back as they were.
- Drop a component, press Enter, type, Esc: the fastest way to build a labelled diagram I have
  used. Arrows bind to palette shapes (11 of 11 bound in the saved scene), and Excalidraw's own
  shortcuts (R, A, T, Cmd+D, Cmd+Z, Delete) work untouched.
- Palette search by product name ("kafka", "redis", "s3", "zookeeper", "dynamo" + Enter).
- The evaluation: verbatim "You wrote" quotes, "Held back by" tied to key points, "Beyond the
  bar" kept out of the score, and a per-key-point verdict next to my own ticks. It survives a
  reload mid-run and announces itself when ready (29 s with sonnet).
- Follow-up grading: my answer had the right data model and a deliberately naive read path; it
  got 3/4, credit for the first and a precise critique of the second, plus an ideal answer.
- Reference content: correct, quantified, with alternatives weighed and the reason for each
  choice.
- Compare view: hover-to-trace connections, Components list, Focus and Full view.
- Empty attempts (warned, labelled "Finished · empty", not counted as solved), "Edit as new
  attempt" (drawing, notes and clarifications carried over), delete with confirmation, and a
  dashboard that reflected every one of these at once.
- Light and dark themes at 1440×900 and 1280×800 are calm and legible.

## Round 1 follow-up

Written after the verdict above, from reading `docs/acceptance/round-1.md`. Round 1's five
important improvements:

1. **Dense reference diagram unreadable next to your design: mostly addressed.** My 11-box
   design now shows whole in "Side by side". The reference there is laid out top-to-bottom
   with shorter edges, Fit fills the pane height, switching to Focus re-fits to the wider
   pane, and hovering a box highlights its neighbours with a list of connections. What is
   left is the inherent density of an 18-box, 33-edge graph: item 5 above.
2. **Grader tied to the reference, with factual slips: mostly addressed.** Claims now carry
   verbatim "You wrote" quotes (all the ones I checked were accurate), reference extras are
   separated into "Beyond the bar" and not scored, and time used was not cited as evidence.
   Small slips remain: item 6 above.
3. **"Solved" counts a No hire: partly addressed.** There is now a Revisit list, the verdict
   and a Revisit tag in the status column, and a "Weakest areas" panel that averages the
   rubric dimensions. The headline "Solved 1/40" still counts a 49/100 No hire.
4. **"Edit as new attempt" dropped the revealed clarifying questions: addressed.** The copy
   opened with "2 of 7 asked" and both answers shown.
5. **Key-point hints keyed only on Cache: addressed in the content, not exercised in the
   browser.** `persistent-connections` and `scoped-presence` in `chat-system.md` now list
   `kv-store` as a signal. My design used a Cache for the registry, so I only saw the Cache
   hint, which was correct for it.

Round 1's minor items that I saw fixed: click-to-add now places shapes clear of existing ones,
the five notes tabs fit on one line, "kafka" finds Message Queue, and the palette can be
hidden. Its "drops near the left edge are moved" item is still there and is item 1 above; with
content already on the canvas it shows up as the whole view scrolling, which is why I rank it
higher than round 1 did.

**Verdict: GOOD** — report: `docs/acceptance/round-2.md`
