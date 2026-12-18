---
slug: online-judge
title: Design an Online Judge (LeetCode)
difficulty: medium
category: productivity
tags: [sandboxing, untrusted-code, job-queue, autoscaling, leaderboard, contests, isolation]
summary: Let millions of users run and submit code against hidden tests, judge it safely and fairly in sandboxes, and rank 100k contestants live.
timeLimitMinutes: 45
---

## Problem

We are building a coding practice site. Users pick a problem, write a solution in the
browser in the language of their choice, run it against the examples, and submit it.
The system runs the code against hidden test cases and tells the user whether it was
accepted, and if not, why.

Every weekend we also host a timed contest where everyone solves the same problems at
the same time and sees a live ranking.

Design the backend for this.

## Clarifying Questions

- **How many users and how much code do they run?** About 3 million daily active users. They trigger around 15 million executions per day: 10 million "Run" (examples or custom input) and 5 million "Submit" (hidden tests).
- **How big are contests?** Up to 100,000 participants, 90 minutes, 4 problems. Most of them start in the same minute and many submit in the last ten minutes.
- **Which languages?** About 20, including C++, Java, Python, Go, JavaScript and Rust. New ones are added a few times a year.
- **How fast should a verdict come back?** Typically within 3 seconds; p99 under 10 seconds normally and under 30 seconds at contest peak.
- **What do problems and tests look like?** About 3,000 problems, each with up to a few hundred hidden test cases; tests average 20 MB per problem, a few reach 1 GB.
- **What does the leaderboard rank by?** Problems solved, then penalty: time of each accepted submission from contest start plus 5 minutes per earlier rejected attempt on that problem. It should update within about 10 seconds.
- **Anything else in scope?** No discussion forums, editorials, payments or plagiarism detection for now.

## Functional Requirements

- Browse problems; view the statement, examples, limits and starter code per language.
- Run code against the examples or custom input and see output, errors and timing.
- Submit code; get a verdict (Accepted, Wrong Answer, Time Limit Exceeded, Memory Limit Exceeded, Runtime Error, Compile Error, Output Limit Exceeded) with runtime, memory and, outside contests, the first failing test.
- View submission history per problem and solved status per user.
- Contests: register, submit during the time window, live leaderboard with penalties, final standings.
- Rejudge submissions when a problem's tests change.
- Plagiarism detection, forums, editorials, ratings (out of scope).

## Non-Functional Requirements

- **Security:** user code can never escape its sandbox, reach the network, read hidden tests or other users' data, or affect other submissions. This outranks everything else.
- **Fairness:** the same code gets the same verdict and a stable runtime (within ~5%) regardless of load or which host judges it.
- **Latency:** verdict p50 ≤ 3 s, p99 ≤ 10 s; contest peak p99 ≤ 30 s. Problem pages p99 < 200 ms.
- **Durability:** an acknowledged submission is never lost and is always eventually judged.
- **Availability:** 99.9% for the site; 99.95% during contests.
- **Leaderboard freshness:** ≤ 10 s from verdict to updated rank.
- **Cost:** judging capacity scales down outside contests.

## Capacity Estimation

**Reads.** 3M DAU × 10 problem views = 30M/day ≈ 350/s, ~1k/s at peak. Statements
change rarely and are served from a CDN.

**Executions, normal day.** 15M ÷ 86,400 ≈ 175/s average; daily peak ~3× ≈ 520/s.

**Executions, contest.** 100k participants × (~8 submits + ~20 runs) = 2.8M executions
in 5,400 s ≈ 520/s average; start and final-minutes peaks around 3× ≈ 1,500/s. With
background traffic, size for **2,000 executions/s**.

**CPU.** A run is mostly compile plus a few small tests ≈ 1 CPU-second; a submit
compiles and runs up to a few hundred tests, stopping at the first failure ≈ 3 CPU-seconds.
With runs outnumbering submits 2:1, the average is (2 × 1 + 3) ÷ 3 ≈ 1.7, call it 2
CPU-seconds. Peak: 2,000 × 2 = 4,000 busy cores; at 70% target utilization ≈ 5,700
cores. One sandbox per physical core on 48-core hosts with SMT off ≈ 120 judge hosts
at contest peak, ~30 on a normal day.

**Storage.**

