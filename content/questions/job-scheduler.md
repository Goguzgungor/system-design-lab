---
slug: job-scheduler
title: Design a Distributed Job Scheduler
difficulty: medium
category: infrastructure
tags: [scheduling, cron, queues, leases, idempotency, partitioning, retries, multi-tenancy]
summary: Run millions of one-off and cron jobs on time across a shared worker fleet, with retries, leases and at-least-once execution that survives failures.
timeLimitMinutes: 45
---

## Problem

Hundreds of internal teams need to run code on a schedule: nightly reports, hourly
data syncs, a reminder email three days after signup, a cleanup task every five
minutes. Today each team runs its own cron machine, and jobs silently stop running
whenever one of those machines dies.

Design a shared job scheduling service. A team registers a job and says when it
should run (once at a given time, on a recurring schedule, or right now), and the
platform makes sure it runs on a fleet of workers and reports what happened.

It has to work for the whole company.

## Clarifying Questions

- **What exactly is a job?** A container image plus a command and a small payload (up to 64 KB inline; larger inputs are passed by reference). It runs on our shared worker fleet. Most jobs finish in under a minute; the hard cap is 6 hours.
- **How many jobs and runs?** About 10 million recurring job definitions and up to 40 million pending one-off jobs at any time, producing roughly 100 million executions per day.
- **How precise must the start time be?** Second-level granularity. A due job should be handed to a worker within 2 seconds (p99). The top-of-the-hour burst may take up to 5 seconds.
- **Is it acceptable for a job to run twice?** Rarely, after a failure, yes. Losing a run is not acceptable. Teams are told to make jobs idempotent.
- **Do jobs depend on each other?** Not in this version. Workflows with dependencies are a separate product.
- **Retries, timeouts, cancellation?** Yes: a per-job retry policy with backoff, a timeout, and the ability to cancel a queued or running execution.
- **Is the fleet shared between teams?** Yes. One team's burst must not starve another team, and there are a few priority classes.
- **Time zones?** Recurring schedules are defined in the team's time zone and must behave sensibly across daylight-saving changes.

## Functional Requirements

- Create, update, pause, resume and delete jobs with one of three schedule types: one-off at a timestamp, recurring cron expression with a time zone, or immediate.
- Run each due execution on the worker fleet with the job's image, command, payload and resource class.
- Retry failed or timed-out executions according to the job's policy (max attempts, exponential backoff); mark exhausted executions dead and notify the owner.
- Cancel a queued or running execution; trigger a recurring job manually.
- Expose job status, 30 days of execution history, and logs per execution.
- Per-tenant concurrency quotas and priority classes.
- Per-job overlap policy (allow, skip, or replace a still-running previous run) and misfire policy (what to do with runs missed during an outage).
- Dependencies between jobs / DAG workflows (out of scope).
- Web UI (out of scope; API and SDK only).
- Building and storing container images (out of scope).

## Non-Functional Requirements

- **Durability:** an accepted job or execution is never lost; synchronous replication, RPO 0.
- **Timeliness:** dispatch lag (due time until the execution is available to a worker) p99 ≤ 2 s, ≤ 5 s during the top-of-hour burst. Delay caused by a tenant hitting its own quota is reported separately.
- **Execution semantics:** at-least-once. Duplicates only after failures, below 0.01% of executions; every execution has a stable id for deduplication.
- **Availability:** 99.99% for dispatching (an outage delays every scheduled job in the company); 99.9% for the control-plane API.
- **Scale:** 50M job definitions, 100M executions/day, 300k executions due in the same second at the top of the hour.
- **API latency:** p99 < 200 ms for create/update and status reads.
- **Isolation:** one tenant's burst cannot push another tenant's high-priority jobs past their SLO.

## Capacity Estimation

**Execution rate**

