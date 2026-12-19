# Rulings made during the build

Every decision taken on the owner's behalf while building System Design Lab, in the order it was made
(copied verbatim from the build ledger before it was deleted). Each line says what was decided, why,
and what it costs if wrong. Rework any you disagree with.

- Ruling 1: T1 also creates vitest.config.ts and src/test/empty.ts — the alias needs them — costs nothing if wrong.
- Ruling 2: component names are fixed by content/README.md, so add COMPONENT_NAME_BY_ID constant (T1, enforced by parseComponent) and drop componentNames params from referenceSkeletons/extractGraph/GraphDiagram; plan text edited — if wrong, names would need threading later (small).
- Ruling 3: work on branch build/app in the main tree (not a separate worktree) because content agents write into this tree and UI checks need that content — owner asked for end-to-end autonomous build; merge to main at the end.
- Task 2: Ruling: minor "shape check in listAttempts" elevated to the loop — it is Review Focus #2 (a `{}` attempt.json must not break the dashboard) — cost if wrong: a few lines
- Task 3: Ruling: minors "arrow direction ignored" and "duplicate labels ambiguous" elevated into the loop — the evaluator's view of the diagram is the core of grading (spec anti-goal: misjudging a design) — cost if wrong: ~30 lines
- Task 3: Ruling: extend (1) — an unlabelled shape containing a free text element (centre inside bounds) takes that text as its label and becomes a node; common way people label boxes — cost if wrong: small
- Ruling: review base for Task 5 is b9e3f99 (not c15b503) — content commit b9e3f99 landed between dispatch and the Task 5 commit and is unrelated — cost if wrong: none, Task 5 is a single commit
- Ruling: elevate T5 M1 (inline HLD diagrams render at 0.23–0.5 scale → 4–8px labels, unreadable) into a fix round — spec goal: the reference solution must be studied comfortably; a diagram only legible in a dialog fails the human-usability gate the owner set — cost if wrong: one extra fix round
- Ruling: elevate T5 M2 (gray-matter + js-yaml3 in client bundle via parse.ts), M3 (dagre non-multigraph collapses duplicate edges; schema allows them), M6 (markdown overrides drop remark-gfm className), M8 (role=alert on static error box) — all cheap, same files — cost if wrong: minutes
- Ruling: elevate T6 M2 (over-limit check differs between views), M3 (404 on delete leaves stale row), M5 (full notes shipped to client in AttemptsTable), M6 (attempt files read twice per request) into fix round 1 — cheap, same files, usability/efficiency — cost if wrong: minutes
- Ruling: run T9 and T11 in parallel with T7, each in its own git worktree (Agent isolation: worktree), merge into build/app after each passes review — owner asked to go multi-agent with checks; T9/T11 touch no T7 files — cost if wrong: merge conflicts in package.json/ui components, resolved at merge time
- Ruling: T8 waits for T7 (reuses the Excalidraw wrapper and offline font setup); T10 waits for T9
- Ruling: elevate T11 M1 (malformed #hash → URIError crashes page), M2 (extract + unit-test search filter), M3 (dedupe pascal in check-content.ts), M4 (import formatting) — cheap, same files — cost if wrong: minutes
- Ruling: elevate T7 minors into fix round 1 — reload ordering (flush in beforeunload), permanent 4xx retried forever (+ notes maxLength 20000, show server error), two tabs overwrite notes (send only changed fields), Excalidraw library still reachable (sidebar tab / Add to library), 409 path untested, click-to-add overlap — all data-safety or daily-usability in the core screen — cost if wrong: a longer fix round
- Ruling: elevate T9 minors M1 (timeout settles only on close → stuck "running"), M2 (unbounded stdout/stderr), M3 (stderr hides CLI result text), M4 (key point ids free strings silently dropped → build per-question enum), M5 (followups.json not tied to sessionId), M6 (re-eval during follow-up grading), M7 ("drew nothing" wrong for image/freehand canvases), M9 (evaluation/followups not validated on read → 500), M10 (evaluatorModel charset), M11 test gaps, plus the reviewer's ⚠️: store.ts withAttemptLock map is module-level — make it process-global via globalThis like the run registry (route bundles may not share module instances) — cost if wrong: a longer fix round
- Ruling: T8 I1 — open each pane legible: load-time fit floored at INLINE_MIN_SCALE (labels ≥ 11 px), pannable, Fit button still gives the overview; initial layout chosen from drawing sizes + width and remembered; taller panes. Departs from the brief's literal "scroll-to-fit on load" — spec goal (comparison must be readable) wins — cost if wrong: owner clicks Fit once
- Ruling: elevate T8 M1 (send only tab sections to client), M2 (reuse Size from fit.ts / colocate helpers), M3 (real hysteresis or fix comment), M4 (note at Excalidraw version pin), M5 (Full view modal: inert background / focus containment), M6 (vi.waitFor in self-check test), plus ⚠️ check of the 2× scale glitch under next build && next start
- Ruling: run T7 fix round 2 for the draft-path minors that can revert newer content or close an attempt with an unsaved change (draft not cleared when save confirms after hide/unmount; failed draft write leaves old draft; no server-newer-than-draft guard; flush() resolves on permanent rejection so Finish closes unsaved; rejection toast re-fires on reveal; lost beacon never resent) — data integrity in the core screen — cost if wrong: one more short round
- Ruling: T8 fix round 2 — N1 + concern (2) open the design at min(own start zoom, reference zoom) so the two panes compare at the same scale — comparing like with like is the screen's purpose — cost if wrong: one more short round
- Ruling: merged Task 8 at e9447f2 (round 1) into build/app before its round 2 is reviewed, so Task 10 can start in parallel in a worktree on top — round 2 touches only diagram-compare/compare-view/fit, which Task 10 doesn't — cost if wrong: a second small merge conflict
- Ruling: default comparison layout = side by side whenever the side-by-side reference opens at ≥ 11 px with an entry in view (all 40 today at both sizes), stacked otherwise; remembered toggle still wins — matches the brief ("side by side … toggle to stack") and keeps both drawings on screen together, which is the point of comparing; legibility is equal — cost if wrong: owner toggles once (remembered)
- Ruling: T8 fix round 3 (small) — that layout rule + Minor 1 (view-reset key on direction string, not callback identity; Task 10 will likely router.refresh()) + Minor 2 (entries = sources in the first rank, per doc) + Minor 3 (unit case where side by side wins; sweep test shouldn't re-implement the formula) — cost if wrong: one short round
- Ruling: elevate T10 minors M1 (status check failure spins forever), M2 (login/API-key errors get the fix line), M3 (de-duplicate unavailable copy), M4 (split EvaluationReport/ScoreRing), M5 (pure poll-completion decision + tests), M6 (stale-run helpers in evaluation/stale.ts), M7 (short server-side cache for claude --version), M8 (duration copy), M9 (FollowUps adopt refreshed props) — cheap, and they're exactly the failure modes the owner will meet — cost if wrong: a longer fix round
- Ruling: Task 10 worktree first merges build/app (T8 rounds 2–3 make the comparison panes ignore router.refresh(); README) before adding RefreshOnReturn to the review page — cost if wrong: none (dry-run merge clean)
- Ruling: split the whole-branch review into 3 area reviewers because the code diff is ~750 KB (too large for one careful pass); each cross-checks contracts with the others — cost if wrong: a cross-area issue slips to the acceptance gate
- Ruling: fix wave as 2 parallel fixers instead of the skill's single fixer — the findings span ~60 files in two independent areas and the user asked for parallel agents; ownership split by file to avoid conflicts; one scoped re-review per fixer — cost if wrong: a merge conflict in shared types (attempts/types.ts) resolved by controller
- Ruling: stale-tab drawing overwrite — scene saves carry baseSceneSavedAt; server rejects older bases with 409; client stops saving that scene, keeps it in the draft, shows "changed in another tab — reload"; plus a check on becoming visible — cost if wrong: an extra reload prompt in a two-tab edge case
- Ruling: bind dev/start to 127.0.0.1 and reject cross-site / non-localhost-Host mutating requests — README promises local-only; LAN exposure lets anyone on the Wi-Fi read notes and spend the owner's Claude subscription — cost if wrong: owner must pass -H to reach it from another device
- Ruling: "Solved" = at least one finished attempt that isn't empty (something drawn or a note written); empty finished attempts count as attempted only; Finish and "Ask the interviewer" warn on an empty attempt; score/verdict stay separate (evaluation is optional per spec) — cost if wrong: owner may want solved tied to a hire verdict (one-line change in progress.ts)
- Ruling: a failed or in-flight re-run keeps the last successful score/verdict visible (summary.last) on dashboard, progress, /evaluations, header — cost if wrong: none
- Ruling: an evaluation summary "running" with no in-process job is dead immediately (not after 10 min) — next dev restarts its own server — cost if wrong: none (the run registry is process-global and authoritative)
- Ruling: comparison (T12 M1) — review page uses the sidebar rail to widen; per-pane "Focus" (one pane takes the full section width, the other collapses) and Full view shows the focused diagram over the whole viewport; panes keep the reference's authored direction unless the other is far better (TB re-layout made crossing edges); design pane fits whole down to the 11 px floor (equal-scale cap dropped when it crops the user's own design) — supersedes the round-3 "same scale" cap — cost if wrong: drawings open at different scales (labels both ≥ 11 px)
- Ruling: Excalidraw style panel covering shapes (T12 M2) + mobile UI at 1280 — narrower side panel/palette defaults so the editor is ≥ 730 px at 1280; initial view offset so content starts right of the properties panel; side-panel collapsed state persisted — cost if wrong: less room for notes by default (resizable)
- Ruling: deferred minors marked "fix now" by reviewers (CSRF/Origin, stuck-running after restart) go into the fix wave; all other deferred minors stay (reviewers' triage)
- Ruling: one short follow-up round for Fixer B on those minors (+ cheap B7 levers: "Legible view" reset next to Fit whole, Full view without the strip/padding; show last.verdict muted on /evaluations; hasDrawing ignore deleted elements; UNAVAILABLE_TTL 2 s) — they hit the AI feedback text and the evaluation panel the owner reads daily — cost if wrong: ~30 min of agent time; the skill's "no second fix wave" is overridden by the user's acceptance rule (keep improving until good)
- Ruling: one short follow-up round for Fixer A on minors 1–5, 7 and the duplicate panel ids, and re-run the B1 two-tab check and the 1280/1440 measurements on HEAD — same reason as Fixer B's follow-up — cost if wrong: ~30 min agent time; minor 6 (clock stepped back) stays
- Ruling: one last short round for Fixer A on all of those except the tab-id timeout (documented trade-off) — the hidden-conflict path breaks the "never drop silently" rule and the rest are one-liners — cost if wrong: ~20 min agent time
- Ruling: act on gate round 1's important improvements now (3 parallel implementers, disjoint files: G grader+clarifications+signals, D progress quality, R compare readability); hold the workspace minor-polish wave until the owner answers whether a live AI interviewer goes into the workspace (it would touch the same files) — gate passed, but the owner wants a genuinely useful tool and said time doesn't matter — cost if wrong: agent time on improvements the owner may re-prioritise
- Ruling (gate item 3): keep "Solved" = finished non-empty attempt (consistent everywhere), and add quality on top: best verdict shown with the status, a "Revisit" list (best verdict below Hire or best score < 60), and a weakest-dimensions panel averaged over the latest evaluation per question — additive, no semantic break — cost if wrong: one dashboard panel to adjust
- Ruling: one more fix round (round 2) with a structural constraint instead of more prose rules — every shortcoming in dimension justifications/key point reasons must be backed by a gap or a key point (ids), code-validated; one scoped re-review then covers rounds 1+2 (c138ff5..HEAD) — the gate's original complaint (#2) is still reproducible, and grading fairness is an anti-goal in design.md — cost if wrong: one more agent round + two CLI runs
- Ruling: keep the direction switch (rate-limiter 4/12 → 11/12 side by side) but reopen at the pinned shape / shape nearest the old view centre on a direction change, with hysteresis — fix round 1 sent with all items
- Ruling: raise the CLI timeout default to 10 min (app default model is opus; structured output now takes ~4–5 min) and record "score < 4 with no backed shortcoming" in the debug data — small round 3, then one scoped re-review over c138ff5..HEAD
- Ruling: "Taking longer than usual" threshold becomes model-aware — opus (and unknown/other) 6 min, sonnet 3 min — so ordinary opus runs don't show the amber "try sonnet" note — cost if wrong: a slower nudge on a genuinely stuck opus run (the 10-min timeout still ends it)
- Ruling: run the held polish wave now instead of waiting on the owner's live-interviewer answer — the gate-1 minor items (click-to-add, drops, label sizes, scene shift, tabs, palette aliases/toggle, stray x, tags) are independent of a future interviewer panel; a panel would be added on top — cost if wrong: small rework in workspace layout if the owner wants the panel docked where the palette toggle sits
- Ruling (gate-1 minor "drops near the left edge are moved"): keep the user's drop spot exactly; if the properties panel would cover it, move the camera (not the shape) just enough — supersedes the A4 "clamp right of the panel" for drops only; click-to-add keeps the panel-aware free-spot placement
- Ruling: fold minors 2 (tab name), 3 (focus), 4 (ranking), 5 (click-to-add off-canvas → reveal with camera, as W2), 7 (card label) into fix round 1 alongside the Important — they are the exact usability items this polish wave exists for and each is small; minor 6 stays (it is the owner-facing W2 ruling) — cost if wrong: one larger fix round and re-review
- Ruling: run acceptance gate round 2 now on a throwaway integration worktree (.claude/worktrees/gate2, branch gate2-integration = 70c390d + W@7d4d010 at 511bc7d, temp turbopack.root, node_modules symlink) instead of waiting for W's fix round — the round-1 fixes are narrow and listed to the evaluator as known — cost if wrong: the gate misses a regression introduced by W's fix round (its scoped re-review still covers that)
- Ruling: no separate fix wave for the post-gate final review (nothing Critical/Important); its three one-line minors ride along with the gate-2 wave if one runs, otherwise go to the backlog in docs/PROGRESS.md — cost if wrong: three small wording/edge nits stay until the owner asks
- Ruling: reverse the W2 drop ruling — a palette drop lands exactly at the pointer and the camera never moves (plain Excalidraw behaviour: the style panel may overlap the just-dropped shape); click-to-add keeps its reveal pan — evidence: W reviewer design note + gate 2 important #1 (drawing slides under the palette) — cost if wrong: a shape dropped at the far left sits under the style panel until deselected
- Ruling (final bounded wave, per owner's wind-down): fix gate-2 important 1–4 + final-review minors 1 (attribute "Not found"), 2 (soften "not counted against your score"), 3 (ignore stored design Focus on an empty attempt) + notes spellcheck off; gate-2 important 5 (flow view) and 6 (grading-text slips), gate-2 minor polish and remaining final-review minors go to the docs/PROGRESS.md backlog — cost if wrong: those stay until the owner asks

## v2 — interactive interview

Copied verbatim from the v2 build ledger, in the order made. Same terms as above: rework any you disagree with.

Ruling: run T1 (isolated git worktree, node_modules symlinked) in parallel with T2 (main tree, branch v2); then T3 ∥ T5 after both merge; T4 after T3; T6 last — owner asked for agents and to keep going until it works; file overlap is small — cost if wrong: a merge conflict resolved by the controller.

Ruling: implementers on opus (multi-file judgment work), task reviewers on sonnet, final whole-branch review on opus — cost if wrong: a weaker review on big diffs (final opus review is the net).

Ruling: ports — T1 3100, T2 3110, T3 3120, T5 3130, T4 3140, T6 3101; 3000 is the owner's Docker container, never touched.

- Ruling: stateless conversation turns (stream replies, check-ins, later gaps) pass `--no-session-persistence` — they are never resumed, and each turn otherwise leaves a CLI session file; evaluation keeps sessions (follow-ups resume them) — goes into T2's first fix round — cost if wrong: none

- Ruling (T2 concern): debrief open when a stored evaluation result exists and no run is in progress (a failed re-run keeps the earlier result) — matches "once an evaluation is done" in spirit — cost if wrong: none

- Ruling (T2 concern): raw CLI error text stays in `error`; Task 3 maps it to interviewer-facing copy (no CLI words in the conversation UI) and puts the raw reason behind a details toggle / Settings hint — carried into T3 dispatch

- Ruling: start Task 3 now in the main tree while Task 1 still runs in its worktree — T3 depends only on T2; T1 files (canvas, review canvases, content) are disjoint from T3's (workspace layout, interview components, settings form) — cost if wrong: a small merge conflict

- Ruling (T2 concern → T3): the conversation UI never shows the raw CLI error; it maps it to interviewer-facing copy (couldn't answer / took too long / unavailable — check Settings) with Retry; the Settings page's existing status line carries the technical reason

- Ruling: merged v2 (c39b04e) into the T1 worktree branch (cbd53fa) so Task 5 can build on T1+T2 there while T3 still works in the main tree — cost if wrong: none (clean merge)

- Ruling: elevate T1 minor 1 (primary-db card accuracy: MongoDB/Aurora examples, semi-sync tip, 10k tx/s threshold) and minor 2 (overlay ignores shape opacity) into follow-up round 1 — content accuracy is an anti-goal in v1's design; both cheap — cost if wrong: one short round

- Ruling: elevate T3 minors 1+2+5 (extract interview wiring into hooks with tests for hidden/finished/conflicted gating and check-in memory), 3 (stale "problem and notes" copy), 4 (raw error in non-409 toast) into follow-up round 1 — smaller workspace.tsx cuts the coming T5 merge; the rest are user-visible or the never-raw rule — cost if wrong: one short round

- Ruling: Task 4 starts after T3's follow-up commits (same tree; avoid two agents committing in one working copy)

- Ruling: Task 4 runs in its own isolated worktree (from v2 b10d00d) instead of the main tree, so a possible T3 fix round can't collide with it — cost if wrong: one more merge

- Ruling: fix round 1 for T5 with controller visual findings 1–6 (toolbar overflow, fit to graph not leftovers, attached-text and edge-label layout room, note legibility, frame title room) + review minors 1 (copy leak), 3 (DRY geometry), 4 (elbow split arrows), 5 (fixture coverage) — the owner asked explicitly for a tidy that makes drawings neat; overlaps after tidy fail that intent — cost if wrong: one longer round

- Ruling: elevate T4 minor 4 (spoken components/flows must count for architecture; drawing-omission never a gap unless misleading) — the owner's core v1 complaint — plus minor 2 ("You said:" label), minor 1 (visible note when conversation unreadable), controller line-length cap, into fix round 1 — cost if wrong: one round + 1 CLI check

- Ruling: fix round 2 for T5 — arrow-bound non-node shapes laid out with the graph (layout-only) so their arrows don't cross the diagram — the owner's "derli toplu" intent; re-reviewer called it by-design Minor, controller elevates — cost if wrong: one short round

- Ruling: T4 fix round 2 — root cause is the `general` gap definition + architecture bar framed on the drawing; redefine both when a conversation exists, simplify overlapping check steps; ≤2 real calls (one on opus = app default evaluatorModel, one sonnet) — G4 is the owner's core complaint — cost if wrong: one more round

- Ruling: run acceptance gate round 1 in parallel with the final review (detached worktree /private/tmp/claude-501/s/448824180895/scratchpad/gate-v2-r1 @ 9bbca5d, port 3150, scratch data, opus evaluator agent a403d602bafc5a134) so its findings and the final review's go into one fix wave — cost if wrong: a second gate round after the fix wave (needed anyway if NOT GOOD)

- Ruling: an attempt with ≥1 typed candidate interview message is not empty (evaluable, no empty warning on Finish, counts as a non-empty finish) — G4: spoken content is content — cost if wrong: talk-only attempts count as solved on the dashboard; one-line revert

- Ruling: start the final-review fix wave now in the main tree (base 9bbca5d) while gate round 1 still runs on its detached worktree; gate findings become a separate post-gate improvement round — saves wall-clock — cost if wrong: gate round 2 re-verifies anyway

- Ruling: do a post-gate improvement round (as in v1) on improvements 1–5 + selected minors, in 3 parallel worktrees (A grading calibration + copy, B interview experience, C canvas visuals), brief post-gate-r1-brief.md; then review, merge, final review of post-gate work, gate round 2 — owner's asks 2 and 3 are only "partly"/"with a caveat" — cost if wrong: extra rounds

- Ruling: prompted point = interviewer named the specific missing thing; generic probes are not prompting; interviewer-given scope never held against; prompted points count toward key points but block a 4 on their dimension and rule out strong-hire when several — G4 fairness without rewarding being steered — cost if wrong: scores shift by a few points; prompt-only revert

- Ruling: BADGE_SIZE 28 may grow; gap question 90-char cap becomes a prompt target with 160-char display cap (no mid-sentence cuts) — readability asks from gate — cost if wrong: visual tweak

- Ruling: "several prompted points" = two or more (rules out strong-hire) — matches "a strong-hire candidate drives the design" — cost if wrong: one wording change in prompted.ts

- Post-gate A: follow-up aeea497 (copy + README); Ruling: its scoped re-review is folded into the final review of the post-gate work (copy/README only, 2 files + 1 test) — cost if wrong: a copy slip caught one step later

- Ruling: default interview share 68% (from 60%) — gate's height complaint recurs at 60% because chips+composer sit inside the share — cost if wrong: notes editor smaller by default; one constant

- Post-gate B: fix round 1 (7c31653): docs, Edit-as-new test, canvasQuestions cap, default 68% (thread 307→375 px at 1440). Ruling: its scoped re-review folded into the final review of the post-gate work (same as A) — cost if wrong: caught one step later

- Ruling: gate round 2 runs in parallel with the post-gate final review (detached worktree gate-v2-r2 @ 490a242, port 3200) — saves ~1 h; if the review's fixes change user-visible behaviour, a short gate addendum re-checks just those — cost if wrong: an addendum run

- Ruling: model names and timing hints on the evaluation card stay (settings-like affordances, not interview copy; owner's ask was about the interview) — cost if wrong: copy change later

- Ruling: Find gaps "?" notes never make a point "prompted" (A1 is scoped to the conversation; notes aren't graded) — cost if wrong: candidates who fix a "?" gap get full credit

- Post-gate fix wave: re-review clean (8/8). Controller fixed the one new minor (import cycle runner→canvas-questions→gaps→runner) by moving shownQuestion to src/lib/interview/shown-question.ts (commit above); full suite + typecheck green. Ruling: trivial mechanical move done by controller, no separate re-review — cost if wrong: caught by gate/build

- Ruling: gate round 2's three important improvements (tidy off-screen on 20-box drawings, persistent Next note, interview pacing) go to the v2 backlog instead of another round — the owner's rule stops at the evaluator's approval, and v1 did the same after its round 2 — cost if wrong: the owner asks for them as a follow-up
