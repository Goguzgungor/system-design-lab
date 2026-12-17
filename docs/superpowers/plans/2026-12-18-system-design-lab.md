# System Design Lab Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local Next.js app to practise system design interviews: dashboard of 40 questions, Excalidraw workspace with a component palette, compare with reference solutions, AI interviewer evaluation through the local `claude` CLI.

**Architecture:** Content is Markdown in `content/`, parsed by the existing `src/lib/content/` (constants, zod schemas, parser — done, tested). Runtime data is JSON/Markdown files under `data/` written by route handlers. The canvas is `@excalidraw/excalidraw` (client-only); component shapes carry `customData.componentId` so a scene can be read back as a graph. Evaluation spawns `claude -p` as a background job and stores the structured result.

**Tech Stack:** Next.js 16.5 (App Router, `cacheComponents: true`), React 19.3, TypeScript, Tailwind v4, shadcn/ui (base-nova, components already in `src/components/ui/`), `@excalidraw/excalidraw` 0.18.1, zod 4, yaml, gray-matter, react-markdown + remark-gfm, `@dagrejs/dagre`, lucide-react, vitest, tsx.

**Spec:** `docs/design.md` (read it first). Content format: `content/README.md`.

## Global Constraints

- Next.js here differs from older versions. Before writing Next code, read the relevant guide in `node_modules/next/dist/docs/` (route handlers, server/client components, `connection`, caching). `params` is a `Promise`.
- With `cacheComponents: true`, a server component that reads `data/` must `await connection()` (from `next/server`) first and render under a `<Suspense>` boundary; otherwise the data is frozen at build time. Content reads (`content/`) may stay static.
- Excalidraw is client-only: import through `next/dynamic(..., { ssr: false })` in a `"use client"` file; import `@excalidraw/excalidraw/index.css` once. Functions that need the DOM (`convertToExcalidrawElements`, `exportToSvg`, `serializeLibraryAsJSON`) are called only in client code. Pure logic (layout, extraction, skeleton building) lives in `src/lib/canvas/` and is unit-tested in Node.
- All mutations go through route handlers under `src/app/api/` (not server actions: scenes with pasted images exceed the server-action body limit).
- Data root: `process.env.DATA_DIR ?? path.join(process.cwd(), "data")`. Content root: `process.env.CONTENT_DIR ?? path.join(process.cwd(), "content")`. Tests point both at temp dirs or fixtures.
- Every path segment that comes from a request (`slug`, `attemptId`) is validated: slug `^[a-z0-9]+(-[a-z0-9]+)*$` and must exist in content; attempt id `^\d{8}-\d{6}-[a-z0-9]{4}$`. Invalid → 404.
- Writes are atomic: write `<file>.tmp-<random>` then `rename`.
- Category colours (Excalidraw open-color pastels; used by palette chips, canvas shapes and reference diagrams alike):
  edge `#a5d8ff`, compute `#b2f2bb`, cache `#ffc9c9`, database `#ffec99`, storage `#ffd8a8`, messaging `#d0bfff`, observability `#e9ecef`, external `#fcc2d7`; stroke `#1e1e1e`.
- Shapes: `database` and `storage` → `ellipse`; everything else → `rectangle` with `roundness: { type: 3 }`. Size 180×72 (ellipse 180×84). Label = component `name`, font size 16, `fontFamily` 5 (Excalifont).
- UI copy is English. No emojis in UI. Lint (`npm run lint`), typecheck (`npm run typecheck`), tests (`npm test`) and `npm run build` must pass at the end of every task.
- Run heavy commands with `nice -n 10`, one at a time. Do not leave `next dev` running after a task.
- Commit at the end of each task with a plain message (no trailers, no AI references).

## Review Focus

