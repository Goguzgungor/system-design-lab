# Content format

All learning content lives in Markdown files in this folder. The app reads them at
runtime; `npm run content:check` validates every file against the rules below.

```
content/
  components/<id>.md        one file per draggable component (the palette)
  questions/<slug>.md       one file per interview question, with its reference solution
```

Language: English. Audience: a senior engineer preparing for system design
interviews at large tech companies. Write the way a strong staff engineer explains
things to a peer: precise, concrete numbers, no filler, no marketing tone.
Do not copy text from books, courses or websites; write it in your own words.
Do not include URLs.

---

## Components — `content/components/<id>.md`

The file name is the component id. Allowed ids and their categories are fixed (see
"Component ids" at the end); do not invent new ids.

```markdown
---
id: read-replica
name: Read Replica
category: database
shortLabel: Replica
icon: database-backup
aliases: [replica, follower, secondary, read-only copy]
examples: [PostgreSQL streaming replica, MySQL replica, Aurora reader]
---

One or two sentences: what it is.

## When to use
- bullet list of situations that call for it

## Trade-offs
- what it costs and what can go wrong (e.g. replication lag, stale reads)

## Interview tips
- what interviewers listen for when you add it; common follow-up questions
```

Frontmatter rules:
- `id`: must equal the file name and be one of the fixed ids.
- `name`: display name (Title Case).
- `category`: must match the category of the id in the fixed table.
- `shortLabel`: at most 14 characters; shown on small canvas boxes.
- `icon`: a lucide icon name in kebab-case (e.g. `database`, `server`, `hard-drive`,
  `globe`, `shield`, `zap`, `layers`, `radio`, `cpu`, `clock`, `bell`, `search`,
  `map-pin`, `split`, `network`, `activity`, `scroll-text`, `key-round`, `fingerprint`,
  `hash`, `workflow`, `cloud`, `box`, `send`, `message-square`, `brain`, `chart-line`).
- `aliases`: lowercase words people use for it.
- `examples`: real technologies.

Body sections, in this order: intro paragraph, `## When to use`, `## Trade-offs`,
`## Interview tips`. 120–300 words in total.

---

## Questions — `content/questions/<slug>.md`

The file name is the slug. One file holds the question as the candidate sees it and
the reference solution shown after the attempt.

### Frontmatter

```yaml
---
slug: url-shortener
title: Design a URL Shortener
difficulty: easy            # easy | medium | hard
category: fundamentals      # one of the question categories below
tags: [hashing, caching, read-heavy, key-value]
summary: One sentence the dashboard card shows (max 160 characters).
timeLimitMinutes: 45        # 35 for easy, 45 for medium, 60 for hard
---
```

Question categories: `fundamentals`, `social`, `messaging`, `location`, `media`,
`commerce`, `data`, `infrastructure`, `productivity`, `ai`.

### Body sections (exact headings, this order)

1. `## Problem` — what the interviewer says at the start: 2–4 short paragraphs,
   deliberately a little vague, like a real interview. No hints at the solution.
2. `## Clarifying Questions` — 5–8 bullets, each `**Question?** Answer/assumption.`
   These are revealed only on request, so phrase the answers as the interviewer's.
3. `## Functional Requirements` — bullets; mark out-of-scope items with "(out of scope)".
4. `## Non-Functional Requirements` — bullets with concrete targets (latency p99,
   availability, consistency model, durability, scale).
5. `## Capacity Estimation` — assumptions and back-of-the-envelope math: QPS (avg and
   peak), storage per year, bandwidth, memory for caching. Show the arithmetic.
6. `## API Design` — the main endpoints in a ```http``` or ```text``` block, with a
   one-line note per endpoint where useful.
7. `## Data Model` — tables or documents with key fields, primary/partition keys,
   indexes, and which database type holds them and why.
8. `## High-Level Design` — a walkthrough of the main read and write paths, then
   exactly one ```graph``` block (format below) for the reference architecture.
9. `## Deep Dives` — 3–5 `###` subsections on the hard parts of this problem
   (e.g. "Generating unique short codes", "Hot keys"). Each explains the options,
   compares them, and states which one the reference design picks and why.
   A deep dive may include its own ```graph``` block to show a sub-flow.
10. `## Key Points` — exactly one ```keypoints``` block (format below), 6–10 points.
11. `## Trade-offs and Alternatives` — bullets naming designs that differ from the
    reference but are still valid, and when each would be the better choice. The
    evaluator uses this so that a valid alternative is not marked wrong.