- Submissions: 5M/day × ~2 KB (compressed source plus metadata) ≈ 10 GB/day ≈ 3.6 TB/year.
- Runs are not stored durably: results live in Redis for 15 minutes; at contest peak ~1,400 runs/s × 900 s × 3 KB ≈ 4 GB.
- Test data: 3,000 × 20 MB ≈ 60 GB, small enough to cache on every judge host's local NVMe.

**Status polling.** Only users with a pending execution poll, about 4 polls each with
backoff: 2,000/s × 4 ≈ 8k reads/s at peak, served from Redis.

**Leaderboard.** 100k contestants refreshing every 30 s ≈ 3.3k reads/s; ~500 accepted
or rejected contest submissions/s at peak update scores.

## API Design

```http
GET  /v1/problems?difficulty=&tag=&cursor=
GET  /v1/problems/{slug}                    # statement, examples, limits, starter code

POST /v1/problems/{slug}/runs               { language, source, customInput? }
  → 202 { runId }
POST /v1/problems/{slug}/submissions        Idempotency-Key: <uuid>
  { language, source, contestId? }
  → 202 { submissionId, status: "PENDING" }
GET  /v1/submissions/{id}                   # status, verdict, runtimeMs, memoryKb, passed/total
GET  /v1/runs/{id}
GET  /v1/users/me/submissions?problem=&cursor=

POST /v1/contests/{id}/register
GET  /v1/contests/{id}/leaderboard?page=1   # cached 5 s
GET  /v1/contests/{id}/leaderboard/me       # own rank, score, per-problem cells

# internal
JudgeJob (queue message): { submissionId, kind, problemId, testVersion,
                            language, source, limits, priority, enqueuedAt }
POST /internal/submissions/{id}/result      { judgeAttemptId, verdict, runtimeMs, memoryKb, failedTest }
```

Submit returns immediately; the client polls with backoff (0.5 s, 1 s, 1 s, 2 s, …).
The idempotency key prevents a double-click from creating two contest attempts, which
would cost a penalty. The source travels in the queue message (capped at 64 KB) so
judges never read the submissions database.

## Data Model

**Postgres: problems and contests** (single primary, read replicas; small, relational,
read-heavy):

- `problems`: `problem_id`, `slug`, `statement`, `time_limit_ms`, `memory_limit_mb`,
  per-language time multipliers, `checker_type` (exact, token, float, special),
  `checker_ref`, `signature` (for generated drivers), starter code per language,
  `test_version`, `tests_manifest_ref`.
- `contests`: `contest_id`, `start_at`, `end_at`, problem list, scoring rule.
- `contest_attempts`: PK `(contest_id, user_id, problem_id, submission_id)`;
  `submitted_at`, `verdict`. One row per judged contest submission; the key makes
  event processing idempotent.
- `contest_cells`: PK `(contest_id, user_id, problem_id)`; `first_ac_at`,
  `rejected_before_ac`.
- `contest_scores`: PK `(contest_id, user_id)`; `solved`, `penalty_s`. Source of truth
  for standings.

**Postgres: submissions**, sharded by `user_id` (8 shards). Write volume is modest
(~60/s average, ~500/s at contest peak); sharding is for the 3.6 TB/year growth.
`submission_id` is a time-ordered 64-bit id with the shard number embedded, so a
lookup by id goes straight to its shard. Columns: `user_id`, `problem_id`,
`contest_id`, `language`, `source`, `status` (PENDING, JUDGING, DONE), `verdict`,
`runtime_ms`, `memory_kb`, `passed`, `total`, `failed_test`, `test_version`,
`idempotency_key`, `created_at`, `judged_at`. Index `(user_id, problem_id, created_at
DESC)`; unique `(user_id, idempotency_key)`. A
`user_problem_status` table holds solved / attempted flags for the problem list.

**Object storage:** `tests/{problem_id}/v{n}/` with input files, expected outputs and a
manifest of checksums.

**Redis:** `status:{id}` (status and verdict, TTL 1 day; runs TTL 15 min) and one sorted
set per contest, `lb:{contest_id}`.

## High-Level Design

**Problem pages.** Statements and assets come from the CDN, which falls back to the
Problem Service and its Postgres. Nothing on this path touches judging.