1. **Refresh or closing the tab mid-attempt** must not lose more than ~2 s of work: autosave debounced 1 s after any canvas/notes change, plus a flush on `visibilitychange` (hidden) and `pagehide` via `navigator.sendBeacon`. → Task 7 (test for the save queue's flush behaviour).
2. **A corrupt or half-written file in `data/`** (crash, manual edit) must not break the dashboard: the store skips unreadable attempts and logs a warning. → Task 2 test `listAttempts skips corrupt attempt.json`.
3. **`claude` missing, not logged in, timing out, or returning non-JSON** → evaluation status `error` with a readable message; the attempt stays usable and evaluation can be retried. → Task 9 tests with fake binaries.
4. **Messy canvases** — empty canvas, arrows bound at one end only, free text only, a component whose label text was deleted, components copied/pasted (duplicated `customData`) — extraction never throws and reports what it can. → Task 3 tests.
5. **Two tabs on the same attempt or a finished attempt reopened** — finished attempts are read-only (API rejects scene/notes writes with 409); in-progress saves carry `updatedAt` and the last write wins. → Task 4 test `PUT scene on finished attempt returns 409`.

---

### Task 1: Content loader and component styles

**Files:**
- Create: `src/lib/content/load.ts`, `src/lib/canvas/styles.ts`, `vitest.config.ts`, `src/test/empty.ts`
- Modify: `src/lib/content/constants.ts` (add `COMPONENT_NAME_BY_ID`), `src/lib/content/parse.ts` (`parseComponent` errors when `name` ≠ `COMPONENT_NAME_BY_ID[id]`)
- Test: `src/lib/content/load.test.ts` (fixtures in `src/lib/content/__fixtures__/content/` — one valid question copied from `parse.test.ts` style, two component files)

**Interfaces:**
- Consumes: `parseQuestion`, `parseComponent`, `Question`, `ComponentDoc` from `src/lib/content/parse.ts`; constants from `constants.ts`.
- Produces:
  - `import "server-only"` at top of `load.ts`.
  - `getContentDir(): string`
  - `getAllQuestions(): Promise<Question[]>` — sorted by difficulty (easy→hard) then title; files that fail to parse are skipped with `console.warn` (never throw).
  - `getQuestion(slug: string): Promise<Question | null>`
  - `getAllComponents(): Promise<ComponentDoc[]>` — sorted by category order of `COMPONENT_CATEGORIES`, then name.
  - `getComponent(id: ComponentId): Promise<ComponentDoc | null>`
  - `type QuestionSummary = Pick<Question, "slug" | "title" | "difficulty" | "category" | "tags" | "summary" | "timeLimitMinutes">` and `toSummary(q: Question): QuestionSummary`
  - `constants.ts`: `COMPONENT_NAME_BY_ID: Record<ComponentId, string>` — the names from the table in `content/README.md` (e.g. `"load-balancer": "Load Balancer"`, `monitoring: "Monitoring & Alerting"`). Canvas and diagram code use this constant; no name lookups through the loader.
  - `styles.ts` (pure, shared client/server): `CATEGORY_STYLE: Record<ComponentCategory, { background: string; label: string }>` (labels: "Edge", "Compute", "Cache", "Databases", "Storage", "Messaging", "Observability", "External"), `STROKE = "#1e1e1e"`, `shapeFor(category): "rectangle" | "ellipse"`, `SIZE_FOR(shape): { width: number; height: number }` with the values in Global Constraints.

- [ ] Step 1: install `server-only` (`npm i server-only`) and make vitest ignore it: add `vitest.config.ts` with `resolve.alias: { "server-only": path.resolve("src/test/empty.ts") }` and `@` → `src`.
- [ ] Step 2: write failing tests: `getAllQuestions` returns the fixture question with `graph.nodes.length === 5`; a broken fixture file (`broken.md`, missing sections) is skipped and does not throw; `getQuestion("nope")` → `null`; `getAllComponents()` order puts `edge` before `cache`; `shapeFor("database") === "ellipse"`.
- [ ] Step 3: run `npx vitest run src/lib/content` → FAIL.
- [ ] Step 4: implement with `fs/promises` reads of `<contentDir>/questions/*.md` and `<contentDir>/components/*.md` (skip files starting with `_`).
- [ ] Step 5: tests pass; lint + typecheck pass.
- [ ] Step 6: commit "Add content loader and component styles".

### Task 2: Attempt store

**Files:**
- Create: `src/lib/attempts/types.ts`, `src/lib/attempts/store.ts`, `src/lib/fs/atomic.ts`
- Test: `src/lib/attempts/store.test.ts`

**Interfaces:**
- Produces (`types.ts`):
  ```ts
  export const NOTE_SECTIONS = ["requirements", "estimation", "api", "dataModel", "deepDives"] as const;
  export type NoteSection = (typeof NOTE_SECTIONS)[number];
  export const NOTE_LABELS: Record<NoteSection, string> = { requirements: "Requirements", estimation: "Capacity Estimation", api: "API Design", dataModel: "Data Model", deepDives: "Deep Dives & Trade-offs" };
  export type AttemptStatus = "in-progress" | "finished";
  export interface Attempt {
    id: string; slug: string; status: AttemptStatus;
    createdAt: string; updatedAt: string; finishedAt?: string;   // ISO
    elapsedSeconds: number;
    notes: Record<NoteSection, string>;
    revealedClarifications: number[];
    selfCheck: Record<string, boolean>;                          // keyPointId → ticked
    evaluation?: EvaluationSummary;
  }
  export interface EvaluationSummary { status: "running" | "done" | "error"; startedAt: string; finishedAt?: string; error?: string; score?: number; verdict?: Verdict; model?: string }
  export type Verdict = "strong-no-hire" | "no-hire" | "hire" | "strong-hire";
  export interface StoredScene { elements: unknown[]; appState: Record<string, unknown>; files: Record<string, unknown> }
  ```
- Produces (`atomic.ts`): `writeFileAtomic(file: string, data: string): Promise<void>`, `readJson<T>(file: string): Promise<T | null>` (null when missing; throws `CorruptFileError` on bad JSON).
- Produces (`store.ts`, `import "server-only"`):
  - `getDataDir(): string`
  - `newAttemptId(now?: Date): string` → `YYYYMMDD-HHMMSS-xxxx` (local time, 4 chars `[a-z0-9]`)
  - `isValidAttemptId(id: string): boolean`
  - `createAttempt(slug: string, opts?: { fromAttemptId?: string }): Promise<Attempt>` — duplicating copies notes and scene, resets status/timer/evaluation/selfCheck.
  - `getAttempt(slug, id): Promise<Attempt | null>`
  - `listAttempts(slug?: string): Promise<Attempt[]>` — newest first; skips corrupt files with `console.warn`.
  - `updateAttempt(slug, id, patch: Partial<Pick<Attempt, "notes" | "elapsedSeconds" | "revealedClarifications" | "selfCheck">>): Promise<Attempt>` — throws `AttemptFinishedError` when finished and the patch touches `notes` or `elapsedSeconds` (selfCheck stays editable after finishing).
  - `finishAttempt(slug, id, elapsedSeconds: number): Promise<Attempt>`
  - `deleteAttempt(slug, id): Promise<void>`
  - `getScene(slug, id): Promise<StoredScene | null>`, `saveScene(slug, id, scene: StoredScene): Promise<void>` (throws `AttemptFinishedError` when finished)
  - `setEvaluationSummary(slug, id, summary: EvaluationSummary): Promise<Attempt>`
  - `attemptDir(slug, id): string` (for the evaluation module)
  - `type QuestionProgress = { slug: string; status: "not-started" | "in-progress" | "solved"; attempts: number; bestScore?: number; lastActivity?: string }` and `getProgress(): Promise<Record<string, QuestionProgress>>` — solved = any finished attempt.
  - Errors: `AttemptNotFoundError`, `AttemptFinishedError`, `CorruptFileError` (exported classes).
- Layout on disk: `data/attempts/<slug>/<id>/attempt.json`, `scene.excalidraw`.

- [ ] Step 1: failing tests (use `fs.mkdtemp` + `process.env.DATA_DIR`): create→get round-trip; `newAttemptId(new Date(2026, 11, 18, 2, 3, 4))` starts with `20261218-020304-`; duplicate copies notes and scene but `status === "in-progress"` and `elapsedSeconds === 0`; `listAttempts skips corrupt attempt.json` (write `{` into one file, expect the other attempt returned and no throw); `saveScene` on a finished attempt rejects with `AttemptFinishedError`; `updateAttempt` with `selfCheck` on a finished attempt succeeds; `getProgress` reports `solved` with `bestScore` from `evaluation.score`; `writeFileAtomic` leaves no `.tmp-` files.
- [ ] Step 2: run → FAIL. Step 3: implement. Step 4: run → PASS; lint/typecheck.
- [ ] Step 5: commit "Add file-based attempt store".

### Task 3: Canvas model — component elements, scene extraction, reference layout

**Files:**
- Create: `src/lib/canvas/skeletons.ts`, `src/lib/canvas/extract.ts`, `src/lib/canvas/layout.ts`, `src/lib/canvas/signals.ts`
- Test: `src/lib/canvas/extract.test.ts`, `src/lib/canvas/layout.test.ts`, `src/lib/canvas/signals.test.ts`

**Interfaces:**
- Consumes: `CATEGORY_STYLE`, `STROKE`, `shapeFor`, `SIZE_FOR`, `COMPONENT_NAME_BY_ID` (Task 1); `COMPONENT_CATEGORY_BY_ID`, `ComponentId`; `Graph`, `KeyPoint` (schemas).
- Produces:
  - `skeletons.ts` (pure; returns plain objects compatible with Excalidraw's `ExcalidrawElementSkeleton`, typed as such via `import type`):
    - `componentSkeleton(c: { id: ComponentId; name: string }, at: { x: number; y: number }, opts?: { elementId?: string; label?: string }): ExcalidrawElementSkeleton` — shape, size, colours per Global Constraints; `label: { text, fontSize: 16 }`; `customData: { componentId: c.id }`.
  - `layout.ts`:
    - `layoutGraph(graph: Graph): { nodes: Record<string, { x: number; y: number; width: number; height: number }>; width: number; height: number }` — dagre with `rankdir = graph.direction`, `nodesep: 60`, `ranksep: 110`, node sizes from `SIZE_FOR`.
    - `referenceSkeletons(graph: Graph): ExcalidrawElementSkeleton[]` — one component skeleton per node (element id = `ref-<node.id>`, label = `node.label ?? name`, with `"\n(" + note + ")"` appended when `node.note` is set), one arrow per edge with `start: { id: "ref-<from>" }`, `end: { id: "ref-<to>" }`, `label` when present, `strokeStyle: "dashed"` for dashed edges, `endArrowhead: "arrow"`.
  - `extract.ts` (pure, over the stored element JSON; ignore `isDeleted` elements):
    ```ts
    export interface ExtractedNode { elementId: string; componentId: ComponentId | null; label: string }  // label: bound text, else component name, else ""
    export interface ExtractedEdge { from: string; to: string; label: string; dashed: boolean }  // from/to = elementId
    export interface ExtractedGraph { nodes: ExtractedNode[]; edges: ExtractedEdge[]; looseArrows: { label: string; from?: string; to?: string }[]; annotations: string[] }
    export function extractGraph(elements: readonly unknown[]): ExtractedGraph
    export function graphToText(g: ExtractedGraph): string   // markdown used in the evaluation prompt
    ```
    Nodes: elements with `customData.componentId` (valid id) **and** generic shapes (rectangle/ellipse/diamond) that have bound text but no componentId (`componentId: null`, the user's own box). Edges: arrows whose `startBinding.elementId` and `endBinding.elementId` are both nodes. Annotations: text elements without `containerId`, plus arrow-bound text goes to the edge label, not annotations. `graphToText` lists nodes as `- [Cache] Redis (sessions)` (`[custom]` when null), edges as `- Redis (sessions) → Postgres primary (label) [async]` using node labels, then loose arrows, then annotations.
  - `signals.ts`: `keyPointHints(keyPoints: KeyPoint[], g: ExtractedGraph): Record<string, ComponentId[]>` — for each key point, the subset of its `signals` present among `g.nodes`.

- [ ] Step 1: failing tests for `extractGraph` with hand-written element JSON: (a) two components + bound arrow with bound label text → 1 edge with label; (b) arrow bound at one end → `looseArrows` length 1, no edge; (c) empty array → all lists empty; (d) component whose bound text was deleted → label falls back to the component name; (e) two elements with the same `customData` (pasted copy) → two nodes; (f) free text → `annotations`; (g) deleted elements ignored; (h) `graphToText` output contains `→`.
- [ ] Step 2: failing tests for `layoutGraph` (all nodes get finite coordinates; LR graph of a chain has increasing x) and `referenceSkeletons` (arrow count = edge count; arrow `start.id` = `ref-<from>`; dashed edge → `strokeStyle: "dashed"`); `keyPointHints` returns only present signals.
- [ ] Step 3: run → FAIL. Step 4: implement. Step 5: PASS; lint/typecheck.
- [ ] Step 6: commit "Add canvas model: component skeletons, extraction, reference layout".

### Task 4: Attempt API

**Files:**
- Create: `src/app/api/questions/[slug]/attempts/route.ts` (GET list, POST create `{ fromAttemptId?: string }`)
- Create: `src/app/api/questions/[slug]/attempts/[attemptId]/route.ts` (GET, PATCH `{ notes?, elapsedSeconds?, revealedClarifications?, selfCheck? }`, DELETE)
- Create: `src/app/api/questions/[slug]/attempts/[attemptId]/scene/route.ts` (GET, PUT `StoredScene`; also accept `POST` with the same body for `sendBeacon`)
- Create: `src/app/api/questions/[slug]/attempts/[attemptId]/finish/route.ts` (POST `{ elapsedSeconds }`)
- Create: `src/lib/api/http.ts` — `jsonError(status: number, message: string): Response`, `withAttemptErrors(fn)` mapping `AttemptNotFoundError`→404, `AttemptFinishedError`→409, zod errors→400.
- Test: `src/app/api/attempts.test.ts` — call the exported handlers directly with `new Request(...)` and `{ params: Promise.resolve({...}) }`, `DATA_DIR` and `CONTENT_DIR` (fixtures from Task 1) set to temp/fixture dirs.

**Interfaces:**
- Consumes: store (Task 2), `getQuestion` (Task 1).
- Produces: the routes above; responses are `Attempt` / `Attempt[]` / `StoredScene` JSON. Request bodies validated with zod (`notes` values strings ≤ 20 000 chars; `elapsedSeconds` int 0–86 400).

- [ ] Step 1: failing tests: POST create for unknown slug → 404; invalid attempt id `../x` → 404; create → PATCH notes → GET returns notes; `PUT scene on finished attempt returns 409`; POST scene (beacon) saves; DELETE removes.
- [ ] Step 2: FAIL → implement → PASS; lint/typecheck/build.
- [ ] Step 3: commit "Add attempt API".

### Task 5: App shell and Markdown rendering

**Files:**
- Modify: `src/app/layout.tsx` (metadata title "System Design Lab", `TooltipProvider`, `Toaster` from `@/components/ui/sonner`, theme class on `<html>`), `src/app/globals.css` (keep shadcn tokens)
- Create: `src/components/shell/app-sidebar.tsx` (nav: Dashboard `/`, Questions `/questions`, Components `/components`, Evaluations `/evaluations`, Settings `/settings`; collapsed to icons on narrow screens), `src/components/shell/theme-toggle.tsx` (light/dark/system, persisted in `localStorage`, no flash: inline script in layout sets the class before paint)
- Create: `src/components/markdown/markdown.tsx` (`<Markdown source={string} />` — react-markdown + remark-gfm, Tailwind typography-like styles written by hand, code blocks with language `graph` render `<GraphDiagram>`; other code blocks monospace)
- Create: `src/components/diagram/graph-diagram.tsx` (`"use client"`; props `{ graph: Graph | string }` — a YAML string is parsed with `parseGraphBlock(…, 2)`; builds `referenceSkeletons` → `convertToExcalidrawElements` → `exportToSvg` with `exportBackground: false`, theme-aware; shows a skeleton while loading and an inline error box for invalid YAML)

**Interfaces:**
- Consumes: Tasks 1, 3.
- Produces: `<Markdown source />`, `<GraphDiagram graph />`, `<AppSidebar />`, `<ThemeToggle />`.

- [ ] Step 1: implement; replace `src/app/page.tsx` with a placeholder using the shell.
- [ ] Step 2: verify in the browser (`npm run dev`, open `/`): sidebar renders, theme toggles without flash, a test page rendering a question's High-Level Design shows the diagram. Remove the test page afterwards.
- [ ] Step 3: lint/typecheck/build; commit "Add app shell, markdown and diagram rendering".

### Task 6: Dashboard, question list, question overview

**Files:**
- Create: `src/app/page.tsx` (dashboard), `src/app/questions/page.tsx`, `src/app/questions/[slug]/page.tsx`
- Create: `src/components/dashboard/stats-cards.tsx`, `src/components/dashboard/progress-by-category.tsx`, `src/components/dashboard/recent-activity.tsx`, `src/components/questions/question-table.tsx` (`"use client"`: search, filters for difficulty/category/status, sort; rows link to overview), `src/components/questions/difficulty-badge.tsx`, `src/components/questions/start-attempt-button.tsx` (`"use client"`: POST create, then `router.push` to the workspace)

**Interfaces:**
- Consumes: `getAllQuestions`, `toSummary` (Task 1), `getProgress`, `listAttempts` (Task 2), POST create (Task 4).
- Dashboard content: stat cards (solved / total, in progress, attempts, average evaluation score), solved-by-difficulty and by-category bars, "Continue" (latest in-progress attempt), "Recent evaluations" (latest 5 with score and verdict), and the full question table below. Status values: Not started / In progress / Solved (with best score).
- Question overview: title, difficulty, category, tags, time limit, the Problem section, "Start new attempt" button, previous attempts table (date, duration, status, score; actions: open, review, duplicate, delete with confirm dialog).

- [ ] Step 1: implement (pages that read attempts: `await connection()` inside a component under `<Suspense>`).
- [ ] Step 2: browser check with real content: filters work, statuses correct after creating an attempt via the button, empty states read well.
- [ ] Step 3: lint/typecheck/build; commit "Add dashboard and question pages".

### Task 7: Practice workspace

**Files:**
- Create: `src/app/questions/[slug]/attempts/[attemptId]/page.tsx` (server: loads question, attempt, scene, component docs; finished attempt → redirect to `/review`)
- Create: `src/components/workspace/workspace.tsx` (`"use client"` layout: top bar, left panel, canvas, collapsible)
- Create: `src/components/workspace/canvas.tsx` (Excalidraw wrapper, dynamic import with `ssr: false`; `initialData` from the stored scene; theme follows the app; `UIOptions` hides the export-to-link/collab bits; `onChange` feeds the save queue; `excalidrawAPI` kept in a ref)
- Create: `src/components/workspace/palette.tsx` (components grouped by category with colour chips and lucide icons by name from frontmatter, search by name/alias; each item `draggable`: on `dragstart` set `dataTransfer` `"application/vnd.excalidrawlib+json"` to `serializeLibraryAsJSON([{ id, status: "published", created: Date.now(), elements: convertToExcalidrawElements([componentSkeleton(...)]) }])` so Excalidraw inserts it at the drop point; click inserts at the viewport centre via `excalidrawAPI.updateScene` with `captureUpdate: CaptureUpdateAction.IMMEDIATELY`; hover tooltip shows the component's intro sentence)
- Create: `src/components/workspace/problem-panel.tsx` (Problem markdown; "Ask a clarifying question" reveals the next clarifying Q&A, persisted in `revealedClarifications`; "Show all")
- Create: `src/components/workspace/notes-panel.tsx` (tabs for `NOTE_SECTIONS`, textareas with Markdown placeholder hints)
- Create: `src/components/workspace/timer.tsx` (counts up from `elapsedSeconds`; shows remaining vs `timeLimitMinutes`, turns amber at 5 min left and red when over; pause/resume; pauses while the tab is hidden)
- Create: `src/lib/workspace/save-queue.ts` (pure, framework-free): `createSaveQueue({ save: (payload) => Promise<void>, beacon: (payload) => boolean, delayMs = 1000 })` → `{ push(payload), flush(): Promise<void>, flushWithBeacon(): void, state: "idle" | "pending" | "saving" | "error", subscribe(fn) }` — coalesces payloads (latest wins), retries once after 3 s on failure.
- Test: `src/lib/workspace/save-queue.test.ts` (fake timers): pushes within 1 s coalesce into one save with the latest payload; `flushWithBeacon` sends the pending payload synchronously through `beacon`; failed save sets `state = "error"` then retries.

**Interfaces:**
- Consumes: Tasks 1–4.
- Top bar: question title, difficulty badge, timer, save status ("Saved" / "Saving…" / "Unsaved — retrying"), "Finish" (confirm dialog; saves, POST finish, navigates to review). Keyboard: `Cmd/Ctrl+S` forces a save.
- Scene payload saved: `elements` (non-deleted), `appState` subset (`viewBackgroundColor`, `scrollX`, `scrollY`, `zoom`, `gridSize`), `files`.

- [ ] Step 1: write failing save-queue tests → implement → pass.
- [ ] Step 2: implement the workspace.
- [ ] Step 3: browser check: drag "Read Replica" from the palette onto the canvas → coloured ellipse labelled "Read Replica" at the drop point; click-to-add works; draw an arrow between two components; refresh → everything is back; notes and revealed clarifications persist; timer persists across refresh; Finish → review URL.
- [ ] Step 4: lint/typecheck/test/build; commit "Add practice workspace".

### Task 8: Review screen (compare + checklist + reference)

**Files:**
- Create: `src/app/questions/[slug]/attempts/[attemptId]/review/page.tsx`
- Create: `src/components/review/diagram-compare.tsx` (`"use client"`: two read-only Excalidraw instances (`viewModeEnabled`, `zenModeEnabled`) side by side — "Your design" from the stored scene, "Reference" from `referenceSkeletons(question.graph)`; toggle to stack vertically; each scrolls-to-fit on load)
- Create: `src/components/review/keypoint-checklist.tsx` (`"use client"`: each key point with weight badge (Essential/Expected/Nice to have), description, a checkbox persisted to `selfCheck` via PATCH, hint chips from `keyPointHints` ("Your diagram has: Cache"), and — when an evaluation exists — the evaluator's status and reason)
- Create: `src/components/review/reference-solution.tsx` (tabs: Requirements (functional + non-functional), Estimation, API & Data Model, Architecture (HLD markdown with diagram), Deep Dives, Trade-offs & Mistakes, Follow-ups; each rendered with `<Markdown>`)
- Create: `src/components/review/your-notes.tsx` (read-only notes by section)

**Interfaces:**
- Consumes: Tasks 1–5; evaluation summary/result types from Task 9 are optional props (render nothing when absent) — define the prop as `evaluation?: EvaluationResult` imported from `@/lib/evaluation/types` once Task 9 exists; until then omit it.
- Page layout: header (title, attempt date, duration vs limit, score badge if evaluated, "Edit as new attempt" = duplicate), Evaluation panel slot (filled in Task 10), diagrams, checklist + your notes side by side, reference solution.

- [ ] Step 1: implement; browser check with a finished attempt: both diagrams render, checklist persists, hints appear for components present.
- [ ] Step 2: lint/typecheck/build; commit "Add review screen".

### Task 9: Evaluation engine

**Files:**
- Create: `src/lib/evaluation/types.ts`, `src/lib/evaluation/schema.ts`, `src/lib/evaluation/prompt.ts`, `src/lib/evaluation/score.ts`, `src/lib/evaluation/claude-cli.ts`, `src/lib/evaluation/runner.ts`, `src/lib/evaluation/render.ts`, `src/lib/settings.ts`
- Create: `src/app/api/questions/[slug]/attempts/[attemptId]/evaluation/route.ts` (GET → `{ summary, result? }`; POST → start, 202)
- Create: `src/app/api/questions/[slug]/attempts/[attemptId]/followups/route.ts` (GET → `FollowUp[]`; POST `{ index, answer }` → graded `FollowUp`)
- Create: `src/app/api/evaluator/status/route.ts` (GET → `{ available: boolean; version?: string; error?: string }` via `claude --version`)
- Create: `src/app/api/settings/route.ts` (GET, PUT)
- Test: `src/lib/evaluation/*.test.ts`, fake CLIs in `src/lib/evaluation/__fixtures__/` (`fake-claude-ok.mjs` prints a valid JSON result, `fake-claude-bad.mjs` prints non-JSON, `fake-claude-slow.mjs` sleeps)

**Interfaces:**
- `types.ts`:
  ```ts
  export const DIMENSIONS = [
    { id: "requirements", label: "Requirements & scope" },
    { id: "estimation", label: "Capacity estimation" },
    { id: "api-data-model", label: "API & data model" },
    { id: "architecture", label: "High-level architecture" },
    { id: "scalability", label: "Scalability & performance" },
    { id: "reliability", label: "Reliability & fault tolerance" },
    { id: "tradeoffs", label: "Trade-off reasoning" },
  ] as const;
  export type DimensionId = (typeof DIMENSIONS)[number]["id"];
  export interface EvaluationResult {
    summary: string; verdict: Verdict;
    dimensions: { id: DimensionId; score: 1 | 2 | 3 | 4; justification: string }[];
    keyPoints: { id: string; status: "covered" | "partial" | "missing"; reason: string }[];
    strengths: string[];
    gaps: { title: string; detail: string; severity: "critical" | "major" | "minor" }[];
    validAlternatives: { title: string; detail: string }[];
    followUpQuestions: string[];
    score: number;            // computed in code, not by the model
    model: string; sessionId: string; createdAt: string; durationMs: number;
  }
  export interface FollowUp { index: number; question: string; answer?: string; grade?: { score: 1 | 2 | 3 | 4; feedback: string; idealAnswer: string }; answeredAt?: string }
  ```
- `schema.ts`: `evaluationJsonSchema` (JSON Schema object for `--json-schema`: everything in `EvaluationResult` except `score`, `model`, `sessionId`, `createdAt`, `durationMs`; `dimensions` exactly 7 items, `followUpQuestions` 3–5, `strengths` 1–5) and `followUpGradeJsonSchema`; zod mirrors `evaluationOutputSchema`, `followUpGradeSchema` to validate `structured_output`.
- `score.ts`: `computeScore(dimensions, keyPoints: KeyPoint[], coverage): number` = `round(100 × (0.5 × dimPct + 0.5 × kpPct))`, `dimPct = (mean(score) − 1) / 3`, `kpPct = Σ(weight × {covered: 1, partial: 0.5, missing: 0}) / Σ weight`; key points missing from the model's output count as missing.
- `prompt.ts`: `buildSystemPrompt(language: "en" | "tr"): string` (experienced interviewer at a large tech company; grade the candidate's design against the reference **and** accept valid alternatives listed under "Trade-offs and Alternatives" or otherwise sound; reference specific nodes/notes; never invent things the candidate did not draw or write; be direct and specific; when `tr`, write all free-text fields in Turkish but keep technical terms in English) and `buildEvaluationPrompt(input: { question: Question; graphText: string; notes: Record<NoteSection, string>; elapsedSeconds: number; revealedClarifications: number }): string` (sections: Question (title, difficulty, Problem); Reference solution (all sections; key points listed with id, weight, description); Candidate's design (`graphText`), Candidate's notes, time used vs limit; Instructions (fill the schema; key point ids must be the given ids; exactly one entry per dimension)). `buildFollowUpPrompt(fu: { question: string; answer: string }): string`.
- `claude-cli.ts`: `runClaude(opts: { prompt: string; systemPrompt?: string; jsonSchema: object; model: string; resumeSessionId?: string; timeoutMs?: number; cwd: string; bin?: string }): Promise<{ structured: unknown; sessionId: string; durationMs: number }>` — spawns `bin ?? process.env.CLAUDE_BIN ?? "claude"` with `["-p", "--safe-mode", "--tools", "", "--output-format", "json", "--model", model, "--json-schema", JSON.stringify(jsonSchema)]` plus `["--system-prompt", systemPrompt]` (new sessions) or `["--resume", id]`; prompt on stdin; default timeout 300 000 ms (kill → `ClaudeCliError("timed out after 5 minutes")`); non-zero exit, non-JSON stdout, `is_error: true` or missing `structured_output` → `ClaudeCliError` with the first 300 chars of stderr/result. `ENOENT` → `ClaudeCliError("claude CLI not found …")`.
- `runner.ts`: `startEvaluation(slug, attemptId): Promise<EvaluationSummary>` — rejects with `EvaluationRunningError` when `summary.status === "running"` and started < 10 min ago; writes summary `running`, then (not awaited) runs: load question + scene + notes → `extractGraph` → prompt → `runClaude` (cwd `data/.evaluator/`, created on demand; model and language from settings) → validate → compute score → write `evaluation.json`, `evaluation.md` (`renderEvaluationMarkdown`), `followups.json` (from `followUpQuestions`), summary `done` with score/verdict/model; on any error summary `error` with message. `getEvaluation(slug, id): Promise<EvaluationResult | null>`; `answerFollowUp(slug, id, index, answer): Promise<FollowUp>` (resumes `sessionId`, validates with `followUpGradeSchema`, saves).
- `render.ts`: `renderEvaluationMarkdown(r: EvaluationResult, question: Question): string`.
- `settings.ts`: `interface Settings { evaluatorModel: string; feedbackLanguage: "en" | "tr" }`, defaults `{ evaluatorModel: "opus", feedbackLanguage: "en" }`, stored in `data/settings.json`; `getSettings()`, `saveSettings(patch)`.

- [ ] Step 1: failing tests: `computeScore` (all 4s + all covered → 100; all 1s + all missing → 0; a mixed fixture → exact expected number); `buildEvaluationPrompt` contains every key point id and the graph text; `runClaude` with `fake-claude-ok.mjs` returns `structured` and `sessionId`, passes the prompt via stdin (fake echoes it back in the result), `fake-claude-bad.mjs` → `ClaudeCliError`, `fake-claude-slow.mjs` with `timeoutMs: 200` → timeout error, missing binary → "not found"; `startEvaluation` end-to-end with the ok fake (temp `DATA_DIR`, fixture content) writes `evaluation.json`, `evaluation.md`, `followups.json` and summary `done`; with the bad fake → summary `error`; a second start while running → `EvaluationRunningError`.
- [ ] Step 2: FAIL → implement → PASS; lint/typecheck/build.
- [ ] Step 3: manual check against the real CLI with a small attempt (model `sonnet` to keep it cheap): result validates and is saved.
- [ ] Step 4: commit "Add AI interviewer evaluation engine".

### Task 10: Evaluation UI, follow-ups, evaluations list, settings

**Files:**
- Create: `src/components/review/evaluation-panel.tsx` (`"use client"`: states — never run ("Ask the interviewer" button, evaluator availability from `/api/evaluator/status`, with a hint when unavailable), running (progress with elapsed seconds, polls GET every 2 s; survives reload), error (message + retry), done: score ring (0–100), verdict badge, summary, 7 dimension bars with justifications, strengths, gaps sorted by severity, valid alternatives)
- Create: `src/components/review/follow-ups.tsx` (`"use client"`: each follow-up question with a textarea, "Submit answer" → POST, shows grade, feedback and the ideal answer; answered ones are collapsible)
- Modify: review page (Task 8) to include both and pass `evaluation` to the checklist
- Create: `src/app/evaluations/page.tsx` (table of all evaluations newest first: question, date, score, verdict, model; links to review) and `src/app/settings/page.tsx` + `src/components/settings/settings-form.tsx` (evaluator model select: `opus`, `sonnet`, `fable`; feedback language: English / Türkçe; evaluator status line)

**Interfaces:**
- Consumes: Task 9 routes and types; Task 8 components.

- [ ] Step 1: implement; browser check with the real CLI (model `sonnet`): run an evaluation from the review page, reload mid-run (status persists), result renders, answer one follow-up.
- [ ] Step 2: lint/typecheck/build; commit "Add evaluation UI, follow-ups and settings".

### Task 11: Component library page

**Files:**
- Create: `src/app/components/page.tsx`, `src/components/library/component-card.tsx`

**Interfaces:**
- Consumes: `getAllComponents` (Task 1), `CATEGORY_STYLE` (Task 1), `<Markdown>` (Task 5).
- Content: grouped by category (anchor links), each card: icon, name, colour chip, aliases, examples, intro, and expandable When to use / Trade-offs / Interview tips; search box filters cards (client component wrapper).

- [ ] Step 1: implement; browser check.
- [ ] Step 2: lint/typecheck/build; commit "Add component library page".

### Task 12: Final verification and polish (controller)

- [ ] Full flow in the browser on real content: dashboard → question → start → design with ≥6 components and arrows → notes → finish → review → evaluation (real CLI) → follow-up → dashboard shows solved + score.
- [ ] `npm run content:check` → 0 errors; `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` all pass.
- [ ] README rewritten: what it is, `npm install`, `npm run dev`, requirements (`claude` CLI logged in), where data lives, how to add a question.
- [ ] Commit.