- 100M executions/day ÷ 86,400 s ≈ 1,160 executions/s on average.
- Cron schedules cluster on round times. Assume 300k executions are due at hh:00:00 (hourly plus daily jobs). Dispatching them within 3 s needs 300k ÷ 3 = 100k dispatches/s, so the dispatch path is sized for 100k/s in short bursts.
- Control plane: ~40M one-off jobs created per day ≈ 460 creates/s, plus ~2k status reads/s.

**State writes per execution:** dispatch (insert execution + advance trigger = 2 rows), claim (1), about one heartbeat (60 s lease renewed every 20 s, most jobs finish in under a minute), completion (1): ~5 row writes. Average 1,160 × 5 ≈ 5.8k writes/s; burst 100k × 2 = 200k row writes/s for a few seconds.

**Storage**

- Job definitions: 50M × ~1 KB = 50 GB.
- Trigger index (one row per pending fire or retry): 50M × ~100 B = 5 GB plus index.
- Executions: 100M/day × ~400 B = 40 GB/day; 30 days hot ≈ 1.2 TB, ~2 TB with indexes.
- Archive: 40 GB × 365 ≈ 15 TB/year raw, roughly 3 TB in compressed columnar files.
- Logs: ~20 KB per execution → 2 TB/day in object storage; 30-day retention ≈ 60 TB.

**Sharding:** 64 Postgres shards hold ~31 GB of hot execution data each and absorb 200k ÷ 64 ≈ 3.1k row writes/s during the burst. 4,096 logical partitions map onto them (64 per shard); at the burst each partition has ~73 due rows, written in one multi-row transaction, so the whole burst is ~4,100 transactions, about 64 per shard.

**Schedulers:** a 60 s look-ahead window holds at most ~370k triggers × 200 B ≈ 75 MB fleet-wide. 20 scheduler nodes each own ~200 partitions and dispatch ~5k/s at the burst.

**Workers:** 1,160/s × 30 s average runtime ≈ 35k concurrent executions; at 32 slots per host ≈ 1,100 hosts on average, scaled up ahead of each hourly burst.

## API Design

```http
POST   /v1/jobs                          Idempotency-Key: <uuid>
  { "name": "billing-hourly-rollup",
    "schedule": { "type": "cron", "expr": "0 * * * *", "timezone": "Europe/Berlin" },
    "executor": { "image": "billing/rollup:1.42", "command": ["rollup"], "resourceClass": "small" },
    "payload": {}, "timeoutSeconds": 900, "priority": "normal",
    "retry": { "maxAttempts": 4, "initialBackoffSeconds": 30, "maxBackoffSeconds": 900 },
    "overlapPolicy": "skip", "misfirePolicy": "run-once" }
  → 201 { "jobId": "j_8f2c", "nextRunAt": "2026-12-18T11:00:00Z" }

GET    /v1/jobs/{jobId}
PATCH  /v1/jobs/{jobId}                  # change schedule or spec; pause / resume
DELETE /v1/jobs/{jobId}
POST   /v1/jobs/{jobId}/runs             # trigger now → { executionId }
GET    /v1/jobs/{jobId}/executions?before=<time>&limit=50
GET    /v1/executions/{executionId}      # state, attempts, timings, log URL
POST   /v1/executions/{executionId}/cancel

# internal: worker → execution service
POST   /internal/executions/{id}/claim       → { fencingToken, leaseExpiresAt, spec }
POST   /internal/executions/{id}/heartbeat   { fencingToken } → { leaseExpiresAt, cancelRequested }
POST   /internal/executions/{id}/complete    { fencingToken, outcome, exitCode, logRef }
```

The create call validates the cron expression and returns the first fire time so the
caller can see how the schedule was interpreted. The idempotency key makes client
retries safe. The worker endpoints all carry the fencing token issued at claim.

## Data Model

All tables live in **Postgres, 64 physical shards**. Every row carries
`partition_id = hash(job_id) mod 4096`, and all rows of one job live on the same
shard, so dispatching or completing an execution is a single-shard transaction. A
relational store fits because the core operations are conditional updates (claim,
lease renewal), unique constraints (deduplication) and small multi-row transactions,
and the data per shard is modest.

