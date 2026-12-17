---
slug: url-shortener
title: Design a URL Shortener
difficulty: easy
category: fundamentals
tags: [hashing, id-generation, caching, read-heavy, key-value, analytics]
summary: Turn long URLs into short codes and redirect billions of clicks a day with low latency, plus per-link click analytics.
timeLimitMinutes: 35
---

## Problem

We want to build a public link-shortening service. A user pastes a long URL and gets back a short link they can put in a social post, an SMS or a printed flyer. Anyone who opens the short link lands on the original page.

Businesses use these links in campaigns, so they also want to see how their links are being clicked.

Design the backend.

## Clarifying Questions

- **How much traffic should we plan for?** About 100 million new links per day, and roughly 100 redirects per link created.
- **Can users choose their own short code?** Yes, signed-in users can request a custom alias such as `spring-sale` if it is free.
- **Do links expire?** Not by default. Users can set an optional expiry date.
- **Can a link be changed or deleted?** The owner can change the destination, disable or delete it. We also need to shut down malicious links quickly.
- **What analytics do customers need?** Clicks over time per link by country and referrer, visible within about a minute. Approximate counts are fine; nobody is billed on them.
- **How short should the codes be?** As short as practical, URL-safe, and not easy to enumerate.
- **Where are the users?** Worldwide. Redirects should feel instant everywhere.
- **Are accounts required?** Anonymous creation is allowed with tight limits; analytics and aliases need an account.

## Functional Requirements

- Create a short link for a long URL, with optional custom alias and expiry.
- `GET /{code}` redirects to the long URL; 404 for unknown codes, 410 for expired or disabled ones.
- Owners can change the destination, disable, delete and list their links.
- Per-link click statistics (time series, country, referrer) with about one minute of delay.
- Screen destinations against known-malicious URLs and support fast takedown.
- Billing, QR codes, link-in-bio pages (out of scope).

## Non-Functional Requirements

- Latency: redirect p99 < 50 ms inside our infrastructure; create p99 < 300 ms.
- Availability: 99.99% for redirects (a dead link breaks every message containing it); 99.9% for the management API.
- Durability: an acknowledged link is never lost; replicated across zones and regions, with backups.
- Consistency: a new link resolves immediately in its region and within ~2 s globally; changes and takedowns apply everywhere within 60 s.
- Codes are not sequentially guessable.
- Scale: 100M creates/day, 10B redirects/day, links retained for 10+ years.

## Capacity Estimation

**Traffic**
- Creates: 100M / 86,400 s ≈ 1,160/s average; 3× peak ≈ 3,500/s.
- Redirects: 100 × 100M = 10B/day ≈ 116K/s average; ≈ 350K/s peak.

**Code length**
- Ten years: 100M × 365 × 10 ≈ 365B codes.
- Base62 (a–z, A–Z, 0–9): 62^6 ≈ 56.8B is exhausted in about 1.6 years; 62^7 ≈ 3.52T is only ~10% used after ten years. Seven characters.

**Storage**
- Per link: code 7 B, long URL ~150 B average (capped at 2 KB), owner, timestamps, status ≈ 250 B; budget 500 B with index and engine overhead.
- 100M × 500 B = 50 GB/day ≈ 18 TB/year, ≈ 55 TB/year with three replicas.

**Cache**
- Clicks are skewed toward recent and viral links. The hottest ~100M links at ~300 B each (key, URL, overhead) need ~30 GB of RAM. At a 90% hit ratio the store sees ≤ 35K reads/s at peak.

**Bandwidth**
- A redirect response is ~500 B: 116K/s × 500 B ≈ 58 MB/s (≈ 460 Mbps) average, ≈ 1.4 Gbps peak.
- Click events at ~200 B: ≈ 23 MB/s ≈ 2 TB/day raw, ≈ 70 MB/s at peak.

## API Design

```http
POST /api/v1/links
Authorization: Bearer <token>          # optional (anonymous = stricter limits)
Idempotency-Key: <uuid>                # retries return the same link
{ "long_url": "https://example.com/a/very/long/path?x=1",
  "custom_alias": "spring-sale",       # optional
  "expires_at": "2027-06-01T00:00:00Z" }
→ 201 { "code": "aZ3kP9q", "short_url": "https://sho.rt/aZ3kP9q" }
→ 409 alias taken | 422 invalid or blocked URL | 429 rate limited

GET /{code}
→ 302 Location: <long_url>   Cache-Control: private, max-age=0
→ 404 unknown | 410 expired or disabled

PATCH  /api/v1/links/{code}           # destination, expiry or status; owner only
DELETE /api/v1/links/{code}
GET    /api/v1/links?cursor=...       # caller's links, newest first
GET    /api/v1/links/{code}/stats?from=...&to=...&granularity=hour
```

