---
slug: metrics-monitoring
title: Design a Metrics Monitoring and Alerting System
difficulty: medium
category: infrastructure
tags: [time-series, observability, alerting, compression, cardinality, write-heavy, multi-tenant]
summary: Collect, store and query 50 million time series at 10-second resolution, and page the right on-call engineer reliably when something breaks.
timeLimitMinutes: 45
---

## Problem

We run a large fleet: tens of thousands of machines and containers running a few hundred services. Today each team runs its own small monitoring server. Results are uneven: dashboards go blank when one of those servers dies, charts over several weeks are slow, and in at least one recent incident an alert that should have fired never did.

Design a central metrics platform for the whole company. Services expose numeric measurements such as request counts, latencies, CPU usage and queue depths. Engineers chart them on dashboards and define alert rules that notify the right on-call person.

Focus on the backend: how metrics get in, how they are stored and queried, and how alerts are evaluated and delivered.

## Clarifying Questions

- **How big is the fleet?** About 100,000 hosts and containers. Each exposes about 500 time series on average (a series is a metric name plus one unique set of labels), so roughly 50 million active series.
- **What resolution do we need?** 10 seconds for recent data. Long-range charts can be coarser.
- **How long do we keep data?** Full resolution for 15 days. For capacity planning we need 13 months of history, at lower resolution.
- **Is this only metrics, or logs and traces too?** Only numeric metrics. Logs and traces are separate systems.
- **How fast must an alert reach a human?** Within about 2 minutes of the condition becoming true, not counting any hold duration the rule itself asks for.
- **Who queries the data?** About 5,000 engineers through dashboards, plus the alert rules themselves: around 100,000 rules evaluated every 30 seconds.
- **Do teams need isolation from each other?** Yes. Each team is a tenant with quotas. One team's mistake must not degrade monitoring for everyone else.
- **Can we lose data?** A few lost samples during a failure are acceptable for charts. Silently failing to alert is not.

## Functional Requirements

- Collect metrics from long-running hosts and containers and from short-lived batch jobs; support counters, gauges and histograms.
- Store samples as labelled time series; query them with a label-based language (selectors, rates, aggregation by label, quantiles from histograms).
- Instant queries and range queries for dashboards, from the last 5 minutes up to 13 months.
- Alert rules: an expression, a hold duration and labels. The system evaluates them, deduplicates, groups, routes to pager, chat or email, and supports silences and inhibition.
- Recording rules that precompute expensive aggregates as new series.
- Per-tenant quotas, and a report of which metrics and labels use the most series.
- Logs, traces and automatic anomaly detection (out of scope).
- The dashboard UI itself (out of scope; assume an existing frontend that calls the query API).

## Non-Functional Requirements

- Ingest: 5M samples/s sustained, 10M samples/s peak; grows 2x without redesign by adding nodes.
- Freshness: a sample is queryable within 30 s of being scraped (p99).
- Query latency: p99 under 1 s for dashboards over the last 6 hours, under 5 s for 30 days, under 10 s for 13 months.
- Alerting: condition true to notification sent within 2 minutes (p99). The alerting path targets 99.99% availability, higher than dashboards (99.9%), because monitoring has to work while production is broken.
- Durability: an acknowledged sample survives the loss of any node or a whole zone. Agents buffer at least 2 hours locally when the backend rejects or cannot be reached.
- Consistency: eventual. Samples within a series are appended in timestamp order with a bounded out-of-order window; a query may miss the newest few seconds.
- Isolation: per-tenant limits on ingest rate, active series and query cost.

## Capacity Estimation

**Ingest**

- 100,000 targets × 500 series = 50M active series.
- 50M series / 10 s = 5M samples/s. Collection is periodic, so the rate is smooth; peaks come from agents replaying their buffers after an outage and from deploys that create new series. Plan for 10M samples/s.
- Agents flush every 5 s: 100,000 / 5 = 20,000 write requests/s, each about 250 samples.
- On the wire (protobuf, snappy, labels included) a sample costs about 20 B: 5M × 20 B = 100 MB/s, about 0.8 Gbps; 200 MB/s at peak.

**Storage**

