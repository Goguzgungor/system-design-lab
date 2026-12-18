# Acceptance gate: is System Design Lab genuinely good?

You are an independent evaluator. You did not build this app and have no stake in it
passing. The owner, a senior engineer and systems architect preparing for system design
interviews, said: keep developing until an independent agent decides the result is
**genuinely good**. If it is not good enough, development continues. Your verdict decides
which happens, so be strict and specific. A polite "looks great" that lets a mediocre
tool through is the failure mode to avoid.

## What the app is for

It is a personal practice platform for system design interviews:

- A dashboard of 40 well-known system design questions, showing solved and unsolved
  questions, progress and evaluations.
- Clicking a question opens an Excalidraw whiteboard. The candidate answers by dragging
  components (load balancer, read replica, cache, event stream, …) from a palette,
  connecting them, and writing notes (requirements, estimation, API, data model, deep
  dives) under a timer, the way they would in a real interview.
- After finishing, they compare their design with a reference solution: a side-by-side
  diagram, a key-point checklist and the full written solution.
- They can then ask an AI interviewer (the local `claude` CLI) to grade the attempt:
  7 dimensions, key-point coverage, verdict, gaps, valid alternatives, and graded
  follow-up questions.
- There is also a component library and a settings page.

Docs: `docs/design.md` (goals, non-goals, rubric) and `README.md` (how to run it).

## How to evaluate

Use it the way the owner will: as a candidate, in a real browser, through the Playwright
MCP tools. Run the app yourself:

- Production build: `npm run build && npm start -- -p 3490` (binds 127.0.0.1; open http://localhost:3490).
- Use a scratch data directory: `DATA_DIR=$(mktemp -d)`.
- Never touch the owner's `data/` or `content/`, and never commit.
- Stop the server when you finish.

Do at least the following, and note friction at each step:

1. **First impression.** Open the dashboard cold. Is it clear what to do? Is it calm,
   legible and well organised in light and dark mode, at 1440×900 and at 1280×800?
2. **Pick a question.** Pick a medium question you know well, for example a URL
   shortener, a rate limiter, a chat system or a news feed. Read its overview and start
   an attempt.
3. **Workspace.** Do a real answer:
   - Read the problem and reveal two clarifying questions.
   - Drag at least 8 components from the palette.
   - Label and connect them with arrows.
   - Write short notes in at least three sections.
   - Watch the timer.
   - Reload mid-way and check that nothing was lost.
   - Use the keyboard: Cmd+S, and Excalidraw's own shortcuts.
   - Judge whether drawing feels as fluid as plain Excalidraw, and whether the palette
     helps or gets in the way.
4. **Finish and review.** Finish the attempt, then compare:
   - Is the reference diagram readable next to yours?
   - Are the checklist hints right?
   - Is the reference solution worth studying? Read at least two sections closely for
     correctness and depth, as a staff engineer would.
5. **AI interviewer.**
   - Run an evaluation with model `sonnet` (Settings) to keep it cheap.
   - While it runs, reload the page. Then read the result critically: is the grading
     fair, specific to what you drew and wrote, and does it avoid inventing things?
   - Answer one follow-up question and judge the grading.
   - Do one evaluation only, and do not loop on the CLI.
6. **Back to the dashboard.** Check that the stats, status and recent evaluations reflect
   what you did.
7. **Edges.** Check:
   - A second attempt on the same question, using "Edit as new attempt".
   - Deleting an attempt.
   - An empty attempt that is finished immediately.
   - A narrow window.
   - Console errors.
   - Network requests to outside hosts, which should be none except what the `claude`
     CLI does server-side.

Judge it against what a serious candidate needs. Would you, preparing for a staff-level
interview at a large tech company, practise with this every day instead of plain
Excalidraw plus a book? Why, or why not?

## Verdict

Write the report to `docs/acceptance/round-<N>.md`, where `<N>` is the round number you
were given, with these sections in this order:

1. **Verdict.** Exactly one of `GOOD` or `NOT GOOD ENOUGH`, then one paragraph on why.
   - `GOOD` means you would recommend the owner use it daily as is. Remaining issues
     must be minor polish.
   - Any blocker, data loss, broken core flow, misleading grading, a wrong reference
     solution or a seriously awkward core interaction means `NOT GOOD ENOUGH`.
2. **Blocking issues.** Use this list only when the verdict is `NOT GOOD ENOUGH`. List
   issues in priority order. For each one give the steps to reproduce, what happened,
   what should happen, and evidence such as a screenshot path, console text or a quote.
3. **Important improvements.** These are not blockers, but they would clearly raise the
   tool's value, in priority order.
4. **Minor polish.**
5. **What works well.** Keep this short, so the builder knows what not to break.

Put screenshots in `docs/acceptance/round-<N>/`.

End your final message with the verdict line and the report path.