The redirect is the only unauthenticated, latency-critical endpoint; `/api` traffic goes through the API gateway.

## Data Model

**links**: key-value store (e.g. DynamoDB or Cassandra), partition key `code`.
- `code`, `long_url`, `owner_id` (nullable), `created_at`, `expires_at` (nullable; TTL attribute), `status` (active | disabled), `redirect_type`.
- Secondary index `owner_id + created_at` for a user's links.

**id_blocks**: one row per region in a small strongly consistent store (Postgres or etcd): `next_block_start`.

**click_stats**: columnar OLAP store (e.g. ClickHouse), sorted by `(code, minute)`: clicks per country and referrer, plus a HyperLogLog sketch for unique visitors.

Why key-value for links: every hot query is a single-key lookup with no joins, data grows 18 TB a year, and these stores offer hash partitioning, conditional writes, native TTL and multi-region replication.

## High-Level Design

**Redirect path.** GeoDNS sends the client to the nearest of three regions. The L7 load balancer routes `GET /{code}` to the Redirect Service, a stateless fleet that checks an in-process LRU, then Redis, then the links table (cache-aside, 24 h Redis TTL). It checks `status` and `expires_at`, returns a 302, and drops a click event into a local buffer that ships to Kafka asynchronously.

**Create path.** `/api/*` goes through the API gateway (authentication, per-key and per-IP rate limits) to the Link Service. It validates the URL against a reputation service, takes the next ID from a block leased from the ID Range Allocator, scrambles and base62-encodes it, and writes the row with put-if-absent; custom aliases use the same conditional write. After updates and deletes, each region evicts the Redis key from its replica's change stream.

**Analytics path.** A Flink job aggregates `click-events` per code per minute by country and referrer into ClickHouse, which the Link Service queries for the stats endpoint.

The graph shows one region; three regions run the same stack over a multi-region replicated links table.

```graph
title: URL shortener reference architecture (one region)
direction: LR
nodes:
  - id: client
    type: client
    label: Browser / API client
  - id: dns
    type: dns
    label: GeoDNS
  - id: lb
    type: load-balancer
    label: L7 Load Balancer
  - id: redirect
    type: app-server
    label: Redirect Service
    note: stateless, in-process LRU
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: auth, rate limits
  - id: link-svc
    type: service
    label: Link Service
  - id: allocator
    type: id-generator
    label: ID Range Allocator
    note: leases blocks of 10K IDs
  - id: reputation
    type: third-party-api
    label: URL reputation API
  - id: cache
    type: cache
    label: "Redis Cluster (code → URL)"
  - id: links-db
    type: kv-store
    label: "Links table (multi-region KV)"
  - id: kafka
    type: event-stream
    label: "Kafka: click-events"
  - id: flink
    type: stream-processor
    label: Flink click aggregation
  - id: olap
    type: data-warehouse
    label: ClickHouse (click stats)
edges:
  - from: client
    to: dns
    label: resolve
  - from: client
    to: lb
    label: HTTPS
  - from: lb
    to: redirect
    label: "GET /{code}"
  - from: lb
    to: gateway
    label: "/api/*"
  - from: gateway
    to: link-svc
  - from: redirect
    to: cache
    label: cache lookup
  - from: redirect
    to: links-db
    label: on cache miss
  - from: redirect
    to: kafka
    label: click event
    style: dashed
  - from: kafka
    to: flink
    style: dashed
  - from: flink
    to: olap
    label: per-minute aggregates
    style: dashed
  - from: link-svc
    to: allocator
    label: lease ID block
  - from: link-svc
    to: reputation
    label: check URL
  - from: link-svc
    to: links-db
    label: put-if-absent
  - from: links-db
    to: cache
    label: evict via change stream
    style: dashed
  - from: link-svc
    to: olap
    label: stats queries
```

## Deep Dives

### Generating short codes

