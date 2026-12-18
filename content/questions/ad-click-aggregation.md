---
slug: ad-click-aggregation
title: Design Ad Click Event Aggregation
difficulty: hard
category: data
tags: [stream-processing, exactly-once, event-time, watermarks, olap, top-k, reconciliation, kafka]
summary: Count 2 billion ad clicks a day exactly once, show advertisers per-minute counts within 2 minutes, rank top ads live, and produce billing-grade daily totals.
timeLimitMinutes: 60
---

## Problem

We run an ad network. When a user clicks an ad on a publisher's site or app, the click goes through our servers and then on to the advertiser's landing page. Advertisers pay per click.

Design the system that counts those clicks. Advertisers want to see clicks on their ads within a minute or two, broken down by minute, and our account managers want a live view of the most-clicked ads. Finance uses the same counts to bill advertisers.

Ad selection and ad serving already exist. Start at the moment the user clicks.

## Clarifying Questions

- **What volume should we plan for?** About 2 billion clicks per day across 10 million active ads. Peaks reach about 5x the average during prime time and large live events.
- **Which queries matter most?** Two. First, the click count for an ad over the last M minutes, per minute, optionally filtered by country and device type. Second, the 100 most-clicked ads over the last 1, 5 or 60 minutes, globally and per ad category. Advertisers can query only their own ads.
- **How fresh and how exact must the numbers be?** Dashboards should reflect a click within 2 minutes, and those numbers may be provisional. Billing must be exact and is finalized the following day.
- **What counts as a billable click?** At most one click per impression, within 24 hours of the impression, excluding clicks we classify as invalid: bots, fraud, duplicates. Advertisers see valid and invalid counts separately.
- **Can a click's classification change later?** Yes. Offline fraud models flag traffic hours or days later. Billing must reflect that before invoicing; corrections after invoicing become credits.
- **Do we keep raw events?** Yes, for 3 years, for audits, disputes and reprocessing.
- **Does the redirect latency matter?** Very much. Tracking may add at most 50 ms at p99, and a problem in the analytics pipeline must never break the redirect.
- **Single region or global?** Design the core in one region; we can discuss multiple regions afterwards.

## Functional Requirements

- Record every click and redirect the user to the advertiser's landing page.
- Per-ad, per-campaign and per-advertiser click counts per minute for recent ranges, filterable by country and device type; hourly and daily totals for older ranges.
- Top 100 most-clicked ads over the last 1, 5 and 60 minutes, globally and per category, refreshed every minute.
- Classify every click as valid or invalid (duplicate, bot, expired token, fraud) and report both counts with reasons.
- Final, reconciled daily billable counts per campaign for invoicing; later corrections as adjustments.
- Retain raw events for audit and reprocessing.
- Impression and conversion tracking, budget pacing, ad selection and invoicing itself (out of scope).

## Non-Functional Requirements

