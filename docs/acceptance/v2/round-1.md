# Acceptance gate, v2 round 1

Evaluated 2026-12-20 on the v2 worktree (head `9bbca5d`), production build (`next start`), port
3150, scratch `DATA_DIR`, in an isolated Playwright tab at 1440×900, with the real `claude` CLI.
Screenshots are in `docs/acceptance/v2/round-1/`.

- **Attempt A**, Design a Hotel Reservation System (medium), used the defaults: interviewer
  `sonnet`, check-ins Occasional, evaluator `opus`. It was a full, realistic 23-minute attempt
  with about 22 messages to the interviewer, a messy drawing that I tidied, Find gaps, an `opus`
  evaluation, a debrief and one follow-up answer.
- **Attempt B**, Design a Proximity Service (medium), used check-ins Frequent. I worked mostly
  silently and chose the valid PostGIS-on-replicas alternative. I killed the server while a reply
  was streaming, ran Find gaps, ran an `opus` evaluation, disputed it in the debrief and ran
  "Re-evaluate with this discussion" (`opus`).
- **Spend:** about 40 interviewer, check-in and gaps turns, and 3 evaluations, all on `opus`.
- **Environment note:** to build in this worktree I set `turbopack.root: "/"` in `next.config.ts`,
  because `node_modules` is a symlink. That is a local workaround, not an app issue, and I
  reverted it afterwards.

## 1. Verdict

**GOOD**

v2 does what the owner asked, and the interview now feels like an interview.

**The interviewer**
- It reads the notes and the diagram closely and quotes them back:
  - "in your diagram only the Reservation Service publishes to Kafka"
  - "Your POST /reservations takes no price…"
