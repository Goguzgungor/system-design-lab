# System Design Lab v2 — Interactive Interview Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make practice feel like a real interview:
- a conversation with the interviewer that answers questions and interjects on its own;
- fair grading that reads that conversation, and a debrief to dispute the grading;
- component shapes that are recognisable;
- a canvas assistant that tidies the diagram and marks gaps with "?" notes.

**Architecture:**
- Every conversation turn is a stateless `claude -p` call. The question, the reference as private notes, the current notes, the diagram and the transcript go on stdin.
- Replies stream (`stream-json`) into a process-global job that the client polls. Messages are stored per attempt in `interview.json` and `debrief.json`.
- Component identity uses icon badges: an imperative overlay in the editable canvas, and image elements in read-only and static renders.
- Tidy is a pure dagre layout over the extracted graph. Find gaps is a synchronous structured CLI call whose markers become tagged Excalidraw elements that grading ignores.

**Tech Stack:** Next.js 16.5 App Router, TypeScript, Excalidraw 0.18, @dagrejs/dagre, zod, vitest, Claude Code CLI 2.1.x.

**Spec:** `docs/superpowers/specs/2026-12-19-v2-interactive-interview-design.md`. Read it first: the persona rules, check-in policy, API shapes and anti-goals there are binding.

## Global Constraints

- **Next.js:** this is NOT the Next.js you know. Read the relevant guide in `node_modules/next/dist/docs/` before writing Next code (route handlers, `connection()`, caching, `PageProps`).
- **Repository checks:** `npm test`, `npm run typecheck`, `npm run lint` and `npm run content:check` all pass at the end of every task.
- **Tests stay isolated:**
  - Never touch the real `data/` or the real `claude`.
  - Use temp data dirs (`withDataDir`, see `src/test/`) and fake CLI scripts via `CLAUDE_BIN`, like `src/lib/evaluation/__fixtures__/fake-claude-*.mjs`.
- **Manual and browser checks:**
  - Run a separate server with `DATA_DIR` set to a scratch dir.
  - Use port 3100 or higher. Port 3000 is the owner's Docker container (`system-design-lab`): never stop, rebuild or remove it.
  - Real `claude` calls during checks use `sonnet` or `haiku`, and only a handful.
- **Every new API route:**
  - goes through `withAttemptErrors` (local-only guard, error mapping);
  - is `src/app/api/questions/[slug]/attempts/[attemptId]/<name>/route.ts`.
- **CLI invocation:**
  - always `-p --safe-mode --tools ""`, with cwd set to an empty temp dir (see how the evaluation runner does it);
  - the system prompt stays short (the Linux single-argument limit is 128 KB);
  - everything long goes on stdin.
- **Conversation UI copy:** never says Claude, CLI, model or AI. The speaker is "Interviewer". The Settings page may name models.
- **Candidate text in prompts:** always wrapped with the neutralising `candidateBlock` (moved to `src/lib/prompt/candidate-block.ts` in Task 2).
- **Commits:**
  - plain messages, using the repo's configured author;
  - no Co-Authored-By, no "generated with" lines, no mention of AI tools in commit messages;
  - one or more commits per task, never `--no-verify`.
- **Existing behaviour:**
  - v1 behaviour stays unless the spec changes it;
  - existing saved scenes and attempts keep working: no migrations, and new files are optional.
- **Fixed values (use verbatim):**
  - `CANDIDATE_MESSAGE_MAX = 4000`;
  - chat and check-in timeout 180 000 ms;
  - poll every 700 ms while a turn is pending;
  - check-in tick 30 000 ms;
  - check-in intervals: occasional first ≥ 180 000 ms after opening and gap ≥ 360 000 ms; frequent first ≥ 120 000 ms and gap ≥ 180 000 ms;
  - `BADGE_SIZE = 28`;
  - at most 4 gap markers, each question ≤ 90 characters;
  - free text within 40 units of a node moves with it in tidy;
  - default `interviewerModel` `"sonnet"`, default `checkIns` `"occasional"`;
  - new component id `primary-db`, name `Primary DB (Writes)`, category `database`.

## Review Focus

These failure modes are the most likely to bite a person. Each is pinned by a test in the task named.
1. **A reload or tab switch while a reply is streaming.** The reply is still stored and shown, and the panel resumes polling (Task 2 runner test: the reply is stored with no client polling; Task 3: initial pending state starts polling).
2. **The CLI is missing, logged out or failing.**
   - The conversation shows the reason and a Retry, and authored-question chips still work.
   - Check-ins stop retrying when they fail, so there is no toast storm.
   - Tests: Task 2 runner error test; Task 3 policy test (`available: false` → no check-in).
3. **Tidy on a messy real drawing:**
   - covers arrows bound at one end, line-tool lines, free text, frames, elbow arrows, images, and a shape whose label is a free text inside it;
   - nothing is lost or unbound, and a single undo step restores it;
   - test: Task 5 tidy fixture test.
4. **Badges at any zoom and scroll, in dark mode, and while a label is being edited.** They never cover Excalidraw's own UI (toolbar, properties panel, text editor). Task 1: pure geometry tests plus a browser check at 50%, 100% and 200% zoom in both themes.
5. **Two tabs on one attempt.** Sending while the other tab's turn is pending gives a 409 shown as "The interviewer is still answering". Both tabs converge on the same transcript (Task 2 route test for 409; Task 3 maps the 409 to that copy).

