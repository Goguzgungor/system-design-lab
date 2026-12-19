---
slug: proximity-service
title: "Design a Proximity Service (Yelp)"
difficulty: medium
category: location
tags: [geospatial, geohash, quadtree, read-heavy, in-memory-index, caching, cdc]
summary: Find businesses within a radius of a user, with filters and ranking, across 250 million places worldwide at low latency.
timeLimitMinutes: 45
---

## Problem

We are building the backend of a local discovery app, something in the spirit of Yelp.
A user opens the app and sees restaurants, shops and other businesses around them. They
can widen or narrow the area and tap a business to see its details.

Business owners use the product too: they add their business, edit its information, or
mark it closed.

Design the system behind nearby search and business pages. Assume a large, worldwide
user base.

## Clarifying Questions

- **How does a user say what "nearby" means?** The app sends the user's latitude and longitude and a radius chosen from 0.5, 1, 2, 5, 10 or 20 km. The default is 5 km.
- **How big is this?** About 250 million businesses worldwide and 60 million daily active users.
- **Which filters and orderings matter?** Category, "open now" and price level. The default order blends distance and quality; users can also sort purely by distance. No free-text search in this round.
- **How quickly must an owner's edit show up in search?** Within a few minutes is fine. The owner should see their own change on the business page immediately.
- **Are reviews and photos part of this?** No. Assume a reviews system already exists and gives us an average rating and review count per business, and that photos are served by an existing media CDN.
- **Do we keep the user's location?** Only for the duration of the request. No location history.
- **Mobile, web, or both?** Both, through the same API.

## Functional Requirements

- Return businesses within a radius of a point, filtered by category, open-now and price, ranked, 20 per page with pagination.
- Return a business detail page by id.
- Owners create, update and close their businesses; changes become searchable within minutes.
- Owners see their own edits immediately on the detail page.
- Viewport (map bounding box) search can reuse the same machinery (nice to have).
- Keyword and full-text search (out of scope)
- Reviews, photo upload, reservations (out of scope)
- Personalized ranking (out of scope)

## Non-Functional Requirements

- Search latency: p99 under 200 ms server-side, p50 under 50 ms.
- Detail latency: p99 under 100 ms.
- Availability: 99.99% for search and detail reads; 99.9% for owner writes. Reads must keep working when the write path is down.
- Freshness: a business change appears in search within 5 minutes at p99.
- Consistency: eventual for search; owner writes go to a single primary with optimistic concurrency; read-your-writes for the owner on the detail page.
- Scale: 250M businesses, ~12,500 search QPS and ~25,000 detail QPS at peak.
- Global: serve each user from the nearest of three regions.

## Capacity Estimation

**Traffic**
- Searches: 60M DAU × 6 = 360M/day; 360M / 86,400 ≈ 4,200 QPS average. Meal-time and weekend peaks are about 3× → ~12,500 QPS.
- Detail views: ~2 per search → 720M/day ≈ 8,300 QPS average, ~25,000 QPS peak.
- Owner writes: ~0.5% of businesses change per day → 1.25M/day ≈ 15 writes/s average, ~50/s peak.
- Reads (≈12,500/s average) outnumber writes (≈15/s) by roughly 800:1. This is a read-scaling problem.

