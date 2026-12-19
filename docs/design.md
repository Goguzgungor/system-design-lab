# System Design Lab — design

Status: approved direction (owner said "no more questions, build it end to end", 2026-12-18).

## Intent

A personal practice platform for system design interviews. The owner (a senior
engineer / system architect) opens a well-known question, designs the solution on an
Excalidraw canvas by dragging real system components (load balancer, cache, read
replica, queue, …) and connecting them, writes short notes the way an interviewer
expects (requirements, estimates, API, data model), then compares the attempt with a
reference solution and gets interviewer-style feedback.

It is never sold and almost certainly never deployed: it runs on the owner's Mac
(`npm run dev` / `npm start`). It must still be genuinely useful and polished — this
is important to the owner's career.

## Goals

1. **Dashboard** — all questions (40 at launch) with difficulty, category, tags and
   status (not started / in progress / solved), filters and search; progress stats
   (solved count by difficulty and category, attempts, average evaluation score,
   recent activity); recent evaluations.
2. **Practice workspace** per question:
   - Problem statement; clarifying questions revealed one by one on request (like
     asking the interviewer).
   - Excalidraw canvas with a **component palette**: the 41 fixed components grouped
     by category, searchable, drag-and-drop (and click-to-add) onto the canvas. Each
     dropped component is a labelled, colour-coded Excalidraw shape that remembers
     its component type (`customData`), so the attempt can be read as a graph.
     Everything else Excalidraw offers (arrows, text, free drawing) keeps working.
   - Notes panel with the interview phases: Requirements, Capacity Estimation, API
     Design, Data Model, Deep Dives / Trade-offs (Markdown textareas).
   - Timer (question's time limit, can pause), autosave, manual save, "Finish".
3. **Compare** screen after finishing:
   - The user's diagram and the reference architecture side by side (the reference is
     drawn from the question's `graph` block with automatic layout, same visual style).
   - Key points checklist: the user ticks what they covered; component "signals" in
     their diagram give hints; the AI evaluation's verdict per key point shows next to it.
   - Full reference solution (all sections) rendered from Markdown, deep dives included.
4. **AI interviewer evaluation** — "Evaluate" sends the question, reference solution,
   the user's diagram as a graph (nodes, connections, labels, free text) and notes to
   the local Claude Code CLI (`claude -p`, the owner's subscription; no API key). It
   returns a structured verdict: per-dimension scores, per-key-point coverage, strengths,
   gaps, valid alternatives recognised, and follow-up questions. Saved as Markdown and
   JSON next to the attempt.
5. **Follow-up round** — the user answers the interviewer's follow-up questions in the
   app; each answer is graded in the same Claude session (`--resume`).
6. **Component library page** — every component's description, when to use,
   trade-offs and interview tips.
7. **History** — every attempt is kept; a question page lists previous attempts with
   their scores; any attempt can be reopened read-only or duplicated into a new attempt.

## Non-goals

Accounts, auth, payments, multi-user, deployment, mobile layout, collaboration,
cloud sync.

v2 (interactive interview, debrief, recognisable components, canvas assistant) is
specified in `docs/superpowers/specs/2026-12-19-v2-interactive-interview-design.md`;
this document describes v1 plus the Excalidraw dependencies listed in the Canvas row
below.

## Anti-goals (failure even if it "works")

- Marking a valid alternative design wrong because it differs from the reference.
- A canvas that is clumsier than plain Excalidraw.
- Shallow or incorrect reference solutions.
- Losing work (crash, refresh, closing the tab).

## Constraints and decisions

| Topic | Decision |
|---|---|
| Framework | Next.js 16.5 App Router, TypeScript, Tailwind v4, shadcn/ui (base-nova), `cacheComponents: true`. Read `node_modules/next/dist/docs/` before writing Next code — APIs differ from older versions. |
| Canvas | `@excalidraw/excalidraw` 0.18, client-only (`next/dynamic`, `ssr: false`), CSS `@excalidraw/excalidraw/index.css`. Upgrade check: the review's read-only panes hide Excalidraw's menus by its internal class names `.App-bottom-bar` and `.layer-ui__wrapper` (`src/components/review/read-only-canvas.tsx`). The workspace's component badges (`src/components/canvas/component-badges.tsx`) are portalled into the `.excalidraw` element and stacked with its `--zIndex-canvas` (1, after its canvases in the DOM): above `canvas.excalidraw__canvas.static` and the new-element canvas, below `canvas.interactive` (`--zIndex-interactiveCanvas`, 2: selection handles), the text editor `textarea.excalidraw-wysiwyg` (`--zIndex-wysiwyg`, 3) and `.layer-ui__wrapper` (`--zIndex-layerUI`, 4). Their dark colours copy Excalidraw's `THEME_FILTER` (`invert(93%) hue-rotate(180deg)`); read-only and inline diagrams get badges as SVG image elements, which Excalidraw draws through that filter (it counter-filters only raster images) (`src/lib/canvas/badges.ts`). v2 also relies on these Excalidraw internals, to re-check on an upgrade: the `.excalidraw` root element the badges are portalled into; the CSS variables `--zIndex-canvas`, `--zIndex-interactiveCanvas`, `--zIndex-wysiwyg` and `--zIndex-layerUI`; the canvas classes `excalidraw__canvas static` and `interactive`; the text editor class `excalidraw-wysiwyg`; and the `renderTopRightUI` slot that holds Tidy up, Find gaps and Clear ? notes. |
| Content | Markdown in `content/` (format: `content/README.md`), validated by `npm run content:check`; parsed by `src/lib/content/`. |
| Runtime data | Files under `data/` (git-ignored): `data/attempts/<slug>/<attemptId>/` with `attempt.json` (metadata, notes, timer, self-check), `scene.excalidraw` (Excalidraw JSON), `evaluation.json` + `evaluation.md`, `followups.json`, and (v2) `interview.json` and `debrief.json` (conversation threads), plus the optional `interview-seen.json` (the work as the interviewer last read it: a hint that lets a check-in tell what changed, safe to lose). Written by route handlers / server actions with `node:fs`. Atomic writes (write temp + rename). |
| Reference diagram | `graph` block → `@dagrejs/dagre` layout → Excalidraw elements via `convertToExcalidrawElements`, shown in view mode. |
| Evaluation | `claude -p --safe-mode --tools "" --output-format json --json-schema <schema> --system-prompt <interviewer prompt>`, cwd = an empty temp dir, model selectable (default `opus`), timeout 10 min (opus structured runs take 4–5 min). `structured_output` holds the result; `session_id` is stored for follow-ups (`--resume <id>`). Verified working on 2026-12-18. |
| Language | UI and content in English (interviews are in English). Evaluation feedback language is a setting: English (default) or Turkish. |
| Theme | Light and dark (system default); Excalidraw theme follows. |

## Architecture

```
content/                     Markdown: components/, questions/
data/                        runtime attempts (git-ignored)
src/lib/content/             constants, zod schemas, parser (pure), loader (server-only, cached)
src/lib/canvas/              component palette definitions, element factory, scene → graph extraction, reference graph → elements
src/lib/attempts/            attempt store (fs), types
src/lib/evaluation/          prompt builder, JSON schema, claude CLI runner, markdown renderer
src/app/                     routes (below)
src/components/              UI (dashboard, workspace, compare, markdown, ui/ = shadcn)
scripts/check-content.ts     content validator
```

Routes:

| Route | Purpose |
|---|---|
| `/` | Dashboard |
| `/questions` | Full question list with filters (may be part of `/`) |
| `/questions/[slug]` | Question overview: problem, previous attempts, start new attempt |
| `/questions/[slug]/attempts/[attemptId]` | Practice workspace (editable while in progress) |
| `/questions/[slug]/attempts/[attemptId]/review` | Compare + evaluation + follow-ups |
| `/components` | Component library |
| `/evaluations` | All evaluations, newest first |
| `/api/...` | Route handlers for attempts (create, save scene/notes, finish), evaluation, follow-ups |

## Scene → graph extraction (what the evaluator sees)

From the Excalidraw elements: component shapes (`customData.componentId`) become
nodes (type + label text); arrows bound at both ends become edges (with their label
text); arrows bound to one or no shape are reported as loose; free text elements and
unbound frames are passed as annotations. The evaluator also receives the notes.
The same extraction powers the "signals" hints on the key-points checklist.

## Component shapes

How a component looks on the canvas says what it is, before its label is read (`src/lib/canvas/styles.ts`).
The same look is used by the editor, the read-only and review canvases, reference diagrams, the palette's
swatches and the library's cards. It applies to shapes as they are placed. Saved drawings are never
rewritten, so shapes drawn earlier keep their look; only the badge is added at render time.

- **Shape and hue: the category.** Databases and storage are ellipses, everything else is a box. Each
  category has its own hue, taken from Excalidraw's palette (open-color). Every pair of categories is at
  least 13 apart (CIEDE2000) in light and in dark, where Excalidraw inverts the canvas. External is
  neutral grey with a dashed outline, which reads as "outside our system". It used to be a pale pink
  only 7 away from Cache's; it is now 18 or more away.
- **Tone and corners: the type within its category.** Each hue comes in three tones: light, base and
  deep (open-color shades 1, 2 and 3). Base is the category's colour in the palette's legend and on the
  key-point dots. Types usually drawn side by side differ by two tone steps, or by one step plus a corner
  or outline cue: Scheduler and Worker; Relational Database and Search Index.
  Square corners mark network and messaging plumbing (DNS, CDN, Load Balancer, Message Queue, Event
  Stream); every other box has Excalidraw's adaptive rounded corners.
- **Hollow: the user's device.** Client sits outside our system, so it has no tone. Its fill is white,
  which is the canvas's own colour in either theme, so it reads as an outline.
- **Outline: the role.** Bold (stroke 4) marks the primary that takes the writes. Dashed marks a copy
  (Read Replica) or something outside our system (External Service). Dotted marks something consulted
  beside the request path rather than a hop or a store of record on it: an index derived from the
  records (Search Index, Geospatial Index, Vector Database), DNS, a Rate Limiter. Everything else is solid
  (stroke 2).
- **Edge, pair by pair.** The edge has six types on four fills (hollow, light, base, deep), and every pair
  of them differs by two cues. A fill difference of 15 or more (CIEDE2000, in both themes) counts as two
  tone steps and is a difference by tone alone. A difference of 7 or more counts as one step and needs a
  second cue: corners or outline. The two pairs on one tone, DNS and API Gateway, and CDN and Rate
  Limiter, differ by both corners and outline. Client and DNS, which used to differ only by their
  corners, now differ by all three: hollow against base, rounded against square, solid against dotted.

| Category | Hollow | Light | Base | Deep |
|---|---|---|---|---|
| Edge (blue) | Client | Load Balancer (square) | API Gateway; DNS (square, dotted) | CDN (square); Rate Limiter (dotted) |
| Compute (green) | | Auth Service, Notification Service, ID Generator, Coordination Service, Scheduler, Workflow Engine | Application Server, Microservice, WebSocket Server | Background Worker, Serverless Function, ML Model Server |
| Cache (red) | | | Cache | |
| Databases (yellow) | | Search Index, Geospatial Index, Vector Database (dotted) | Relational Database, Sharded Database, Primary DB (Writes) (bold), Read Replica (dashed) | Key-Value Store, Document, Wide-Column, Graph and Time-Series Databases |
| Storage (orange) | | | Object Storage | Data Warehouse |
| Messaging (violet) | | Stream Processor | Message Queue (square), Change Data Capture | Event Stream (square), Batch Processor |
| Observability (cyan) | | | Monitoring & Alerting | Log Aggregation |
| External (grey, dashed) | | | External Service | |

**Badge.** Every component shape carries a badge: the type's icon in the category's accent colour on a
white disc, 36 scene units across (18 px at 50% zoom), with the icon filling 72% of it. A box's badge is
centred on its top-left corner. An ellipse's badge sits just outside its outline at the upper left, where
the label's room comes close to the outline. In palette-placed shapes and in all 40 reference diagrams
(both directions), the badge stays clear of every label line and every other shape (tests in
`badges.test.ts`). It was not made larger for that reason: at 38–40 units, badges would reach the first
line of two-line labels in the reference diagrams' 140-wide boxes.

**Labels never break inside a word.** A palette-placed shape is sized so that its name wraps only
between words. When the candidate edits a component's label, the editor widens the shape about its
middle, as its own undoable step, if a word would otherwise break between its letters ("Elasticsear /
ch"). Arrows bound to the shape move with its outline. A label that is opened and closed again with
its text unchanged leaves the shape as it was, so looking at an old shape never resizes it. No shape is
widened past 480 units; an unbreakable run longer than that is left to Excalidraw
(`src/lib/canvas/label-fit.ts`).

## Evaluation rubric

Dimensions, each scored 1–4 (1 = missing, 2 = weak, 3 = solid, 4 = excellent) with a
one-paragraph justification:

1. Requirements and scope
2. Capacity estimation
3. API and data model
4. High-level architecture
5. Scalability and performance
6. Reliability and fault tolerance
7. Trade-off reasoning

Plus: per key point `covered | partial | missing` with a reason; strengths; gaps
ordered by importance; alternatives the candidate used that are valid; 3–5 follow-up
questions; an overall verdict (`strong no hire | no hire | hire | strong hire`) at the
level of the question's difficulty, and a 0–100 score computed in code from the
dimension scores and key-point coverage (weights from the keypoints block).

## Question catalog (40)

| # | slug | title | diff | category |
|---|---|---|---|---|
| 1 | url-shortener | Design a URL Shortener | easy | fundamentals |
| 2 | pastebin | Design Pastebin | easy | fundamentals |
| 3 | rate-limiter | Design a Distributed Rate Limiter | easy | infrastructure |
| 4 | unique-id-generator | Design a Distributed Unique ID Generator | easy | infrastructure |
| 5 | leaderboard | Design a Real-Time Gaming Leaderboard | easy | data |
| 6 | notification-system | Design a Notification System | medium | messaging |
| 7 | web-crawler | Design a Web Crawler | medium | data |
| 8 | search-autocomplete | Design Search Autocomplete (Typeahead) | medium | data |
| 9 | twitter | Design Twitter / X | medium | social |
| 10 | instagram | Design Instagram | medium | social |
| 11 | chat-system | Design a Chat System (WhatsApp) | medium | messaging |
| 12 | proximity-service | Design a Proximity Service (Yelp) | medium | location |
| 13 | nearby-friends | Design Nearby Friends | medium | location |
| 14 | metrics-monitoring | Design a Metrics Monitoring and Alerting System | medium | infrastructure |
| 15 | hotel-reservation | Design a Hotel Reservation System | medium | commerce |
| 16 | ticketmaster | Design an Event Ticketing System (Ticketmaster) | medium | commerce |
| 17 | job-scheduler | Design a Distributed Job Scheduler | medium | infrastructure |
| 18 | top-k-heavy-hitters | Design Top-K Trending (Heavy Hitters) | medium | data |
| 19 | food-delivery | Design a Food Delivery Platform (DoorDash) | medium | location |
| 20 | online-judge | Design an Online Judge (LeetCode) | medium | productivity |
| 21 | live-comments | Design Live Comments for Live Streams | medium | social |
| 22 | flash-sale | Design a Flash Sale System | medium | commerce |
| 23 | dropbox | Design Dropbox / Google Drive | medium | productivity |
| 24 | youtube | Design YouTube | medium | media |
| 25 | online-auction | Design an Online Auction (eBay) | medium | commerce |
| 26 | dating-app | Design a Dating App (Tinder) | medium | location |
| 27 | uber | Design a Ride-Hailing Service (Uber) | hard | location |
| 28 | google-maps | Design Google Maps (Navigation) | hard | location |
| 29 | distributed-message-queue | Design a Distributed Message Queue (Kafka) | hard | infrastructure |
| 30 | distributed-key-value-store | Design a Distributed Key-Value Store | hard | infrastructure |
| 31 | object-storage | Design Object Storage (S3) | hard | infrastructure |
| 32 | stock-exchange | Design a Stock Exchange | hard | commerce |
| 33 | digital-wallet | Design a Digital Wallet | hard | commerce |
| 34 | payment-system | Design a Payment System | hard | commerce |
| 35 | collaborative-editor | Design a Collaborative Editor (Google Docs) | hard | productivity |
| 36 | video-conferencing | Design Video Conferencing (Zoom) | hard | media |
| 37 | llm-inference-platform | Design an LLM Inference Platform (ChatGPT) | hard | ai |
| 38 | distributed-email | Design an Email Service (Gmail) | hard | productivity |
| 39 | ad-click-aggregation | Design Ad Click Event Aggregation | hard | data |
| 40 | cdn | Design a Content Delivery Network | hard | infrastructure |

Adding a question later = adding one Markdown file that passes `content:check`.

## Left to the builder

Visual design details (within: clean, dense dashboard; calm colours; category colours
consistent between palette, canvas shapes and reference diagram), exact component
shape style on the canvas, keyboard shortcuts, empty states, toasts.