- An uncompressed sample is 16 B (int64 timestamp + float64 value). Delta-of-delta timestamps plus XOR-encoded values bring it to about 1.3–1.5 B; with the index, budget 2 B.
- Raw: 5M × 86,400 s = 432B samples/day × 2 B ≈ 0.86 TB/day. 15 days ≈ 13 TB.
- 5-minute rollups storing sum, count, min and max: 50M × 288 points/day × 4 values × 2 B ≈ 115 GB/day. 13 months (≈395 days) ≈ 45 TB.
- Total ≈ 60 TB in object storage, whose erasure coding replaces 3x replication. Series churn (containers get new names on every deploy) inflates the index, so budget about 90 TB.

**Memory for recent data**

- Each active series in an ingester's in-memory head costs about 5 KB: labels, index postings, the open chunk and two hours of compressed samples, plus runtime overhead.
- 50M × 5 KB = 250 GB per copy. Two copies (one per zone) = 500 GB.
- At about 2M series per ingester, 50M / 2M = 25, rounded up to 32 Kafka partitions; one ingester per partition per zone gives 64 ingesters with 32 GB RAM each, leaving headroom for queries and growth.
- Write-ahead log per ingester: 5M / 32 ≈ 160k samples/s × ~16 B ≈ 2.5 MB/s; 3 hours ≈ 27 GB of local SSD.

**Kafka buffer**

- 100 MB/s × 12 h retention × replication factor 3 ≈ 13 TB across brokers. 32 partitions at about 3 MB/s each are far below per-partition limits.

**Queries**

- Dashboards: 2,000 open at peak × 20 panels / 30 s refresh ≈ 1,300 queries/s; during a large incident everyone opens dashboards, so plan for about 4,000/s.
- Rules: 100,000 / 30 s ≈ 3,300 queries/s, nearly all over the last 5–15 minutes, which ingester memory serves.
- Peak total ≈ 7,500 queries/s. Dashboards repeat the same queries, so a results cache of about 50 GB (Memcached) absorbs most of the long-range work.

## API Design

```http
POST /api/v1/push
Content-Type: application/x-protobuf  (snappy-compressed)
X-Tenant-ID: payments
# body: [{labels: {__name__, service, instance, ...}, samples: [{ts_ms, value}]}]
# 204 on success; 429 when over rate or series limits (agent keeps the data and backs off);
# 400 for invalid labels or timestamps outside the accepted window

GET /api/v1/query?query=<expr>&time=<ts>
# instant query, used by rule evaluation

GET /api/v1/query_range?query=<expr>&start=<ts>&end=<ts>&step=<duration>
# dashboards; the step decides whether raw or downsampled data is read

GET /api/v1/series?match[]=<selector>&start=<ts>&end=<ts>
GET /api/v1/label/<name>/values
# metadata for autocomplete and the cardinality report

PUT /api/v1/rules/<namespace>/<group>
# YAML rule group: [{alert, expr, for, labels, annotations}], versioned

GET /api/v1/alerts
POST /api/v1/silences          {matchers, starts_at, ends_at, created_by, comment}
DELETE /api/v1/silences/<id>
```

## Data Model

**Series identity.** A metric name plus its sorted label set, for example `http_requests_total{service="checkout", method="POST", status="500", instance="10.2.3.4:9100"}`. A 64-bit hash of the sorted labels is the series fingerprint used for sharding; equality is still checked on the full label set because hashes can collide.

**Sample.** (series ref, timestamp in ms, float64 value). Histograms are stored either as one counter series per bucket (an `le` label) or as a native sparse histogram, one sample holding exponential buckets.

**Ingester head (memory + WAL).** A map from series ref to {labels, open chunk, recent chunks}. A chunk holds about 120 samples (20 minutes at 10 s), compressed. The WAL on local SSD rebuilds the head after a crash.

**Blocks (object storage).** Every 2 hours each ingester writes an immutable block per tenant:

- `chunks/`: compressed chunks for every series.
- `index`: a symbol table (each label string stored once), series → chunk references with time ranges, and postings lists, one sorted list of series refs per `label=value` pair.
- `meta.json`: tenant, min and max time, resolution (raw, 5m, 1h), compaction level, source blocks.

The compactor merges 2-hour blocks into 24-hour blocks, removes the second zone's duplicate copy, and writes downsampled blocks. A per-series columnar layout compresses about 10x better than a row per sample, and postings lists turn a selector such as `service="checkout"` and `status=~"5.."` into an intersection of sorted lists.

**Configuration (PostgreSQL).** `rule_groups(tenant, namespace, name, interval, spec_yaml, version, updated_at)` with primary key (tenant, namespace, name); `notification_routes(tenant, matchers, receiver, group_by)`; `tenant_limits(tenant, max_samples_per_s, max_active_series, max_series_per_metric)`; dashboards as JSON. Small, human-edited data that needs transactions and an audit trail: relational fits.