- It caught the dual write I planted.
- When I defended `FOR UPDATE` it conceded on the merits ("No correctness problem, it's a sound
  choice…") and still added a useful check.
- It never leaked the reference solution, and no CLI or model text appeared in the chat.

**Streaming and resilience**
- Replies stream word by word in 5–12 s.
- A reload three seconds into a reply lost nothing.
- Killing the server mid-reply produced a plain "The interviewer's reply was interrupted. Retry
  to get an answer." Retry then worked.

**Canvas helpers**
- Tidy up turned two messy drawings into clean left-to-right layouts and kept all 16 arrow
  bindings, the frame and its members.
- Find gaps produced well-aimed "?" questions that never gave the answer away.
- Both helpers undo cleanly.

**Components**
- Primary (bold), read replica (dashed) and other databases are now told apart at a glance.
- Every component carries a category badge, in the editor, the review panes and the reference.

**Grading**
- It credits spoken answers ("You said: …") and lists my alternatives as valid instead of
  punishing them.
- In the debrief it conceded exactly the part of my dispute that was right and refused to count
  ideas raised only in the debrief.
- The re-evaluation was consistent: 77 both times.

**Regressions**
- The v1 loop (dashboard, timer, notes, compare, follow-ups, evaluations list) still works.
- The console logged no errors and no request failed, other than the ones I caused on purpose
  (one reload abort and connection refusals while the server was down).

**What holds it back** is polish and calibration rather than anything broken:
- A full 100/100 for an attempt the interviewer had to steer.
- Components in the same category are still identical apart from a small icon.
- A conversation panel that is too short for the length of the replies.
- Check-ins that almost never speak.
- Canvas-helper results that land at an unreadable zoom.

## 2. Blocking issues

None.

## 3. Important improvements

In priority order.

1. **A prompted fix scores the same as an unprompted one, so a steered attempt gets 100/100.**
   - **Steps:** in attempt A, I left out three things until the interviewer asked:
     - the payment hold window
     - replacing a dual write with an outbox
     - the price quote and its snapshot

     I fixed each one immediately when asked. Then I finished and evaluated with `opus`.
   - **What happened:** 100/100, Strong hire, every dimension 4/4.
     - The evaluation's own summary says: "Several pieces arrived only when the interviewer
       prompted: the payment hold window, replacing a dual write with the outbox, and the quote
       with its price snapshot."
     - The interviewer's closing message before I finished said "the one thing to do
       earlier is raise failure modes and pricing yourself instead of waiting for a prompt"
       (`32-interview-panel-wide.png`).
     - The score and the feedback contradict each other.
     - This is the written rule in `src/lib/evaluation/prompt.ts:96`: "Something the candidate
       addressed only after the interviewer pointed it out still counts, and the reason says
       so."
     - It is applied unevenly. In attempt B the same evaluator held "the blended default order
       came from the interviewer" against Requirements (2/4). See `37-eval-result.png` and the
       B evaluation in `64-b-eval-result.png`.
   - **What should happen:** a point covered only after a prompt should cost something visible,
     for example a cap of 3/4 on that dimension or a fixed deduction, labelled "after a prompt".
     Then a perfect score means the candidate drove the design. Now that the interviewer probes
     constantly, this matters more than in v1: a candidate who is led through every deep dive
     still sees "Strong hire".

2. **Components in the same category still look identical apart from a small icon, and Cache and
   External are the same pink.**
   - **Steps:** place Client, DNS, Load Balancer and API Gateway, then Cache and an External
     Service such as a payment provider or geocoding API.
   - **What happened:**
     - The owner's named case is fixed. DNS, database, read replica and the new Primary DB
       (Writes) are distinguishable. Primary is a bold ellipse, the replica is dashed, other
       databases are solid ellipses, and DNS is a blue rectangle (`13-db-shapes-zoom.png`).
     - All four edge components are identical blue rounded rectangles, told apart only by an
       18–20 px badge icon. At the 47–71 % zoom a real drawing ends up at, that icon is about
       10 px (`12-components-placed.png`, `44-b-tidied.png`).
     - The same applies to all green compute boxes and all yellow database ellipses.
     - Cache (`#ffc9c9`) and External (`#fcc2d7`) are practically the same colour. "Redis
       (offers cache)" and "Payment Provider" look like twins (`28-gap-notes-zoom.png`). So do
       "Redis business cache" and the reference's "Geocoding API" (`58-b-compare.png`).
   - **What should happen:**
     - The owner called this "important", and a glance should tell edge, compute, cache and
       third-party apart.
     - Give External a clearly different treatment, such as grey with an outline, or a
       distinct hue.
     - Make the badge larger, or add a second cue for the most common confusable types, such
       as a category label strip or a distinct outline.

3. **The conversation area is too short for the interviewer's replies.**
   - **Steps:** run an interview at 1440×900 with the default left panel.
   - **What happened:**
     - The interview thread gets roughly 300 px of height above the chips, composer and notes.
     - A typical reply is 80–150 words, so a single reply fills the area and I scrolled for
       almost every turn (`45-b-checkin-1.png`, `46-b-server-down.png`).
     - Expanding "All" clarifying questions shrinks it further.
     - Widening the panel to 540 px adds width, not height. Excalidraw then switches to its
       compact toolbar and the drawing slides under the panel (`32-interview-panel-wide.png`).
   - **What should happen:** the interview is now the centre of the workspace, so it should get
     the height. Options include a resizable split between chat and notes, collapsing notes
     while chatting, or a chat-focused layout.

4. **Unprompted check-ins almost never speak.**
   - **Steps:**
     - Attempt A: check-ins Occasional, talking normally.
     - Attempt B: check-ins Frequent. After the first check-in, work silently for about 9
       minutes. Write estimates, an API and a data model whose query orders purely by distance
       (`ORDER BY location <-> :point`), although the default ranking blends distance and
       quality.
   - **What happened:**
     - Five check-ins ran across both attempts (`POST …/conversation`, 202) and only one spoke.
     - That one was good. Two minutes into B it said "could you write down the functional and
       non-functional requirements … and your rough traffic and storage estimates? I'd like to
       see how they lead to your choice of PostGIS replicas" (`45-b-checkin-1.png`).
     - The two Frequent check-ins during my silent work stayed quiet, apparently because the
       interviewer's last message was an unanswered question.
     - The interviewer raised the distance-only ranking problem only after I next spoke.
     - In A, both Occasional check-ins were also silent for the same reason. The interviewer
       ends every reply with a question, so for a candidate who talks, a check-in almost never
       has room to speak.
   - **What should happen:** when the candidate keeps working instead of answering, a check-in
     should be allowed to comment on the new work. That is exactly the owner's "why didn't you
     write Y". A pending question should not silence it on its own.

5. **Canvas-helper results land at an unreadable zoom, and one gap question was cut off.**
   - **Steps:** run Tidy up, then Find gaps, on a drawing of 12–20 boxes.
   - **What happened:**
     - Tidy fitted the drawing at 47 % in A (`21-after-tidy.png`) and 71 % in B.
     - Find gaps then zoomed B out to 48 % to include its notes (`48-b-find-gaps.png`). The "?"
       note text is about 6 px on screen and cannot be read without zooming in.
     - In A one question was truncated mid-sentence: "You resolve to the nearest region, but
       there's one primary. Where do far-away guests…" (`28-gap-notes-zoom.png`). This comes
       from the 90-character cap.
   - **What should happen:**
     - Keep the result readable, for example with a minimum fit zoom of about 70 % that pans
       to the first note, or larger note text.
     - Never truncate a question. Ask the model for shorter ones, or wrap the text into a
       taller note.

## 4. Minor polish

- **Unsent figures.** The interviewer referred to "the figures I gave (250M businesses, 60M
  DAU)" before giving them, because I had not opened that clarifying question. When I asked
  where, it apologised and stated them (`47-b-after-restart.png`, B transcript).
- **Claude Code text on the review page.** The evaluation card shows "Claude Code 2.1.347 is
  ready" (`34-review-top.png`). The owner asked not to see that it is Claude Code. Settings
  also says "passed to claude --model" and "run the Claude Code CLI on this machine"
  (`61-settings.png`). That is defensible on a settings page, but the review card could say
  "Interviewer ready".
