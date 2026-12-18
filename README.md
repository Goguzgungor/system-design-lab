# System Design Lab

A personal, local-only Next.js app for practising system design interviews. It runs
on this Mac and nothing else: no accounts, no deployment, no hosted services.

The practice loop:

1. Pick a question (40 of them, filterable by difficulty, category and tag).
2. Work in the timed workspace: an Excalidraw canvas with a component palette
   (drag or click to add load balancers, caches, queues, ...), notes per interview
   phase (requirements, capacity estimation, API, data model, deep dives), and
   clarifying questions you reveal one at a time.
3. Finish. The review screen shows your diagram next to the reference diagram, a
   key-point self-check, and the reference solution in tabs.
4. Optionally run the AI interviewer evaluation: a 0-100 score, a verdict, 7 rubric
   dimensions, gaps, and follow-up questions you can answer and get graded on.

The design spec is `docs/design.md`.

## Requirements

- Node.js. There is no `engines` field or `.nvmrc`; the project was built with
  Node 24 (v24.13.0). npm comes with it.
- For evaluations only: the Claude Code CLI (`claude`) installed, on the PATH, and
  logged in (run `claude` once interactively). Evaluations run through the CLI with
  tools disabled, on the Claude subscription. The app holds no API key.

Everything else (practice, review, history) works without the CLI.

## Run it

```
npm install
npm run dev                      # http://localhost:3000
```

Or a production build:

```
npm run build && npm start       # http://localhost:3000
```

For another port: `npm run dev -- -p 3001` (or `npm start -- -p 3001`).

Routes:

| Route | What it is |
|---|---|
| `/` | Dashboard: progress stats, recent evaluations, question cards |
| `/questions` | Full question list with filters and search |
| `/questions/[slug]` | Question overview, previous attempts, start a new attempt |
| `/questions/[slug]/attempts/[attemptId]` | Practice workspace (read-only once finished) |
| `.../review` | Side-by-side comparison, key points, reference solution, evaluation, follow-ups |
| `/components` | Component library: what each component is, when to use it, trade-offs |
| `/evaluations` | All evaluations, newest first |
| `/settings` | Evaluator model (opus, sonnet or fable) and feedback language (English or Türkçe) |

## Where data lives

Runtime data is plain files under `DATA_DIR`, which defaults to `./data` in the
directory the server is started from. It is git-ignored (`/data/` in `.gitignore`),
so it is never committed. Back it up by copying the folder; reset by deleting it.

```
data/
  settings.json                  evaluator model and feedback language
  attempts/<question-slug>/<attemptId>/
    attempt.json                 metadata, notes, timer, key-point self-check
    scene.excalidraw             the Excalidraw canvas (JSON)
    evaluation.json              structured evaluation result and status
    evaluation.md                the same evaluation as readable Markdown
    followups.json               follow-up questions, your answers, their grading
  .evaluator/                      empty working directory the claude CLI runs in
```

The attempt id looks like `20261218-143005-k3x9` (local date, time, random suffix).
Files are written atomically (temp file, then rename), and a corrupt or hand-edited
evaluation/follow-up file is ignored with a warning rather than crashing the page.

## Environment variables

Set them in the shell that starts the server; there is no `.env` loading of its own
(Next.js reads `.env.local` as usual, and `.env*` is git-ignored).

| Variable | Default | Meaning |
|---|---|---|
| `DATA_DIR` | `./data` | Where attempts, evaluations and `settings.json` live |
| `CONTENT_DIR` | `./content` | Where the question and component Markdown lives |
| `CLAUDE_BIN` | `claude` | Path or name of the Claude Code CLI |
| `CLAUDE_TIMEOUT_MS` | `300000` | Per-call timeout of the CLI (5 minutes); positive integer |

The tests use fake CLIs, so they never call the real one.

## How evaluation runs