**Submit path.** The Submission Service assigns the submission id, records the server
receive time (the contest timestamp), and in one transaction on the user's shard inserts
the row as PENDING plus an outbox row. It writes `status:{id}` to Redis and returns 202.
A relay publishes the outbox row as a JudgeJob to the queue for its class (contest,
submit or run) within about 100 ms, so an acknowledged submission is never stranded by a
crash between the insert and the publish. Runs skip the database and are enqueued
directly.

**Judging.** Judge hosts pull jobs by priority. A host runs one microVM per physical
core, restored from a snapshot that already contains every language toolchain. For a
job the agent:

1. Ensures the problem's test version is in the local NVMe cache (downloaded from object storage and checksum-verified on a miss).
2. Compiles the source inside the VM with compile limits (10 s, 1 GB, no network).
3. Runs each test inside a nested sandbox with CPU, memory, process and output limits, streams the input in, and returns the output to the host agent. Expected outputs never enter the VM.
4. Checks each output on the host with the problem's checker and stops at the first failure.
5. Reports the result to the Submission Service and discards the VM; a fresh one is restored from the snapshot.

**Result path.** The Submission Service writes the verdict with a conditional update
(only if not already DONE for this judge attempt) and an outbox row in the same
transaction, then updates Redis; a relay publishes the outbox row to Kafka, so the
leaderboard never misses a verdict. Clients see the verdict on their next poll.

**Contest path.** The Contest Service consumes verdict events for contest
submissions, records the attempt, recomputes the affected (user, problem) cell and the
user's total in Postgres, and updates the contest's sorted set in Redis. Leaderboard pages are read
from Redis and cached for 5 s.

**Scaling.** Queue age per class feeds the autoscaler, which also pre-scales the
judge fleet before scheduled contests.

```graph
title: Online judge
direction: LR
nodes:
  - id: client
    type: client
    label: Browser (code editor)
  - id: cdn
    type: cdn
    label: CDN (assets, statements)
  - id: gw
    type: api-gateway
    label: API Gateway (auth, rate limits)
  - id: problems
    type: service
    label: Problem Service
  - id: pdb
    type: sql-db
    label: Postgres (problems, contests, scores)
  - id: subs
    type: service
    label: Submission Service
  - id: sdb
    type: sharded-db
    label: Postgres shards (submissions by user)
  - id: queue
    type: message-queue
    label: "Judge queues: contest > submit > run"
  - id: judges
    type: worker
    label: Judge hosts (microVM sandboxes)
    note: one VM per core, tests on NVMe
  - id: tests
    type: object-storage
    label: "S3: test data (versioned)"
  - id: redis
    type: cache
    label: "Redis: verdict status, leaderboards"
  - id: kafka
    type: event-stream
    label: "Kafka: verdict-events"
  - id: contest
    type: service
    label: Contest Service (scoring)
  - id: metrics
    type: monitoring
    label: Metrics + judge autoscaler
edges:
  - from: client
    to: cdn
    label: assets, statements
  - from: cdn
    to: problems
    label: origin
  - from: client
    to: gw
    label: submit, poll
  - from: gw
    to: problems
  - from: problems
    to: pdb
  - from: gw
    to: subs
  - from: subs
    to: sdb
    label: insert PENDING
  - from: subs
    to: queue
    label: JudgeJob (outbox relay)
    style: dashed
  - from: queue
    to: judges
    label: pull by priority
    style: dashed
  - from: judges
    to: tests
    label: fetch on cache miss
  - from: judges
    to: subs
    label: report verdict
  - from: subs
    to: redis
    label: status for polling
  - from: subs
    to: kafka
    label: verdict events (outbox)
    style: dashed
  - from: kafka
    to: contest
    label: contest verdicts
    style: dashed
  - from: contest
    to: pdb
    label: cells, scores
  - from: contest
    to: redis
    label: ZADD standings
  - from: gw
    to: contest
    label: leaderboard reads
  - from: queue
    to: metrics
    label: queue age
    style: dashed
  - from: metrics
    to: judges
    label: scale fleet
    style: dashed
```

## Deep Dives

### Isolating untrusted code

Every submission is hostile until proven otherwise: fork bombs, infinite output,
attempts to read `/proc`, open sockets, or exploit the kernel.