- **Hash the long URL** (SHA-256, keep 42 bits, base62). The same URL always gets the same code, but truncated hashes collide as often as random codes, so creates still need a conditional write and a salted rehash loop. And two customers shortening one URL usually expect separate links and stats.
- **Random 7-character code with put-if-absent.** Stateless and simple. The collision chance per attempt equals the fill ratio: near zero today, ~10% after ten years. A valid choice.
- **Counter with leased ranges.** The allocator keeps `next_block_start` in a strongly consistent store; each Link Service instance atomically claims 10,000 IDs and serves them from memory. At 3,500 creates/s that is 0.35 leases per second; a crashed instance wastes at most one partial block. Instances lease ahead when half a block is used, so an allocator outage leaves minutes of runway.

Raw sequential IDs are enumerable and concentrate writes in a range-partitioned store, so each ID passes through a keyed bijection before encoding: a small Feistel network over 42 bits (2^42 ≈ 4.4T), re-applied while the result is ≥ 62^7 (cycle-walking, ~1.25 iterations on average). Uniqueness is preserved; codes look random.

**Reference choice:** leased counter + keyed scramble + base62: no retries as the space fills and every 7-character code usable. Writes still use put-if-absent, so a generated code that equals an existing alias fails and the next ID is taken. Aliases are checked against a reserved list (`api`, `login`, …).

### Serving redirects: caching, hot keys and status codes

- **Tiers.** In-process LRU (~100K entries, 30 s TTL), then Redis (~30 GB over 6 shards, each good for over 100K GETs/s), then the links table.
- **Hot keys.** A viral link at 100K clicks/s would otherwise hit one Redis shard; across 200 redirect instances each serves ~500 req/s for it from its LRU. Concurrent misses for one code collapse into a single fetch (single-flight), so an expiring entry causes no stampede.
- **Misses.** Confirmed misses are cached as "not found" for 60 s and IPs with high 404 rates are throttled, so code scanners do not reach the store.
- **Invalidation.** In each region, a consumer of the local table replica's change stream deletes the Redis key once an update has replicated there; deleting earlier would let a concurrent miss re-cache the old value. The 30 s LRU TTL bounds the rest, inside the 60 s takedown target.
- **301 vs 302.** Browsers cache a 301 indefinitely: fewer requests, but returning visitors bypass analytics and can never be redirected elsewhere or protected by a takedown. The reference returns 302 with `Cache-Control: private, max-age=0` and offers 301 to owners who want neither analytics nor edits.
- **Expiry** is checked on every read (410); TTL deletion runs later and only reclaims space.

### Storage, partitioning and multiple regions

The links table is hash-partitioned by `code`. Peak load is modest (≤ 35K reads/s, 3.5K writes/s); 18 TB of growth a year drives the partition count.

Three regions share the table through asynchronous multi-region replication, typically under a second. Generated codes cannot conflict because each region leases from a disjoint ID range. Custom aliases can: two users claiming `spring-sale` in two regions at once would both succeed locally and last-writer-wins would silently drop one. Alias creation is therefore routed to one home region with a strongly consistent conditional write.

A link created in Europe and clicked in Asia 300 ms later may not have replicated yet. Before returning 404, the Redirect Service reads from the owning region: reversing the scramble yields the ID, whose range names the region; aliases live in the home region. Only misses pay this round trip.

### Click analytics off the hot path

A counter increment per redirect puts a write on the latency-critical path and turns a viral link into one hot row. Instead the Redirect Service appends a click event (code, time, country, referrer, user-agent class) to an in-memory buffer flushed to Kafka in batches. If Kafka is down and the buffer fills, events are dropped and counted; redirects never block, which approximate counts allow.

Events go to 64 partitions without a key. The Flink job pre-aggregates inside each task before grouping by code, so a viral link does not overload one task, filters known bots, and writes one-minute rows to ClickHouse.

## Key Points