"Evaluate" builds a prompt from the question, the reference solution, your diagram
(extracted as a graph: nodes, connections, labels, free text) and your notes. It runs
`claude -p --safe-mode --tools "" --output-format json --model <model> --json-schema <schema>`
with the prompt on stdin and `DATA_DIR/.evaluator/` as the working directory. The
structured answer is validated, scored in code, and written next to the attempt as
`evaluation.json` and `evaluation.md`. Each follow-up answer you submit is graded by
resuming the same CLI session (`--resume <session id>`).

## Questions

Content is Markdown in `content/`: `content/questions/<slug>.md` (40 files) and
`content/components/<id>.md` (the fixed palette of 40 components). The complete format
is `content/README.md`; the short version for a question file:

- Front matter: `slug` (equals the file name), `title`, `difficulty`
  (easy, medium, hard), `category` (fundamentals, social, messaging, location, media,
  commerce, data, infrastructure, productivity, ai), `tags`, `summary` (max 160
  characters), `timeLimitMinutes` (35 easy, 45 medium, 60 hard).
- Thirteen `##` sections, exactly these headings in this order: Problem, Clarifying
  Questions, Functional Requirements, Non-Functional Requirements, Capacity
  Estimation, API Design, Data Model, High-Level Design, Deep Dives, Key Points,
  Trade-offs and Alternatives, Common Mistakes, Follow-up Questions.
- High-Level Design contains exactly one fenced `graph` block (YAML): `title`,
  `direction` (LR or TB), `nodes` (`id`, `type`, optional `label` and `note`) and
  `edges` (`from`, `to`, optional `label`, optional `style: dashed`). 5-22 nodes;
  `type` must be one of the fixed component ids.
- Key Points contains exactly one fenced `keypoints` block (YAML list), 6-10 points,
  each with `id`, `title`, `description`, `weight` (1 nice to have, 2 expected,
  3 essential; at least three of weight 3) and optional `signals` (component ids
  whose presence on the canvas hints the point is covered).
- Follow-up Questions: `- **Question?** Short ideal answer.`
- Length targets: easy 1,500-2,500 words, medium 2,500-4,000, hard 3,500-5,500.

Validate after every edit (it checks all files, or only the ones you name):

```
npm run content:check
npm run content:check -- url-shortener
```

It prints one line per file and a final `N error(s), M warning(s)`.

## Development

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` / `npm start` | Production build and server |
| `npm test` | Vitest, single run |
| `npm run lint` | ESLint |
| `npm run typecheck` | `next typegen` then `tsc --noEmit` |
| `npm run content:check` | Validate `content/` |

Layout: `src/lib/content/` (parser, schema, constants), `src/lib/canvas/` (palette,
scene to graph, graph to Excalidraw), `src/lib/attempts/` (file store),
`src/lib/evaluation/` (prompt, CLI runner, schema, scoring), `src/app/` (routes and
API handlers), `scripts/check-content.ts`. Next.js here is a newer version than most
docs describe; read `node_modules/next/dist/docs/` before changing Next code
(see `AGENTS.md`).

## Troubleshooting

- **"claude CLI not found" or evaluator unavailable.** Install Claude Code and make
  sure `claude` is on the PATH of the shell that started the server, or set
  `CLAUDE_BIN` to its full path. If it is installed but fails with a login message,
  run `claude` once in a terminal and log in. `claude --version` should work.
- **Evaluation times out.** The default limit is 5 minutes; raise `CLAUDE_TIMEOUT_MS`
  and restart the server.
- **An evaluation stays "running" after the server restarted.** The job died with the
  server. A "running" status older than 10 minutes is treated as stale, after which
  the attempt can be evaluated again; until then, wait.
- **Port 3000 is in use.** Start on another port (`npm run dev -- -p 3001`) or stop
  the other process (`lsof -i :3000`).
- **Work seems missing.** Check that the server was started from the same directory
  as before, or set `DATA_DIR` to an absolute path; a different working directory
  means a different `./data`.