- **Plain containers** (namespaces, cgroups, seccomp). Fast to start and familiar, but
  the host kernel is shared; one kernel bug is a full escape, and default seccomp
  profiles allow far more syscalls than a solution needs.
- **User-space kernel (gVisor).** Intercepts syscalls in a separate kernel
  implementation, which shrinks the host attack surface considerably. Syscall-heavy
  code slows down, adding noise to timing.
- **MicroVMs (Firecracker, Kata).** Hardware virtualization with a minimal device
  model and a guest kernel per VM. Boots well under a second, restores from snapshots
  faster still, and gives the strongest boundary of the three.
- **Process sandbox only** (isolate- or nsjail-style: namespaces, cgroups, a tight
  seccomp allowlist, rlimits). The lowest overhead and very precise accounting, the
  classic choice for competitive programming judges; still a shared kernel.

**Reference choice: defense in depth.** A microVM is the security boundary; an
isolate-style process sandbox inside it enforces per-test limits and measurement. The VM
has no network device, a read-only root filesystem with the toolchains, a 64 MB tmpfs
for scratch, and is destroyed after one submission, so nothing persists between users.
Inside, the user process gets `pids.max = 64`, a cgroup memory limit, an output cap,
`RLIMIT_CPU`, and a seccomp allowlist. Expected outputs and other tests never enter the
VM; the host agent compares results. Stderr is truncated to 1 KB, and in contests
failing inputs are never shown, so hidden tests cannot be exfiltrated through error
messages.

### Fair and reproducible time and memory limits

A verdict that flips between Accepted and Time Limit Exceeded on resubmission destroys
trust, especially in contests.

- **Measure CPU time, not wall time.** CPU usage comes from the cgroup's accounting
  (user plus system). A wall-clock cap of 2× the limit plus 1 s kills programs that
  sleep or block on input.
- **Remove noise.** Each VM is pinned to a dedicated physical core, SMT is disabled,
  CPU frequency is fixed (no turbo), and each judge pool uses one hardware type. Tests
  of one submission run sequentially so they do not compete for memory bandwidth.
- **Memory.** The cgroup memory limit enforces it; peak usage is read from the cgroup
  after the run, and an OOM-kill event maps to Memory Limit Exceeded instead of Runtime
  Error. Managed runtimes get their heap flags set below the limit.
- **Language differences.** Each problem stores per-language time multipliers;
  setters verify that the reference solution in every supported language passes.
- **Function-style problems.** For LeetCode-style problems where the user writes a
  method, a generated driver per language parses inputs, calls the method and
  serializes results. All tests run in one process to avoid paying interpreter or JVM
  startup per test, and the time limit applies to the total.
- **Borderline results.** A test exceeding its limit by less than 10% is re-run once
  and the lower measurement is used, which removes most false TLEs at a small cost.

### Judge queue, priorities and contest bursts

Contest load is predictable in time and enormous relative to the average, so capacity
is planned, not only reactive.

- **Three priority classes.** Contest submissions, normal submissions, runs. Agents
  take from the highest non-empty queue but give runs a small guaranteed share so they
  never starve. During a contest a reserved part of the fleet only serves the contest
  queue.
- **Pre-scaling.** Twenty minutes before a contest the fleet scales to the forecast
  (registered participants × historical executions per participant per minute at the
  peak). A host needs a few minutes to boot, restore snapshots and warm the test cache
  with the contest's problems, so reacting at start time would be too late.
- **Reactive scaling** uses the age of the oldest message per class, not CPU, because
  age is what users feel.
- **Backpressure.** Per-user limits at the gateway (for example one pending contest
  submission and a few runs per minute). Under extreme load the system sheds runs for
  non-participants first.
- **Delivery semantics.** At-least-once. The visibility timeout is 120 s and the agent
  extends it for long jobs. Verdict writes are conditional, so a redelivered job cannot
  overwrite a newer result. A job that has crashed its judge three times gets a System
  Error verdict, goes to a dead-letter queue and alerts the on-call; it is not retried
  forever.
- **Contest time** is the receive time recorded by the Submission Service, so a
  submission accepted one second before the end counts even if it is judged a minute
  later; final standings are published after the contest queue drains.

### Test data and output checking