**jobs**: PK `job_id`. `tenant_id`, `name`, `schedule_type`, `cron_expr`, `timezone`,
`run_at`, `executor` (JSONB), `payload` or `payload_ref`, `timeout_s`, `retry_policy`,
`priority`, `overlap_policy`, `misfire_policy`, `state` (ACTIVE, PAUSED, DELETED),
`version`, timestamps. Index `(tenant_id, created_at)`; listing a tenant's jobs is a
low-QPS scatter-gather across shards.

**triggers**: PK `(job_id, fire_at, kind)`. `partition_id`, `fire_at` (UTC), `kind`
(SCHEDULE or RETRY), `execution_id` (for retries), `job_version`, `near_term`. Index
`(partition_id, fire_at)`, plus a partial index on `partition_id WHERE near_term`. Each active job has exactly one SCHEDULE row (its next fire);
executions waiting to retry have a RETRY row. This index is the only thing the
schedulers scan.

**executions**: PK `(job_id, scheduled_for)`; the public `execution_id` encodes this
pair, so a lookup by id goes straight to the right shard and row. `tenant_id`,
`partition_id`, `attempt`, `state` (QUEUED, RUNNING, RETRY_WAIT, SUCCEEDED, DEAD,
CANCELLED), `lease_owner`, `lease_expires_at`, `fencing_token`, `cancel_requested`, `queued_at`,
`started_at`, `finished_at`, `exit_code`, `error`, `log_ref`. The primary key doubles as
the deduplication constraint and serves history reads in descending order; partial
index `(partition_id, lease_expires_at) WHERE state = 'RUNNING'` for the lease sweeper.
Range-partitioned by `scheduled_for` day (the partition key is part of the primary
key, as Postgres requires); a day is dropped once it is archived and 30 days old.

**partition_leases** (etcd, not Postgres): `partition_id → (owner, epoch)` with a 10 s TTL.

**Tenant counters** (Redis): running executions per tenant, checked at claim time and
reconciled from Postgres every minute. Logs and large payloads live in object storage
keyed by execution id.

## High-Level Design

**Creating a job.** The Job API validates the request, computes the first fire time in
the job's time zone, converts it to UTC, and inserts the `jobs` row and its SCHEDULE
trigger in one transaction on the job's shard. Immediate jobs are triggers with
`fire_at = now`.

**Finding due work.** Scheduler nodes hold leases on logical partitions in etcd. Every
second each node reads the next slice of its window, triggers with `fire_at` between
the previous horizon and `now + 60 s`, into an in-memory min-heap (a timing wheel works
too), so each row is read about once. Writers that create or move a trigger into the
next 70 s (immediate runs, short retries, edits) also set `near_term`; a partial index
on those rows is polled every 250 ms so they are not missed. Reading ahead removes the
database from the latency-critical moment.

**Dispatching.** When triggers fire, the scheduler groups them by partition and runs one
transaction per partition: insert the execution rows as QUEUED with
`ON CONFLICT (job_id, scheduled_for) DO NOTHING`; for recurring jobs compute the next
fire time and update the trigger with `WHERE fire_at = :old AND job_version = :v`; for
one-off jobs delete the trigger; for RETRY triggers move the existing execution from
RETRY_WAIT back to QUEUED; apply the overlap policy. After commit it publishes
`{execution_id, tenant, priority, resource class}` to the ready queues.

**Running.** A worker pulls a message and calls the Execution Service to claim it:
`UPDATE executions SET state='RUNNING', lease_expires_at = now() + 60s,
fencing_token = fencing_token + 1 WHERE execution_id = ? AND state = 'QUEUED'`. If
the claim succeeds the worker acks the message; from then on the database lease, not
the queue's visibility timeout, tracks liveness, which is what makes 6-hour jobs work.
The worker heartbeats every 20 s, streams logs to object storage, and completes with its
fencing token. A failure with attempts left becomes RETRY_WAIT plus a RETRY trigger at
`now + backoff`, so retries reuse the same timer path.

