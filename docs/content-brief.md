# Brief for content writers

You are writing learning content for **System Design Lab**, a personal practice app
for system design interviews. The reader is a senior engineer / system architect
preparing for interviews at large tech companies. After designing a system on a
canvas, they open your reference solution to compare; an AI interviewer also grades
their attempt against your key points and alternatives. Your content is the ground
truth of the product, so accuracy and depth matter more than anything else.

Project root: the repository root (the folder with `package.json`).

## Read first

1. `content/README.md` — the exact file format (frontmatter, section headings and
   order, the `graph` and `keypoints` YAML blocks, the fixed component ids, lengths).
2. `docs/design.md` — what the app does with the content (skim).

## Quality bar

- Technically correct, current (2026) industry practice. Concrete numbers: QPS,
  storage, latency targets, cache sizes, partition counts — show the arithmetic.
- Explain *why*: every design choice is tied to a requirement or a number.
- Deep dives cover the parts interviewers actually push on for this specific problem
  (hot keys, consistency, ordering, idempotency, fan-out, failure handling, …), compare
  2–3 options, and say which one the reference picks and why.
- Key points describe problems solved, not products, so that a different valid design
  can still satisfy them. Add `signals` only when a component's presence is a
  reasonable hint.
- "Trade-offs and Alternatives" must name genuinely valid alternative designs; the
  evaluator relies on it to avoid marking good alternatives wrong.
- The reference `graph`: typically 8–16 nodes; labels name concrete roles or
  technologies ("Fan-out Workers", "Kafka: ride-events", "Postgres primary"); dashed
  edges for async flows. It must match the High-Level Design text.
- Write in your own words. Do not reproduce text from books, courses, blogs or
  websites. No URLs. No company-confidential claims.
- Plain, precise English. No filler, no hype, no emojis.

## Process

1. Write each assigned file to the path given in your assignment.
2. Validate: from the project root run
   `nice -n 10 npm run -s content:check -- <slug-or-id> [...]`
   and fix every `error`. Fix word-count warnings too (stay inside the range).
3. Re-read your file once as a demanding interviewer would: wrong numbers,
   contradictions between sections, graph not matching the text, vague deep dives.
   Fix what you find and re-run the check.

## Rules

- Only create or edit the files in your assignment. Do not touch any other file.
- Do not run git, do not install packages, do not start servers.
- Keep commands light (`nice -n 10`); run one at a time.

## Final report (your last message)

For each file: path, word count, node count, check result (must be 0 errors), and
anything you were unsure about (one line each). Nothing else.
