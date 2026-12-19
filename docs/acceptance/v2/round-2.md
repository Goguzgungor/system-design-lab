# Acceptance gate, v2 round 2

Evaluated 2026-12-20 on the v2 worktree (head `490a242`). I used a production build (`next start`)
on port 3200 with a scratch `DATA_DIR`, in my own Playwright tab, and the real `claude` CLI. I
tested at 1440×900 and checked 1280×800. Screenshots are in `docs/acceptance/v2/round-2/`.

- **Attempt A**, Design an Online Auction (eBay) (medium), used the defaults: interviewer
  `sonnet`, check-ins Occasional, evaluator `opus`.
  - It was a full, realistic 26-minute attempt: 3 clarifying chips, about 19 messages to the
    interviewer, and a messy 19-box drawing with 24 arrows that I tidied.
  - I worked silently for about 6 minutes to test the check-in, then stayed idle for 400 s to
    test that it stays quiet.
  - I ran Find gaps, then finished. On the review page I ran an `opus` evaluation, answered one
    follow-up, disputed the result in the debrief, and ran "Re-evaluate with this discussion"
    (`opus`).
- **Attempt B** started from A with "Edit as new attempt". I ran Tidy up, undo and redo, then
  Find gaps, stepping with "Next note". I spent two interviewer turns adding a soft close.
- **Spend:** about 26 interviewer, check-in and gaps turns, 2 evaluations (both `opus`) and one
  follow-up grading. That is within the cap.
- **Environment note:** as in round 1, I set `turbopack.root: "/"` in `next.config.ts` so the
  build works with a symlinked `node_modules`, and reverted it afterwards.

## 1. Verdict

**GOOD**

All five round-1 improvements were addressed. Four are fully fixed and the fifth is mostly fixed,
and nothing regressed. The interview is now properly two-way, and the grading tells a steered
attempt apart from a driven one.

**The interviewer**
- Replies take 5–10 s, use the notes and the drawing, and never show CLI, model or technical
  text.
- It made scope calls in its own voice. On edits and currency it said "Once a listing has a bid,
  the seller can't edit it or cancel it". In B, on soft close, it said "My call: … capped at 24
  hours past the original end time".
- It caught a real inconsistency in my notes: "`ends_at` currently appears in both listings …
  and auction_state. Which copy does the bid transaction update…" (`45-b-soft-close-followup.png`).
