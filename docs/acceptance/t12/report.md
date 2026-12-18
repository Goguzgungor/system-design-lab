# T12 end-to-end verification — System Design Lab

Date 2026-12-18 · build/app 3831e92 · production build (`next start -p 3480`), scratch DATA_DIR (empty at start) · Chromium (Playwright, isolated context) · 1440×900 light, plus 1280×800 and dark-mode passes. Screenshots in this folder. Report relayed by the controller from the verifier's reply (the verifier couldn't write files).

Flow done as a candidate: Chat System (medium) — 3 clarifying questions, notes in all 5 phases, 10 components (3 dragged, 7 click-added), 10 labelled arrows (one multi-point), a canvas text note, Cmd+S, reload mid-drawing, sidebar away + Back; finish, compare, tick key points, read reference tabs; one sonnet evaluation (reload while running) + one follow-up; model back to opus; abandoned + deleted a URL Shortener attempt; finished an empty Pastebin attempt; Edit as new attempt; very long note; bad URLs; /components search and deep links.

## Checks
lint pass (0) · typecheck pass (typegen + tsc, 0) · vitest 50 files / 420 pass · content:check 80 files, 0 errors/warnings · build pass (53 static pages). No console errors/warnings on any route; one expected server warning (deliberately corrupted evaluation.json). Port 3480 freed; context closed.

## Findings — 1 Blocker, 3 Major, 14 Minor

**B1 Blocker — two tabs on one attempt: the stale tab silently overwrites the newer drawing, even when only panning.** Open attempt in tab A; open it in tab B, add CDN, wait for Saved; in A only pan/scroll → A's whole stale scene saved over B's (CDN gone from scene.excalidraw, no warning). Scroll position is part of the saved scene. Notes are safe (per-section patches). Screens 37-two-tabs-canvas.png, 37b-stale-tab-pan.png. Code: save-queues.ts scene queue; scene/route.ts — full-document PUT with no precondition.

**M1 Major — the reference diagram can't be read as a whole anywhere; comparing needs lots of panning.** Default side by side at 1440: panes ~560×720; own design cropped (right third cut: Cassandra, Groups, Fan-out, Push, text note); reference opens at its client with ~5 of ~18 nodes; reference re-laid out TB in this mode → long crossing edges (15a-compare-default.png). Fit on both: reference text ~5–6 px, very different scales (15b). Full view: legible but reference shows only its top half; fitting it is unreadable (16a, 16b); stacked switches reference to LR, reads better, still cropped (16c). 1280×800: panes ~480 px (33e). After an evaluation the section sits ~2,900 px down. Code: diagram-compare.tsx, compare-view.ts, fit.ts (directionForBox picks TB for tall panes), canvas/layout.ts (TB nodesep 20, ranksep 64). Suggested: keep the content's own direction and give the comparison more height; a "focus reference" mode using the full width.

**M2 Major — at 1440×900 Excalidraw's style panel covers the left quarter of the 815 px canvas whenever a tool or shape is selected; shapes there can't be clicked.** Arrow tool from left-column shapes draws nothing; double-click rename does nothing; had to hide the notes panel and pan (08a-first-arrow.png, 07f-renamed.png, 08b-side-collapsed.png). Code: workspace.tsx side defaultSize 360, palette w-52. Ideas: narrower defaults or auto-collapse side panel while a tool is active; left inset / initial scroll so content starts right of the panel; hint "hide notes (⌘\)" in the empty-canvas hint.

**M3 Major — "Solved" counts any finished attempt: an empty 0-minute attempt or a "No hire 51/100" both make a question Solved.** Finish dialog identical for an empty attempt (29a); Pastebin becomes Solved, dashboard "Solved 2/40" (29c); empty attempt's review offers "Ask the interviewer" with no warning (29b). Code: lib/attempts/progress.ts computeProgress; FinishDialog in header-controls.tsx; evaluation-panel start button.