12. `## Common Mistakes` — 4–8 bullets of what candidates often get wrong.
13. `## Follow-up Questions` — 5–8 questions an interviewer asks after the main
    design, each followed by a short ideal answer in the form
    `- **Question?** Answer.`

Length: easy 1,500–2,500 words; medium 2,500–4,000; hard 3,500–5,500.

### The `graph` block

YAML inside a fenced block with the language `graph`. It describes the reference
architecture; the app lays it out and draws it in Excalidraw style.

````markdown
```graph
title: Reference architecture
direction: LR            # LR (left→right, default) or TB (top→bottom)
nodes:
  - id: client           # unique within the block, kebab-case
    type: client         # one of the fixed component ids
    label: Web / Mobile  # optional; defaults to the component name
  - id: lb
    type: load-balancer
  - id: api
    type: app-server
    label: URL Service
    note: stateless, autoscaled   # optional, short (≤ 40 chars)
  - id: cache
    type: cache
    label: Redis (code → URL)
  - id: db
    type: kv-store
    label: DynamoDB (urls)
edges:
  - from: client
    to: lb
    label: HTTPS          # optional, short (≤ 30 chars)
  - from: lb
    to: api
  - from: api
    to: cache
    label: read-through
  - from: api
    to: db
  - from: db
    to: cache
    label: async populate
    style: dashed         # optional: solid (default) | dashed (async / background)
```
````

Rules: 5–22 nodes; every edge endpoint must be a node id in the block; no duplicate
node ids; `type` must be a fixed component id. Use labels to name concrete
technologies or roles ("Fan-out Worker", "Kafka: tweets"). Use `dashed` edges for
asynchronous flows (queues, CDC, background jobs).

### The `keypoints` block

YAML list inside a fenced block with the language `keypoints`. These are the ideas a
strong answer must contain; the compare screen shows them as a checklist and the
evaluator grades against them.

````markdown
```keypoints
- id: unique-code-generation
  title: Collision-free short code generation
  description: >
    Codes come from a counter/ID range allocator or a hash with collision checks,
    encoded in base62; 7 characters give 62^7 ≈ 3.5 trillion codes.
  weight: 3                  # 1 = nice to have, 2 = expected, 3 = essential
  signals: [id-generator, kv-store]   # optional: component ids whose presence hints coverage
- id: read-heavy-caching
  title: Cache the hot redirects
  description: >
    Reads outnumber writes ~100:1; a cache (and optionally a CDN) in front of the
    store serves most redirects.
  weight: 3
  signals: [cache, cdn]
```
````

Rules: 6–10 points; unique kebab-case ids; `weight` 1–3; at least 3 points with weight
3; `signals` only contain fixed component ids. Key points describe *what problem is
solved and why*, not a specific product, so alternative solutions can satisfy them
(e.g. "Read scaling" can be met by a cache or by read replicas).

---

## Component ids (fixed)

| id | name | category |
|---|---|---|
| client | Client | edge |
| dns | DNS | edge |
| cdn | CDN | edge |
| load-balancer | Load Balancer | edge |
| api-gateway | API Gateway | edge |
| rate-limiter | Rate Limiter | edge |
| app-server | Application Server | compute |
| service | Microservice | compute |
| worker | Background Worker | compute |
| scheduler | Scheduler | compute |
| serverless-function | Serverless Function | compute |
| websocket-server | WebSocket Server | compute |
| auth-service | Auth Service | compute |
| notification-service | Notification Service | compute |
| id-generator | ID Generator | compute |
| ml-model | ML Model Server | compute |
| workflow-engine | Workflow Engine | compute |
| coordination | Coordination Service | compute |
| cache | Cache | cache |
| sql-db | Relational Database | database |
| primary-db | Primary DB (Writes) | database |
| read-replica | Read Replica | database |
| sharded-db | Sharded Database | database |
| kv-store | Key-Value Store | database |
| document-db | Document Database | database |
| wide-column-db | Wide-Column Database | database |
| graph-db | Graph Database | database |
| time-series-db | Time-Series Database | database |
| search-index | Search Index | database |
| geo-index | Geospatial Index | database |
| vector-db | Vector Database | database |
| object-storage | Object Storage | storage |
| data-warehouse | Data Warehouse | storage |
| message-queue | Message Queue | messaging |
| event-stream | Event Stream | messaging |
| stream-processor | Stream Processor | messaging |
| batch-processor | Batch Processor | messaging |
| cdc | Change Data Capture | messaging |
| monitoring | Monitoring & Alerting | observability |
| logging | Log Aggregation | observability |
| third-party-api | External Service | external |

Component categories: `edge`, `compute`, `cache`, `database`, `storage`, `messaging`,
`observability`, `external`.