- **Distribution.** Tests are versioned and immutable in object storage. Each judge
  host caches them on local NVMe (60 GB fits whole), verifies checksums, and pre-warms
  contest problems before the start. Fetching tests per submission would add seconds
  and hammer object storage during contests.
- **Checkers.** Exact match is rarely right. Most problems use token comparison
  (ignoring whitespace differences); floating-point problems compare with an absolute or
  relative tolerance; problems with many valid answers (any shortest path, any valid
  ordering) use a special checker written by the setter, which runs in its own sandbox
  because it consumes untrusted output.
- **Rejudging.** Adding a test creates a new `test_version`. Previously accepted
  submissions are rejudged in a low-priority batch class, and a submission whose verdict
  changes is updated with history kept. Contest results change only through an explicit,
  audited rejudge.

### Contest leaderboard

Ranking is by problems solved (descending), then penalty (ascending). A rejected
attempt counts only if it was submitted before the first accepted one; compile errors
usually do not count.

- **Option A: recompute from the database** every 10 s: one aggregate query over
  100k `contest_scores` rows, sorted, cached as pages. Simple, always consistent, and
  fast enough for one contest.
- **Option B: incremental sorted set (reference).** The Contest Service consumes
  verdict events partitioned by user, so one user's events are processed in order. For
  each event it inserts the attempt (a duplicate event is a no-op), then recomputes that
  user's cell from all their attempts on the problem ordered by submit time, not
  judging order: a wrong answer submitted before an accepted one but judged after it
  still adds the penalty. It updates the cell and the totals in Postgres in the same
  transaction, then sets the user's member in `lb:{contest_id}` to
  `solved × 10^7 − penalty_seconds`, which a double stores exactly. Rank is
  `ZCOUNT` of strictly higher scores plus one, so tied users share a rank.
  `ZRANGE ... REV` serves pages in O(log n + page size).

The sorted set wins because it also answers "what is my rank" for 100k users at
3.3k reads/s, and it stays fresh within seconds. It is a cache: it can be rebuilt from
`contest_scores` at any time, and final standings are computed from Postgres after
the queue drains.

## Key Points

```keypoints
- id: async-judging
  title: Asynchronous judging pipeline
  description: >
    Submissions are persisted and acknowledged, then judged asynchronously from a
    durable queue by a separate worker fleet; the client polls or is pushed the
    verdict. Judging never runs inside the request.
  weight: 3
  signals: [message-queue, worker]
- id: sandbox-isolation
  title: Strong isolation for untrusted code
  description: >
    User code runs in a sandbox with a strong boundary (microVM, user-space kernel or
    hardened process sandbox), no network, read-only filesystem, syscall filtering,
    process, memory and output limits, and a fresh environment per submission.
  weight: 3
- id: hidden-tests-protected
  title: Hidden tests cannot leak
  description: >
    Expected outputs stay outside the sandbox and are compared by trusted code; error
    output is truncated and failing inputs are hidden in contests.
  weight: 2
- id: fair-measurement
  title: Fair, reproducible resource limits
  description: >
    CPU time instead of wall time, dedicated cores, homogeneous hardware, cgroup-based
    memory accounting, a wall-clock cap for sleepers and per-language limits, so the
    same code gets the same verdict.
  weight: 2
- id: contest-burst-capacity
  title: Priorities and planned capacity for contests
  description: >
    Priority classes put contest submissions ahead of runs; the fleet is pre-scaled
    before scheduled contests and autoscaled on queue age; per-user limits shed abuse.
  weight: 3
  signals: [monitoring, rate-limiter]
- id: test-data-caching
  title: Versioned test data cached on judges
  description: >
    Test cases are immutable and versioned in durable storage and cached locally on
    judge hosts, pre-warmed for contests, instead of being fetched per submission.
  weight: 2
  signals: [object-storage]
- id: output-checkers
  title: Correct output checking
  description: >
    Token, tolerance and special checkers for problems with multiple valid answers,
    plus generated drivers for function-style problems.
  weight: 1
- id: reliable-verdicts
  title: Reliable and idempotent verdicts
  description: >
    At-least-once delivery with idempotent verdict writes, a cap on redeliveries with
    a system-error verdict, and contest time taken at receipt rather than at judging.
  weight: 2
- id: live-leaderboard
  title: Live contest leaderboard with correct penalties
  description: >
    Scores are updated from verdict events with penalty rules applied in submission
    order, stored durably, and served from a structure that answers top-N and own rank
    quickly, such as a sorted set or a periodically recomputed cached ranking.
  weight: 2
  signals: [cache, event-stream, kv-store]
```