**Storage**
- Business row ~1 KB plus ~0.5 KB of indexes → 250M × 1.5 KB ≈ 375 GB. Growth of ~10% a year adds ~40 GB/year. One relational primary holds this comfortably.
- Geo index entry: business id 8 B + 12-character geohash packed into a 64-bit integer 8 B (exact coordinates decode from it to within a few centimetres) + category bitmask 4 B + quality score 2 B + price 1 B + time-zone id 2 B + weekly opening-hours bitmap in local time (168 hourly bits) 21 B = 46 B, 48 B aligned. 250M × 48 B = 12 GB.
- Precomputed top-K lists for coarse cells (see deep dives): each business is referenced at most 4 times (the overall list and its primary category's list, at two precisions) by a 4-byte array position → at most 4 GB.
- Whole index ≤ 16 GB. It fits in the memory of a single server, so we replicate it instead of sharding it.

**Cache**
- Detail cache: assume 20% of businesses take 80% of views → 50M × 1 KB = 50 GB of Redis per region (4 primaries of ~13 GB, one replica each).

**Bandwidth**
- Search response: 20 results × ~300 B ≈ 6 KB → 12,500 × 6 KB ≈ 75 MB/s at peak.
- Detail response: ~2 KB × 25,000 ≈ 50 MB/s at peak.

**Compute**
- One search costs ~1–2 ms of CPU in an in-memory index (cell covering, scanning a few thousand entries typically and ~150K in the worst case, ranking, serialization). Budgeting 2,000 QPS per 16-vCPU node for p99 headroom gives ~7 nodes at global peak. With three regions, three availability zones each and room to absorb a failed region, run ~15 nodes.

## API Design

```http
GET /v1/search/nearby?lat=40.7411&lng=-73.9897&radius_m=1000&category=coffee&open_now=true&price=1,2&sort=relevance&limit=20&cursor=<opaque>
→ 200 { results: [{ id, name, category, rating, review_count, price, distance_m, lat, lng, thumb_url, is_open }], next_cursor }
# The cursor encodes the original query, the last (score, business_id) and the index version.
# Each page is recomputed; no server-side session state.

GET /v1/businesses/{id}
→ 200 { id, name, address, lat, lng, phone, website, hours, time_zone, categories, rating, review_count, price, status, version }

POST /v1/businesses                 # owner; Idempotency-Key header; address is geocoded server-side
PATCH /v1/businesses/{id}           # owner; If-Match: <version>; 412 on a concurrent edit
DELETE /v1/businesses/{id}          # owner; soft delete, sets status=closed
```

## Data Model

**Postgres `businesses`** (source of truth)
- `business_id BIGINT` primary key (time-ordered 64-bit id generated by the Business Service).
- `owner_id BIGINT` with an index, for the owner's dashboard.
- `name`, address fields, `country_code`, `phone`, `website`.
- `lat DOUBLE`, `lng DOUBLE`, `geohash CHAR(12)` with a B-tree index. Prefix range scans on it feed the snapshot builder and serve as an emergency fallback search path.
- `categories INT[]`, `price_level SMALLINT`, `hours JSONB` in local time plus `time_zone TEXT`.
- `rating_avg`, `review_count` (copied from the reviews system), `quality_score REAL`.
- `status` (active, closed, deleted), `version INT`, `updated_at`.

A relational store fits because the data is small, the write rate is tiny, owner edits
need transactions and optimistic concurrency, and one primary plus replicas covers the
load. Shard by `business_id` only if the table grows past a few terabytes.

**Redis `biz:{id}`**: serialized business detail (~1 KB), TTL 1 hour, refreshed on change.

**In-memory geo index** (inside every Location Service node)
- Base: an array of 48-byte entries sorted by the 64-bit geohash.
- Delta: a small sorted map of entries changed since the snapshot, plus an "overridden" bitset over base positions (250M bits ≈ 31 MB).
- Top-K lists for coarse cells, per top-level category.

**Snapshot in object storage**: base array, top-K lists, and a watermark (the Postgres
LSN the snapshot reflects).

## High-Level Design

**Search path.** The client calls the API Gateway, which authenticates, rate-limits per
user and IP, and routes to the nearest region. The Location Service (LBS) is a stateless,
read-only service whose instances each hold a full copy of the geo index in memory. For a
query it (1) chooses a geohash precision from the radius and enumerates the cells that
cover the search circle, (2) range-scans the sorted array and the delta for each cell,
(3) drops entries outside the exact radius or failing the filters, (4) ranks and keeps
the top 20 after the cursor position, and (5) hydrates those 20 ids with one pipelined
`MGET` against the Redis business cache, reading misses from Postgres replicas. No network
call happens until hydration, so the index work is one to two milliseconds.

**Detail path.** The Business Service serves `GET /businesses/{id}` cache-aside: Redis
first, then a read replica, then it fills the cache. Requests from the business's owner
(the auth token lists the businesses they own) read from the primary, so owners always
see their latest edit.

**Write path.** Owners call the Business Service, which geocodes the address through an
external geocoding API, writes the row to the Postgres primary with a version bump, and
writes the new value into the cache. Change data capture tails the write-ahead log and
publishes every committed change to Kafka `business-changes`, keyed by `business_id`.
Every LBS node consumes the whole topic (15 events/s is trivial) and applies changes to its
delta. A Cache Invalidator consumes the same topic, so changes made outside the service,
such as bulk partner imports, also evict stale cache entries.

**Snapshot path.** Nightly, a batch job reads a consistent snapshot from a replica,
recomputes quality scores and top-K lists, writes the sorted array to object storage, and
records the LSN it reflects. LBS nodes load the new snapshot next to the old one, replay
Kafka from before the watermark, swap atomically, and discard the old delta. New nodes
start the same way.

Each region runs the full read stack. The Postgres primary lives in one region and
replicates asynchronously to the others; writes are rare and tolerate the extra latency.

```graph
title: Proximity service reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Mobile / Web
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: auth, rate limits, region routing
  - id: lbs
    type: service
    label: Location Service (LBS)
    note: stateless, read-only, autoscaled
  - id: geo
    type: geo-index
    label: In-memory geohash index
    note: full copy per LBS node, ≤16 GB
  - id: biz
    type: service
    label: Business Service
    note: owner CRUD + detail reads
  - id: geocoder
    type: third-party-api
    label: Geocoding API
  - id: cache
    type: cache
    label: "Redis: business cache"
  - id: pg
    type: primary-db
    label: Postgres primary (businesses)
  - id: replicas
    type: read-replica
    label: Postgres read replicas
  - id: cdc
    type: cdc
    label: CDC (WAL tailer)
  - id: kafka
    type: event-stream
    label: "Kafka: business-changes"
  - id: invalidator
    type: worker
    label: Cache Invalidator
  - id: builder
    type: batch-processor
    label: Nightly Snapshot Builder
  - id: snapshots
    type: object-storage
    label: "Object storage: index snapshots"
edges:
  - from: client
    to: gateway
    label: HTTPS
  - from: gateway
    to: lbs
    label: nearby search
  - from: gateway
    to: biz
    label: details, owner edits
  - from: lbs
    to: geo
    label: in-process range scans
  - from: lbs
    to: cache
    label: MGET top 20
  - from: lbs
    to: replicas
    label: cache misses
  - from: biz
    to: geocoder
    label: address to lat/lng
  - from: biz
    to: cache
    label: cache-aside, write-through
  - from: biz
    to: pg
    label: writes, owner reads
  - from: biz
    to: replicas
    label: detail misses
  - from: pg
    to: replicas
    label: replication
    style: dashed
  - from: pg
    to: cdc
    label: WAL
    style: dashed
  - from: cdc
    to: kafka
    style: dashed
  - from: kafka
    to: geo
    label: apply deltas
    style: dashed
  - from: kafka
    to: invalidator
    style: dashed
  - from: invalidator
    to: cache
    label: evict
    style: dashed
  - from: replicas
    to: builder
    label: nightly export
    style: dashed
  - from: builder
    to: snapshots
    style: dashed
  - from: snapshots
    to: geo
    label: load on start / swap
    style: dashed
```

## Deep Dives

### Choosing the spatial index

The core problem is turning "points within r of (lat, lng)" into something an index can
answer without touching all 250M rows.

- **Two B-tree indexes on lat and lng.** A query becomes `lat BETWEEN … AND lng BETWEEN …`.
  The database can use one index well; the other dimension is filtered row by row. A
  10 km latitude band around the world holds millions of businesses. Too slow.
- **Fixed grid.** Divide the world into equal cells. Simple, but density varies by orders
  of magnitude: one Manhattan cell holds thousands of businesses, a desert cell none.
- **Geohash.** Interleave longitude and latitude bits and encode in base 32. Each extra
  character divides a cell into 32. A shared prefix means the same cell, and a prefix is a
  contiguous range of the sorted 64-bit code, so one sorted array answers every precision.
- **Quadtree.** Split a cell into four until each leaf holds at most ~100 businesses. It
  adapts to density: 250M businesses need at least 2.5M leaves (realistically ~4M with
  partly full leaves); ids alone are 2 GB plus ~0.3 GB of nodes. It is built in minutes at
  startup, but incremental updates require splitting and merging under concurrent reads.
- **S2 or H3 cells.** Hierarchical cells on a sphere. S2 projects the sphere onto a cube
  and numbers cells along a Hilbert curve, so cells are closer to square and neighbors
  stay closer in id space; H3 uses hexagons with equal
  neighbor distances. Both come with libraries that compute a tight covering of any circle.
- **Off-the-shelf geo indexes.** PostGIS (GiST/R-tree, `ST_DWithin`), Redis GEO (a sorted
  set scored by a 52-bit geohash, queried with `GEOSEARCH`), or a search engine's
  `geo_point` (BKD tree).

**Reference choice:** geohash codes in a sorted in-memory array. Rebuilding is a sort,
every precision is a range scan, updates are point inserts into a small delta, and it is
easy to reason about in an interview. S2 is an equally good choice and slightly more
efficient at high latitudes. A quadtree per node, Redis GEO keyed by coarse cell, or
PostGIS on read replicas are also fully valid at this scale (see Trade-offs); what an
interviewer checks is neighbor-cell coverage, read scaling and a freshness path, not
which index was picked.

### Turning a radius into cell scans

Geohash cell sizes at the equator: length 4 ≈ 39.1 × 19.5 km, length 5 ≈ 4.9 × 4.9 km,
length 6 ≈ 1.2 × 0.6 km, length 7 ≈ 153 × 153 m.

Querying only the user's own cell is wrong: a business 10 m away across a cell edge can
share no prefix at all, for example on either side of the equator or the prime meridian.
The rule is to choose the finest precision at which the circle's bounding box is covered
by a bounded number of cells (cap ~40; each cell is one binary search plus a scan, so 40
is cheap), enumerate all cells that intersect it, and scan them:

| Radius | Precision | Cells (worst case, equator) |
|---|---|---|
| 0.5 km | 6 | ≤ 6 |
| 1 km | 6 | ≤ 15 |
| 2 km | 6 | ≤ 40 |
| 5 km | 5 | ≤ 16 |
| 10 km | 5 | ≤ 36 |
| 20 km | 4 | ≤ 12 |

Cell width in kilometres shrinks with the cosine of latitude (half as wide at 60°), so the
covering uses the real bounds of each cell, not a fixed table. Longitude wraps at ±180°.
Cells adjacent along the Z-order curve merge into one range scan.

Cells always cover more area than the circle, so every candidate gets an exact distance
check. Away from the poles an equirectangular approximation is within 0.1% under 20 km and
cheaper than haversine. For `sort=distance`, the LBS searches outward: if the 0.5 km covering already
yields 20 results inside 0.5 km, those are the true nearest 20; otherwise it widens to the
next radius.

### Dense cities and empty countryside

Density decides the cost. A 1 km query in central Manhattan covers ~11 km² of cells at
up to ~5,000 businesses per km², so ~55K entries at ~10 ns each is about 0.5 ms. That is
fine; a 2 km query there scans up to ~150K entries, about 1.5 ms. A 20 km query in Tokyo covers ~9,000 km² of level-4 cells and could scan millions
of entries, which is about 30 ms of CPU and too much if common.

Options:
1. **Scan everything.** Correct, but the cost is unbounded in megacities.
2. **Cap candidates per cell.** Cheap, but it returns an arbitrary subset.
3. **Precomputed top-K per coarse cell.** For level 4 and 5 cells, the snapshot builder
   stores the top 1,000 entries by quality score, overall and per top-level category.
   A wide-radius relevance query scans at most 36 × 1,000 entries. At that radius the
   ranking is dominated by quality anyway, so the best 1,000 per cell almost always
   contain the top 20.

The reference uses option 3 for relevance-sorted queries of 5 km and above (level 4 and 5
coverings) and a full scan up to 2 km; distance-sorted queries use the outward search and
stop early.
New businesses enter the top-K lists at the next nightly build but are visible at once in
fine-grained searches, which is where a brand-new business would rank anyway.

In sparse areas the opposite happens: a 5 km search in rural Montana may find three
results. The response then includes the count found and a suggested larger radius, and
the client can retry. It does not silently widen, so "within 5 km" stays honest.

A response cache keyed by a snapped location (~100 m), radius and filters would help
if the index lived in a remote store. With an in-process index a query is cheap enough
that the reference does not need one.

### Keeping the index fresh without losing updates

Options:
- **Nightly rebuild only.** Simplest; changes show up within 24 hours. Fails the
  five-minute requirement.
- **Synchronous update of every LBS node on write.** Couples owner writes to the health
  of the whole read fleet and still needs a repair path when a node misses a call.
- **Snapshot plus change log.** Reference choice.

The Business Service does not publish events itself, because a crash between the database
commit and the publish would lose the event (the dual-write problem). CDC reads the
committed WAL, so every committed change is published at least once. A transactional
outbox is an equally valid fix.

Events are keyed by `business_id`, so changes to one business arrive in order. Each carries
its commit LSN and the row `version`; a node skips events at or below its snapshot's
watermark and applies the rest only if the version is newer than the delta entry it holds,
which makes replays and duplicates harmless. A changed business gets a delta entry at its
current geohash (a tombstone if closed); its base entry, found by binary search on the old
geohash in the event's before-image, is marked in the overridden bitset so scans skip it.

When a node loads a snapshot with watermark LSN L, it seeks Kafka to an offset safely
before L (CDC events carry their LSN and commit time; the topic keeps 7 days) and replays; the watermark check discards what the snapshot already contains. The node
reports ready only when its replay lag is under 5 seconds. Each node exports "age of last
applied event"; an alert fires above 2 minutes. If Kafka is unavailable, search keeps
serving the last good index, slightly stale, which matches the availability goal.

Owner read-your-writes is handled on the detail path: the Business Service reads the
primary for the owner's requests and writes the new value to Redis after commit. Cache fills
from replicas use a version-guarded write, so a lagging replica cannot overwrite newer
data in the cache.

## Key Points

```keypoints
- id: spatial-index
  title: A spatial index turns 2D proximity into cheap lookups
  description: >
    Uses geohash, quadtree, S2/H3 cells, or an R-tree/BKD-based geo index (PostGIS,
    Redis GEO and search-engine geo fields all qualify) instead of scanning or two
    separate lat/lng B-tree indexes, and explains why the choice fits the data size and
    update rate.
  weight: 3
  signals: [geo-index, search-index]
- id: radius-coverage
  title: Correct radius coverage including neighboring cells
  description: >
    Picks a cell precision from the radius, scans all cells that intersect the search
    circle (not only the user's cell), and filters candidates by exact distance. Handles
    edge effects such as cell boundaries and latitude distortion.
  weight: 3
- id: read-scaling
  title: Read path scaled for a read-heavy workload
  description: >
    Recognizes reads outnumber writes by hundreds to one and scales reads horizontally:
    the geo index is replicated (it fits in memory or on one replica) or partitioned by
    geography so a query touches few partitions, never scattered by business id; business
    details are cached or served from replicas.
  weight: 3
  signals: [cache, read-replica]
- id: read-write-separation
  title: Search separated from business management
  description: >
    The high-QPS read-only search path is a separate service from owner CRUD, so each
    scales and fails independently and search survives write-path outages.
  weight: 2
- id: index-freshness
  title: Reliable asynchronous propagation of business changes
  description: >
    Changes reach the search index within minutes through CDC, an outbox or a queue
    (plus a periodic rebuild), or through database replication when search runs on
    replicas; updates are idempotent and ordered per business, and no committed change is
    lost.
  weight: 2
  signals: [cdc, event-stream, message-queue, batch-processor]
- id: density-handling
  title: Handles dense hot spots and sparse areas
  description: >
    Bounds the per-query cost in dense cities (adaptive cells, precomputed top
    results, candidate limits) and gives sensible behavior when few results exist.
  weight: 2
- id: capacity-math
  title: Capacity estimate drives the design
  description: >
    Estimates search QPS (thousands to low tens of thousands), write rate (tens per
    second), and index size (around ten gigabytes), and uses those numbers to decide what
    to cache, replicate or shard.
  weight: 2
- id: ranking-pagination
  title: Ranking and stable pagination
  description: >
    Ranks by a blend of distance and quality (or pure distance on request) with
    deterministic tie-breaks and a cursor that reproduces the next page.
  weight: 1
- id: multi-region
  title: Multi-region read deployment
  description: >
    Serves users from nearby regions with a full read stack each, while writes go to
    one primary and replicate asynchronously.
  weight: 1
```

## Trade-offs and Alternatives

- **Redis GEO (or a hand-rolled geohash → business-id map in Redis) shared by stateless
  search servers.** Fully valid. Keys are split by coarse cell (for example geohash
  length 4) and optionally category so no key grows huge; `GEOSEARCH BYRADIUS` handles
  the circle, and filters and ranking run in the application after fetching attributes.
  Changes are visible within seconds. Costs a network round trip per key and more
  hydration work per query.
- **In-memory quadtree per server.** Fully valid and the classic answer: built from the
  database or a snapshot at startup in minutes (~2.3 GB per copy), with leaves of ~100
  businesses that adapt to density and make k-nearest queries natural. At ~15 writes/s,
  in-place updates fed by the change stream (under a lock or copy-on-write leaves) meet
  the 5-minute goal; rebuild-and-swap alone suits only daily freshness.
- **S2 or H3 instead of geohash.** Tighter coverings and better behavior near the poles.
  H3 suits analytics and equal-area aggregation. Fully equivalent for this problem.
- **PostGIS with a GiST index on read replicas (`ST_DWithin`).** Fully valid at this
  scale and the simplest correct design. A narrow search table (id, point, category,
  price, score, hours) of ~25 GB stays in memory; at a few thousand radius queries/s per
  replica, a handful of replicas per region plus a short-TTL result cache covers ~12.5K
  QPS, and replication lag of seconds meets freshness. Dense-city queries cost more per
  request than an in-process scan.
- **Search engine with `geo_point` (Elasticsearch or OpenSearch).** The better choice
  once keyword search, many filters and text relevance are in scope. It costs more to
  operate and refreshes in about a second.
- **Key-value store with geohash as the partition key (DynamoDB, Cassandra).** Scales
  writes and storage without managing servers, but dense cells become hot partitions
  unless they are split further.
- **Nightly batch rebuild without a change stream.** Fully acceptable if the
  interviewer says next-day freshness is fine.

## Common Mistakes

- Indexing latitude and longitude separately and expecting a range query on both to be fast.
- Scanning only the cell that contains the user and missing businesses just across a cell boundary.
- Returning everything in the covering cells without an exact distance check.
- Treating geohash cells as the same size everywhere; they narrow with latitude and break at the antimeridian.
- Sharding the geo index by business id, so every query scatters to all shards, when the whole index fits in memory.
- Updating the index synchronously in the owner's write request, or publishing events with a dual write that can lose changes.
- Ignoring density: a design that is fine in a suburb can scan millions of entries in a megacity.
- Mixing this up with real-time location tracking (nearby friends, drivers). Businesses barely move; this is a read-mostly index.

## Follow-up Questions

- **How would you add keyword search such as "ramen"?** Index businesses in a search engine with a geo field, and send keyword queries there with a distance filter. Browse-by-category queries can stay on the in-memory index, or everything can move to the search engine if its latency and cost are acceptable.
- **How do you support searching the visible map area instead of a radius?** Cover the bounding box with cells instead of a circle; the same range scans apply. At low zoom levels, return clustered counts per cell, not individual pins.
- **What happens when an LBS node restarts?** It downloads the latest snapshot (16 GB at ~1 GB/s is about 15–30 seconds), replays Kafka from before the watermark, and joins the load balancer only after its replay lag is under a few seconds.
- **How does "open now" work across time zones and daylight saving time?** Store hours in local time with a time zone. At query time convert "now" into each candidate's local week-hour and test the bitmap; holidays and special hours are checked on the final 20 during hydration.
- **The data grows to 5 billion places. What changes?** The index reaches ~300 GB and no longer fits one node. Partition it by geography (for example S2 cells balanced by entry count), so a query touches one or two partitions, and keep several replicas per partition.
- **How do you protect the API from scrapers copying the whole catalog?** Per-user and per-IP rate limits at the gateway, limits on page depth and radius, authenticated clients, and anomaly detection on query patterns that sweep a grid.
- **How would you rank results better?** Retrieve ~200 candidates with the geo index, then re-rank with a model using distance, rating, popularity, time of day and user context. The geo index provides recall; the ranker handles precision.