**Alert state.** Evaluators keep pending and firing state in memory and also write it as a synthetic series, so a restart does not reset hold timers. Alertmanager replicas replicate the notification log and silences among themselves and snapshot them to disk.

## High-Level Design

**Write path.**

1. A collector agent on every node discovers local targets from the container orchestrator and scrapes their `/metrics` endpoints every 10 s; short-lived jobs push to it before exiting. The agent applies relabel rules, appends to a local WAL and remote-writes compressed batches every 5 s.
2. A load balancer spreads batches across stateless ingest gateways. A gateway authenticates the tenant, validates labels and timestamps, enforces rate limits, hashes each series and produces it to the matching Kafka partition within the tenant's shard. It acknowledges once Kafka has the batch (acks=all, replication factor 3).
3. Each partition is consumed by one ingester in each of two zones. Ingesters append to the in-memory head and WAL, serve recent data, and every 2 hours upload an immutable block to object storage.
4. The compactor, a batch job, merges blocks, drops the zone duplicate, applies retention and writes 5-minute and 1-hour downsampled blocks.

**Read path.**

5. The query frontend splits long ranges into day-aligned pieces, serves pieces from the results cache and enforces per-tenant query limits. Queriers send the last 3 hours to the tenant's ingesters and older ranges to blocks in object storage (indexes and chunks cached in Memcached), then merge and deduplicate the two zones' results.

**Alerting path.**

6. Rule evaluators split rule groups by hashing (tenant, group), evaluate them every 30 s through the queriers, and send firing alerts to all three Alertmanager replicas, which deduplicate, group, silence, inhibit and route to pager, chat or email. Rules, routes and limits come from PostgreSQL.
7. An independent meta-monitoring stack in another region watches the pipeline itself. An always-firing watchdog alert travels the whole alerting path to an external heartbeat service, which pages if the heartbeat stops.

```graph
title: Metrics monitoring and alerting, reference architecture
direction: LR
nodes:
  - id: targets
    type: client
    label: Hosts / Pods (/metrics)
  - id: agent
    type: worker
    label: Collector Agent (per node)
    note: scrape 10 s, relabel, local WAL
  - id: lb
    type: load-balancer
    label: Ingest Load Balancer
  - id: gateway
    type: service
    label: Ingest Gateway
    note: auth, validate, tenant limits
  - id: kafka
    type: event-stream
    label: "Kafka: samples (by series hash)"
  - id: ingesters
    type: time-series-db
    label: Ingesters (head + WAL)
    note: 32 partitions x 2 zones
  - id: blocks
    type: object-storage
    label: "S3: TSDB blocks"
  - id: compactor
    type: batch-processor
    label: Compactor / Downsampler
  - id: users
    type: client
    label: Dashboards (Grafana)
  - id: querier
    type: service
    label: Query Frontend + Queriers
  - id: cache
    type: cache
    label: "Memcached: results, index, chunks"
  - id: ruler
    type: scheduler
    label: Rule Evaluators (sharded)
  - id: config
    type: sql-db
    label: "Postgres: rules, routes, limits"
  - id: alertmanager
    type: notification-service
    label: Alertmanager (3 replicas)
    note: dedupe, group, silence, route
  - id: pager
    type: third-party-api
    label: Pager / Chat / Email
  - id: meta
    type: monitoring
    label: Meta-monitoring + Heartbeat
    note: other region, scrapes pipeline
edges:
  - from: targets
    to: agent
    label: scrape
  - from: agent
    to: lb
    label: remote write, 5 s batches
  - from: lb
    to: gateway
  - from: gateway
    to: kafka
    label: produce (acks=all)
  - from: kafka
    to: ingesters
    label: consume
    style: dashed
  - from: ingesters
    to: blocks
    label: upload 2 h blocks
    style: dashed
  - from: compactor
    to: blocks
    label: compact, downsample
    style: dashed
  - from: users
    to: querier
    label: range queries
  - from: querier
    to: cache
  - from: querier
    to: ingesters
    label: last 3 h
  - from: querier
    to: blocks
    label: older data
  - from: config
    to: ruler
    label: rule groups
  - from: ruler
    to: querier
    label: evaluate every 30 s
  - from: ruler
    to: alertmanager
    label: firing alerts
  - from: config
    to: alertmanager
    label: routes
  - from: config
    to: gateway
    label: tenant limits
    style: dashed
  - from: alertmanager
    to: pager
    label: notify
  - from: alertmanager
    to: meta
    label: watchdog heartbeat
    style: dashed
  - from: meta
    to: pager
    label: page if silent
```

