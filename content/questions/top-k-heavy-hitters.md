---
slug: top-k-heavy-hitters
title: Design Top-K Trending (Heavy Hitters)
difficulty: medium
category: data
tags: [stream-processing, heavy-hitters, sliding-window, count-min-sketch, hot-keys, exactly-once, kafka, flink]
summary: Continuously compute the K most-viewed videos over 5-minute, 1-hour and 24-hour windows, globally and per country, from 350k events/s.
timeLimitMinutes: 45
---

## Problem

We run a large video platform. Every play is logged as an event, which adds up to billions of events a day. Product wants "Trending now" lists: the most-watched videos over recent time windows, shown on the home page both globally and per country.

Other teams want to call the same service for their own surfaces. Design the system that computes and serves these top-K lists.

## Clarifying Questions

- **What volume are we counting?** About 10 billion view events per day, with peaks around 3× the average. Roughly 80 million distinct videos are watched on a given day.
- **Which windows, and how big is K?** The last 5 minutes, last hour and last 24 hours. K is at most 100; the home page shows 10.
- **Which breakdowns?** Global and per country, about 200 countries. Other dimensions are out of scope.
- **How fresh?** Lists should refresh every minute and include views from about two minutes ago.
- **Must the counts be exact?** Not for the live lists, as long as clearly separated items are ranked correctly. The official daily top list, used in creator reports, must be exact.
- **Is "trending" just raw counts?** Yes, the most views in the window. A velocity-based "rising" list may come later.
- **Is the event stream clean?** Bot traffic is tagged upstream by a classifier. Client retries create a small number of duplicates (well under 1%) that carry the same event ID.
- **What read load?** About 50k requests/s at peak, almost all for a few popular lists.

## Functional Requirements

- Consume view events from the existing event pipeline, skipping events tagged as bot traffic.
- Serve the top K (K ≤ 100) videos with view counts for each window (5 min, 1 h, 24 h) and scope (global, each country).
- Refresh every list once per minute.
- Serve exact daily top-K lists for past days.
- Arbitrary time ranges and ad-hoc dimensions (out of scope; the data warehouse handles these)
- Personalized or velocity-based trending (out of scope)

## Non-Functional Requirements

- **Ingest:** 350k events/s at peak with no data loss; bursts and outages are absorbed by buffering and catch-up.
- **Freshness:** a view is reflected in the lists within 2 minutes (p99).
- **Read latency:** p99 under 50 ms at 50k requests/s.
- **Accuracy:** live counts within 1% for top items, with no double counting after failures. Daily lists are exact and deduplicated by event ID.
- **Availability:** 99.9% for reads. If processing stalls, serve the last list with its timestamp rather than fail.
- **Durability:** raw events are retained for reprocessing (Kafka for 3 days, object storage for 1 year).

## Capacity Estimation

**Ingest**
- 10B events/day ÷ 86,400 s ≈ 116k events/s average; peak 3× ≈ **350k/s**.
- ~200 B per event → 23 MB/s average, 70 MB/s peak, 2 TB/day.
- Kafka: 2 TB × 3 days × replication factor 3 = 18 TB. With 128 partitions, each takes ~2.7k events/s at peak.
- Archive: Parquet compresses ~5×, so ~400 GB/day or ~150 TB/year.

**Counter updates.** Each event counts toward two scopes (global and its country), so there are **~700k increments/s** at peak before any pre-aggregation.

**Distinct keys.** A key is (scope, video). About 3M distinct videos are watched per minute, 20M per hour and 80M per day. Each appears in the global scope and at least one country, about 2.5× as many keys overall: **~7.5M per minute, ~50M per hour, ~200M per day**.

**State for exact windowed counts**
- Minute buckets for the last hour: 60 × 7.5M = 450M (key, minute) entries × ~16 B ≈ 7 GB.
- Hour buckets for the last day: 24 × 50M = 1.2B (key, hour) entries × ~16 B ≈ 19 GB.
- Per-key overhead: 200M keys × ~30 B ≈ 6 GB.
- Total **~32 GB**, or ~0.5 GB per task at parallelism 64. This fits easily in RocksDB-backed state on local SSD.

**Merge traffic.** Each minute, 64 tasks × 3 windows × 201 scopes × 100 entries × ~16 B ≈ 62 MB, about 1 MB/s.