**Sweeping.** Each scheduler also scans its partitions every 5 s for RUNNING
executions whose lease expired (dead worker) or that exceeded their timeout, and feeds
them into the same retry logic.

**Side flows.** CDC streams execution state changes into Kafka. Consumers send
failure and dead-execution alerts, archive history to object storage as Parquet, and
feed metrics. Status and history reads go to the job's shard.

```graph
title: Distributed job scheduler
direction: LR
nodes:
  - id: client
    type: client
    label: Team services / SDK
  - id: gateway
    type: api-gateway
    label: API Gateway (auth, rate limits)
  - id: api
    type: app-server
    label: Job API
  - id: pg
    type: sharded-db
    label: Postgres x64 (jobs, triggers, executions)
    note: 4,096 logical partitions
  - id: etcd
    type: coordination
    label: "etcd: partition leases"
  - id: sched
    type: scheduler
    label: Scheduler nodes (x20)
    note: read-ahead heap, lease sweeper
  - id: queue
    type: message-queue
    label: Ready queues (priority x tenant)
  - id: workers
    type: worker
    label: Executor workers (containers)
  - id: exec
    type: service
    label: Execution Service
    note: claim, heartbeat, complete
  - id: redis
    type: cache
    label: "Redis: tenant concurrency"
  - id: cdc
    type: cdc
    label: CDC (WAL reader)
  - id: kafka
    type: event-stream
    label: "Kafka: execution-events"
  - id: notify
    type: notification-service
    label: Failure alerts / webhooks
  - id: s3
    type: object-storage
    label: "S3: logs, payloads, archive"
  - id: metrics
    type: monitoring
    label: Metrics (dispatch lag, depth)
edges:
  - from: client
    to: gateway
    label: HTTPS
  - from: gateway
    to: api
  - from: api
    to: pg
    label: job + trigger in 1 txn
  - from: sched
    to: etcd
    label: partition leases
  - from: sched
    to: pg
    label: scan due, dispatch txn
  - from: sched
    to: queue
    label: publish execution id
    style: dashed
  - from: queue
    to: workers
    label: pull by priority
    style: dashed
  - from: workers
    to: exec
    label: claim / heartbeat / done
  - from: exec
    to: pg
    label: CAS lease + fencing
  - from: exec
    to: redis
    label: tenant quota
  - from: workers
    to: s3
    label: logs
  - from: pg
    to: cdc
    label: WAL
    style: dashed
  - from: cdc
    to: kafka
    style: dashed
  - from: kafka
    to: notify
    label: failed / dead
    style: dashed
  - from: kafka
    to: s3
    label: history archive
    style: dashed
  - from: sched
    to: metrics
    label: dispatch lag
    style: dashed
  - from: queue
    to: metrics
    label: depth, autoscale
    style: dashed
```

## Deep Dives

### Storing and finding due jobs

The scheduler must answer "what is due in the next second?" over 50M pending fires
without scanning them.

- **Poll a time index in the database.** An index on `(partition_id, fire_at)` turns
  the question into a short range scan per partition. Simple and durable, but if the
  poll is the firing mechanism, precision equals the poll interval and every poll hits
  the database at the busiest second.
- **Redis sorted sets** keyed by bucket, scored by fire time, popped atomically with a
  script. Very fast, but Redis becomes a second source of truth: a job update must
  change both stores, and a lost write without fsync means a lost run unless a
  reconciler rebuilds from the database.
- **Broker-native delayed delivery** (delay queues, delayed exchanges). Good for short
  horizons, but most brokers cap the delay or cannot cancel and reschedule a message
  cheaply, which pause, update and delete require.