## Deep Dives

### Pull, push, or both

**Pull** (a central server scrapes every target): the server owns the target list, so a dead target shows up as a failed scrape (`up == 0`) instead of silence. Targets need no buffers or retries, and the scrape rate is set centrally, so a misbehaving client cannot flood the backend. Costs: the scraper needs network reachability to every target, short-lived jobs may exit before being scraped, and a scraper fleet for 100,000 targets must be sharded and rebalanced as the fleet changes.

**Push** (clients send to the backend): works behind NAT and firewalls, from serverless functions and batch jobs. Costs: the backend cannot tell a dead client from a quiet one without heartbeats, clients need buffering and retries, and a buggy client can flood the backend, so limits become mandatory.

**Reference choice: a per-node agent that pulls locally and pushes upstream.** Scraping its own node means reachability is never a problem and discovery uses the local orchestrator API. The agent records `up` per target, so dead targets stay visible, and pushes compressed batches through a load balancer, which scales with the fleet without a central shard map. A host produces about 50 samples/s, so 2 hours of WAL is 50 × 7,200 × ~16 B ≈ 6 MB: riding out a long backend outage is cheap. Short-lived jobs push to the same agent, and the agent's heartbeat series detects dead agents. Central pull is fine for one cluster of a few thousand targets; at this size and network diversity the agent pattern is simpler to operate.

### Storage engine: compression, blocks and the label index

A row per sample in a relational table means 5M inserts/s into B-tree indexes at about 40 B per row, roughly 17 TB/day: not viable. A wide-column store keyed by (series, time bucket) scales writes through LSM trees and is valid if the company already runs one, but per-cell overhead wastes space unless the application packs samples into chunks, and label queries need a separate index.

The reference uses a purpose-built time-series layout:

- **Per-series chunks with Gorilla-style compression.** Timestamps are stored as delta-of-delta: with a steady 10 s interval the second-order delta is almost always 0, costing 1 bit. Values are XORed with the previous value: an unchanged gauge costs 1 bit, a slowly growing counter only its few changed bits. Result: about 1.3–1.5 B per sample instead of 16.
- **Head, WAL, then immutable blocks.** Recent samples live in memory (fast appends, fast alert queries), made durable by the WAL plus Kafka. Immutable 2-hour blocks go to object storage and are compacted into 24-hour blocks, so storage and compute scale independently.
- **Inverted index.** For `rate(http_requests_total{service="checkout"}[5m])` the querier intersects the postings for `__name__=http_requests_total` and `service=checkout` and reads only those series' chunks.
- **Out-of-order data.** Samples up to 1 hour late go to an out-of-order head; older data is rejected and backfilled as blocks.
- **Downsampling.** A 30-day panel over 1,000 series at raw resolution touches 1,000 × 30 × 8,640 ≈ 259M samples (about 390 MB of chunks): too slow. From 5-minute rollups it reads 8.6M points. The query frontend picks the resolution from the step. Rollups keep sum, count, min and max so averages stay exact, and keep reset-adjusted increases so counter rates stay correct.

### Keeping cardinality under control

Ingester memory and index size scale with active series, not with the sample rate. A metric with 5 labels of 10 values each has at most 100,000 series; add a `user_id` label with a million values and one deploy creates millions of series in minutes, enough to exhaust memory on every ingester holding the tenant. Churn adds to this: redeploying 20,000 pods twice a day creates 20,000 × 500 × 2 = 20M new series per day while the active count stays flat.

Controls, from the edge inward:

1. **Agent relabel rules** drop labels known to be unbounded (request IDs, raw URL paths).
2. **Gateway validation**: at most 30 labels per series, length limits, a per-metric series limit per tenant.
3. **Per-tenant active-series limits in ingesters**, each enforcing its share. New series over the limit get a 429 naming the metric; existing series keep flowing, so dashboards do not go dark, and the agent holds rejected data in its WAL.
4. **Visibility**: a cardinality report (top metrics and labels by series count) and a warning at 80% of quota.
5. **Shuffle sharding**: each tenant uses 8 of the 32 partitions (more for large tenants), so a runaway tenant overloads at most 8 ingesters per zone; with C(32,8) ≈ 10.5M possible shards, two tenants almost never share all 8.