```keypoints
- id: code-length-from-capacity
  title: Code length derived from capacity math
  description: >
    Sizes the code space from total links over the retention period: 365B links
    need 7 base62 characters (62^7 ≈ 3.5T); 6 run out in under two years.
  weight: 2
- id: collision-free-code-generation
  title: Collision-free short code generation
  description: >
    Codes come from a coordinated ID source (leased counter ranges or another
    distributed ID scheme) or from random or hashed values guarded by a conditional
    insert and retry. Custom aliases go through the same uniqueness check.
  weight: 3
  signals: [id-generator]
- id: non-enumerable-codes
  title: Codes are not trivially enumerable
  description: >
    Sequential IDs are scrambled with a keyed bijection, or codes are random, so
    outsiders cannot walk the link space.
  weight: 2
- id: read-path-caching
  title: Cache the read-heavy redirect path
  description: >
    With ~100 reads per write, redirects are served from a sized in-memory or edge
    cache at a high hit ratio, so the database sees only misses.
  weight: 3
  signals: [cache, cdn]
- id: hot-key-and-miss-protection
  title: Viral links and random-code scans handled
  description: >
    A viral link is absorbed by in-process or edge caching and request coalescing;
    misses for nonexistent codes are negatively cached or rate limited.
  weight: 2
  signals: [cache, rate-limiter]
- id: scalable-link-store
  title: Horizontally scalable, durable link store
  description: >
    Links live in a store partitioned by code and replicated across zones (key-value,
    wide-column or sharded relational), justified by single-key access and ~18 TB
    of growth per year.
  weight: 3
  signals: [kv-store, wide-column-db, sharded-db]
- id: redirect-semantics
  title: Deliberate 301 vs 302 choice
  description: >
    Knows that browsers cache permanent redirects, which saves load but loses
    analytics and the ability to change or take down a link, and chooses accordingly.
  weight: 2
- id: async-click-analytics
  title: Click analytics off the redirect path
  description: >
    Click events are emitted asynchronously and aggregated by a streaming or batch
    pipeline; the redirect never waits on a counter write.
  weight: 2
  signals: [event-stream, message-queue, stream-processor]
- id: expiry-and-abuse
  title: Expiry, takedown and abuse controls
  description: >
    Expiry is checked at read time, malicious destinations are screened and can be
    disabled with bounded cache staleness, and creation is rate limited.
  weight: 1
  signals: [rate-limiter, api-gateway, third-party-api]
```

## Trade-offs and Alternatives

- **Random codes with put-if-absent** instead of a counter: no allocator to operate; better when the team wants the fewest moving parts.
- **Hash-based codes with collision handling:** right when deduplication is required, such as a per-owner "same URL, same link" guarantee (index `owner_id + hash(long_url)`).
- **Locally generated 64-bit IDs (Snowflake-style):** no central allocator, but codes grow to 11 characters.
- **Relational database:** at a few million links a day, one Postgres primary with read replicas plus Redis is simpler and adequate; at this scale, shard by code (Citus, Vitess).
- **Redirects at the edge:** CDN edge functions resolving codes from a replicated edge key-value store give the lowest global latency, with analytics from edge logs.
- **Single region:** acceptable when users are mostly in one geography and 99.9% availability is enough.
- **301 by default:** valid without analytics or editable links; it removes most repeat traffic.

## Common Mistakes

- Picking a code length without arithmetic; 6 characters run out in under two years at this rate.
- Truncating a hash and assuming collisions will not happen.
- Exposing an auto-increment ID directly: enumerable codes and a single-sequence write bottleneck.
- Incrementing a click counter synchronously on every redirect.
- Choosing 301 without realizing it disables analytics and takedowns for returning visitors.
- No plan for a viral link hammering one cache shard.
- Relying on the store's TTL deletion to enforce expiry; it can lag by hours or days.
- Ignoring abuse: shorteners are a standard way to disguise phishing links.

## Follow-up Questions

- **A link gets 1M clicks per second for an hour. What breaks first?** The LRU keeps it off Redis, so the limits are fleet CPU and regional bandwidth. Autoscale, and in extreme cases cache that redirect at the CDN for ~10 s and count clicks from edge logs.
- **How do you take down a phishing link everywhere within a minute?** Set `status = disabled`; change-stream consumers evict the Redis key in every region within seconds and the 30 s LRU TTL covers the rest. A 301 already in browsers cannot be recalled.
- **What happens if the ID allocator is down?** Instances keep issuing from current and pre-leased blocks for minutes; redirects are unaffected. The allocator itself is a replicated, strongly consistent store, so outages are short.
- **How would you support custom domains like `go.brand.com/x`?** Key links by `(domain, code)`, route on the Host header, and issue TLS certificates automatically once the customer proves domain control via DNS.
- **Can codes of expired or deleted links be reused?** No. Reuse would send old printed or bookmarked links somewhere new; the code space is large enough to never recycle.
- **A destination was clean at creation but is compromised later. What then?** Periodically re-scan active links against reputation feeds, prioritized by click volume, and disable or show a warning interstitial for flagged ones.