**Serving**
- 603 lists (3 windows × 201 scopes) × 100 entries × ~40 B ≈ 2.4 MB in total.
- With three common values of k there are ~1,800 distinct URLs. With a CDN shield tier and a 15 s TTL, the origin sees at most ~1,800 / 15 ≈ 120 requests/s, while the CDN absorbs the other ~99.8% of the 50k/s.
- A 10-item response is ~1 KB, so 50k/s means ~50 MB/s at the edge.

## API Design

```http
GET /v1/trending?window=1h&scope=US&k=10
-> 200 { "window": "1h", "scope": "US", "asOf": "2026-12-18T10:41:00Z",
         "items": [ { "rank": 1, "videoId": "v_19ab", "views": 1843210 } ] }
   Cache-Control: public, max-age=15
   # window in {5m, 1h, 24h}; scope = global or ISO country code; k <= 100

GET /v1/trending/daily?date=2026-12-17&scope=global&k=100
-> 200 { "date": "2026-12-17", "exact": true, "items": [ ... ] }   # from the batch job

# Ingestion uses the existing pipeline: clients send batched events to the collectors,
# which publish to Kafka "view-events":
{ "eventId": "e_7c2d", "videoId": "v_19ab", "userId": 88123, "country": "US",
  "eventTime": "2026-12-18T10:40:12.481Z", "isBot": false }
```

Responses are public and identical for all users, so they can be cached at the CDN. `asOf` tells callers how fresh a list is.

## Data Model

- **Kafka `view-events`**: 128 partitions keyed by `userId`, so a viral video cannot create a hot partition; 3-day retention.
- **Stream processor keyed state** (RocksDB, checkpointed to S3): key `(scope, videoId)` → sparse minute buckets for the last 60 minutes, hour buckets for the last 24 hours, and running totals for the 5 min, 1 h and 24 h windows. Keys whose totals all reach zero are deleted.
- **Redis `trending:{window}:{scope}`**: the serialized top-100 list plus `asOf`. It is written by a compare-and-set script that only replaces a list with a newer `asOf`. 603 keys, ~2.4 MB, primary plus replica.
- **S3 `raw/view-events/date=/hour=`**: Parquet written by a Kafka sink connector. It is the source of truth for reprocessing and the batch job.
- **`trending_daily`**: key `(date, scope)` → exact top 1,000 with counts, exported from the warehouse to a key-value table for serving (~3 MB/day).

The counting state is large, write-heavy (700k updates/s) and read only by the streaming job, so it lives inside the processor rather than in a remote database. The published lists are tiny and read constantly, so an in-memory key-value store serves them.

## High-Level Design

**Ingestion.** Clients send batched play events to the Event Collectors. The collectors clamp client timestamps that are ahead of server time and publish to Kafka `view-events` with idempotent producers and `acks=all`. A sink connector copies the topic to S3 as hourly Parquet files.

**Streaming aggregation**, one Flink job in three stages:
1. **Pre-aggregate.** Each task reads its Kafka partitions, drops bot-tagged events, and turns each event into a global key and a country key. It sums counts in a local map per (key, event-time minute) and flushes partial counts every 5 seconds. A video getting 100k views/s becomes one record per task per flush.
2. **Count per key.** Partials are shuffled by hash of (scope, videoId), so exactly one task owns each key. It adds each partial to the right minute bucket and window totals. When the watermark passes the end of a minute, it subtracts buckets that left each window, computes its local top 100 for every (window, scope), and emits them.
3. **Merge.** Local lists are shuffled by (window, scope). For each minute, the merger waits for all 64 local lists (or a 10-second timeout), keeps the top 100 of the union, and writes it to Redis with `asOf`.

Stage 2 is keyed, so each key's complete count lives on one task. The global top K is therefore always within the union of the local top Ks, and the merge is exact. Job state and Kafka offsets are checkpointed to S3 every 30 seconds, and monitoring alerts on consumer lag, watermark delay and stale `asOf` values.

**Serving.** The Trending API reads the list from Redis (with a 5-second in-process cache), trims it to k, and adds titles and thumbnails from the video metadata cache. Responses go out through the CDN with a 15-second TTL.