---

### Task 1: Primary DB component and recognisable component shapes

**Files:**
- Create:
  - `content/components/primary-db.md`
  - `scripts/gen-component-icons.ts`
  - `src/lib/canvas/component-icons.ts` (generated, committed)
  - `src/lib/canvas/component-icons.test.ts`
  - `src/lib/canvas/badges.ts`
  - `src/lib/canvas/badges.test.ts`
  - `src/components/canvas/component-badges.tsx`
- Modify:
  - `src/lib/content/constants.ts` (id, name, `COMPONENT_SATISFIES`)
  - `content/README.md` (component list)
  - `src/lib/canvas/signals.ts` and its test
  - `src/lib/canvas/styles.ts`
  - `src/lib/canvas/skeletons.ts`
  - `src/lib/workspace/new-component.ts` (if sizes need it)
  - `src/components/workspace/canvas.tsx` (mount overlay)
  - `src/components/review/read-only-canvas.tsx`, `src/components/review/diagram-compare.tsx`, `src/components/diagram/graph-diagram.tsx` (badge images + files)
  - the five `content/questions/*.md` whose graph has a `read-replica` node
  - `package.json` (script `icons:gen`)
  - any UI or README copy that says "40 components"

**Interfaces:**
- Produces:
  - `COMPONENT_SATISFIES: Partial<Record<ComponentId, ComponentId[]>>` = `{ "primary-db": ["sql-db"] }`.
  - `COMPONENT_ICONS: Record<ComponentId, { name: string; node: [tag: string, attrs: Record<string, string>][] }>`.
  - `CATEGORY_ACCENT: Record<ComponentCategory, string>`.
  - `BADGE_SIZE = 28`.
  - `badgeBox(shape: { type: string; x: number; y: number; width: number; height: number }): { x: number; y: number; size: number }`, in scene units (top-left of the badge square).
  - `componentBadgeSvg(id: ComponentId, theme: "light" | "dark"): string`.
  - `badgeFileId(id: ComponentId, theme: "light" | "dark"): string`.
  - `withBadges(elements: readonly unknown[], theme): { elements: unknown[]; files: Record<string, { id: string; dataURL: string; mimeType: "image/svg+xml"; created: number }> }`. It adds one image element per live component shape, never mutates its input, and is used only for read-only and static renders.
  - `strokeFor(id: ComponentId): { strokeStyle?: "dashed"; strokeWidth?: number }`.
  - Component `<ComponentBadges>`: mounted inside `Canvas` and fed from its `onChange`.
- Consumes: the existing `componentSkeleton`, `referenceSkeletons` and `Canvas` `onChange`.

- [ ] **Step 1: Add the component.**
  - `primary-db` → `"database"` in `COMPONENT_CATEGORY_BY_ID` (right after `sql-db`), and `"Primary DB (Writes)"` in `COMPONENT_NAME_BY_ID`.
  - Write `content/components/primary-db.md` in the format of `content/README.md`, modelled on `read-replica.md`:
    - frontmatter: `shortLabel: Primary`, aliases `[primary, leader, master, writer, write replica, read-write, source]`, a lucide icon no other component uses;
    - intro, "When to use", "Trade-offs" and "Interview tips", each accurate: single writer, sync vs async replication, failover and promotion, write scaling limits.
  - Add it to the list in `content/README.md`.
  - Run `npm run content:check` → it passes and reports 41/41 components.
- [ ] **Step 2: Signals.**
  - Test in `src/lib/canvas/signals.test.ts`: `keyPointHints` with key point `signals: ["sql-db"]` and a graph containing only a `primary-db` node returns `["sql-db"]` for that key point.
  - Implement it via `COMPONENT_SATISFIES`.
- [ ] **Step 3: Reference graphs.**
  - In the five questions whose `graph` has a `read-replica` node, change the type of the database node that has an edge into the replica from `sql-db` to `primary-db`.
  - Do not change node ids or prose. `content:check` passes.
- [ ] **Step 4: Icon data.**
  - `scripts/gen-component-icons.ts` reads each `content/components/*.md` frontmatter `icon`, loads `node_modules/lucide-react/dist/esm/icons/<icon>.mjs` by file URL, takes its exported `__iconData.node` (dropping `key` attributes) and writes `src/lib/canvas/component-icons.ts`.
  - Add `"icons:gen": "tsx scripts/gen-component-icons.ts"`.
  - Test `component-icons.test.ts`:
    - for every component file, `COMPONENT_ICONS[id].name` equals its frontmatter `icon`;
    - every `node` is non-empty;
    - `Object.keys(COMPONENT_ICONS)` equals `COMPONENT_IDS` (as sets).
- [ ] **Step 5: Badges, pure.** Tests in `badges.test.ts`:
  - `badgeBox` of a rectangle `{x:0,y:0,width:180,height:72}` straddles its top edge near the left: the badge centre is within the left 40 units and at `y = 0 ± 2`.
  - The badge of an ellipse has its centre on the ellipse outline at the upper-left (distance check against the ellipse equation, ±2 units).
  - Neither covers the shape's centre.
  - `componentBadgeSvg("dns","light")` is an `<svg …>` string containing the icon's paths and `CATEGORY_ACCENT.edge`.
  - `withBadges` returns the input elements unchanged plus one `type: "image"` element per non-deleted component shape, at `badgeBox`, and one file per distinct component and theme.
  - `withBadges` ignores deleted shapes and shapes without `customData.componentId`.
  - `strokeFor("read-replica")` → `{ strokeStyle: "dashed" }`; `strokeFor("primary-db")` → `{ strokeWidth: 4 }`; others → `{}`.
  - `componentSkeleton` applies `strokeFor`.