**Reference choice:** the database index is the single source of truth, and each
scheduler reads 60 s ahead into an in-memory heap. Firing comes from memory with
millisecond precision; the database sees a steady stream of small range scans instead
of a spike. Prefetched entries can be stale (the job was paused after loading), so the
dispatch transaction's conditional update on `fire_at` and `job_version` turns a stale
fire into a no-op. Triggers created inside the already-loaded window are found through
the small `near_term` partial index, polled every 250 ms, well inside the 2 s budget.

### Partition ownership and scheduler failover

- **Single active leader with a hot standby.** Simplest, no duplicate work, but one node
  must sustain the 100k/s burst and failover pauses all dispatch.
- **All nodes compete for rows** with `SELECT … FOR UPDATE SKIP LOCKED`. No
  coordination service, but every node hits every shard, and lock contention grows
  with node count. Fine up to a few thousand dispatches per second.
- **Leased partitions (reference).** 4,096 logical partitions are leased in etcd (10 s
  TTL, renewed every 3 s) and spread over 20 nodes. Logical partitions decouple scheduler
  count from shard count, and adding a node moves only a fraction of partitions.

When a node dies, its partitions are free within 10 s and the new owner immediately
loads overdue triggers, so 1/20 of jobs see up to ~15 s of delay during a crash. Planned
deploys release leases explicitly and hand over in under a second.

The important point: correctness does not depend on the lease. A paused or partitioned
old owner may still try to dispatch, but the unique key on `(job_id, scheduled_for)`
and the conditional trigger update mean the same fire is inserted at most once. The
lease only avoids wasted work. The one gap is a crash after commit and before publish;
on takeover the new owner re-publishes recent QUEUED executions of its partitions, and
the claim's compare-and-set discards any resulting duplicates.

**Misfires.** If a trigger is found more than 60 s late (outage, long backlog), the job's
misfire policy decides: run once and continue from now (default), skip to the next
future fire, or run every missed fire (for jobs like billing that must not skip a period).

### Execution semantics: leases, fencing and retries

Exactly-once execution of arbitrary code is impossible: a worker can finish the job's
side effect and die before reporting success. The design promises at-least-once and
makes duplicates detectable.

- **Claim with compare-and-set.** Only a QUEUED execution can be claimed, so duplicate
  queue deliveries are harmless.
- **Lease plus heartbeat.** A 60 s lease is renewed every 20 s. Lease times use the
  database clock, so worker clock skew cannot extend a lease. The sweeper treats an
  expired lease as a failed attempt.
- **Fencing token.** Each claim increments `fencing_token`. A worker that paused for a
  long GC or lost its network may wake up after its execution was retried elsewhere;
  its heartbeat and completion carry the old token and are rejected, and the heartbeat
  response tells it to kill the job.
- **Idempotency for side effects.** The execution id (stable across attempts) is passed
  to the job as an environment variable so it can deduplicate writes to downstream
  systems. That is what turns at-least-once into effectively-once.
- **Retries.** Delay = `min(max, initial × 2^(attempt−1))`, randomized between 50% and
  100%, so thousands of jobs failing on the same downstream outage do not retry in
  lockstep. Timeouts count as failures. After `maxAttempts` the execution becomes DEAD
  and an alert fires.

The queue message is acked right after a successful claim. Using the broker's
visibility timeout as the liveness mechanism would force it to exceed the longest job
(6 hours), so a crashed worker's job would wait hours to be retried.

### Top-of-the-hour bursts and tenant fairness

300k executions due in the same second is the defining load of this system.

- **Read early, write in batches.** The burst is prefetched during the previous minute,
  and dispatch writes are one multi-row transaction per partition, so 300k dispatches
  become ~4,100 transactions across 64 shards. Queue publishes are batched too.
- **Spread the load.** The API accepts a `jitter` window, and new hourly jobs default to
  a deterministic offset of `hash(job_id) mod window`, so jobs that do not care about
  :00 exactly stop landing there.