**Batch path.** Two hours after midnight UTC, a Spark job reads the previous day's Parquet, deduplicates by `eventId`, drops bot traffic and computes the exact top 1,000 per scope into `trending_daily`. It also compares the result with the live 24-hour list captured at midnight as an accuracy check.

**Freshness budget.** Kafka (~1 s) + pre-aggregation flush (5 s) + waiting for the minute to close (up to 60 s) + watermark delay (20 s) + merge (≤ 10 s) + API cache (5 s) + CDN TTL (15 s) ≈ 116 s if every stage hits its maximum at once (~70 s on average), inside the 2-minute target.

```graph
title: Top-K trending pipeline
direction: LR
nodes:
  - id: client
    type: client
    label: Web / Mobile apps
  - id: collectors
    type: app-server
    label: Event Collectors
  - id: kafka
    type: event-stream
    label: "Kafka: view-events"
    note: 128 partitions, keyed by userId
  - id: preagg
    type: stream-processor
    label: "Flink stage 1: pre-aggregate"
  - id: counter
    type: stream-processor
    label: "Flink stage 2: keyed window counts"
    note: RocksDB state, ~32 GB
  - id: merger
    type: stream-processor
    label: "Flink stage 3: top-K merge"
  - id: checkpoints
    type: object-storage
    label: "S3: Flink checkpoints"
  - id: redis
    type: cache
    label: "Redis: trending lists"
  - id: cdn
    type: cdn
    label: CDN (15 s TTL)
  - id: api
    type: service
    label: Trending API
  - id: meta-cache
    type: cache
    label: Video metadata cache
  - id: raw
    type: object-storage
    label: "S3: raw events (Parquet)"
  - id: spark
    type: batch-processor
    label: "Spark: daily exact top-K"
  - id: daily
    type: kv-store
    label: trending_daily table
  - id: monitoring
    type: monitoring
    label: Lag and freshness alerts
edges:
  - from: client
    to: collectors
    label: play events (batched)
  - from: collectors
    to: kafka
    label: acks=all
  - from: kafka
    to: preagg
    label: consume
    style: dashed
  - from: preagg
    to: counter
    label: partials by (scope, video)
  - from: counter
    to: merger
    label: local top-100s
  - from: counter
    to: checkpoints
    label: state snapshots
    style: dashed
  - from: merger
    to: redis
    label: CAS write each minute
  - from: kafka
    to: raw
    label: sink connector
    style: dashed
  - from: raw
    to: spark
    label: daily read
    style: dashed
  - from: spark
    to: daily
    label: exact top 1000
    style: dashed
  - from: client
    to: cdn
    label: GET /trending
  - from: cdn
    to: api
    label: cache miss
  - from: api
    to: redis
    label: read list
  - from: api
    to: meta-cache
    label: titles, thumbnails
  - from: api
    to: daily
    label: past days
  - from: counter
    to: monitoring
    label: lag, watermark age
    style: dashed
```

## Deep Dives

### Counting: exact keyed state or sketches

- **Exact counts in partitioned keyed state (reference).** About 32 GB across 64 tasks, as estimated. Counts are exact over the processed stream, the merge is exact, and the logic is easy to verify. The cost is that state grows with the number of distinct keys, and checkpoints and restores move tens of gigabytes.
- **Count-Min Sketch plus a candidate heap.** A d × w grid of counters. Each event increments one cell per row, and the estimate is the minimum across rows. It never undercounts, and it overcounts by at most εN with probability 1 − δ, where w = ⌈e/ε⌉ and d = ⌈ln(1/δ)⌉. For the global 1-hour window at peak, N ≈ 350k × 3,600 ≈ 1.26B. With ε = 10⁻⁵ the error is at most ~12,600 views; with δ = 1%, d = 5 and w = 271,829, which is 1.36M counters × 4 B ≈ 5.4 MB. A sketch only answers "how many for this item?", so a min-heap of current top candidates must be kept alongside it. Sketches with the same hash functions merge by adding cells, and a window sketch is the sum of its minute sketches. Subtracting an expired minute is valid as long as the conservative-update optimization is not used. The costs: one sketch per scope per bucket (201 × 60 for the hourly window) must be sized to each scope's traffic. The error is relative to total window volume, so mid-list items in large windows are visibly overcounted. And without key partitioning, 64 tasks each ship a 5.4 MB global sketch every minute (~350 MB/min).
- **Space-Saving / Misra-Gries summaries.** Keep m counters; when a new item arrives and all counters are taken, it replaces the smallest and inherits its count. Every item with frequency above N/m is guaranteed to be present, and overcount is at most N/m. With m = 10,000 for K = 100, the error is at most 0.01% of window traffic in about 0.5 MB. Summaries are mergeable but cannot subtract, so a sliding window has to merge per-bucket summaries at query time.

