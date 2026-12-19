# Progress

Living checklist so work can resume after a context reset. Design: `docs/design.md`.
Content format: `content/README.md`. Validate content: `npm run content:check`.

## Phase 1 — foundation
- [x] Scaffold (Next 16.5, Tailwind 4, shadcn base-nova, Excalidraw 0.18, zod, yaml, dagre, vitest, tsx)
- [x] Content format, constants, zod schemas, parser + tests, `content:check`

## Phase 2 — content (parallel subagents)
- [x] 40 component files (`content/components/`)
- [x] 40 question files (`content/questions/`)
- [x] Review pass (accuracy, consistency) on every question — 8 opus reviewers, all 40 fixed in b9e3f99

## Phase 3 — app (subagent-driven, sequential; plan: `docs/superpowers/plans/2026-12-18-system-design-lab.md`)
- [x] Plan written
- [x] T1 content loader + styles
- [x] T2 attempt store
- [x] T3 canvas model
- [x] T4 attempt API
- [x] T5 shell + markdown + diagram
- [x] T6 dashboard + question pages
- [x] T7 workspace
- [x] T8 review screen
- [x] T9 evaluation engine
- [x] T10 evaluation UI + settings
- [x] T11 component library
- [x] T12 final verification (docs/acceptance/t12/report.md) + final review + fix waves A and B (merged 2171885)

## Acceptance gate (owner's rule, 2026-12-18)
When the plan is done: verify the whole system is fully usable by a human (real browser, real flows).
Then dispatch an independent evaluator agent that uses the app as a candidate would and judges whether
it is genuinely good and useful. If it says not good enough → keep improving and re-run the gate.
Only stop when the evaluator approves. Never stop before that.
- [x] Gate round 1 — GOOD (docs/acceptance/round-1.md)
- [x] Improvements from round 1: D progress quality, G grounded grading (+ polish), R readable
      reference comparison, V review/dashboard polish, W workspace polish (placement, labels,
      palette toggle and aliases, DPR repaint) — each reviewed and merged
- [x] Final review of the post-gate work (264b37f..70c390d): no Critical/Important
- [x] Gate round 2 — GOOD, no blockers (docs/acceptance/round-2.md)
- [x] Final bounded wave (owner asked to wind development down): exact palette drops with no
      camera move, follow-up grading that survives a reload and can't run twice, clarifying
      questions always in view, notes line breaks in the review, notes spellcheck off, three
      copy/edge fixes from the final review, tests isolated from the real data/ and `claude`
      (merged 9df7632, each half reviewed)
- Development is wound down (owner, 2026-12-18). Every decision taken on the owner's behalf is
  in `docs/rulings.md`. New work only on request — start from the backlog below.

## Backlog (not scheduled — pick up only if the owner asks)
From gate round 2 (docs/acceptance/round-2.md):
- Dense reference diagrams (18+ boxes): a one-flow-at-a-time view (write path, delivery, sync, …).
- Small grading-text slips: a scoped item reported as missing although asked; a gap that
  matches the reference; Partial vs "nothing delivers it"; a Major gap also listed under
  "Beyond the bar"; an unrelated "In the library" link on a gap.
- "Solved" counts a finished No hire attempt (owner-facing ruling: Solved = finished non-empty
  attempt; Revisit flags weak ones).
- Left panel width isn't remembered across reloads; widening it doesn't shift the canvas view.
- Side by side lays a reference out top-to-bottom, Focus left-to-right (README says authored
  direction).
- Long labels wrap mid-word inside database ellipses.
- Revisit card truncates the title with room to spare; tiny scrollbar on the solution tab row.
- Paused state is only a dimmed timer; canvas and notes stay editable.
- Below ~900 px both side panels stay open (canvas ~330 px, Excalidraw mobile toolbar).
- Unknown question/attempt URLs render "not found" with HTTP 200.
From the final review of the post-gate work:
- Revisit overflow "and N more. All evaluations" links to every evaluation; there is no Revisit
  filter on /questions (add `revisit` to STATUS_FILTERS and link to /questions?status=revisit).
- Verbatim quote check errs towards "paraphrase": map `↔` to `<->`, strip leading "...", ignore
  `*`/`_` emphasis (src/lib/evaluation/evidence.ts).
- Dead code: `getProgress()` in src/lib/attempts/store.ts has no callers.

## v2 — interactive interview (spec: `docs/superpowers/specs/2026-12-19-v2-interactive-interview-design.md`; plan: `docs/superpowers/plans/2026-12-19-v2-interactive-interview.md`; branch `v2`)
- [x] T1 recognisable component badges and Primary DB (Writes)
- [x] T2 conversation store, runner and API
- [x] T3 interview panel: chips, composer, check-ins, "How am I doing?", settings
- [x] T4 fair grading that reads the interview; transcript and debrief on the review page ("Re-evaluate with this discussion")
- [x] T5 canvas assistant: Tidy up and Find gaps
- [x] T6 documentation and full verification
- [ ] Acceptance gate (same rule as above): verify v2 end to end in a real browser, then an independent evaluator agent uses it as a candidate would and judges whether it is genuinely good and useful. Not good enough means keep improving and re-run; stop only when it approves.
- Decisions taken on the owner's behalf during v2 are in `docs/rulings.md`.