## Trade-offs and Alternatives

- **Hardened process sandbox without VMs** (isolate- or nsjail-style on dedicated
  judge hosts). Lower overhead and the most precise timing; a sound choice when judge
  hosts run nothing else and are rebuilt often, accepting the shared-kernel risk.
- **gVisor or Kata containers on Kubernetes.** Reuses existing orchestration and
  autoscaling; gVisor adds syscall overhead and timing noise, so limits need calibration.
- **Serverless functions as judges.** Near-infinite burst capacity with no fleet to
  manage; cold starts, limited control over CPU pinning and noisy timing make it better
  for "Run" than for contest verdicts, and costly at sustained load.
- **Push instead of polling** (WebSocket or server-sent events). Lower verdict latency
  and fewer requests; needs connection-holding servers and a routing layer. Polling is
  simpler because verdicts take seconds and only pending users poll.
- **Kafka as the judge queue.** Works with many partitions and short jobs; with classic
  consumer groups a slow submission blocks its partition (share groups add per-message
  acknowledgment but not priorities), so a queue with per-message acknowledgment and
  priorities fits better.
- **Single Postgres with time-partitioned tables** instead of sharding submissions:
  entirely adequate for years at this write rate, with old partitions archived.
- **Periodic recomputation of the leaderboard** from the database instead of an
  incremental sorted set: simpler and always consistent; fine for one contest of 100k.
- **Parallel test execution** across several cores for problems with very heavy tests,
  trading fleet capacity for latency.

## Common Mistakes

- Running user code on the API servers or in an ordinary container with network
  access and no syscall, process or output limits.
- Judging synchronously inside the HTTP request.
- Using wall-clock time on shared, oversubscribed machines, which produces flaky
  verdicts.
- Letting the sandbox see expected outputs, or returning raw stderr that reveals test
  data.
- One undifferentiated queue, so a flood of runs delays contest verdicts, and no
  pre-scaling for a contest whose start time is known.
- Downloading test data from object storage for every submission.
- Computing the leaderboard with `ORDER BY` on every page view, or applying penalties
  in judging order rather than submission order.
- Retrying a submission that crashes the judge forever (poison message).

## Follow-up Questions

- **How does Run with custom input know the expected output?** It runs the problem's
  reference solution on the same input in a parallel sandbox and shows both outputs;
  for problems with many valid answers it runs the special checker instead.
- **How would you detect plagiarism in a contest?** After the contest, normalize each
  accepted solution (strip comments, rename identifiers, tokenize), fingerprint it with
  k-gram hashing and winnowing, and compare only pairs that share many fingerprints on
  the same problem. Flag pairs above a threshold for human review before final ratings.
- **How would you support interactive problems?** The setter's interactor and the
  user's program run as two sandboxed processes connected by pipes. Limits apply to
  the user's process, and the interactor produces the verdict.
- **How do you show "your runtime beats 87%"?** Keep a histogram of accepted runtimes
  per (problem, language), updated asynchronously from verdict events and refreshed
  periodically; the percentile is a lookup in that histogram.
- **How would you notice that a judge host is giving wrong verdicts?** Regularly send
  canary submissions with known verdicts and runtimes to every host. A host that
  disagrees or drifts in timing is drained and rebuilt. Also alert on per-host verdict
  distributions that deviate from the fleet.
- **How would you handle a 500,000-participant contest?** Scale the forecast-based
  pre-scaling, stagger the start for very large contests only if fairness allows, cap
  runs more aggressively, and shard the leaderboard reads by caching page snapshots at
  the CDN for a few seconds while own-rank lookups stay on Redis replicas.
- **What changes for languages with heavy compilation?** Compile limits rise, and a
  host-local cache of compiled artifacts keyed by hash of (user, language, compiler
  version, source) lets a Submit after a Run of the same code skip compilation; the user
  in the key keeps an artifact built from one user's code from ever running for another.
  Routing both jobs to the same host by that hash makes the cache effective.