**Choice.** The key space here is bounded (~200M keys per day), and 32 GB of distributed state is cheap. Exact state therefore removes accuracy debates over creator-facing numbers and makes the merge provably correct. A Count-Min-plus-heap design that states ε, δ and memory, re-scores candidates per window and keeps the batch path for exact numbers is an equally passing answer and the one many interviewers expect. Sketches become the better tool when the key space is effectively unbounded (search queries, URLs, IP addresses, user-item pairs), or when counting must happen in memory-constrained places such as every API host or edge location.

### Sliding windows and late events

**Window shape.** Tumbling windows ("since 10:00") make the list jump at each boundary and do not match "last hour". Naive hopping windows of 1 hour sliding every minute keep 60 overlapping copies of every counter. True per-event sliding is exact but far more work than a one-minute refresh needs.

**Bucketed sliding window (reference).** Per key, keep event-time minute buckets for the last 60 minutes and hour buckets for the last 24 hours, plus running totals. Each minute, a window's total gains the new bucket and loses the bucket that slid out. The 5-minute and 1-hour windows are exact at minute granularity. The 24-hour window is the current partial hour (from minute buckets) plus the previous 23 complete hours, so it spans 23–24 hours depending on the clock. Exact 24-hour sliding would need 1,440 minute buckets per key, about 24× the state, for a precision nobody notices on a trending shelf.

**Event time and watermarks.** Counts go into the bucket of the event's own timestamp, not its arrival time, so replaying a backlog after an outage produces the same lists as live processing. The watermark trails the highest event time seen by 20 seconds. A minute counts as closed, and its lists are emitted, when the watermark passes it. Clamping client timestamps at the collectors stops one skewed clock from pushing the watermark forward and making everyone else's events late.

**Late events.** An event that arrives after its minute was emitted is still added to its bucket while that bucket is inside a window, and appears in the next minute's lists. Published lists are never rewritten. Events older than 24 hours, such as views from offline mobile clients, are dropped from the live path but still counted by the batch job.

### Hot keys and merging partial results

**Hot keys.** Hashing by (scope, videoId) sends every view of a viral video to one task. At 100k views/s, that would exceed what one task can apply to RocksDB-backed state. Stage-1 pre-aggregation caps the hot key's input to stage 2 at 64 tasks × one flush per 5 s ≈ 13 records/s, whatever the view rate. Keying Kafka by `userId` keeps ingestion partitions even. Key salting is an alternative: split detected hot keys into N sub-keys and sum them later. It needs hot-key detection and an extra aggregation step, whereas pre-aggregation protects every key automatically.

**Why naive merging is wrong.** Suppose each of 10 workers computes a local top 10 from whatever events it happened to receive. Video X gets 900 views on each worker, 9,000 in total. Meanwhile each worker's local top 10 consists of different videos with 1,000 views each that appear nowhere else. X is the global number one but appears on no local list. Fixes:
- **Partition by key before ranking (reference).** The union of local top-K lists then provably contains the global top K.
- **Bigger candidate lists** (top 10,000 per worker) reduce misses but do not remove them, and candidates' counts are still partial.
- **Sketch merge.** Adding sketches cell by cell fixes the counts but not recall: candidates still come from local heaps, which miss X. Either key-partition the sketch stage too (each worker owns a slice of videos, with its own sketch and heap), or have each of P workers report every item whose local estimate exceeds T/P, where T is the current K-th global count. Any item above T globally must clear that bar on at least one worker.

**Merge cost.** Each (window, scope) merge combines 64 lists of 100 entries per minute, which takes microseconds. The global scope is a single key at stage 3 but receives only 64 small messages per minute, so it is not a hot spot. Producing the local lists is the heavier step: each task scans its live keys (~3M for the 24-hour window) into a size-100 min-heap per (window, scope), a few seconds per minute. If that becomes a bottleneck, the 24-hour lists can refresh every 5 minutes.