m1 — follow-up feedback shows literal `\n\n` / `\n-` (model double-escaped newlines; followups.json stores backslash-n; can hit any text field). 22c-followup-graded.png. Normalise in runner/schema; AnswerPart (follow-ups.tsx:174-181) renders whitespace-pre-line, no Markdown.
m2 — numbered steps render as one run-on paragraph in 4 references: an ordered list starting ≠ 1 can't interrupt a paragraph and the bold line above is a paragraph. chat-system.md:159, cdn.md:146,151,156, video-conferencing.md:130,136, youtube.md:140,145,149. Fix: blank line after each `**…**` line; content:check could flag it. 18-ref-tab-architecture.png.
m3 — bare default 404 for unknown question, bad/missing attempt id, wrong slug, …/not-an-id/review, Back to a deleted attempt's workspace; no way back, no explanation (28-edge-slug.png, 28-edge-badId.png, 27a-back-to-deleted-workspace.png). No not-found.tsx / error.tsx under src/app.
m4 — search misses obvious terms: "feed"/"news feed" → only Instagram (Twitter's home timeline is the canonical news feed); /components "consistent hashing", "bloom" → 0 (names/aliases/examples only). filters.ts (add feed/news feed tag to twitter.md), components/filter.ts (optionally search body sections).
m5 — pasting > 20,000 chars into a note is cut silently (maxLength; only the counter turns amber). 30c-long-note.png. notes-panel.tsx:99.
m6 — at 1280×800 the canvas (655 px) switches to Excalidraw's phone layout (no zoom buttons, styles behind a bottom-bar button). 33b, 33c, 33f.
m7 — hidden problem/notes panel reopens after reload while canvas scroll is restored → drawing appears shifted 360 px, partly behind the palette. 09a-after-reload.png.
m8 — after an evaluation the review page is ~6,800 px tall; comparison starts ~2,900 px down; no jump links / sticky subnav. 21b-eval-result-full.png.
m9 — the evaluator counts revealed clarifying questions ("Only 3 of 7 … asked" lowered the score) but the workspace presents them as optional hints. 21a. prompt.ts or one line in problem-panel.tsx.
m10 — renamed components lose any visible sign of their type (Event Stream / Message Queue / Stream Processor share colour and shape). 10d-tidied.png.
m11 — no path from palette tooltips, "Your diagram has" chips or evaluation gaps to /components#id (deep links work: 32b).
m12 — key-points summary "4 of 4 essential covered · 8 of 10 in / all" wraps awkwardly. 35a.
m13 — settings model choice (opus/sonnet/fable) has no guidance on speed/depth/cost. 19b.
m14 — deleting the last attempt leaves an empty DATA_DIR/attempts/<slug>/ folder.

## What works well
One-tab work isn't lost (arrow + immediate reload kept; note + leave via sidebar + Back kept; files on disk matched; arrows bound at both ends with labels); Cmd+S "Saved"; timer only while visible; deleted attempt not resurrected. Palette drag and click-to-add; product-name search maps (kafka → Event Stream, redis → Cache/KV, cassandra → Wide-Column, s3 → Object Storage, zookeeper → Coordination). AI interviewer is the standout: sonnet 29 s, survived reload mid-run, feedback specific to the actual design; per-key-point verdicts beside self-check; valid alternatives recognised; follow-up ~9 s, fair 3/4 with concrete weaknesses and an ideal answer; Run again confirms; corrupt evaluation.json ignored with a warning. Reference content deep and accurate; tabs well organised. Dashboard, /evaluations and question pages update immediately; delete confirms and removes files; Edit as new attempt copies diagram + notes. Dark mode consistent; filters in the URL with keyboard hints.

## README corrections
1. Routes table: finished attempt's workspace URL redirects to /review (no read-only workspace).
2. "How evaluation runs": command omits `--system-prompt <interviewer prompt>` (claude-cli.ts:208).
3. Production mode: /components and question pages are prerendered (15-min revalidation) — rebuild after editing content/ under `npm start` (not verified).
4. Document what "Solved" means.
5. Worth a line: timer runs only while the workspace tab is visible; Run again replaces the result and follow-up answers.