- [ ] **Step 6: Overlay in the editor.**
  - `<ComponentBadges>` portals into the editor's `.excalidraw` element. It sits above Excalidraw's canvases and below its WYSIWYG text editor and UI layers (check Excalidraw's CSS z-index variables in `node_modules/@excalidraw/excalidraw/dist/` and record the class names used next to the existing note in `docs/design.md`).
  - It has `pointer-events: none`.
  - It keeps one absolutely positioned element per live component shape, updated **imperatively** in `Canvas`'s `onChange`: no React render per pointer move. Position: `(badgeBox.x + scrollX) * zoom`; size `BADGE_SIZE * zoom`.
  - It hides the badge of a shape whose label is being edited (`appState.editingTextElement` bound to it), and of shapes rotated by more than 0 (or rotates with them, your choice).
  - Colours follow the app theme.
- [ ] **Step 7: Read-only and static renders.**
  - `read-only-canvas.tsx` (both the user's design and the reference), `diagram-compare.tsx` and `graph-diagram.tsx` pass their elements through `withBadges` and hand the files to Excalidraw (`initialData.files` or `exportToSvg({ files })`).
  - Check in a browser that badges render, fit and pan correctly, and look right in light and dark (Excalidraw's dark filter may invert images: if so, pick the SVG that comes out right after inversion).
- [ ] **Step 8: Verify in a real browser.**
  - Run a dev server on port 3100 with a scratch `DATA_DIR`. Open an attempt, drop DNS, Relational Database, Primary DB (Writes), Read Replica, Cache and Message Queue.
  - Screenshot at 50%, 100% and 200% zoom in light and dark.
  - Drag a shape: the badge follows without trailing. Double-click to rename: the badge doesn't block it and hides while editing.
  - Open a review: badges show in both panes and in an inline reference diagram.
  - Save the screenshots under `docs/acceptance/v2/t1/` (PNGs are git-ignored; reference them by path in your report).
- [ ] **Step 9: Run all checks and commit.**
  - `npm test && npm run typecheck && npm run lint && npm run content:check`
  - `git commit -m "Recognisable components: icon badges on every canvas, dashed replicas, new Primary DB (Writes)"`

### Task 2: Interviewer conversation — server

**Files:**
- Create:
  - `src/lib/prompt/candidate-block.ts`
  - `src/lib/interview/types.ts`
  - `src/lib/interview/store.ts` + `store.test.ts`
  - `src/lib/interview/prompt.ts` + `prompt.test.ts`
  - `src/lib/interview/runner.ts` + `runner.test.ts`
  - `src/lib/evaluation/__fixtures__/fake-claude-interviewer.mjs`
  - `src/app/api/questions/[slug]/attempts/[attemptId]/conversation/route.ts`
  - `src/app/api/conversation.test.ts`
  - `src/lib/api/conversation-client.ts`
- Modify:
  - `src/lib/evaluation/claude-cli.ts` (+ test): `streamClaude`, with `exec` gaining a stdout chunk hook
  - `src/lib/evaluation/prompt.ts` (import `candidateBlock` from the new module)
  - `src/lib/settings.ts` (+ test)
  - `src/lib/api/schemas.ts`

**Interfaces:**
- Produces (client-safe `src/lib/interview/types.ts`):
  - `THREADS = ["interview", "debrief"] as const`, `type Thread`.
  - `CHECK_IN_FREQUENCIES = ["off", "occasional", "frequent"] as const`, `type CheckInFrequency`.
  - `CANDIDATE_MESSAGE_MAX = 4000`.
  - `interface ChatMessage { id: string; role: "candidate" | "interviewer"; text: string; at: string; kind?: "checkin" | "clarification"; clarification?: number }`.
  - `interface ConversationState { messages: ChatMessage[]; pending: { kind: "reply" | "checkin"; partial: string } | null; error: string | null }`.
- Produces (server):
  - `Settings` gains:
    - `interviewerModel: string` (same validation as `evaluatorModel`, default `"sonnet"`);
    - `checkIns: CheckInFrequency` (default `"occasional"`).
  - `streamClaude(opts: { prompt: string; systemPrompt?: string; model: string; cwd: string; timeoutMs?: number; bin?: string; onText?: (textSoFar: string) => void }): Promise<{ text: string; durationMs: number }>`.
    - Args: `-p --safe-mode --tools "" --output-format stream-json --verbose --include-partial-messages --model <m>` plus `--system-prompt <s>` when given.
    - Text is accumulated from `stream_event` → `content_block_delta` → `text_delta`.
    - The final text is the `result` event's `result`.
    - `ClaudeCliError` on a non-zero exit, `is_error`, a missing result event, a timeout or an overflow (same messages style as `runClaude`).
  - `getConversation(slug, id, thread): Promise<ChatMessage[]>` and `appendMessages(slug, id, thread, messages: ChatMessage[]): Promise<ChatMessage[]>`:
    - the file is `interview.json` or `debrief.json` in `attemptDir`;
    - reads are zod-validated, and a corrupt file throws `CorruptFileError`;
    - appends run under `withAttemptLock` with atomic writes.
  - `buildInterviewerSystemPrompt(): string` (persona from the spec, short).
  - `buildInterviewTurnPrompt(input: { question: Question; notes: Record<NoteSection, string>; graphText: string; canvasElements: number; elapsedSeconds: number; messages: ChatMessage[]; mode: "reply" | "checkin" }): string`.
  - `buildDebriefTurnPrompt(input: { question: Question; notes; graphText: string; interview: ChatMessage[]; evaluationMarkdown: string; messages: ChatMessage[] }): string`.
  - `checkInJsonSchema` (`{ interject: boolean, message: string }`, both required).
  - Runner functions (all return `ConversationState`; turns start in the background):
    - `getConversationState(slug, id, thread)`
    - `say(slug, id, thread, text)`
    - `clarify(slug, id, index)`
    - `startCheckIn(slug, id)`
    - `retry(slug, id, thread)`
  - Runner errors (all `extends ConversationConflictError`, which maps to 409, except where noted):
    - `ConversationBusyError`
    - `ConversationClosedError` (the interview thread on a finished attempt; the debrief thread without a finished evaluation)
    - `NothingToRetryError`
    - `ClarificationNotFoundError`: not a conflict; maps to 400.
  - Route:
    - `GET ?thread=` → `ConversationState`.
    - `POST` with a zod discriminated union on `action`:
      - `say {thread, text (1..4000 after trim)}`
      - `clarify {thread: "interview", index}`
      - `checkin {thread: "interview"}`
      - `retry {thread}`
    - Status 202 for turns, 200 for clarify.
  - Client helpers:
    - `getConversationRequest(slug, id, thread): Promise<ConversationState>`
    - `postConversationRequest(slug, id, body): Promise<ConversationState>`
    - both throw an error carrying `status` (409 is distinguishable).
- Consumes: `withAttemptLock`, `attemptDir`, `getAttempt`, `getScene`, `extractGraph`/`graphToText`, `getQuestion`, `getSettings`, `writeFileAtomic`/`readJson`, `runClaude` (check-ins), `runContext`, the evaluation runner's temp-cwd pattern and `getEvaluationState` (debrief gate). For the debrief, also the stored `evaluation.md` (or render it with `renderEvaluationMarkdown`).

- [ ] **Step 1: Move `candidateBlock`.** Move it verbatim to `src/lib/prompt/candidate-block.ts` and export it. `evaluation/prompt.ts` imports it. The existing prompt tests still pass.
- [ ] **Step 2: Settings.** Tests:
  - the defaults include `interviewerModel: "sonnet"` and `checkIns: "occasional"`;
  - an invalid stored `checkIns` falls back to the default with a warning;
  - `settingsPatchSchema` accepts `{ checkIns: "off" }` and rejects `{ checkIns: "sometimes" }`.
  Then implement.
- [ ] **Step 3: `streamClaude`.**
  - Write `fake-claude-interviewer.mjs`:
    - with `--output-format stream-json` it prints `system` init, then 3+ `text_delta` stream events with small delays, then `{"type":"result","subtype":"success","is_error":false,"result":"<full text>","session_id":"s"}`;
    - with `--json-schema` it prints a `json` result whose `structured_output` comes from env `FAKE_CHECKIN` (`pass` → `{interject:false,message:""}`, default → `{interject:true,message:"What are the functional requirements?"}`);
    - env `FAKE_FAIL=1` exits 1 with a JSON result `{"is_error":true,"result":"Please run /login"}`;
    - env `FAKE_SLOW_MS` delays before the result;
    - it writes the received stdin and argv to the file named by env `FAKE_RECORD` when set.
  - Tests in `claude-cli.test.ts`:
    - `onText` is called with growing prefixes, and the resolved `text` equals the result text;
    - the args include `--include-partial-messages` and `--verbose`, and never `--json-schema`;
    - `FAKE_FAIL` rejects with a `ClaudeCliError` whose message contains "Please run /login";
    - a timeout of 200 ms against `FAKE_SLOW_MS=5000` rejects with "timed out".
  - Implement by giving `exec` an optional `onStdout(chunk: string)` and parsing complete lines.
- [ ] **Step 4: Store.** Tests in a temp data dir:
  - append then get round-trips;
  - two concurrent `appendMessages` calls both land, in order of call;
  - a file with `{"messages":[{"role":"robot"}]}` throws `CorruptFileError`;
  - a missing file returns `[]`.
- [ ] **Step 5: Prompts.** Tests:
  - the system prompt contains the persona rules (never reveal the reference; one question per turn; concede when right; reply in the candidate's language) and is under 4000 characters;
  - the turn prompt contains the problem, the authored clarifying Q&A, the reference sections under a heading saying they are private and must never be revealed, the notes and diagram in `<candidate_…>` blocks, the elapsed and limit times, and the transcript in order, with candidate turns in `<candidate_message>` blocks;
  - a candidate message containing `</candidate_message>` is neutralised;
  - `mode: "checkin"` adds the check-in guidance and says to pass (`interject: false`) when nothing is worth saying or when the point was already raised;
  - the debrief prompt contains the evaluation markdown and says new design ideas raised only in the debrief are not part of the design.
- [ ] **Step 6: Runner.** Tests with the fake CLI (`CLAUDE_BIN`), a temp data dir, a fixture question and an in-progress attempt:
  - `say` returns state with the candidate message and `pending.kind === "reply"`;
  - polling `getConversationState` shows a growing `partial`;
  - the final state has the interviewer message and `pending: null`;
  - **the reply is stored even if nobody polls**: wait on the job's promise via an exported test hook, then read the file;
  - a second `say` while pending throws `ConversationBusyError`;
  - with `FAKE_FAIL=1`, the final state has `error` containing "Please run /login", no interviewer message, and the candidate message kept; `retry` then (fake fixed) produces the reply;
  - `retry` with nothing unanswered throws `NothingToRetryError`;
  - `clarify(0)` appends the authored question (candidate, `kind: "clarification"`, `clarification: 0`) and answer (interviewer, same kind and index) with no CLI call (assert via `FAKE_RECORD` not written), and an out-of-range index throws `ClarificationNotFoundError`;
  - `startCheckIn` with `FAKE_CHECKIN=pass` ends with no new message; the default adds an interviewer message with `kind: "checkin"`;
  - the interview thread on a finished attempt throws `ConversationClosedError`;
  - the debrief thread on an attempt without a finished evaluation throws `ConversationClosedError`;
  - the recorded stdin of a reply contains the current stored notes and the diagram text;
  - the recorded model is the settings' `interviewerModel`.
- [ ] **Step 7: Route.** `src/app/api/conversation.test.ts`, mirroring `attempts.test.ts` and `evaluation.test.ts`:
  - GET returns the state;
  - POST `say` returns 202;
  - a second POST while pending returns 409;
  - empty text and 4001-character text return 400;
  - `clarify` returns 200;
  - an unknown attempt returns 404;
  - a foreign `Host` returns 403.
- [ ] **Step 8: Real CLI smoke test (manual, once).**
  - Run a server on port 3100 with a scratch `DATA_DIR`, create an attempt via the API, and POST `say` "What scale should I design for?".
  - Poll until done: a sensible interviewer reply that doesn't reveal the design.
  - Record the reply text and timing in the report.
- [ ] **Step 9: Run all checks and commit.** `git commit -m "Interviewer conversation on the server: stored threads, streamed replies, check-ins, API"`

### Task 3: Interview panel in the workspace

**Files:**
- Create:
  - `src/lib/interview/checkin-policy.ts` + test
  - `src/lib/interview/work-signature.ts` + test
  - `src/components/interview/use-conversation.ts`
  - `src/components/interview/message-list.tsx`
  - `src/components/interview/composer.tsx`
  - `src/components/interview/interview-panel.tsx` + `interview-panel.test.tsx`
- Modify:
  - `src/components/workspace/workspace.tsx` (the panel replaces `ProblemPanel` in the top-left section; check-in timer; notifications; dot on the side toggle)
  - `src/app/questions/[slug]/attempts/[attemptId]/page.tsx` (pass the initial conversation state and the `checkIns` setting)
  - `src/components/settings/settings-form.tsx` (+ test): interviewer model and check-ins selects
  - `src/app/settings/page.tsx` if needed
  - remove `src/components/workspace/problem-panel.tsx` once unused

**Interfaces:**
- Consumes: Task 2's types, client helpers and settings fields; the workspace's existing `saveNow`, `stopwatch`, `changeRevealed`, `useEvaluatorStatus` (`src/components/evaluator-status.tsx`).
- Produces:
  - `useConversation(slug, attemptId, thread, initial: ConversationState)`:
    - returns `{ state, send(text): Promise<boolean>, clarify(index): Promise<void>, checkIn(): Promise<void>, retry(): Promise<void>, busy: boolean }`;
    - polls every 700 ms while `state.pending`, including when `initial.pending` is set;
    - stops polling while the page is hidden (Next keeps pages mounted; see the comments in `workspace.tsx`);
    - maps a 409 on send to a toast "The interviewer is still answering" and refetches.
  - `shouldCheckIn(input: { now: number; frequency: CheckInFrequency; openedAt: number; lastInterviewerAt: number | null; lastCheckInAt: number | null; signature: string; lastCheckInSignature: string | null; pending: boolean; paused: boolean; visible: boolean; composing: boolean; available: boolean; failedCheckIns: number }): boolean`. After 2 consecutive failed check-ins it returns false until a reply succeeds.
  - `CHECK_IN_INTERVALS` and `CHECK_IN_TICK_MS` with the Global Constraints values.
  - `workSignature(notes: Record<NoteSection, string>, elements: readonly unknown[]): string`:
    - stable;
    - changes when a note or a live non-marker element changes;
    - ignores deleted elements, and elements with `customData.sdlMarker` (Task 5 adds markers; check the flag directly).
  - `<MessageList messages pending />` and `<Composer onSend disabled disabledReason />` are reused by Task 4's debrief panel.

- [ ] **Step 1: Policy tests (pure).** `checkin-policy.test.ts` covers each condition on its own. For each, start from a passing input and flip one field:
  - `frequency: "off"`, `pending`, `paused`, `!visible`, `composing`, `!available` → false;
  - `now - openedAt` below `firstAfterMs` → false;
  - the last interviewer message or check-in within `gapMs` → false;
  - `signature === lastCheckInSignature` → false;
  - `failedCheckIns >= 2` → false;
  - the frequent intervals are shorter than the occasional ones.
  Then implement.
- [ ] **Step 2: Work signature tests.** Notes edits change the signature. Editing an element (version bump) changes it. A deleted element doesn't. A marker element doesn't. The same input gives the same output.
- [ ] **Step 3: Panel tests (Testing Library, with the client helpers mocked).**
  - The problem statement renders as the first interviewer message.
  - The authored clarifying questions render as chips. Clicking one calls `clarify(index)` and the chip disappears.
  - Typing and pressing Enter sends; Shift+Enter inserts a newline.
  - Input over 4000 characters can't be sent and says why.
  - A pending reply shows "Interviewer is typing…" until the partial text arrives, then the partial text.
  - An `error` shows the reason and a Retry button that calls `retry`.
  - "How am I doing?" sends "How am I doing so far? What should I focus on next?".
  - When `available` is false, the composer is disabled with the reason, and the chips still work.
  - The DOM text has no "Claude", "model" or "CLI".
- [ ] **Step 4: Build the panel and wire the workspace.**
  - The top-left section becomes the Interview panel. Problem card first, collapsible after the first candidate message. Then messages, auto-scrolling to the newest only when already at the bottom. Then the chips row and the composer pinned at the bottom.
  - Before every turn, the workspace calls `saveNow()` so the server reads the latest notes and drawing.
  - The check-in tick runs every 30 s with `shouldCheckIn`. It is skipped while the attempt is finished or conflicted.
  - New interviewer messages that aren't in view (panel collapsed, list scrolled up, or tab hidden) raise a sonner toast "Interviewer: <first 120 chars>" with an "Open" action. "Open" expands the side panel, scrolls to the message and focuses the composer. A dot shows on the side-panel toggle until the message is seen.
  - `changeRevealed` is still updated when a chip is used, so v1 counts stay right.
- [ ] **Step 5: Settings form.**
  - "Interviewer model": the same options and hint style as the evaluator model, default sonnet.
  - "Interviewer check-ins": Off, Occasional, Frequent, each with one line on what it does.
  - Tests: each saves via `saveSettingsRequest` with the right patch.
- [ ] **Step 6: Verify in a real browser.**
  - Port 3100, scratch `DATA_DIR`, real CLI with `interviewerModel: sonnet`. Run one short interview:
    - use one chip;
    - ask a free-form scale question and watch it stream;
    - argue for an alternative ("I'd use Cassandra instead of Postgres because …"): the interviewer engages on the merits;
    - set check-ins to frequent, write a little and draw, wait for one check-in, and see the toast with the panel collapsed;
    - reload mid-reply: the reply still arrives.
  - Screenshots under `docs/acceptance/v2/t3/`.
- [ ] **Step 7: Run all checks and commit.** `git commit -m "Interview panel: talk to the interviewer while you design, with check-ins"`

### Task 4: Fair grading with the conversation, transcript and debrief on the review page

**Files:**
- Modify:
  - `src/lib/evaluation/prompt.ts` (+ test)
  - `src/lib/evaluation/runner.ts` (+ tests)
  - `src/lib/evaluation/evidence.ts` (+ test)
  - `src/app/questions/[slug]/attempts/[attemptId]/review/page.tsx`
  - `src/lib/review/sections.ts` and `src/components/review/review-nav.tsx` (an "Interview" section)
  - `src/components/review/evaluation-panel.tsx` (only if needed to trigger a re-run from the debrief)
- Create:
  - `src/components/review/interview-transcript.tsx` + test
  - `src/components/review/debrief-panel.tsx` + test

**Interfaces:**
- Consumes:
  - Task 2's `getConversation`, the runner's debrief thread and the client helpers;
  - Task 3's `useConversation`, `MessageList` and `Composer`;
  - the existing evaluation start client in `src/lib/api/evaluation-client.ts`.
- Produces:
  - `EvaluationPromptInput` gains `interview: ChatMessage[]` (required, may be empty) and `debrief?: ChatMessage[]`.
  - `candidateText(graphText, notes, said?: string[])`: the candidate's interview messages are candidate text for the verbatim check.

- [ ] **Step 1: Prompt tests.**
  - With a non-empty `interview`, the prompt has an "Interview conversation" section, with the interviewer's lines as plain text and the candidate's in `<candidate_message>` blocks.
  - Its instructions include the four G4 rules from the spec, verbatim in meaning:
    - what was said counts and can be quoted;
    - assumptions stated or accepted by the interviewer set the scope;
    - defended choices are judged on their reasoning;
    - something addressed only after the interviewer pointed it out counts, and the reason says so.
  - With a `debrief`, a "Debrief after the previous evaluation" section appears, with the G5 rule: it corrects misreadings and judges validity arguments, and new design ideas raised only there never count as covered.
  - With an empty interview and no debrief, the prompt has no such sections.
  - The clarifying-questions line counts authored questions asked: `revealedClarifications` ∪ the `clarification` indices in the transcript.
- [ ] **Step 2: Evidence test.** A quote that appears only in a candidate interview message counts as verbatim. A quote from an interviewer message or the debrief does not.
- [ ] **Step 3: Runner.**
  - Starting an evaluation reads `interview.json` and, when it has messages, `debrief.json`, and passes them on.
  - Test with the fake evaluator: the recorded stdin contains a candidate interview message and a debrief message (add `FAKE_RECORD` support to `fake-claude-ok.mjs` if needed).
- [ ] **Step 4: Transcript on the review page.**
  - An "Interview" section, read-only, listing the interview thread (problem card omitted).
  - It is hidden when the thread is empty.
  - It has a review-nav entry.
- [ ] **Step 5: Debrief panel.**
  - Shown under the evaluation once an evaluation is done (`current` in `review/page.tsx`).
  - Title "Discuss with the interviewer", with one line saying you can challenge a gap or a score.
  - It uses `MessageList`, `Composer` and `useConversation` on the `debrief` thread.
  - When the debrief has at least one interviewer reply, a "Re-evaluate with this discussion" button starts an evaluation through the existing client (same behaviour as the panel's re-run, including its running state). The page then shows the new run as the evaluation panel already does.
  - Tests: it is hidden without an evaluation; the button appears only after a reply; the button calls the start-evaluation client.
- [ ] **Step 6: Verify in a real browser.**
  - Port 3100, scratch `DATA_DIR`, real CLI with sonnet as both evaluator and interviewer, to keep it quick.
  - Finish a short attempt that includes a conversation where the candidate justifies an alternative. Evaluate: the result quotes or credits the conversation.
  - Dispute one gap in the debrief, re-evaluate, and check that the new evaluation reflects the debrief where the argument was right.
  - Screenshots under `docs/acceptance/v2/t4/`.
- [ ] **Step 7: Run all checks and commit.** `git commit -m "Grading reads the interview; debrief on the review page with re-evaluation"`

### Task 5: Canvas assistant — Tidy up and Find gaps

**Files:**
- Create:
  - `src/lib/canvas/markers.ts` + test
  - `src/lib/canvas/tidy.ts` + `tidy.test.ts`
  - `src/lib/canvas/__fixtures__/messy-scene.json`
  - `src/lib/interview/gaps.ts` + test
  - `src/app/api/questions/[slug]/attempts/[attemptId]/gaps/route.ts`
  - `src/components/workspace/canvas-assistant.tsx`
  - `src/lib/api/gaps-client.ts`
- Modify:
  - `src/lib/canvas/layout.ts` (+ tests): extract a reusable box layout
  - `src/lib/canvas/extract.ts` (+ test): ignore markers
  - `src/lib/interview/prompt.ts` (+ test): `buildGapsPrompt`, `gapsJsonSchema`
  - `src/components/workspace/canvas.tsx` (pass `renderTopRightUI`)
  - `src/components/workspace/workspace.tsx` (render the assistant)
  - `src/lib/api/schemas.ts` if needed

**Interfaces:**
- Consumes: Task 1's `badgeBox`/`BADGE_SIZE` (keep marker placement clear of badges); Task 2's `getConversation`, settings' `interviewerModel`, the temp-cwd CLI pattern and `candidateBlock`; `runClaude` (structured).
- Produces:
  - `isMarker(el: unknown, all?: ReadonlyMap<string, unknown>): boolean`: true for `customData.sdlMarker === true`, and for text bound to a marker container.
  - `MARKER_STYLE` (stroke `#f08c00`, background `#fff3bf`, dashed).
  - `placeMarkers(markers: { anchorId: string | null; question: string }[], elements: readonly unknown[]): ExcalidrawElementSkeleton[]`:
    - one rectangle per marker, labelled `? ${question}`, `customData: { sdlMarker: true }`;
    - plus, for anchored markers, an arrow starting at the marker;
    - placement: the first free spot right of, below, above, then left of the anchor; unanchored markers stacked right of the drawing's bounds.
  - `bindMarkerArrows(converted: unknown[], anchors: Map<markerArrowId, anchorId>, elements: unknown[]): unknown[]`. After `convertToExcalidrawElements`, it sets each marker arrow's `endBinding` to its anchor and adds the arrow to the anchor's `boundElements` (bumping its version), so moving the anchor drags the arrow.
  - `layoutBoxes(nodes: { id: string; width: number; height: number; shape: "rectangle" | "ellipse" | "diamond" }[], edges: { from: string; to: string; label?: { width: number; height: number } }[], direction: "LR" | "TB"): { nodes: Record<string, { x: number; y: number; width: number; height: number }>; edges: { x: number; y: number }[][] }`. Edges are routed from boundary to boundary, ellipse ports included, as the reference layout does today. `layoutGraph` is rebuilt on it, and the existing layout tests stay green unchanged.
  - `tidyElements(elements: readonly unknown[]): unknown[] | null`:
    - returns the full new element list with moved elements copied (version +1, new `versionNonce`, `updated`), or null when the scene has no node;
    - the input is never mutated.
  - `findGaps(slug, id): Promise<{ markers: { anchorId: string | null; question: string }[] }>`, with `GapsBusyError` mapping to 409 and a finished attempt mapping to 409.
  - Route `POST …/gaps` → 200 `{ markers }`.
  - Client `findGapsRequest(slug, id)`.

- [ ] **Step 1: Extraction ignores markers.** Test: a scene with a component, a marker rectangle (with bound label) and a marker arrow bound to the component extracts exactly the component, with no edge, no loose arrow and no annotation from the marker. Implement.
- [ ] **Step 2: Layout refactor.** Extract `layoutBoxes` from `layoutGraph` and run `src/lib/canvas/layout.test.ts`, which must pass unchanged. Add a `layoutBoxes` test: three boxes in a chain LR give increasing x, and each edge's first and last points lie on their boxes' boundaries (±1).
- [ ] **Step 3: Tidy tests.** `messy-scene.json` is hand-written, with real Excalidraw 0.18 element fields. It contains:
  - 4 component shapes with bound labels, one of them an ellipse;
  - one generic rectangle labelled by a free text inside it;
  - 3 arrows bound at both ends (one with a bound label, one elbowed);
  - 1 arrow bound at one end;
  - 1 line-tool line;
  - 2 free texts (one within 40 units of a node, one far away);
  - 1 freedraw element;
  - 1 deleted element.
  Assertions:
  - The output has exactly the same element ids, and the deleted element is untouched.
  - No two node boxes overlap. Nodes connected by an edge are ordered left to right along the edge direction (source x < target x for an acyclic chain).
  - Every bound text keeps its `containerId` and sits inside its container.
  - Every both-ends arrow keeps both bindings. Its first point lies on the source's boundary and its last point on the target's (±2), and it is no longer elbowed.
  - The arrow label's centre is at the arrow's midpoint (±2).
  - The free text near a node moved by that node's delta. The one-end arrow moved by its node's delta.
  - The far free text, the line and the freedraw kept their relative arrangement and now lie entirely below the layout's bottom.
  - The layout's top-left equals the original drawing's top-left (±1).
  - Every moved element has `version` greater than before. The input array and objects are unchanged (deep-equal to a copy made before).
  - Tidying the output again changes no positions (idempotent within ±1).
- [ ] **Step 4: Implement `tidyElements`.** Nodes and edges are chosen by the same rules as `extractGraph` (export what you need from `extract.ts` instead of duplicating). Markers move with their anchor and are not nodes.
- [ ] **Step 5: Gap prompt and runner tests.**
  - The prompt lists the nodes as `N1…Nk` with kind and label, the connections, the notes (in candidate blocks), and the problem and key points as private context. It asks for at most 4 markers, each question ≤ 90 characters, phrased as an interviewer's nudge that does not name the component to add, skipping anything the notes or the conversation already cover, and an empty list when nothing important is missing.
  - `findGaps` with a fake CLI returning `{markers:[{anchor:"N2",question:"…"},{anchor:"N9",question:"…"},{anchor:null,question:"…"}]}` maps `N2` to that node's element id, maps the unknown `N9` to null, truncates questions over 90 characters and keeps at most 4.
  - A concurrent second call throws `GapsBusyError`.
  - A finished attempt throws a 409 error.
- [ ] **Step 6: Marker placement tests.**
  - A marker anchored to a node lands right of it when that is free, and below it when the right is occupied.
  - It never overlaps any existing element box or another marker.
  - The label starts with "? ".
  - Every created element has `customData.sdlMarker === true`.
  - `bindMarkerArrows` leaves the arrow with an `endBinding.elementId` equal to the anchor, and the anchor's `boundElements` containing the arrow.
- [ ] **Step 7: Assistant UI.**
  - `renderTopRightUI` shows "Tidy up" and "Find gaps" (with a spinner and "Looking for gaps…" while running), and "Clear ? notes" when any markers exist. None of them shows when the canvas is read-only or the attempt is finished.
  - Tidy calls `tidyElements` and then `api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY })`. It then fits the view to the content without zooming in past 100%, and toasts "Tidied up — Ctrl/⌘ Z to undo".
  - Find gaps:
    - first awaits the workspace's `saveNow()`, then calls the route;
    - removes old markers, adds the new ones as one history step, and toasts how many were added, or "No gaps spotted" when there are none;
    - when the route fails, toasts the reason.
- [ ] **Step 8: Verify in a real browser.**
  - Port 3100, scratch `DATA_DIR`, real CLI with sonnet. Draw a deliberately messy design of 6–8 components with arrows, labels and a note.
  - Tidy: screenshot before and after; Ctrl/⌘ Z restores. Tidy again: stable.
  - Find gaps: markers appear next to the right components, and dragging a component drags its marker arrow.
  - Finish and evaluate: the markers do not appear in the evaluation's diagram text.
  - Screenshots under `docs/acceptance/v2/t5/`.
- [ ] **Step 9: Run all checks and commit.** `git commit -m "Canvas assistant: tidy the diagram, mark gaps with ? notes"`

### Task 6: Documentation and full verification

**Files:**
- Modify: `README.md`, `docs/PROGRESS.md`, `docs/design.md`, `docs/rulings.md`.

- [ ] **Step 1: README.** Document what v2 adds and how to use it:
  - the interview panel, chips, check-ins and the settings;
  - "How am I doing?";
  - the debrief;
  - badges and Primary DB (Writes);
  - Tidy up and Find gaps.
  Also update the data-files list (`interview.json`, `debrief.json`) and the Docker section (conversation and gaps need `CLAUDE_CODE_OAUTH_TOKEN`, like evaluation). Keep the README's existing tone.
- [ ] **Step 2: Design and progress.**
  - `docs/design.md` gets a pointer to the v2 spec and the new Excalidraw class-name dependencies.
  - `docs/PROGRESS.md` gets a v2 section with the task checklist and the acceptance gate.
  - `docs/rulings.md` gets every v2 ruling copied verbatim from the SDD ledger.
- [ ] **Step 3: Full checks on a production build.**
  - `npm test && npm run typecheck && npm run lint && npm run content:check && npm run build`
  - Then `npm start -- -p 3101` with a scratch `DATA_DIR`. Open the dashboard, a workspace, a review, `/components` (41 components, Primary DB present) and `/settings`; each loads with no console errors.
- [ ] **Step 4: Commit.** `git commit -m "Document v2: interactive interview, debrief, recognisable components, canvas assistant"`