- Scale: 2B clicks/day, 150k clicks/s design peak, 10M active ads; 3x growth by adding nodes.
- Redirect: tracking adds under 50 ms at p99; click capture available 99.99%.
- Durability: a click is in a replicated log (or, during a log outage, on the tracker's local disk) before the user is redirected.
- Freshness: an aggregate reflects a click within 2 minutes at p99, about 1 minute typically.
- Correctness: each valid click is counted exactly once in aggregates despite retries, replays and failures. Real-time totals within 0.5% of a batch recount under the same rules (offline fraud labels are reported separately); final billing counts exact with respect to the raw archive and the final fraud labels.
- Query: p99 under 500 ms for an ad or advertiser over 24 hours, under 100 ms for top-N; 5,000 queries/s at peak; 99.9% availability.
- Retention: minute aggregates 90 days, hourly aggregates and raw events 3 years.

## Capacity Estimation

**Traffic**

- 2B / 86,400 s ≈ 23,000 clicks/s on average; 5x peak ≈ 115,000/s; design for 150,000/s.
- A tracker instance handles about 5,000 clicks/s (TLS ends at the load balancer; work is an HMAC check, a Kafka produce and a redirect), so 30 instances cover the peak. Run 48 across 3 zones: losing a zone leaves 32.

**Events and bandwidth**

- About 300 B per serialized event (IDs, timestamps, IP, user agent, geo, device): 2B × 300 B = 600 GB/day; at peak 150,000 × 300 B = 45 MB/s.

**Kafka**

- `clicks-raw`: 600 GB/day × 7 days × replication factor 3 ≈ 12.6 TB.
- 64 partitions: under 1 MB/s each at peak, far below per-partition limits. The count is set by consumer parallelism (64 stream tasks) and growth, not by throughput.

**Raw archive**

- Parquet compresses this data about 5x: 120 GB/day, 44 TB/year, about 130 TB for 3 years in object storage.

**Aggregates**

- 2B / 1,440 ≈ 1.4M clicks per minute. Popular ads collapse into one row per (ad, minute, country, device), but most of the 10M ads get fewer than one click a minute, so assume about 0.8M rows per minute: 1.15B rows/day.
- About 25 B per row compressed in a columnar store: about 29 GB/day; 90 days ≈ 2.6 TB, 5.2 TB with two replicas. Hourly rollups shrink far less than 60x because most keys get only a few clicks an hour; assume about a quarter of the minute rows, ~7 GB/day or ~8 TB over 3 years.

**Stream processing state**

- Deduplication: 2B impression IDs/day × about 60 B in RocksDB ≈ 120 GB, about 2 GB per task at parallelism 64.
- Open windows: 16 minutes (current plus 15 of allowed lateness) × 0.8M keys × about 100 B ≈ 1.3 GB.
- Top-N: 10M ads × 60 one-minute buckets × 4 B = 2.4 GB.
- Throughput: plan for 5,000–10,000 events/s per task including the state lookup. 64 tasks give 320,000–640,000/s, 2–4x the peak, which is the headroom needed to catch up after an outage.

**Queries**

- 5,000 queries/s at peak. Top-N lists are precomputed (a few MB in Redis). A 60-minute query for one ad reads at most 60 minutes × a few dozen (country, device) rows.

## API Design

```http
GET /c/{token}
# token = base64url(impression_id, ad_id, campaign_id, advertiser_id, category_id,
#         publisher_id, impression_ts, landing_url) + HMAC-SHA256 from the ad server
# 302 Location: landing_url. The click is in Kafka (or the local spill log) first.
# The landing URL comes only from the signed token, so the endpoint is not an open redirect.

GET /v1/ads/{ad_id}/clicks?from=<ts>&to=<ts>&granularity=minute|hour|day&country=<cc>&device=<type>
# -> [{ts, valid_clicks, invalid_clicks}], plus a provisional flag for unreconciled ranges

GET /v1/advertisers/{advertiser_id}/clicks?from=<ts>&to=<ts>&group_by=ad,country

GET /v1/top-ads?window=1m|5m|60m&n=100&category=<id>
# -> {window_end, computed_at, ads: [{ad_id, clicks}]}

GET /v1/billing/campaigns/{campaign_id}/daily?date=<yyyy-mm-dd>
# -> {billable_clicks, invalid_clicks, status: provisional|final, run_id}
```

Advertiser endpoints check that the caller's account owns the ad, campaign or advertiser ID.

## Data Model

**Raw click event** (Avro in Kafka keyed by `impression_id`; Parquet in S3 partitioned by arrival date and hour):

- `click_id` (UUIDv7, assigned by the tracker), `impression_id` (the deduplication key)
- `ad_id`, `campaign_id`, `advertiser_id`, `category_id`, `publisher_id`
- `click_ts` (tracker receive time; this is the event time), `impression_ts`
- `user_key` (hashed cookie or device ID), `ip` (truncated after 30 days), `user_agent`, `country`, `device_type`, `token_valid`

**Minute aggregates**: `ad_clicks_1m` in a real-time OLAP store (Apache Pinot in the reference), consumed from Kafka:

- Primary key (`ad_id`, `minute_ts`, `country`, `device_type`); columns `advertiser_id`, `campaign_id`, `category_id`, `valid_clicks`, `invalid_clicks`, `version`.
- Upsert table: for each primary key the row with the highest `version` wins, so re-emitted or replayed rows replace older ones instead of adding to them. The input topic is partitioned by `ad_id`, so all versions of a key land in the same partition, as the upsert requires.
- Time column `minute_ts`; inverted indexes on `advertiser_id`, `campaign_id`, `country`.

**Final aggregates**: `ad_clicks_final` with the same schema, written by the daily reconciliation job, plus hourly rollups for ranges older than 90 days. The query service reads final rows for reconciled days and real-time rows for the rest.

**Top-N lists** (Redis): `top:{scope}:{window}` → a JSON list of 100 (ad_id, clicks) with `window_end`, replaced every minute by a write that is skipped if the stored `window_end` is newer, so a job replay cannot regress it. Scopes are global plus about 300 categories; windows are 1, 5 and 60 minutes: about 900 keys × 3 KB ≈ 2.7 MB.

**Billing** (PostgreSQL): `campaign_daily_clicks(campaign_id, date, billable_clicks, invalid_clicks, status, run_id, finalized_at)` with primary key (`campaign_id`, `date`); `billing_adjustments(id, campaign_id, date, delta_clicks, reason, run_id, created_at)`, append-only; `reconciliation_runs(date, run_id, status, stream_total, batch_total)`. This data is small, transactional and audited, so a relational database fits.

**Stream state** (Flink, RocksDB, checkpointed to S3): impression IDs with first-seen time (24-hour TTL), open window accumulators, per-ad rolling minute buckets.

Why a real-time OLAP store for aggregates: advertisers slice by ad, campaign, country and device over billions of rows at thousands of queries per second with sub-second latency, and rows must be queryable seconds after they are produced. A columnar engine with Kafka ingestion and upserts fits; a wide-column store fits per-ad lookups but not ad-hoc group-bys.

## High-Level Design

**Click path.**

1. The user clicks; the browser requests `/c/{token}` from the nearest tracker through the load balancer.
2. The tracker verifies the HMAC locally (no database call), assigns `click_id`, stamps `click_ts`, derives country from the IP and device type from the user agent, and produces the event to `clicks-raw` keyed by `impression_id` with an idempotent producer and acks=all. When Kafka acknowledges (typically 5–15 ms), it returns a 302 to the landing URL. If Kafka has not acknowledged within 30 ms, the event goes to a local spill log on SSD and the user is redirected anyway; a background shipper drains the spill log into Kafka once it is healthy.

**Aggregation path.**

3. A Flink job consumes `clicks-raw` with event-time watermarks. It validates each click, deduplicates by `impression_id`, pre-aggregates locally, and counts valid and invalid clicks in one-minute windows per (ad, minute, country, device). A window emits when the watermark passes its end and re-emits with a higher version (an emission counter kept in window state, so replays reproduce it) when late clicks arrive. Output goes to `clicks-1m` through a transactional producer committed with each checkpoint (every 10 s).
4. Pinot consumes `clicks-1m`, reading only committed transactions, into the upsert table. Rows are queryable a few seconds after commit.
5. A second branch of the same job keeps per-ad rolling counts and, every minute, writes the top-100 lists to Redis.

**Query path.**

6. The query service authorizes the caller, reads time series and breakdowns from Pinot and top-N lists from Redis, caches responses for 10 s, and labels unreconciled ranges as provisional. It serves billing counts and learns which days are reconciled from PostgreSQL.

**Reconciliation path.**

7. A Kafka Connect sink archives `clicks-raw` to S3 as hourly Parquet files. Each day the reconciliation job recomputes the previous day's exact counts from the archive, applying final invalid-traffic labels from the offline model. It compares the result with the streaming totals, writes final rows to `ad_clicks_final` and final billing counts to PostgreSQL, and alerts on discrepancies. Freshness (watermark lag) and reconciliation differences feed monitoring.

```graph
title: Ad click aggregation, reference architecture
direction: LR
nodes:
  - id: users
    type: client
    label: Browsers / Apps
  - id: lb
    type: load-balancer
    label: Load Balancer
  - id: tracker
    type: app-server
    label: Click Tracker (x48)
    note: verify HMAC, produce, 302
  - id: landing
    type: third-party-api
    label: Advertiser Landing Page
  - id: raw
    type: event-stream
    label: "Kafka: clicks-raw (64 partitions)"
  - id: flink
    type: stream-processor
    label: "Flink: validate, dedup, aggregate"
    note: event time, exactly-once
  - id: agg
    type: event-stream
    label: "Kafka: clicks-1m (transactional)"
  - id: olap
    type: data-warehouse
    label: "Pinot: ad_clicks_1m + final"
    note: upsert by key, latest version
  - id: topn
    type: cache
    label: "Redis: top-N lists"
  - id: api
    type: service
    label: Query Service
  - id: advertisers
    type: client
    label: Advertiser Dashboard / API
  - id: lake
    type: object-storage
    label: "S3: raw clicks (Parquet)"
  - id: ivt
    type: ml-model
    label: Invalid-Traffic Model (offline)
  - id: batch
    type: batch-processor
    label: Daily Reconciliation Job
    note: same logic, bounded input
  - id: billing
    type: sql-db
    label: "Postgres: billing counts"
  - id: mon
    type: monitoring
    label: Freshness + Reconciliation Alerts
edges:
  - from: users
    to: lb
    label: GET /c/{token}
  - from: lb
    to: tracker
  - from: tracker
    to: raw
    label: produce, acks=all
  - from: tracker
    to: landing
    label: 302 redirect
  - from: raw
    to: flink
    label: consume
    style: dashed
  - from: raw
    to: lake
    label: hourly archive
    style: dashed
  - from: flink
    to: agg
    label: 1-min counts (2PC)
    style: dashed
  - from: agg
    to: olap
    label: ingest, upsert
    style: dashed
  - from: flink
    to: topn
    label: top-N every minute
    style: dashed
  - from: advertisers
    to: api
    label: REST
  - from: api
    to: olap
    label: per-ad queries
  - from: api
    to: topn
    label: top-N reads
  - from: api
    to: billing
    label: billing, reconciled days
  - from: lake
    to: ivt
    label: training, scoring
    style: dashed
  - from: ivt
    to: batch
    label: invalid-click labels
    style: dashed
  - from: lake
    to: batch
    label: daily
    style: dashed
  - from: batch
    to: olap
    label: final rows
    style: dashed
  - from: batch
    to: billing
    label: final daily counts
    style: dashed
  - from: batch
    to: mon
    label: stream vs batch diff
    style: dashed
  - from: flink
    to: mon
    label: watermark lag
    style: dashed
```

## Deep Dives

### Exactly-once counting, end to end

Duplicates enter in four places: users double-click or go back and click again (same impression, new click); the tracker retries a produce, or replays its spill log for an event Kafka had actually stored; Flink restarts from a checkpoint and reprocesses events after it; and the OLAP store re-consumes its input after a server restart.

Options:

- **Increment counters from the consumer** (Redis `INCR`, a counter column, `UPDATE ... SET count = count + 1`). Simplest, but any retry or replay double counts, and a blind increment cannot be made idempotent without tracking which events were applied. Not acceptable for billing-grade numbers.
- **At-least-once processing with idempotent writes.** The job emits the absolute count for a key (ad, minute, country, device) and the store upserts it, so a replay rewrites the same value. Correct as long as the computation is deterministic and the deduplication state stays consistent with what was emitted.
- **Exactly-once processing.** Flink checkpoints snapshot source offsets, deduplication state and window state together. The Kafka sink writes inside a transaction that commits only when the checkpoint completes (two-phase commit), so readers using read-committed isolation see each output exactly once. Costs: output becomes visible only at checkpoint completion (0–10 s more latency with a 10 s interval), and the broker's transaction timeout must exceed the longest checkpoint plus recovery time, or a slow recovery aborts the open transaction and loses that output.

**Reference choice: both.** Exactly-once processing plus absolute values with upsert keys at the sink. Each covers most failures alone; together, neither a job replay nor a sink restart can inflate a count.

Deduplication is keyed by `impression_id` because that is the billing unit ("one click per impression"). Transport duplicates carry the same impression ID, so one mechanism handles both, and because the ID sits inside the signed token, nobody can forge fresh IDs to dodge deduplication. The state has a 24-hour TTL matching the billing rule: about 120 GB in RocksDB with incremental checkpoints. A Bloom filter would need only about 3.6 GB (2B entries at a 0.1% false-positive rate cost about 14.4 bits each), but its false positives would discard about 2M legitimate clicks a day: lost revenue, and undercounts advertisers cannot verify. Exact state is affordable here, so the reference keeps it.

The tracker's spill path is at-least-once on purpose: a click spilled after a Kafka timeout may also have reached Kafka, and deduplication absorbs the copy.

### Event time, watermarks and late clicks

**Which timestamp.** The tracker's receive time `click_ts` is the event time. Client clocks are untrusted, and processing time moves clicks between minutes whenever the pipeline lags: a 10-minute consumer lag after a restart would show a hole followed by a spike, and clicks near midnight would be billed on the wrong day.

**Where lateness comes from.** Spilled events drained minutes later, partitions consumed at uneven speeds, and restarts that replay partitions at different rates.

**Watermarks.** Each source partition tracks the largest `click_ts` it has seen minus 20 s (bounded out-of-orderness). The job's watermark is the minimum across partitions, and a partition idle for 1 minute is excluded so that one quiet partition cannot freeze every window.

**When to emit a window.** Options:

- Emit at the watermark and drop later clicks: lowest latency, but the real-time view undercounts whenever lateness exceeds 20 s.
- Hold the watermark back by minutes: nearly complete results, but every dashboard is that much staler.
- Emit at the watermark, keep window state for an allowed lateness, and re-emit updated rows (the reference). Late clicks within 15 minutes update their window, which re-emits its full count with a higher version, and the upsert replaces the earlier row. Clicks later than that go to a `clicks-late` side output. They are still in the raw archive, so the daily reconciliation counts them; an alert fires if they exceed 0.01% of traffic, which usually means a spill backlog.

**Freshness arithmetic.** A click at the start of minute T: the window ends at T + 60 s, fires when the watermark passes at about T + 80 s, is committed by the next checkpoint at T + 90 s at the latest, and is queryable in Pinot a few seconds later: about 95 s, or ~105 s with the query service's 10 s response cache, inside the 2-minute target. A click late in the minute shows up after about 35 s.

**Day boundaries.** The billing day is the UTC day of `click_ts`. Raw files are partitioned by arrival hour, so the reconciliation job for day D reads arrivals for D and the first hours of D + 1 and filters on `click_ts`. It starts at 02:00 UTC, after the 15-minute lateness horizon and the 1-hour spill-drain target have passed.

### Hot ads and skewed keys

Scenario: during a live sports broadcast one ad receives 40,000 clicks/s, about a third of peak traffic, mostly from one country on mobile.

- **Kafka partitioning.** `clicks-raw` is keyed by `impression_id`, so the hot ad spreads evenly over all 64 partitions. Keying by `ad_id` would put 40,000 × 300 B = 12 MB/s on one partition and one consumer task; that task falls behind, and because the job's watermark is the minimum across partitions, every window for every ad stalls with it.
- **Deduplication** is keyed by `impression_id`: uniform by construction.
- **Aggregation** is keyed by (ad, minute, country, device). Without help, one task would receive about 30,000 events/s for the hot key, several times its budget of 5,000–10,000/s.

Options for the aggregation step:

1. **Local pre-aggregation (a combiner).** Each upstream task sums counts per key in memory for up to 1 s, or until a size limit, then sends one partial row per key. Buffers are flushed when a checkpoint barrier arrives, so exactly-once still holds. The hot key now delivers at most 64 partial rows per second to its aggregator instead of 30,000 events.
2. **Key salting.** Add `salt = hash(impression_id) mod 16` to the key and merge the 16 partials in a second stage. It spreads the load, but multiplies rows for every key, including the overwhelming majority that are cold.
3. **Hot-key detection** that salts only detected keys. Least steady-state overhead, but it adds a feedback loop that must react within seconds when a new ad goes viral.

**Reference choice: local pre-aggregation**, because counting is associative: the combiner bounds per-key fan-in no matter which ad is hot and needs no detection. Flink's SQL planner offers the same optimization as two-phase (local-global) aggregation. Downstream, the hot ad is harmless: the top-N branch receives one total per ad per minute, and the OLAP store holds at most a few dozen rows per minute for it.

The same skew hits invalid-traffic rules keyed by IP address: carrier-grade NAT puts thousands of real users behind one IP. Rate rules therefore key on `user_key`, and IP-level rules use much higher thresholds.

### Top-N most-clicked ads over a sliding window

Goal: the top 100 ads by valid clicks over the last 1, 5 and 60 minutes, globally and for each of about 300 categories, refreshed every minute, out of 10M ads.

Options:

- **Query the OLAP store on demand**: sum over the last M minutes, group by ad, order, limit 100. For M = 60 that aggregates about 0.8M × 60 ≈ 48M rows. A columnar engine can do this in about a second on enough cores, acceptable with a 30 s cache at low query rates, wasteful at high ones.
- **Exact precomputation in the stream (the reference).** The branch is keyed by `ad_id`. Each task keeps, per ad, a ring of 60 one-minute counts and running sums for the 1-, 5- and 60-minute windows (2.4 GB in total). When the watermark passes a minute, each task computes its local top 100 per (scope, window) and sends it to a merge stage keyed by scope, which merges the 64 lists into the final top 100 and writes Redis. This is exact because ads are partitioned disjointly: an ad in the global top 100 must be in its own task's top 100. Late updates adjust the buckets and show up in the next minute's lists.
- **Approximate heavy hitters** (Count-Min Sketch with a heap, or Space-Saving): fixed small memory, and sketches add up, so a sliding window is the sum of the last M per-minute sketches. With width 2^18 and depth 7 (about 7 MB per minute), the overcount on a 60-minute window of about 83M clicks is at most about 860 clicks with 99.9% confidence: good enough for ranking, not for displayed counts. The right choice when keys number in the billions (top IPs or publisher-ad pairs for fraud analysis), unnecessary for 10M ads.

The classic trap: building the hourly top 100 by merging 60 per-minute top-100 lists. An ad ranked 101st in every minute could be first over the hour and would never appear. Merge full counts across time; merge top-K lists only across disjoint partitions of the key space.

Per-advertiser rankings do not need precomputation: the query service asks Pinot for that advertiser's ads only (at most thousands of rows per minute).

### Reconciliation, invalid traffic and the billing source of truth

Real-time numbers are provisional for three reasons: clicks later than the 15-minute horizon, fraud labels that arrive hours later (a click farm is often visible only in a full day of data), and bugs fixed after the fact.

**Real-time invalid-traffic rules** run in the stream: invalid signature, token older than 24 hours, repeated impression, known bot user agents and data-center IP ranges (broadcast state refreshed from a rules topic), a click within 1 s of the impression, a `user_key` exceeding N clicks per hour. Invalid clicks are counted in `invalid_clicks` with a reason, never silently dropped, so advertisers and auditors see both numbers.

**The daily reconciliation job** for day D:

1. Reads the raw archive for day D (plus D − 1, so an impression first clicked before midnight is not counted twice, and the early hours of D + 1 for stragglers).
2. Joins the offline model's invalid-traffic labels.
3. Applies the same validation, deduplication and aggregation logic as the stream.
4. Compares totals per campaign with the streaming numbers, using the batch counts before offline labels are applied, so pipeline errors are not confused with fraud reclassification (which is reported as its own delta). If the overall difference exceeds 0.5%, or any campaign differs by more than 1% and 100 clicks, publication is held and an engineer is alerted; otherwise it continues.
5. Writes final minute rows to `ad_clicks_final`, marks the day reconciled (the query service switches to final rows), and writes `campaign_daily_clicks` with status final.

Invoices are generated only from final rows. Fraud found after invoicing (within a 30-day window) triggers a rerun of the affected days and append-only rows in `billing_adjustments` (credits), never edits to invoiced numbers.

**How to structure batch and stream.** Options:

- **Lambda with two codebases** (for example Spark for batch, Flink for streaming): common and valid, but the two implementations drift, and then reconciliation differences reflect code rather than data.
- **Kappa only**: no batch path; corrections replay history through the streaming job. Simpler, but late fraud labels still require replays, and Kafka must keep weeks of data (tiered storage).
- **One codebase, two execution modes (the reference).** Validation, deduplication and aggregation are one Flink pipeline definition, run continuously on Kafka and in batch mode on bounded S3 input. The daily batch run is the billing source of truth; the stream is the fast approximation. Differences then come from data (lateness, new labels), not from code.

## Key Points

```keypoints
- id: durable-click-capture
  title: Durable click capture that does not slow the redirect
  description: >
    The tracker persists each click to a replicated log, or to a local spill file
    when the log is slow, before redirecting; it adds only milliseconds and never
    depends on the aggregation pipeline being healthy. Raw events are archived as
    the source of truth for replay and audits.
  weight: 3
  signals: [event-stream, message-queue, object-storage]
- id: exactly-once-counting
  title: Deduplication and exactly-once aggregation
  description: >
    Duplicates from double clicks, retries and replays are removed by a stable key
    (impression or click ID); state and outputs are committed atomically or written
    as idempotent absolute values keyed by window, so failures never double count.
    Blind increments are avoided.
  weight: 3
  signals: [stream-processor]
- id: event-time-windows
  title: Event-time windows with watermarks and late-data handling
  description: >
    Clicks are bucketed by when they happened, not when they were processed;
    watermarks decide when a minute is complete, late clicks within a bounded
    horizon update results, and later ones are reconciled in batch instead of
    being dropped.
  weight: 3
  signals: [stream-processor]
- id: preaggregated-query-store
  title: Pre-aggregated storage built for the query patterns
  description: >
    Minute-level aggregates keyed by ad, minute and the needed dimensions in a
    store built for low-latency slicing (real-time OLAP, columnar or wide-column),
    with rollups and retention, sized from the numbers (about 1B rows per day);
    queries never scan raw events.
  weight: 2
  signals: [data-warehouse, wide-column-db, time-series-db]
- id: hot-key-handling
  title: Hot ads and skewed keys
  description: >
    The log is partitioned by a uniform key rather than by ad, and aggregation uses
    local pre-aggregation or key salting, so one viral ad cannot overload a single
    partition or task and stall progress for every ad.
  weight: 2
- id: correct-top-n
  title: Correct top-N over sliding windows
  description: >
    Top-N is computed from full per-ad counts over the window, precomputed or
    queried; top-K lists are merged only across disjoint key partitions, never
    across time buckets; sketches are acceptable when approximate ranking is enough.
  weight: 2
  signals: [cache, kv-store]
- id: reconciliation-billing
  title: Batch reconciliation as the billing source of truth
  description: >
    Real-time numbers are provisional; a periodic job over the raw archive
    recomputes exact counts with final fraud labels, compares them with the stream,
    publishes final figures for invoicing, and handles later corrections as
    adjustments.
  weight: 3
  signals: [batch-processor, object-storage]
- id: invalid-traffic
  title: Invalid-traffic filtering with transparent counts
  description: >
    Signed click tokens, real-time rules (duplicates, bots, expired tokens, per-user
    rates) and offline models classify clicks; invalid clicks are counted
    separately with a reason instead of being discarded.
  weight: 2
  signals: [ml-model]
```

## Trade-offs and Alternatives

- **Raw events straight into an OLAP store** (ClickHouse with materialized views, or Druid or Pinot with ingestion-time rollup), aggregating at write or read time without a separate stream processor. Fewer moving parts and valid at 2B rows/day. Exact deduplication and windowed fraud rules then run upstream or in the daily batch, and real-time numbers are less exact.
- **Local append-only log tailed by a shipper** (the classic log-watcher pattern): the tracker fsyncs each click to a local file before redirecting and an agent ships the file to Kafka. Redirect latency no longer depends on Kafka at all, but a lost host loses the clicks not yet shipped (seconds' worth), so it suits replicated or network-attached volumes. Equivalent to the reference's spill path used all the time.
- **Micro-batch streaming** (Spark Structured Streaming) instead of Flink: tens of seconds of latency, well inside the 2-minute target; attractive when the team already runs Spark for the batch side.
- **Kafka Streams**: no separate cluster, state in local RocksDB backed by changelog topics, exactly-once through Kafka transactions. Good at moderate scale; 120 GB of deduplication state and repartitioning at 150k events/s are heavier to operate.
- **Wide-column or key-value store for aggregates** (Cassandra, Bigtable, DynamoDB keyed by ad and minute) with absolute-value upserts: excellent for per-ad lookups at high query rates; weak at ad-hoc group-bys, so advertiser breakdowns need their own precomputed tables.
- **ClickHouse ReplacingMergeTree** instead of Pinot upserts: same latest-version-wins idea, but duplicates are removed at merge time, so queries must deduplicate explicitly (`FINAL` or `argMax`).
- **Kappa only, or Lambda with separate codebases**: both valid, as discussed in the reconciliation deep dive; Kappa suits rare corrections and long log retention, Lambda suits teams with an established batch stack.
- **Approximate top-N with sketches**: when the key space is huge or memory tight and displayed counts need not be exact.
- **Client-side click beacons** (the browser pings a tracking endpoint while navigating straight to the landing page): no redirect hop for the user, but less reliable (blocked or dropped pings) and easier to fake, so it needs stronger fraud controls.
- **A managed stack** (managed Kafka or Kinesis, managed Flink, a cloud warehouse): the same architecture with less operational load.

## Common Mistakes

- Incrementing counters directly from the consumer (`INCR`, `count = count + 1`): every retry or replay double counts, and there is no audit trail.
- Windowing by processing time, so lag or a restart moves clicks into the wrong minutes and the wrong billing day.
- Partitioning raw clicks by `ad_id`, creating a hot partition that stalls the whole pipeline.
- Building the 60-minute top 100 by merging per-minute top-100 lists.
- Billing straight from the real-time path, with no raw archive and no reconciliation.
- Blocking the redirect on database writes or the whole pipeline, or buffering clicks only in memory so a crash loses them.
- Unsigned click URLs or a landing URL taken from a query parameter: click injection and an open redirect.
- Silently dropping late or invalid clicks instead of counting them separately and reconciling them.

## Follow-up Questions

- **The Flink job is down for 30 minutes. What happens?** Redirects are unaffected and clicks accumulate in Kafka (7-day retention). The job restarts from its last checkpoint; the backlog is about 1,800 s × 23,000 ≈ 41M events at average load, and with about 300,000 events/s of spare capacity it catches up in under 3 minutes (at peak, ~200M events take 7–17 minutes). Event time puts clicks into the right minutes and idempotent outputs prevent double counting. Meanwhile the watermark-lag alert fires and dashboards show a "data delayed" banner.
- **How would you add impressions and click-through rate?** Impressions are about 100x clicks (200B/day). Same pipeline shape on a separate topic, aggregated into the same (ad, minute, country, device) keys; CTR is computed at query time as clicks divided by impressions. Exact real-time impression deduplication would need about 12 TB of state, so rely on idempotent logging at the ad server and exact deduplication in the batch job.
- **Advertisers have daily budgets. How do you stop serving their ads in time?** Pacing needs spend within seconds, not exactness. A separate branch keeps per-campaign spend from validated clicks in a fast key-value store that ad servers read; small overspend is tolerated, and the billing job caps the charge at the budget.
- **How do you go multi-region?** Trackers in each region write to a regional Kafka cluster so capture never depends on another region. Raw topics are mirrored into the aggregation region; alternatively each region aggregates and the per-minute rows are summed, since counts are additive. An impression is served and almost always clicked in one region; the rare cross-region duplicates are removed by the daily batch over the merged archive.
- **A bug inflated counts for three days. How do you fix it?** Fix the code, rerun the batch mode of the same pipeline over the raw archive for those days, compare, replace the final rows, and recompute billing. Already invoiced periods get adjustments. Keeping raw events is what makes this possible.
- **How do you prove a count to an advertiser who disputes it?** Every final number carries a run ID. The raw clicks behind it (click IDs, timestamps, validity reasons) can be exported for their ads, and rerunning the deterministic job on the same input gives the same result.
- **How do you know the pipeline is correct right now, not just tomorrow?** Synthetic canary clicks on test ads with known per-minute counts, checked end to end in Pinot within the freshness target; alerts on watermark lag, late side-output volume and Kafka consumer lag; and the daily stream-versus-batch difference per campaign as a trend.