- **Ambiguous evaluate button.** The button that starts the evaluation is labelled "Ask the
  interviewer", next to the debrief's "Discuss with the interviewer". It reads like it opens a
  chat. "Evaluate my attempt" would be clearer.
- **Undo after Tidy up.** The toast says "Ctrl/⌘ Z to undo", but if you click the canvas after
  tidying, the first Ctrl/⌘Z only undoes that selection change and a second press restores the
  layout (`23-tidy-undone.png`, `24-tidy-undone-2.png`). Redo works.
- **Looping arrows.** Tidy up leaves a few long curved arrows that loop around and still cross,
  for example Hotel & Rate Service → Postgres primary (`22-after-tidy-deselected.png`).
- **Mid-word label wraps.** Long labels still wrap mid-word inside ellipses: "Elasticsear / ch"
  (`28-gap-notes-zoom.png`).
- **Timer pause not kept on reload.** I paused at 34:52 and reloaded; the timer came back
  running (`62-timer-paused.png`, `63-timer-after-reload.png`). The paused time was not
  counted. This looks unchanged from v1.
- **Repeated question.** The interviewer's next question after Find gaps in A repeated one of
  the "?" notes (the cancel race). It is harmless, but the two could share context.

## 5. The six asks

1. **Ask the interviewer questions, without seeing Claude Code: delivered.**
   - Clarifying chips answer instantly. Free-form questions stream back in the interviewer's
     voice and it makes scope calls as its own decisions (currency, map-area search)
     (`06-chip-answer.png`, `08-streaming-reply.png`).
   - Reload mid-stream (`09-reload-mid-stream.png`) and server restart plus Retry
     (`46-b-server-down.png`, `47-b-after-restart.png`) lost nothing. No CLI, model or error
     text appeared in the conversation.
   - Only the review card's "Claude Code … is ready" line and Settings mention it (minor).
2. **Recognisable components, plus a write primary: partly.**
   - The named confusion is solved. Primary DB (Writes) exists and is bold, Read Replica is
     dashed, and DNS is distinct from databases (`13-db-shapes-zoom.png`). Badges appear in the
     editor, the review panes and the reference (`36-compare.png`, `58-b-compare.png`).
   - Within a category everything is still one shape and colour apart from a small icon, and
     Cache and External share a pink (improvement 2).
3. **Interviewer asks questions before I finish: delivered, with a caveat.**
   - Every reply probes, and it asks the "why didn't you write Y" questions from my own notes
     and diagram: no price in the POST, the dual write to Kafka, and later the distance-only
     ranking.
   - The Frequent check-in asked for requirements and estimates at two minutes.
   - Silent check-ins rarely speak (improvement 4).
4. **Challenge the interviewer with my own solution: delivered.**
   - I defended `FOR UPDATE` over a conditional UPDATE, and quorum commit over an async
     fallback. In both cases it engaged on the merits and conceded where I was right.
   - In B it accepted PostGIS on replicas as "a reasonable starting point" and then tested its
     cost, without pushing the reference's in-memory index.
   - In the debrief it conceded half of my dispute and held firm on the rest
     (`39-debrief-reply.png`, `54-b-debrief-reply.png`).
5. **Canvas agent that tidies on demand and adds "?" where I forgot things: delivered.**
   - Tidy produced clean layouts with bindings, the frame and nearby labels preserved, and
     undo and redo worked (`20-messy-before-tidy.png` → `21-after-tidy.png`, `43-b-drawn.png` →
     `44-b-tidied.png`).
   - Find gaps found real omissions without answers:
     - A: the cancel race, the single primary versus regions, duplicate confirmations from
       Kafka, and bots holding inventory.
     - B: index freshness and replica lag, dense-city cost and sparse results, ranking and
       pagination, and multi-region.
   - The notes are dashed amber with arrows to their anchors, "Clear ? notes" removes them and
     is undoable, and they show in the review's "Your design" (`27-find-gaps-result.png`,
     `48-b-find-gaps.png`, `50-b-clear-undone.png`).
   - Readability of the result is the open item (improvement 5).
6. **A more interactive interview overall: delivered.**
   - Conversation, check-ins, "How am I doing?", canvas helpers, the full transcript on the
     review page and a debrief that can re-run the evaluation together make the session
     two-way from start to debrief.
   - The re-evaluation correctly credited the freshness line it had misread and did not count
     debrief-only ideas.

## 6. What I did not exercise

- The timer reaching zero, and the two-tab conflict path.
- The `sonnet` evaluator: all three evaluations used `opus`. Also Turkish feedback and the dark
  theme.
- Check-in suppression while composing, paused or with the tab hidden. I only saw the
  "unanswered question" silence.
- Retry after a CLI failure or timeout, as opposed to a server restart.
- Reloading while a follow-up answer was grading (round 2's item), and "Edit as new attempt".
- Tidy up on very large drawings (more than 25 boxes) or with several frames.