### Failures, exactly-once counting and reconciliation

**Checkpoints.** Flink snapshots Kafka offsets and all keyed state together every 30 seconds, using incremental RocksDB checkpoints to S3. After a crash, the job restores the last checkpoint and re-reads Kafka from the saved offsets. Each event therefore changes state exactly once even though some events are read twice.

**Idempotent output.** Redis writes are not part of the checkpoint transaction, so recovery re-emits lists for minutes already published. Each write replaces a whole (window, scope) list, and the compare-and-set script ignores an older `asOf`, so re-emission is harmless and the API never goes backwards in time.

**Recovery time.** Restoring ~32 GB across 64 tasks (~0.5 GB each) from S3 takes under a minute. After a 10-minute outage at peak the backlog is ~210M events. With capacity at 2× peak (700k/s) and 350k/s still arriving, it drains in about 10 minutes, and event-time processing gives correct lists afterwards. Meanwhile the API serves the last lists with their `asOf`, and the home page hides the shelf once a list is more than 10 minutes old.

**What is not exactly-once.** Client retries create duplicates with the same `eventId`, under 1% of traffic. Removing them in the stream means shuffling all 350k events/s by event ID and holding ~200M IDs for a 10-minute window (~6 GB, or per-minute Bloom filters). The reference accepts the small inflation in live lists, which does not change rankings in practice, and deduplicates exactly in the batch path.

**Reconciliation.** The nightly job reports the overlap of the live and exact top 100 and the largest count difference. Drift beyond a threshold raises an alert, which catches bugs in streaming code. Because raw events are kept in S3, any bug can be fixed and the affected days recomputed. Monitoring also covers consumer lag, watermark delay, checkpoint duration and the `asOf` age of every list.

## Key Points

```keypoints
- id: precomputed-lists
  title: Lists are precomputed continuously, not computed per request
  description: >
    A streaming job maintains windowed counts (exact or sketched) and publishes each
    top-K list once per minute to a fast store; requests never aggregate raw events.
  weight: 3
  signals: [stream-processor, cache, kv-store]
- id: bounded-counting-state
  title: Counting state sized and bounded deliberately
  description: >
    Either exact keyed counts with time buckets (state estimated from distinct keys)
    or a sketch/summary (count-min plus heap, Space-Saving) with stated error bounds
    and memory, and a reason for the choice.
  weight: 3
- id: correct-distributed-merge
  title: Partial results merged correctly
  description: >
    Recognizes that local top-K lists from arbitrarily partitioned workers can miss
    the true top K; partitions by item before ranking (exact counters or a
    per-partition sketch and heap), or merges sketches and re-scores a candidate set
    wide enough to contain every global top-K item.
  weight: 3
- id: sliding-window-buckets
  title: Sliding windows from time buckets with event-time semantics
  description: >
    Windows are built from minute/hour buckets (counters or per-bucket sketches) with
    expiry by subtraction or by re-summing buckets, use event time and watermarks,
    and define how late events are handled.
  weight: 3
- id: hot-key-preaggregation
  title: Viral items do not overload one worker
  description: >
    Local pre-aggregation (combiners) or key salting before any keyed stage, or
    counting on evenly partitioned workers with mergeable sketches; ingestion
    partitioned so one item cannot create a hot partition.
  weight: 2
- id: durable-buffered-ingest
  title: Durable, replayable event buffer
  description: >
    A partitioned log decouples producers from counting, absorbs 3x peaks and
    outages, and allows replay and backfill.
  weight: 2
  signals: [event-stream, message-queue]
- id: exactly-once-recovery
  title: No double counting on failure
  description: >
    Processing state and input offsets are checkpointed together, and published
    lists are written idempotently with a version or timestamp so replays cannot
    regress them.
  weight: 2
- id: exact-batch-path
  title: Exact batch path for official numbers
  description: >
    Raw events are archived; a batch job deduplicates and computes exact daily lists
    and checks live accuracy.
  weight: 2
  signals: [batch-processor, object-storage, data-warehouse]
- id: cached-read-path
  title: Read path served from cache
  description: >
    Lists are identical for all users, so a CDN or cache absorbs nearly all of the
    50k requests/s and responses carry an as-of time.
  weight: 1
  signals: [cdn, cache]
```

