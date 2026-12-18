# Acceptance gate, round 1

Evaluator: independent agent, 2026-12-18. Branch `build/app` at 264b37f, production build
(`npm run build`, then `next start -H 127.0.0.1 -p 3490`), scratch `DATA_DIR`, Chromium through
Playwright at 1440×900, 1280×800, 900×700 and 700×800, light and dark. Evaluator model `sonnet`.

What I did: a full 45-minute medium attempt on **Design a Chat System (WhatsApp)**. I revealed 2
clarifying questions, dragged 13 palette components, relabelled all of them, drew 14 bound arrows
(6 with labels) and one free-text note, and wrote notes in all 5 phases. I paused and resumed
the timer, reloaded mid-attempt (also straight after typing), and used Cmd+S, A, T, Cmd+D,
Cmd+Z, Shift+1 and ?. Then I finished, compared the designs, ticked key points, read the
reference (Capacity Estimation and Deep Dives closely), ran one evaluation (reloading while it
ran) and answered one follow-up. Edge cases: Edit as new attempt, deleting an attempt, opening
a deleted attempt's URL, an empty attempt finished at once (rate-limiter), timer toasts at 5:00
and 0:00 (url-shortener, with a fake clock), click-to-add, keyboard use of the palette, narrow
windows, console messages and outside network requests. Screenshots are in
`docs/acceptance/round-1/`.

## 1. Verdict

**GOOD**

This is a tool I would use every day to prepare for a staff-level interview, and I would
choose it over plain Excalidraw plus a book. Three things make the difference:

- **The reference solutions are better than most books.** I checked chat-system and
  rate-limiter line by line. The numbers are right: 20B/day ≈ 231K/s, 4.4 device deliveries per
  message, 200M connections over 1,000–1,500 gateways, 1.5 PB/yr raw and 4.4 PB/yr at RF 3,
  token-lease arithmetic. They also go to staff depth: fencing a GC-paused sequencer with Kafka
  transactions, receipts as monotonic cursors kept with Cassandra write timestamps,
  presence-storm math, and token leasing for hot keys.
- **The grader reads what you actually drew and wrote.** It named my "Per-conversation seq"
  box, my per-gateway Kafka topics and the arrow I did not draw from the chat service to the
  registry. It accepted two alternatives that differ from the reference as valid. It returned
  in 27 s, and the follow-up was graded in 11 s with feedback that tied my answer back to my
  original write path.
- **The practice loop is solid.** Palette drops land where you drop them, every arrow bound,
  Excalidraw's shortcuts and native feel are intact, and nothing was lost across reloads. I saw
  zero console errors or warnings and zero requests to outside hosts.

The weakest part is the side-by-side reference diagram for dense questions. I found no
blocker, no data loss, no broken flow, no wrong reference content and no misleading grade. What
remains is listed below; the first two items are worth doing next.

## 2. Blocking issues

None. The verdict is GOOD.

## 3. Important improvements

1. **For dense questions, the reference diagram can't be read whole next to your own design.**
   - Steps: on the chat-system review, open Compare.
   - What happens:
     - The default "Legible view" shows only the left third of each drawing, so even my own
       13-node design is cut off (`22-compare-section.png`).
     - "Fit whole drawing" makes the 22-node reference unreadable and uses only about half the
       pane width; it spans about 333 of 644 px (`22b-compare-fit-both.png`).
     - Clicking Focus keeps that tiny zoom until you press Fit again
       (`23a-reference-focus.png`, then `23b-reference-focus-fit.png`).
     - Full view and Stacked with Fit are still too small to read (`24a-full-view.png`,
       `41b-chat-stacked-fit-ref.png`).
     - At a readable zoom, long dagre edges run across the whole canvas, and labels such as
       "history pages" or "sessions, group receipt sets" sit far from both ends, so you have
       to pan to follow them (`24b-full-view-legible.png`, `24c-full-view-legible-panned.png`).
     - The rate limiter shows the same pattern: in Full view the reference shows 5 nodes and
       the rest is off-screen (`40b-ratelimiter-full-view.png`).
   - What should happen:
     - Default "Your design" to fit when it can be read at that zoom.
     - Make Fit fill the pane, and re-fit when switching to Focus or Full view.
     - For large graphs, consider a layout that keeps edges short (TB, or rank by flow
       stage), or highlight a node's neighbours on hover so edges can be traced without
       panning.
   - Why it matters: this is the "compare" moment of the loop. Today the written Architecture
     tab carries it, and the diagram mostly backs it up.
2. **The grader is tied closely to the reference and has small factual slips.** The grade was
   fair overall (52, "borderline, leaning no-hire"), but:
   - It says my API had "no sync token or fetch call", but my notes contain
     `GET /v1/conversations/{id}/messages?after_seq=N&limit=50 (sync after reconnect)`. Its own
     key-point verdict for offline-sync says "the client pulls by after_seq" (`28b-eval-result-full.png`).
   - It calls my cursor "a coarse (user, device) table", but I wrote
     `(user_id, device_id) -> last_delivered_seq per conv`.
   - It counts reference-specific details as gaps (`joined_seq`, partition bucketing, Redis
     shard sizing, deploy drains) that few candidates fit into 45 minutes.
   - It uses "only 5 minutes were used" as evidence in the summary.

   Suggestions:
   - Require the grader to quote the candidate's note or element before claiming something is
     absent.
   - Tell it that time used is context, not evidence.
   - Separate "expected at this level in 45 minutes" from "depth beyond the bar", so a solid
     answer isn't always graded down for missing reference extras.
