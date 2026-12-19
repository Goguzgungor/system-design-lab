# System Design Lab

A personal, local-only Next.js app for practising system design interviews. It runs
on your own machine and nothing else: no accounts, no deployment, no hosted services.
The quickest start is Docker (see [Run it in Docker](#run-it-in-docker)):

```
git clone https://github.com/Goguzgungor/system-design-lab.git
cd system-design-lab
docker compose up -d --build     # then open http://localhost:3000
```

The practice loop:

1. Pick a question (40 of them, filterable by difficulty, category and tag).
2. Work in the timed workspace: an Excalidraw canvas with a component palette
   (drag or click to add load balancers, caches, queues, ...), notes per interview
   phase (requirements, capacity estimation, API, data model, deep dives), and
   clarifying questions you reveal one at a time.
3. Finish. The review screen shows your diagram next to the reference diagram, a
   key-point self-check, and the reference solution in tabs. A finished attempt with
   a drawing or notes counts as **Solved**; a question with attempts but none of
   those is **Attempted**. An empty finished attempt is labelled "Finished · empty"
   (finishing one warns you first).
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
npm run dev                      # http://localhost:3000 (next dev -H 127.0.0.1)
```

Or a production build:

```
npm run build && npm start       # http://localhost:3000 (next start -H 127.0.0.1)
```

For another port: `npm run dev -- -p 3001` (or `npm start -- -p 3001`).

Both bind to 127.0.0.1; open the app as `localhost` or `127.0.0.1`. The API answers
403 JSON to cross-site requests and to any Host other than localhost, 127.0.0.1 or
`[::1]`, so LAN use (`-H 0.0.0.0`) is not supported.

In production mode `/components` and the question pages are prerendered at build time
(revalidated every 15 minutes). After editing `content/` under `npm start`, run
`npm run build` and restart the server to see it. Attempt, review and evaluation
pages read `DATA_DIR` per request and need nothing.

Routes:

| Route | What it is |
|---|---|
| `/` | Dashboard: progress stats, recent evaluations, question cards |
| `/questions` | Full question list with filters and search |
| `/questions/[slug]` | Question overview, previous attempts, start a new attempt |
| `/questions/[slug]/attempts/[attemptId]` | Practice workspace; a finished attempt's URL redirects to `.../review` (no read-only workspace) |
| `.../review` | Side-by-side comparison, key points, reference solution, evaluation, follow-ups |
| `/components` | Component library: what each component is, when to use it, trade-offs (search covers the card text) |
| `/evaluations` | All evaluations, newest first |
| `/settings` | Evaluator model (opus, sonnet or fable, with guidance on each) and feedback language (English or Türkçe) |

## Run it in Docker

`Dockerfile` and `compose.yaml` run the production build in a container, so the app
can be started from Docker Desktop instead of a terminal:

```
docker compose up -d --build     # first time, and after any code or content change
```

Then open http://localhost:3000. After that the `system-design-lab` container shows
up in Docker Desktop; start and stop it there. It has `restart: unless-stopped`, so
it comes back by itself whenever Docker Desktop starts, until you stop it.

- The port is published on 127.0.0.1 only; the server listens on 0.0.0.0 inside
  the container, and the API's localhost Host check still applies.
- `./data` is mounted as `DATA_DIR`, so Docker and `npm run dev` share the same
  attempts. Don't run both on port 3000 at once.
- `content/` is baked into the image; rebuild after editing it.
- `TZ` defaults to `Europe/Istanbul` (attempt ids and times use local time); set
  your own in the shell, e.g. `TZ=Europe/Berlin docker compose up -d`.
- Evaluations: the image has the Claude Code CLI, but it needs your own Claude
  login, and a login stored on the host (on macOS, in the Keychain) can't be shared
  with the container. Run `claude setup-token` once on the host (it needs a Claude
  subscription) and put the token it prints in a `.env.docker` file next to
  `compose.yaml` (git-ignored, kept out of the image by `.dockerignore`):

  ```
  CLAUDE_CODE_OAUTH_TOKEN=<token>
  ```

  then `docker compose up -d`. Without it everything except evaluations works; an
  evaluation fails with "Not logged in". CLI sessions live in the `claude-state`
  volume, so follow-up grading survives a container restart.

## Where data lives

Runtime data is plain files under `DATA_DIR`, which defaults to `./data` in the
directory the server is started from. It is git-ignored (`/data/` in `.gitignore`),
so it is never committed. Back it up by copying the folder; reset by deleting it.

```
data/
  settings.json                  evaluator model and feedback language
  attempts/<question-slug>/<attemptId>/
    attempt.json                 metadata, notes, timer, key-point self-check
                                 (optional sceneSavedBy, finishedEmpty)
    scene.excalidraw             the Excalidraw canvas (JSON)
    evaluation.json              structured evaluation result and status
    evaluation.md                the same evaluation as readable Markdown
    followups.json               follow-up questions, your answers, their grading
  .evaluator/                      empty working directory the claude CLI runs in
```

The attempt id looks like `20261218-143005-k3x9` (local date, time, random suffix).
Files are written atomically (temp file, fsync, then rename), and a corrupt or
hand-edited evaluation/follow-up file is ignored with a warning rather than crashing
the page. A corrupt `attempt.json` makes the workspace show "Not saved: Corrupt data
file ...: fix or remove it" and stop retrying. `sceneSavedAt` strictly increases, and
deleting a question's last attempt removes its empty folder.

## Environment variables

Set them in the shell that starts the server; there is no `.env` loading of its own
(Next.js reads `.env.local` as usual, and `.env*` is git-ignored).

| Variable | Default | Meaning |
|---|---|---|
| `DATA_DIR` | `./data` | Where attempts, evaluations and `settings.json` live |
| `CONTENT_DIR` | `./content` | Where the question and component Markdown lives |
| `CLAUDE_BIN` | `claude` | Path or name of the Claude Code CLI |
| `CLAUDE_TIMEOUT_MS` | `600000` | Per-call timeout of the CLI (10 minutes; an opus evaluation takes about 4-5); positive integer |

The tests use fake CLIs and never call the real one: before any test loads, a setup
file (`src/test/setup.ts`) points `CLAUDE_BIN` at a path where nothing exists and
`DATA_DIR` at a throwaway folder in the OS temp folder, and teardowns put those back,
so a test that sets neither fails instead of calling `claude` or writing to `./data`.

## How evaluation runs

"Evaluate" builds a prompt from the question, the reference solution, your diagram
(extracted as a graph: nodes, connections, labels, free text) and your notes. It runs
`claude -p --safe-mode --tools "" --output-format json --model <model> --json-schema <schema> --system-prompt <interviewer prompt>`
with the prompt on stdin and `DATA_DIR/.evaluator/` as the working directory. The
structured answer is validated, scored in code, and written next to the attempt as
`evaluation.json` and `evaluation.md`. Each follow-up answer you submit is graded in
the background by resuming the same CLI session (`--resume <session id>`, plus
`--system-prompt-snapshot off` so the current prompt and feedback language apply), one
answer at a time. The grading is recorded in `followups.json` with your answer, so the
page shows it as grading after a reload and updates by itself when the grade lands; a
second submit of an answer being graded is refused (409) and never starts another CLI
call.
The interviewer's text renders as Markdown, and follow-ups answer in the current
feedback language. `CLAUDE_TIMEOUT_MS` bounds a run.

Quotes shown as "You wrote" are checked verbatim against your notes and diagram;
otherwise they appear as the interviewer's paraphrase. "The interviewer found nothing
on this" is the interviewer's claim; the app cannot check an absence. Every "Held back
by" item is checked in code against the key points and the written gaps, and one that
neither backs is left out. Depth that neither a key point nor the rubric asks for is
listed as "Beyond the bar": the interviewer is told not to count it against you, but
the dimension scores (and the 0–100 score computed from them) are the model's, and the
code does not adjust them.

Recovery: the previous score stays visible (and counts) while a re-run is running or
after it fails ("· previous N"), and the previous evaluation stays readable
(collapsed) during a re-run. After a server restart a stuck run, or a stuck follow-up
grading, shows as failed at once; a failed grading keeps your answer to submit again.
A timeout names the model and hints at a faster one; "Check again" re-checks the CLI
status; follow-ups have "Answer again". "Run again" replaces the result and your
follow-up answers once the new run succeeds.

The review page has a sidebar rail, a sticky section nav with linkable sections,
Focus (remembered) and Full view, "Legible view" and "Fit whole drawing" for the
canvases (the reference keeps its authored direction), chips and gaps that link to
`/components`, and a clarifying-questions line.

## The workspace

- The timer runs only while the workspace tab is visible, and toasts at 5 minutes
  left and at 0.
- Ctrl/⌘ `\` hides or shows the interview and notes panel (remembered).
- Palette hover cards link to `/components#<id>`; new shapes land to the right of
  the style panel.
- Unsaved work is kept as a draft in the tab (sessionStorage) for 7 days. "Unsaved —
  retrying" means keep the tab open; closing or reloading asks first.
- Two tabs on one attempt: the stale tab shows "Changed in another tab — reload to
  continue" and its drawing is read-only (notes still save). If it has its own
  drawing edits it offers "Copy my version" (a new attempt with the drawing, notes,
  clarifications and elapsed time), and Reload asks before discarding them.

## Questions

Content is Markdown in `content/`: `content/questions/<slug>.md` (40 files) and
`content/components/<id>.md` (the fixed palette of 41 components). The complete format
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

It honours `CONTENT_DIR`, prints one line per file and a final `N error(s), M warning(s)`.
It also flags a bold line followed directly by a numbered list that starts at 2 or
more (it would render as a run-on paragraph).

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
- **Evaluation times out.** The default limit is 10 minutes; raise `CLAUDE_TIMEOUT_MS`
  and restart the server.
- **An evaluation stays "running" after the server restarted.** It should not: a run
  started by a previous server process shows as failed at once, and a run older than
  the timeout plus a minute does too. Evaluate again.
- **Port 3000 is in use.** Start on another port (`npm run dev -- -p 3001`) or stop
  the other process (`lsof -i :3000`).
- **Work seems missing.** Check that the server was started from the same directory
  as before, or set `DATA_DIR` to an absolute path; a different working directory
  means a different `./data`.

## License

MIT, see [LICENSE](LICENSE).