## Trade-offs and Alternatives

- **Count-Min Sketch plus heap as the counting core** (the common textbook answer, fully valid). Workers keep per-minute sketches per scope sized from ε and δ; a window sketch is the sum of its minute sketches. Candidates are items whose minute estimate exceeded T/60 (T is the current K-th window count; anything above T must pass that in some minute), divided by P again if workers are not key-partitioned, and are re-scored against the window sketch each minute. With the batch path supplying exact daily numbers, this is the classic fast/slow-path design; Space-Saving per bucket works the same way. Memory stays fixed however many keys exist, at the price of bounded overcounting. Better for unbounded key spaces (search queries, URLs) or counting on many hosts.
- **Lambda architecture.** An approximate fast path plus a batch path that overwrites lists with exact numbers every hour. This suits teams with strong batch infrastructure that need audited numbers sooner than daily.
- **Real-time OLAP store** (Druid, Pinot, ClickHouse). The stream writes per-minute counts per (scope, video), and a scheduled `GROUP BY ... ORDER BY views DESC LIMIT 100` refreshes each list. There is less custom code and ad-hoc windows and dimensions come for free, but 24-hour queries need hourly rollups and the cluster costs more. This is a good fit when many teams want flexible top-N slices.
- **Redis sorted sets as counters.** `ZINCRBY` per (scope, minute) set after pre-aggregation, and `ZUNIONSTORE` over the last 60 sets for a window. Simple at modest volume, but each minute set holds millions of members and 24-hour unions are heavy. This works for smaller products.
- **Micro-batch streaming** (e.g. Spark Structured Streaming with one-minute triggers). It fits the one-minute refresh naturally.
- **Tumbling windows** ("this hour", "today") if product accepts lists that reset at boundaries. State and logic become much simpler.
- **Exact deduplication in the stream**, keyed by event ID, if live counts ever feed payments.

## Common Mistakes

- Running `GROUP BY ... ORDER BY count DESC` over the raw events table for each page view.
- Merging local top-K lists from randomly partitioned workers and calling the result exact.
- Keying the stream by video ID with no pre-aggregation, so one viral video saturates one task.
- Proposing a count-min sketch without a way to enumerate candidates, or without stating ε, δ and memory.
- Using tumbling windows when the requirement says "last hour", or recomputing every window from raw events each minute.
- Bucketing by processing time, so a replay after an outage dumps hours of views into one minute.
- Ignoring double counting when a worker restarts and replays input.
- Incrementing counters in a shared database at 700k writes/s.

## Follow-up Questions

- **How would you compute "rising" instead of raw counts?** Score each item by its last-hour count against its expected count, for example the average of its previous 24 hourly buckets plus a smoothing constant, with a minimum-views floor. The buckets already exist in stage 2, so this is another ranking function over the same state.
- **How would you add a category dimension?** Each event expands into more keys (global, country, category, country × category). State and stage-1 output grow roughly with the number of keys per event, so add only the combinations product needs and estimate the extra state first.
- **How do you resist view farming?** Besides bot tagging, count at most one view per (user, video) per hour. Kafka is already partitioned by `userId`, so stage 1 can deduplicate locally with a per-hour Bloom filter (up to ~1B pairs in a peak hour at 1% false positives ≈ 1.2 GB across all tasks) without an extra shuffle.
- **What changes if K becomes 10,000?** Merge traffic grows 100× to ~100 MB/s if applied everywhere, so limit large K to the global scope and widen local lists only there. With sketches, candidate heaps must grow accordingly.
- **Kafka is unavailable for 30 minutes. What do users see?** Collectors buffer to local disk and clients retry, and the API keeps serving the last lists with their `asOf`. The shelf is hidden after 10 minutes, and event-time processing restores correct lists after catch-up.
- **Can you serve "top videos of the last 7 days" from the daily lists?** Not exactly: a video ranked 1,001st every day can be in the weekly top 100. Either run the query on the warehouse's per-video daily totals, or accept an approximation and label it.
- **How do you test the accuracy of the streaming job?** Replay a recorded day through a staging copy of the job and diff its lists against the batch output at the same boundaries. In production, alert on the nightly overlap metric.