- When I pushed back ("I don't think fire-and-forget is a reason to switch to every node reading
  Kafka"), it conceded on the merits ("You're right … I'd keep your design"), then found a real
  hole in my heartbeat.
- It references Find gaps notes ("the remaining '?' notes on your diagram, especially the Redis
  cache loss and the bot flooding a hot auction"), so the two share context.
- Reloading mid-reply lost nothing (`10-reload-mid-stream.png`).

**Check-ins**
- With the closing question still unanswered, I wrote API, data-model and deep-dive notes and
  added a Redis pub/sub box without coalescing.
- Six minutes after its last message the interviewer checked in, labelled "Interviewer ·
  checking in": "Your SSE nodes forward every bid event to every viewer… 100 bids/s and 100,000
  viewers. How many messages per second … and what would you change?" (`12-checkin-new-work.png`).
  It was about the new work, useful, and gave nothing away.
- During 400 s with no work change, no check-in ran and no conversation request was sent.

**Components**
- Categories are now told apart by hue, tone, shape and stroke, not just the badge
  (`06-placed-60.png`):
  - Client is hollow. DNS is light blue and dotted, the load balancer light blue, the API
    Gateway mid-blue and rounded, the CDN deep blue.
  - Services are green, Cache pink and External grey with a dashed outline.
  - Databases are yellow ellipses: Primary bold, Replica dashed, Search Index dotted.
  - Object storage is orange, the event stream deep purple and the queue light purple.
- The same styles appear in the editor, the review's Compare panes and the reference
  (`25-compare.png`, `32-reference-architecture.png`).

**Chat height**
- The thread is about 370 px tall by default at 1440×900, against about 300 px in round 1.
- The chat/notes split can be dragged, to about 510 px of thread. Notes can be collapsed for
  about 580 px. Both are remembered across reloads (`13-split-dragged.png`,
  `14-notes-collapsed.png`, `15-after-reload-collapsed.png`).

**Canvas helpers**
- Tidy up turned the messy drawing into a clean left-to-right layout at a readable 50 %
  (`07-messy-arrows.png` → `09-after-tidy-deselected.png`).
- One Ctrl/⌘Z after clicking the canvas restored the old layout, and redo worked
  (`38-b-tidy-undo1.png`).
- Find gaps took 10–11 s each time and added four whole, well-aimed questions that never gave an
  answer. The view jumped to the first note at 90 % (`20-find-gaps-first-note.png`,
  `39-b-gaps-note1.png`).

**Grading**
- The evaluation gave 90, Hire, not 100.
- Its summary says: "Three essential pieces came only after the interviewer pointed out the
  specific hole… That rules out strong-hire."
- Four dimensions are capped at 3/4, each with a "Held back by" line (`27-eval-held-back.png`).
- Key points carry an "After a prompt" badge on exactly the three prompted points.
- My valid alternatives (SSE, Redis pub/sub per listing) are listed as valid, not punished.
- The debrief refused a counterfactual and conceded one real inconsistency. The re-evaluation
  stayed at 90, Hire (`28-debrief-reply.png`, `30-reeval-result.png`).

**Regressions**
- The v1 loop works: dashboard, timer, notes, finish, compare, follow-ups, evaluations list,
  reference, components page and "Edit as new attempt" (`34-dashboard-after.png`,
  `35-evaluations-list.png`, `36-edit-as-new.png`).
- The console logged 0 errors or warnings, and no request failed.

**What holds it back** is the last mile of the canvas helpers and interview pacing:
- On a realistic drawing, Tidy's result lands partly off-screen.
- "Next note" disappears with its 15-second toast.
- The interviewer drills one area until the candidate asks to move on.

## 2. Blocking issues

None.

## 3. Important improvements

In priority order.

1. **On a realistic drawing, Tidy up's result lands partly off-screen, with long looping
   arrows.**
   - **Steps:** draw about 20 components with 24 arrows, as for any medium question. Click Tidy
     up at 1440×900 with the default panels. Repeat in attempt B.
   - **What happened:**
     - Both times the layout was fitted at the 50 % minimum zoom, and the graph was still wider
       than the canvas.
       - In A, Notification Service and APNs sit under the component palette and off the right
         edge (`09-after-tidy-deselected.png`, `12-checkin-new-work.png`).
       - In B, the Live update gateway and the "?" note beside Redis are cut off
         (`37-b-tidy.png`).
       - At 1280×800 the Client box is also cut off on the left (`17-1280x800-notes-shown.png`).
     - The view starts at the top-left with about 100 px of empty space above the drawing.
     - The same layout fits completely when zoomed out by hand to 40 % (`22-final-fit.png`).
       So it is the long, wide shape of the layout, not the 50 % floor, that pushes it
       off-screen.
     - Several long arrows still loop across the layout and cross others:
       - Client → Live update gateway runs along the whole bottom.
       - Listing Service → Redis and Listing Service → Read replica loop over the top.
       - Arrows bunch and cross around Kafka.
     - With an element selected, Excalidraw's properties panel also covers the left of the
       result (`08-after-tidy.png` against `09-after-tidy-deselected.png`).
   - **What should happen:** after Tidy up, the whole drawing should be visible.
     - Centre it in the free canvas area, and leave out the space under the palette and the
       properties panel.
     - If it can't fit at 50 %, prefer a taller, more compact layout, such as wrapping into a
       second row, over one that runs off-screen.
     - Route long edges so they don't loop around the whole graph.

2. **"Next note" only exists inside a 15-second toast, so the other "?" notes are easy to lose.**
   - **Steps:** run Find gaps on the 20-box drawing, read the first note the view jumps to, then
     look for the others.
   - **What happened:**
     - In A, by the time I had read the first note and looked for the button, the toast and its
       "Next note" button were gone (`20-find-gaps-first-note.png`, `21-next-note-2.png`).
     - At 90 % I could see three notes, one of them partly under the bottom-left zoom controls.
       The fourth, beside Redis, was off-screen (`21-next-note-2.png`). I had to zoom out by
       hand to 40 % to see them all, and at that zoom they can't be read (`22-final-fit.png`).
     - Stepping itself works well when you are quick. In B I pressed "Next note" within 15 s
       and it moved through the notes at a readable 90 % (`39-b-gaps-note1.png` →
       `40-b-gaps-note2.png` → `41-b-gaps-note3.png`).
   - **What should happen:** keep a way to step through the notes after the toast goes.
     - For example, a persistent "? 1/4 ‹ ›" control next to "Clear ? notes", or keep the toast
       until it is dismissed.
     - Round 1 asked for readable helper results, and stepping is what makes them readable.
       It shouldn't depend on clicking within 15 s.

3. **The interviewer keeps drilling one area and leaves coverage to the candidate.**
   - **Steps:** in attempt A, answer each follow-up fully and don't steer.
   - **What happened:**
     - From 22:58 to 23:08 the interviewer asked about nine follow-ups in a row on the bid and
       live-update path:
       - idempotent retries, then a duplicate retry race
       - failover, then the extension policy, then the post-promotion gap
       - transport, then heartbeat liveness, then the thundering herd on reconnect
     - Each answer was met with another failure mode on the same path.
     - It moved to notifications, search and sharding only when I asked to move on ("Yes, go
       ahead. Start with notifications…", 23:08:38).
     - It never mentioned time or which areas were still uncovered, although the prompt gives
       it the time used.
     - The depth is good. The problem is the steering: a candidate who doesn't know to steer
       could spend most of 45 minutes on one path and never get to notifications or search.
   - **What should happen:** pace the interview the way a real interviewer does.
     - Once a deep dive has held up under two or three probes, the interviewer moves on.
     - Past about half the time, it names what's left ("we have about 15 minutes; I'd like to
       hear about notifications and search").
     - "How am I doing?" could include that coverage view too.

## 4. Minor polish

- **A prompted change counted as a strength.** Moving watchers to Cassandra came after the
  interviewer pushed on it. The first evaluation still credited it, unflagged, as a scalability
  and trade-off strength (`27-eval-held-back.png`). The "after a prompt" rule is applied to key
  points but not to strengths. I raised it in the debrief, the interviewer conceded, and the
  re-evaluation dropped it (`28-debrief-reply.png`, `30-reeval-result.png`).
- **Three compute types look alike.** WebSocket Server, Notification Service and Scheduler are
  all the same light green, so only the badge tells them apart. "Live update gateway",
  "Notification Service" and "Auction Closer" look like triplets at 50 %. The Wide-column
  database ellipse also looks like the Primary DB apart from stroke weight (`06-placed-60.png`,
  `18-cassandra-added.png`).
- **Cramped notes at 1280×800.** With a split remembered from a larger window, the notes editor
  shrinks to about two lines (`17-1280x800-notes-shown.png`). The split could keep a minimum
  height for notes, or reset when the window is smaller.
- **Header overlaps scrolled text.** The "INTERVIEW" header overlaps the first message label as
  the thread scrolls under it (top of `36-edit-as-new.png`).
- **Loading skeletons.** The dashboard, the review page and the workspace after a reload
  sometimes sat on a loading skeleton for a few seconds (`34-dashboard-after.png` before it
  loaded). At other times the same pages loaded in under half a second.
- **Timer pause not kept on reload.** I paused at 19:34 and reloaded. The timer came back running
  with "Pause timer" showing. The paused time was not counted. This is unchanged from v1 and
  round 1.
- **"How am I doing?" misses what the grade punishes.** It said "you've been quick to concede
  holes and fix them" and pointed to the remaining "?" notes. It didn't hint that three key
  points needed a prompt, which is exactly what capped three dimensions later. A line like "try
  to raise failure modes before I ask" would match the grading.
- **One message didn't send (not reproduced).** My first message in attempt B left the box
  empty with no request sent and no error (`42-b-soft-close-reply.png`). Sending again worked,
  and the same input method worked every later time. This could be my automation, but it's
  worth a look: the composer restores text on a failed send, so an empty box with nothing sent
  shouldn't happen.

## 5. The six asks

1. **Ask the interviewer questions, without seeing Claude Code: delivered.**
   - Clarifying chips answer at once (`04-chips.png`). Free-form questions stream back in
     5–10 s in the interviewer's voice (`05-streaming.png`). It made scope calls as its own
     decisions: no edits after a bid, single currency, and a soft close capped at 24 hours.
   - A reload mid-reply lost nothing (`10-reload-mid-stream.png`).
   - No CLI, model or error text appeared anywhere in the workspace. The review card now says
     "Interviewer ready" (`24-review-top.png`).
2. **Recognisable components, plus a write primary: delivered.**
   - DNS, Load Balancer, API Gateway and CDN differ in tone, outline and corners. Databases are
     ellipses: Primary DB (Writes) bold, Read Replica dashed, Search Index dotted.
   - Cache is pink and External grey and dashed (`06-placed-60.png`, `33-components-page.png`).
   - Styles are consistent in the review and reference diagrams (`25-compare.png`,
     `32-reference-architecture.png`).
   - Same-colour compute types are a leftover (minor).
3. **The interviewer asks questions and gives advice before I finish: delivered.**
   - Every reply probed my actual design:
     - the end-time check outside the lock
     - retries without idempotency
     - heartbeat liveness on quiet auctions
     - duplicated `ends_at`
   - The check-in asked about the new fan-out work while a question was still pending
     (`12-checkin-new-work.png`).
   - "How am I doing?" gave an honest status and pointed to the open "?" notes.
   - Pacing is the open item (improvement 3).
4. **Challenge the interviewer with my own solution: delivered.**
   - I kept SSE and Redis pub/sub per listing instead of every gateway reading Kafka. It
     conceded ("You're right … I'd keep your design") and the evaluation listed both as valid
     alternatives.
   - In the debrief I disputed Scalability and a watchers inconsistency. It refused the
     counterfactual ("I'd have added coalescing a minute later"), conceded the inconsistency,
     and said ideas given only in the debrief don't count (`28-debrief-reply.png`).
5. **A canvas agent that tidies on demand and adds "?" where things are forgotten: delivered.**
   - Tidy up gives a clean left-to-right layout, and undo and redo work
     (`09-after-tidy-deselected.png`, `37-b-tidy.png`, `38-b-tidy-undo1.png`).
   - Find gaps found real omissions without giving answers:
     - A:
       - a new max below the leader's max
       - cache loss onto the bid shards
       - capacity and retiring ended auctions
       - bot floods
     - B:
       - proxy ties and reserve
       - event loss after commit
       - search cost per bid
       - reserve not met and a failing checkout
   - Whether the result is visible is the open item (improvements 1 and 2).
6. **A more interactive interview overall: delivered.**
   - Each part is two-way:
     - check-ins that react to new work
     - an interviewer that knows about the "?" notes
     - "How am I doing?"
     - follow-up questions graded individually (my answer to Q3 got 4/4 with specific
       feedback)
     - a debrief that can re-run the evaluation
   - Together they make the session two-way from the first question to the re-evaluation.

## 6. Round 1's five improvements

1. **A steered attempt got 100/100: fixed.**
   - I left three essentials for the interviewer to find:
     - the end-time check inside the lock
     - per-listing coalescing of live updates
     - idempotent retries
   - The result was 90, Hire, with "That rules out strong-hire" in the summary.
   - The dimension cards show "Held back by: … raised only after the interviewer pointed out…"
     at 3/4 (`26-eval-result.png`, `27-eval-held-back.png`).
   - Key points show "After a prompt" on exactly those three. Self-raised points are
     unlabelled. A generic "how would you grow this?" was correctly not counted as a prompt.
   - The re-evaluation was consistent at 90, Hire (`30-reeval-result.png`).
   - One prompted strength slipped through the first time (minor).
2. **Look-alike components, and Cache and External the same pink: fixed.**
   - Edge, compute, cache, databases, storage, messaging and external now differ in colour
     family, tone, outline and shape. External is grey and dashed, clearly unlike the pink
     Cache (`06-placed-60.png`, `33-components-page.png`).
   - Only a few same-family types still need the badge (minor).
3. **The chat area was too short: fixed.**
   - It is about 370 px by default, up from about 300 px. A draggable split goes to about
     510 px and collapsing notes gives about 580 px. Both are remembered across reloads
     (`13-split-dragged.png`, `14-notes-collapsed.png`, `15-after-reload-collapsed.png`).
   - At 1280×800 it works too (`16-1280x800-collapsed.png`), with the cramped-notes caveat.
4. **Check-ins almost never spoke: fixed.**
   - With an unanswered interviewer question pending, a check-in spoke about the work I had
     added since (`12-checkin-new-work.png`).
   - It stayed silent through 400 s of no change, which is the right restraint.
5. **Helper results at an unreadable zoom, and a cut-off "?" question: mostly fixed.**
   - Fixed:
     - Tidy now stops at 50 %, which is readable.
     - Find gaps jumps to the first note at 90 %.
     - All eight questions across both runs were whole sentences that wrapped into taller
       notes, none truncated (`20-find-gaps-first-note.png`, `41-b-gaps-note3.png`).
   - Not fixed:
     - The tidied drawing doesn't fit on screen (improvement 1).
     - Stepping to the other notes depends on a 15-second toast (improvement 2).

## 7. What I did not exercise

- Check-ins on Frequent, and check-in suppression while composing, paused or with the tab
  hidden. I only tested the "new work" and "no change" paths.
- The `sonnet` evaluator: both evaluations used `opus`. I also didn't test the dark theme or
  Turkish feedback.
- The timer reaching zero, and the two-tab conflict path.
- Retry after a CLI failure or timeout, and killing the server mid-reply. Round 1 covered the
  restart path.
- "Clear ? notes" and its undo in this round. In B, Find gaps replaced the four earlier notes
  with four new ones, as expected.
- Tidy up on drawings with more than 25 boxes or with frames.
- Finishing and evaluating attempt B. It stays in progress in the scratch data.
