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
- [x] Gate round 1 — GOOD (docs/acceptance/round-1.md); improvements from it under way