3. **"Solved" counts any finished attempt with content, even a "No hire".** The dashboard,
   question list and question page show chat-system as Solved (green) with 52/100 No hire
   (`31-dashboard-after-eval.png`). For interview prep, progress should reflect
   quality. Options:
   - Show the best verdict in the status column.
   - Add a "passed" level (for example hire or better).
   - Add a "revisit" list of low-scoring questions.

   A small panel that averages the rubric dimensions across evaluations ("your weakest:
   trade-off reasoning") would make daily practice much more targeted.
4. **"Edit as new attempt" drops the revealed clarifying questions, but the grader counts them.**
   The copy keeps the drawing and notes, but shows "0 of 7 asked" (`32b-new-attempt-workspace.png`).
   The evaluator explicitly marked me down for "only 2 of 7 clarifying questions". An
   iterated attempt either loses credit or makes you click through the questions again. Carry
   the revealed questions over, as "Copy my version" already does, or tell the grader the
   attempt was copied.
5. **Key-point hints look only at component type, so they can point at the wrong thing.**
   - "Persistent connections with a way to locate each device" hints "Cache", which in my
     design is the *group-members* cache. My actual session registry, a Key-Value Store labelled
     "Session registry + presence (Redis)", is not recognised.
   - "Presence" also hints only Cache.

   Add `kv-store` to those signals (chat-system `persistent-connections` and `scoped-presence`)
   and audit other questions for the same Redis-as-cache-or-KV ambiguity
   (`25-keypoints-ticked.png`).

## 4. Minor polish

- **Click-to-add overlaps existing work.** It drops the shape at the viewport centre on top of
  existing elements; my Rate Limiter landed on the "register / lookup" arrow label
  (`33-click-to-add.png`). Look for free space nearby.
- **Drops near the left edge are moved.** A drop that falls where the style panel will open is
  pushed about 200 px right of the cursor (`09-first-drag.png`, where I dropped at x≈477 and it
  landed at x≈686). This is surprising on a drag, where the user chose the spot.
- **Label sizes don't match.** Component labels use font size S while arrow labels default
  larger, so at 60–70% zoom node names are the hardest text to read (`13b-arrow-labels.png`).
  Consider M for component labels.
- **The scene shifts when the notes panel toggles.** Showing the problem/notes panel again
  (Cmd+\) pushes the right part of the drawing under the palette (`14-notes-written.png`).
  Keep the scene's centre in place instead.
- **Notes tabs wrap.** At the default panel width "Deep dives" wraps onto its own line
  (`07-workspace-initial.png`). The panel can be resized (`43-left-panel-resized.png`), but a
  slightly wider default or tighter tabs would help.
- **Palette search is uneven.** "presence" finds only CDN (through "point of presence"), and
  "kafka" doesn't list Message Queue. Search uses aliases; add a few for common interview
  words.
- **A stray "x" in the key-points progress bar.** It renders an invisible 1 px `x` text node
  that shows up in `innerText` and may be read by screen readers.
- **The palette can't be hidden.** It always takes about 175 px. A toggle next to the
  notes-panel toggle would help on 1280-wide screens.
- **Questions are below the fold at 1280×800.** The dashboard's question list starts there
  (`04-dashboard-light-1280.png`); acceptable, since "Up next" carries the first visit.
- **Tags give hints away.** The question page shows tags such as `group-fan-out` and
  `wide-column` before you start (`06-question-overview.png`). Consider hiding them until the
  attempt is finished.

## 5. What works well

- **Data safety.** Reload mid-attempt, and reload straight after typing, kept the scene, notes,
  revealed questions, zoom and timer (`16-after-reload.png`). Cmd+S is caught and shows "Saved".
  Self-check ticks survive a reload. Delete asks first and removes the files, and a deleted
  attempt's URL shows a clear not-found page.
- **Canvas.**
  - Drag-and-drop lands exactly at the drop point, shapes are coloured by category, the
    component type survives relabelling and copy/paste, and all 14 arrows bound at both
    ends. Cmd+D and Cmd+Z work, but I didn't check the duplicate's saved type.
  - Excalidraw shortcuts and UI are untouched, and typing in the notes never triggers a canvas
    tool.
  - Palette hover cards link to the component library.
- **Timer.** Pause works, the 5-minute and time's-up toasts fire, and overrun keeps counting
  (`46a`, `46b`).
- **Content.** The reference is correct and deep, and it renders cleanly in tabs
  (`26b-reference-deepdives.png`). Clarifying-question answers give realistic numbers.
- **Evaluation UX.**
  - It survives a reload while running (`27b`).
  - It shows clear score, verdict, rubric, strengths, gaps by severity, valid alternatives and
    graded follow-ups with an ideal answer (`28b`, `30c`).
  - Key points show the AI verdict next to your own tick (`29b-keypoints-settled.png`).
- **Empty attempt.** It warns before finishing and has a sensible empty review.
- **Dashboard.** Stats, recent evaluations and per-category progress update correctly
  (`31`, `36c`).
- **Polish.** Light and dark modes are both calm and legible, there are zero console errors and
  zero external requests, and the app is fast.

**Verdict: GOOD** — report: `docs/acceptance/round-1.md`