- **Scale workers before the burst.** The scheduler knows its future load exactly: a
  count over the trigger index gives due executions per minute and resource class.
  Worker pools scale up and pre-pull the needed images a few minutes ahead, instead of
  reacting to queue depth after the burst has arrived.
- **Priority and fairness.** Ready queues are keyed by priority and tenant (large
  tenants get their own queues and pools). Workers choose with weighted round robin
  across non-empty queues and skip tenants at their concurrency limit; the authoritative
  check is an atomic increment of the tenant's running counter at claim time. One
  tenant's 200k hourly jobs therefore drain at that tenant's quota while other tenants'
  high-priority work starts on time.

## Key Points

```keypoints
- id: durable-time-index
  title: Durable job store with a time-ordered index
  description: >
    Job definitions and their next fire times are stored durably and indexed by fire
    time within partitions, so due work is found with small range scans instead of
    full scans; one store is the single source of truth.
  weight: 3
  signals: [sharded-db, sql-db, kv-store]
- id: partitioned-scheduler
  title: Partitioned scheduling with failover
  description: >
    The schedule is split into partitions owned by different scheduler nodes (leases
    or an equivalent); a dead node's partitions are taken over quickly, so there is no
    single point of failure and no all-nodes-scan-everything contention.
  weight: 3
  signals: [coordination, scheduler]
- id: no-duplicate-dispatch
  title: Dispatch is idempotent per scheduled run
  description: >
    A deterministic execution id per (job, scheduled time) with a unique constraint
    and conditional trigger updates, created atomically with advancing the next fire
    time, so failovers or stale owners cannot double-fire or skip a run.
  weight: 3
- id: queue-and-worker-fleet
  title: Decouple deciding when from running
  description: >
    Schedulers only decide that something is due and hand it to durable ready queues;
    an elastic worker fleet pulls and runs it, so slow jobs never delay dispatch.
  weight: 2
  signals: [message-queue, worker]
- id: leases-heartbeats-fencing
  title: Worker liveness via leases, heartbeats and fencing
  description: >
    Claimed executions hold a renewable lease; expired leases are retried, and a
    fencing token rejects results from zombie workers. Long jobs do not depend on a
    queue visibility timeout.
  weight: 3
- id: at-least-once-idempotency
  title: At-least-once with idempotent jobs
  description: >
    States clearly that exactly-once execution is not achievable, promises
    at-least-once, and gives jobs a stable execution id to deduplicate side effects.
  weight: 2
- id: retries-backoff-dead
  title: Retries with backoff, timeouts and a dead state
  description: >
    Per-job retry policy with exponential backoff and jitter, timeouts counted as
    failures, and a terminal dead state that alerts the owner.
  weight: 2
  signals: [notification-service]
- id: burst-handling
  title: Handling top-of-the-hour bursts
  description: >
    Read-ahead, batched writes, schedule jitter and capacity planned from the known
    future schedule keep dispatch lag low when a large share of jobs is due at once.
  weight: 2
- id: tenant-fairness
  title: Multi-tenant quotas and priorities
  description: >
    Per-tenant concurrency limits and priority classes so one tenant's burst cannot
    starve others' critical jobs.
  weight: 2
- id: misfire-overlap-observability
  title: Misfire and overlap policies, visible history
  description: >
    Defined behavior for runs missed during an outage and for overlapping recurring
    runs; execution history, logs and dispatch-lag metrics for operators and owners.
  weight: 1
  signals: [monitoring, logging, object-storage]
```

## Trade-offs and Alternatives

- **Distributed SQL (Spanner, CockroachDB, YugabyteDB) instead of sharded Postgres.**
  Removes manual shard management and gives the same transactions and constraints;
  a better choice for multi-region active-active, at higher write latency and cost.
- **Wide-column or key-value store with conditional writes** (DynamoDB, Cassandra with
  lightweight transactions), using time-bucketed partition keys such as
  `minute#shard` for the trigger index. Scales writes horizontally with little
  operational work; conditional updates are costlier and multi-row atomicity is limited,
  so dispatch needs careful ordering of writes.