Rejecting beats the alternatives: silent drops hide data people think they have, and unbounded acceptance turns one team's bug into a company-wide outage. Aggregating a label away at ingest (summing over `pod`) is an opt-in for known heavy metrics.

### Alerting that is more reliable than what it watches

**Where rules run.** Options: (a) evaluators query the store periodically; (b) streaming evaluation over the ingest stream; (c) evaluation inside each agent. Option (b) has lower latency and no query load but suits only simple per-series thresholds; windowed rates, joins and absence checks are awkward. Option (c) survives a central outage but cannot see across hosts. The reference picks (a): rules share the dashboard query language, and since they look back at most an hour they hit only ingester memory, so alerting depends on Kafka and ingesters but not on object storage or the compactor.

**Sharding and restarts.** Rule groups are assigned to evaluators by consistent hashing. During rebalancing a group may run on two evaluators; that is harmless because Alertmanager deduplicates by label set, whereas a skipped evaluation could miss a page. Hold-duration state is persisted, so a restart does not delay alerts.

**Noise control.** Alertmanager groups alerts (by alert name and cluster; first notification after 30 s, updates at most every 5 minutes, repeats every 4 hours), inhibits dependent alerts (cluster down suppresses that cluster's service alerts), applies silences and routes by team label. One notification per group prevents a 500-page storm when a shared dependency fails.

**High availability.** Three Alertmanager replicas receive every alert and gossip their notification log. Replica *i* waits *i* × 15 s before sending and skips groups already notified. During a partition two replicas may both page: delivery is at-least-once by design, because a duplicate page is cheap and a missed one is not.

**Missing data.** A threshold alert cannot fire on data that stopped arriving, so critical signals pair threshold rules with absence rules (`up == 0`, `absent(...)`). Staleness markers end the series of a vanished target so alerts do not evaluate its last value forever.

**Watching the watcher.** The independent meta-monitoring stack scrapes the pipeline's own metrics (consumer lag, rejected writes, evaluation failures, notification errors), and the watchdog heartbeat proves the full path works end to end.

**Latency budget.** Scrape interval 10 s + agent batch 5 s + Kafka and ingest ~2 s + evaluation interval 30 s + group wait 30 s + delivery ~5 s ≈ 82 s, inside the 2-minute target.

## Key Points

```keypoints
- id: scalable-ingest-path
  title: Horizontally scalable, durable write path
  description: >
    Samples are batched, sharded by series hash and acknowledged only once they are
    durable (a replicated log such as Kafka, or writes to replicated ingesters with a
    WAL), so 5–10M samples/s, spikes and node restarts lose no acknowledged data.
    Agents buffer locally when the backend is unavailable.
  weight: 3
  signals: [event-stream, message-queue, load-balancer]
- id: timeseries-storage
  title: Storage optimized for time series
  description: >
    Per-series append-only chunks with timestamp delta-of-delta and value XOR
    compression (about 1.5 B per sample instead of 16), recent data in memory for
    fast queries, older data in immutable blocks on cheap durable storage. Shows
    the storage arithmetic (about 0.9 TB/day raw).
  weight: 3
  signals: [time-series-db, object-storage, wide-column-db]
- id: label-index
  title: Label-based series index
  description: >
    An inverted index from label=value to series IDs resolves selectors by
    intersecting postings lists, so a query touches only matching series.
  weight: 2
- id: downsampling-retention
  title: Downsampling and tiered retention for long-range queries
  description: >
    Raw data kept for days, rollups (sum, count, min, max) kept for months; the query
    layer picks resolution from the step, splits long ranges and caches results.
  weight: 2
  signals: [batch-processor, cache]
- id: cardinality-control
  title: Cardinality limits and tenant isolation
  description: >
    Memory scales with active series, so per-tenant and per-metric series limits,
    label validation, rejection with a clear error (not silent drops), a cardinality
    report and sharding that limits the blast radius of one tenant.
  weight: 3
  signals: [rate-limiter]
- id: alert-pipeline
  title: Alert evaluation separated from notification
  description: >
    Rules are evaluated periodically by sharded evaluators with persisted pending
    state; a separate notification stage deduplicates, groups, inhibits, silences and
    routes, so a shared failure produces a few notifications, not hundreds.
  weight: 2
  signals: [notification-service, third-party-api, scheduler]
- id: alerting-reliability
  title: Alerting survives failures and detects missing data
  description: >
    The alerting path depends on as few components as possible, replicas favour
    duplicate pages over missed ones, absence and staleness are alertable, and an
    independent meta-monitoring stack with a dead man's switch catches a broken
    pipeline.
  weight: 3
  signals: [monitoring]
- id: collection-model
  title: Justified collection model
  description: >
    A reasoned choice between pull, push or a hybrid (local agent scraping and
    pushing), covering service discovery, short-lived jobs, detecting dead targets
    and buffering during outages.
  weight: 2
  signals: [worker]
- id: histogram-percentiles
  title: Correct percentile aggregation
  description: >
    Latency percentiles across instances are computed from merged histogram buckets,
    not by averaging per-instance percentiles; counters are queried with
    reset-aware rates.
  weight: 1
```

## Trade-offs and Alternatives

- **Replicated ingesters without Kafka**: gateways write each series to 3 ingesters and wait for 2 acknowledgements; each ingester keeps its own WAL. Fewer moving parts and lower write latency, but 3 in-memory copies instead of 2 and harder replay. Good when the team does not already run Kafka.
- **Per-cluster pull servers plus a global query layer**: each cluster scrapes and stores locally, a sidecar uploads blocks to object storage, and a global querier fans out. Clusters keep alerting even if the central platform is down; global queries and tenant limits are weaker. Good for a few large, independent clusters.
- **Push-only with an open protocol** (for example OTLP into collector gateways): the natural fit when many sources are serverless, edge devices or behind NAT.
- **Wide-column store** (Cassandra, Bigtable) with (series, time bucket) row keys and application-side chunking: valid when already operated at scale; needs a separate label index.
- **Columnar OLAP store** (ClickHouse and similar): strong for high-cardinality analytics, weaker for the many small per-series reads alerting generates.
- **Relational database with a time-series extension**: fine up to about a million active series, not 50M.
- **Streaming alert evaluation** alongside query-based rules, for simple thresholds at very high rule counts.
- **Kafka consumers into an off-the-shelf clustered TSDB** (VictoriaMetrics, M3, InfluxDB), with alert state in a key-value store and notifications sent through a queue to stateless sender workers: the common textbook shape, valid if cardinality limits, downsampling and deduplication by alert fingerprint are still covered.

## Common Mistakes

- Storing each sample as a row in a general-purpose database and never doing the storage math (432 billion samples a day).
- Ignoring cardinality: no series limits, so one bad label takes down the platform for every team.
- Averaging per-host p99 latencies to get a fleet p99; percentiles must come from merged histograms.
- One notification per firing series with no grouping, deduplication or inhibition, producing alert storms.
- Making alert evaluation depend on the long-term storage path (object storage, compaction), so a backend problem silently stops alerts.
- No meta-monitoring: nothing notices when the monitoring system itself stops ingesting or evaluating.
- Threshold alerts with no absence checks: when a service stops reporting, its alert quietly resolves.
- Serving 13-month queries from raw 10-second data instead of downsampled rollups.

## Follow-up Questions

- **An ingester crashes. What happens to writes and queries?** Writes are unaffected because gateways write to Kafka. The replica in the other zone answers queries for that partition. The restarted ingester replays its WAL and resumes from its last committed offset; if its disk is lost, it rebuilds the head from Kafka, whose 12-hour retention exceeds the 2-hour block interval.
- **How do you compute the p99 latency of a service running on 1,000 instances?** Each instance exports a latency histogram; sum the per-bucket rates across instances and compute the quantile from the merged buckets. Averaging the instances' p99 values is mathematically wrong.
- **A team adds a `customer_id` label and series count jumps by 30M. Walk through it.** Per-metric and per-tenant series limits reject the new series with a 429 naming the metric, while existing series keep flowing. The tenant gets a cardinality warning, the report shows the label, and a relabel rule or code change fixes it. Shuffle sharding keeps other tenants unaffected.
- **How do you reduce alert fatigue?** Page on user-facing symptoms, use multi-window SLO burn-rate alerts (fast burn pages, slow burn opens a ticket), group and inhibit dependent alerts, require an owner and runbook for every paging rule, and prune noisy alerts regularly.
- **How would you support a global view across three regions?** A full write and alerting stack per region, so each region alerts on its own data even when cut off, plus a global query layer that fans out to regional queriers for cross-region dashboards.
- **How do you know the alerting pipeline works right now?** The watchdog alert reaches an external heartbeat service through the real notification path; if heartbeats stop for 5 minutes, that service pages. Meta-monitoring also alerts on consumer lag, evaluation failures and notification errors.