- **Redis sorted sets as the timer index** with the database as the record. Lower
  latency and less database load; needs dual writes and reconciliation.
- **Two-tier timers.** Far-future triggers in the database, the next few minutes moved
  into a broker's delayed delivery. Good when the broker already exists and precision
  matters more than cheap cancellation.
- **Single leader scheduler with standby**, or competing schedulers with
  `SKIP LOCKED`. Much simpler and entirely adequate below a few thousand dispatches per
  second.
- **Durable workflow engine (Temporal, Cadence) or Airflow-style orchestrator.** The
  right choice once jobs have dependencies, long-running state or human steps; durable
  timers come built in.
- **Push-based placement** (the scheduler assigns executions to specific hosts with
  bin-packing, as cluster schedulers do). Better for heterogeneous jobs with large
  CPU, memory or GPU requirements; pull from queues is simpler for small uniform jobs.
- **Kafka as the ready queue.** Workable for short, uniform jobs; with classic
  consumer groups, per-partition ordering causes head-of-line blocking when one job is
  slow, so a queue with per-message acknowledgment fits better here. Kafka share
  groups (queue semantics with per-record acknowledgment) remove most of that gap.

## Common Mistakes

- One cron machine or one scheduler process with no failover, or several schedulers
  with no coordination and no deduplication, so jobs fire twice.
- Polling `WHERE next_run_at <= now()` over the whole table every second without
  partitioning or an index on fire time.
- Promising exactly-once execution without explaining how a crash after the side
  effect is handled.
- Advancing the next fire time and creating the execution in separate, non-atomic
  steps, which loses or duplicates runs on a crash.
- Relying on the queue's visibility timeout for multi-hour jobs.
- Sizing for the 1,160/s average and ignoring the burst on round times.
- Storing local times instead of UTC, or ignoring daylight-saving transitions.
- Using worker clocks for lease expiry.

## Follow-up Questions

- **How would you add dependencies between jobs (DAGs)?** Store the DAG as a run
  instance; a job becomes due when all upstream executions of the same run succeed.
  A completion event updates a pending-dependency counter per downstream node
  transactionally, and a zero count creates its trigger. At that point a workflow
  engine is usually the better product.
- **A daily job is set for 02:30 Europe/Berlin. What happens on DST days?** Next fire
  times are computed in the job's zone with the tz database and stored in UTC. On the
  spring-forward day 02:30 does not exist, so the job runs at 03:00; on the fall-back
  day 02:30 occurs twice and it runs only on the first occurrence. The policy is
  documented and tested.
- **A tenant schedules one million jobs for the same second. What happens?** Dispatch
  absorbs it at 100k/s, but execution drains at the tenant's concurrency quota, so other
  tenants are unaffected. Large creates are rate limited at the API, and the tenant is
  pushed towards jitter or a single batch job.
- **How do you make this survive a full region outage?** Replicate the store across
  regions synchronously (distributed SQL or a cross-region quorum) and run schedulers
  in each region competing for the same partition leases. Workers are regional. Cost:
  higher write latency; alternative: asynchronous replication with a small RPO and
  deduplication by execution id after failover.
- **How does cancel work for a running execution?** The API sets `cancel_requested` on
  the execution; the next heartbeat response tells the worker to stop the container, and
  the worker completes the execution as CANCELLED. A QUEUED execution is moved to
  CANCELLED directly, so its claim fails.
- **What would you alert on?** Dispatch lag p99 per partition, triggers overdue by
  more than 60 s, unowned partitions, ready-queue age per priority, claim failure rate,
  expired-lease rate (worker health), and the dead-execution rate per tenant.
- **How would you support jobs every second?** Keep them out of the general path:
  one long-running execution that loops internally, or a dedicated scheduler class.
  86,400 executions per job per day would dominate history storage and overhead.
