---
slug: web-crawler
title: Design a Web Crawler
difficulty: medium
category: data
tags: [crawling, url-frontier, politeness, deduplication, scheduling, sharding]
summary: Crawl billions of pages a month for a search index while staying polite to every site, skipping duplicates and keeping pages fresh.
timeLimitMinutes: 45
---

## Problem

We are building a web search engine and need the system that collects the web for it.
Starting from a list of seed URLs, the crawler downloads pages, finds links in them,
and keeps going, so that the index covers a large and current part of the public web.

Design that crawler. It runs continuously rather than as a one-off job, and other
teams will consume the pages it stores.

## Clarifying Questions

- **What is the crawl for, and which content types?** A general web search index. HTML only for now; images, PDFs and video are out of scope.
- **What scale should we plan for?** About 100 million page fetches per day, so roughly 3 billion a month, over a known URL space of around 10 billion URLs.
- **Is it a one-time crawl or continuous?** Continuous. Known URLs must be fetched again on a schedule that reflects how often they change and how much they matter.
- **Do we have to respect site owners?** Yes. Obey robots.txt, never overload a site, and back off when a site signals distress.
- **Do we need to execute JavaScript?** Not in the first version. Assume server-rendered HTML; a rendering path can come later.
- **What do we hand to downstream systems?** Store raw responses and fetch metadata durably and publish an event per new or changed page. Indexing belongs to another team.
- **How much do duplicates matter?** A lot. Mirrors, URL variants and copied pages are a large share of the web, and fetching or indexing them wastes the budget.

## Functional Requirements

- Start from seed URLs and keep discovering new URLs from fetched pages.
- Fetch pages over HTTP and HTTPS, handle redirects, and store the raw response with metadata (status, headers, fetch time, content hash).
- Obey robots.txt and per-site rate limits.
- Prioritize: important and frequently changing pages are fetched first and more often.
- Re-crawl known URLs on an adaptive schedule to keep the corpus fresh.
- Never queue the same URL twice; do not index duplicate or near-duplicate content.
- Publish new/changed-page events for downstream consumers.
- JavaScript rendering, non-HTML content, and indexing or ranking (out of scope).

## Non-Functional Requirements

- Throughput: sustain ~1,200 pages/s; burst to ~2,500 pages/s to catch up after an outage.
- Politeness: by default one in-flight request per host and an adaptive gap between requests to the same host; zero robots.txt violations.
- Scalability: horizontal; adding nodes raises throughput roughly linearly.
- Robustness: malformed HTML, slow or hostile servers and spider traps must not stall the crawl; a node failure must not lose the frontier.
- Freshness: high-priority pages such as news homepages within hours; the ~2B URLs that matter to the index re-checked about every 30 days.
- Durability: stored pages are durable (object storage); losing a few in-flight fetches is acceptable because they are retried.
- Consistency: eventual. Fetching a URL twice costs bandwidth, not correctness, if writes are idempotent.

## Capacity Estimation

Assumptions: 100M fetches/day; average HTML is 100 KB uncompressed and ~40 KB on the
wire (most servers compress); ~60 outlinks per page; 10B known URLs.

- **Fetch rate:** 100M / 86,400 s ≈ 1,160 pages/s. We control the rate, so "peak" is headroom we provision: ~2,500 pages/s.
- **Inbound bandwidth:** 1,160 × 40 KB ≈ 46 MB/s ≈ 370 Mbps on average; at 2,500 pages/s ≈ 800 Mbps. Plan for 1–2 Gbps of ingress.
- **Concurrency (Little's law):** with ~1 s per fetch (connect, TLS, server time, transfer), 1,160 pages/s means ~1,200 requests in flight; provision ~5,000 concurrent connections. Since one host gets at most one request every 1–2 s, at least ~2,500 distinct hosts must be in rotation at any moment.
- **Raw page storage:** 100M × 100 KB = 10 TB/day uncompressed. Packing pages into large files compressed with zstd gives ~5:1, so ~2 TB/day ≈ 60 TB/month ≈ 730 TB/year. Re-fetches that come back unchanged (HTTP 304 or same content hash) store only a metadata row; if half of all re-fetches are unchanged, that saves roughly a third.
- **URL metadata:** 10B × ~300 B (URL, hashes, timestamps, status, priority, change statistics) ≈ 3 TB, ~9 TB with 3× replication.
- **URL-seen set:** 10B × 8-byte fingerprint = 80 GB, ~120 GB with index overhead; across 32 frontier nodes ≈ 4 GB per node. With 64-bit fingerprints the expected number of collisions is about n²/2⁶⁵ = 10²⁰ / 3.7 × 10¹⁹ ≈ 3, so a handful of URLs are never crawled. Acceptable.
- **Link checks:** 1,160 pages/s × 60 links ≈ 70,000 lookups/s, ~2,200/s per frontier node. Most are URLs we already know.
- **CPU:** parsing, link extraction and hashing take ~10 ms of CPU per page, so ~12 cores at the average rate; ~40 with TLS, decompression and headroom. The crawl is bound by latency and politeness, not CPU.
- **DNS:** ~1,160 lookups/s if nothing were cached; a local caching resolver with a 90%+ hit rate sends ~100/s upstream.

## API Design

The crawler is an internal system; the API is mostly operational plus the contract
between fetchers and the frontier.

```http
POST /v1/seeds                    # admin: add seed URLs with a priority
  { "urls": ["<url>", "..."], "priority": "high" }

PUT  /v1/hosts/{host}/policy      # admin: per-host override (rate, pause, block)
  { "maxRequestsPerMinute": 30, "paused": false }

GET  /v1/urls/{urlHash}           # last/next fetch, duplicate-of
GET  /v1/hosts/{host}/stats       # fetch rate, errors, queue depth

# Frontier RPCs used by fetchers (gRPC)
Lease(shardId, maxUrls)  -> [{ url, leaseId, deadline, etag, lastModified }]
Complete(leaseId, { status, latencyMs, robotsBody? })   # starts the host's timer
Confirm([leaseId])                                      # records are in storage

# page-fetched event: { urlHash, fetchedAt, status, file, offset, length }
```

A lease not completed and confirmed by its deadline returns the URL to its queue.

## Data Model

- **URL metadata**, range-partitioned wide-column store (Bigtable or HBase). Row key is the reversed host plus path (`com.example.www/news/today`), so one site's URLs sit together for per-site scans and budgets. Columns: url, status, fetch times, etag, last_modified, content_hash, simhash, change statistics, priority, duplicate_of, outlinks. Chosen because it is 10B rows, write-heavy (every fetch updates a row), accessed by key or key range, and needs no joins.
- **Recrawl schedule**, a second table in the same store keyed by `(hour_bucket, shard_id, url_hash)`. It is written whenever next_fetch_at changes, so the scheduler reads one bucket per hour instead of scanning 10B rows.
- **Frontier state**, a local RocksDB per shard on its frontier node, with column families `bands` keyed by `(band, seq)`, `host_queues` keyed by `(host, seq)`, `seen` keyed by the 8-byte URL fingerprint, and `hosts` keyed by host (next_allowed_at, current delay, error count, parsed robots rules, robots_fetched_at). It is local because it is on the hot path and each shard has one owner.
- **Content fingerprints**, sharded KV store: `exact:{content_hash}` → canonical url_hash (~5B stored pages × 24 B ≈ 120 GB) and `near:{shard}:{domain}:{simhash}` → url_hash. Parsers keep their shards' SimHash sets in memory (~5B / 256 shards × 16 B ≈ 300 MB per shard) and use the store for persistence and reloads.
- **Raw pages**, object storage. Immutable WARC-style objects of up to ~64 MB, one stream per fetcher, with each record compressed on its own so one page can be read with a byte-range request. The metadata row stores (file, offset, length).

## High-Level Design

**Intake.** Seeds, newly discovered links and URLs due for re-crawl all enter one Kafka
topic, `url-intake`. The registered domain (eTLD+1) is hashed into 256 logical shards,
which are also the topic's partitions; 32 frontier nodes own 8 shards each through
leases in etcd. Every hour the recrawl scheduler reads the current bucket of the
schedule table and publishes those URLs with their priority and HTTP validators.

**Admission.** Each frontier shard consumes its own partition. A new URL is normalized,
checked against the shard's URL-seen set and the domain's page budget, and, if
accepted, placed in a priority band. Re-crawls skip the seen check.

**Fetching.** Fetchers lease URLs from the frontier. The frontier hands a URL out only
when its host's next-allowed time has passed and the host's cached robots rules allow
the path; if the rules are missing or older than 24 hours, it first issues a lease for
robots.txt itself. The fetcher resolves the host through a local caching DNS resolver,
sends a conditional GET (If-None-Match / If-Modified-Since) with strict timeouts and a
size cap, and follows same-host redirects inline. Cross-host redirect targets are sent
back through intake so the target host's politeness still applies.

**Storage.** The fetcher calls `Complete` as soon as a response arrives, so the host's
timer starts on time. It buffers records and writes a new WARC object to object
storage every ~64 MB or 30 s. Only after an object is stored does it publish a
`page-fetched` event per record (partitioned by the same shard key) and `Confirm` those
leases, so every event points to bytes that exist.

**Parsing.** Parsers consume `page-fetched` by shard: they extract text and links,
compute a content hash and a SimHash, and check the fingerprint store. An exact
duplicate gets `duplicate_of` set and no link extraction. Otherwise the parser
normalizes and filters outlinks and publishes them to `url-intake`. It then updates
the metadata row (status, hashes, next_fetch_at plus a schedule entry) and emits a
document event to the indexing pipeline for new or changed, non-duplicate pages.

**Ranking.** A daily batch job builds the link graph from the metadata store and
computes page and domain importance scores. These feed the scheduler's priorities and
the frontier's per-domain budgets.

```graph
title: Web crawler reference architecture
direction: LR
nodes:
  - id: scheduler
    type: scheduler
    label: Recrawl Scheduler
    note: reads hourly schedule bucket
  - id: intake
    type: event-stream
    label: "Kafka: url-intake"
    note: partitioned by domain shard
  - id: frontier
    type: service
    label: URL Frontier (256 shards, 32 nodes)
    note: priority bands + per-host queues
  - id: frontier-store
    type: kv-store
    label: "RocksDB: queues, URL-seen, robots"
  - id: shard-leases
    type: coordination
    label: "etcd: shard leases"
  - id: fetchers
    type: worker
    label: Fetchers (async HTTP)
  - id: dns
    type: dns
    label: Caching DNS Resolver
  - id: web
    type: third-party-api
    label: Websites
  - id: pages
    type: object-storage
    label: "S3: raw pages (WARC files)"
  - id: fetched
    type: event-stream
    label: "Kafka: page-fetched"
  - id: parsers
    type: worker
    label: Parsers / Link Extractors
  - id: fingerprints
    type: kv-store
    label: Content fingerprints
    note: exact hash + SimHash by domain
  - id: meta
    type: wide-column-db
    label: "Bigtable: URL metadata + schedule"
  - id: rank
    type: batch-processor
    label: "Spark: link rank (daily)"
  - id: indexer
    type: service
    label: Indexing pipeline (downstream)
edges:
  - from: meta
    to: scheduler
    label: URLs due this hour
    style: dashed
  - from: scheduler
    to: intake
    label: re-crawl URLs
    style: dashed
  - from: intake
    to: frontier
    label: own partition
    style: dashed
  - from: frontier
    to: frontier-store
    label: seen check, queues, robots
  - from: shard-leases
    to: frontier
    label: shard ownership
    style: dashed
  - from: fetchers
    to: frontier
    label: lease / complete
  - from: fetchers
    to: dns
    label: resolve
  - from: fetchers
    to: web
    label: conditional GET
  - from: fetchers
    to: pages
    label: append records
  - from: fetchers
    to: fetched
    label: page event
    style: dashed
  - from: fetched
    to: parsers
    style: dashed
  - from: parsers
    to: fingerprints
    label: duplicate check
  - from: parsers
    to: meta
    label: status, hashes, next fetch
  - from: parsers
    to: intake
    label: outlinks
    style: dashed
  - from: parsers
    to: indexer
    label: new/changed docs
    style: dashed
  - from: meta
    to: rank
    label: link graph
    style: dashed
  - from: rank
    to: meta
    label: importance scores
    style: dashed
```

## Deep Dives

### URL frontier: priority and politeness at the same time

Priority says fetch the most important URLs first; politeness says never hit one host
too often. A single priority queue fails because the top thousand URLs can all belong
to one site. A FIFO ignores importance and, since most links on a page point to the
same host, produces bursts against that host.

1. **One shared queue plus per-host locks** (Kafka or SQS, a Redis lock with TTL per host). Simple, but most dequeues hit a busy host and are requeued, wasting work and losing priority in the churn.
2. **Central per-host queues in Redis** (a sorted set per host plus a global sorted set of hosts by next-allowed time). Fine up to a few thousand pages/s and ~100M queued URLs, but a 10B-URL frontier (~1.5 TB) in RAM is expensive and the global set becomes a hot spot.
3. **Two-stage frontier, sharded by domain** (reference). Each shard owns a set of registered domains. Admitted URLs go into one of ~8 priority bands. A refill step pulls from the bands with weighted randomness, high bands more often, into per-host FIFO queues. A min-heap orders hosts by next-allowed fetch time. `Lease` pops the top host if its time has passed and hands out its head URL. The host goes back into the heap only after `Complete`, with next-allowed = completion time + delay.

The delay adapts to the server: roughly 10 × its last response time, clamped to
[1 s, 60 s], or longer if the host asks for it. A 429 or 503 response honors
Retry-After or doubles the delay; after repeated failures the host is paused for an
hour. Hosts sharing one IP also count against a per-IP cap of a few concurrent
requests; since domains on one shared-hosting IP can land on different nodes, such IPs
use a global token bucket in a small shared store. Bands and host queues live in RocksDB with only queue heads in
memory, and the heap of a few hundred thousand active hosts per node is small.

robots.txt follows the standard: a cached copy is used for at most 24 hours, a 4xx
means no restrictions, and a 5xx or network failure means full disallow until a retry
succeeds. Rules are parsed once and checked per URL at lease time.

The reference picks option 3: one owner per domain makes politeness a local check,
and priority still decides which hosts and URLs reach the fetchers.

```graph
title: Inside one frontier shard
direction: LR
nodes:
  - id: intake
    type: event-stream
    label: "Kafka: url-intake (partition k)"
  - id: admit
    type: service
    label: Admission (normalize, seen, budget)
  - id: bands
    type: message-queue
    label: Priority bands 0-7
  - id: host-queues
    type: message-queue
    label: Per-host FIFO queues
  - id: ready-heap
    type: scheduler
    label: Ready heap (next-allowed time)
  - id: fetchers
    type: worker
    label: Fetchers
edges:
  - from: intake
    to: admit
  - from: admit
    to: bands
    label: by priority
  - from: bands
    to: host-queues
    label: weighted refill
  - from: host-queues
    to: ready-heap
  - from: ready-heap
    to: fetchers
    label: lease when due
  - from: fetchers
    to: ready-heap
    label: complete, set next time
```

### Deduplication of URLs and content

**URL normalization comes first.** Lowercase the scheme and host, convert
internationalized domains to punycode, drop default ports and fragments, resolve `.`
and `..` segments, sort query parameters, and strip known session and tracking
parameters. Without this, one page shows up under dozens of URLs.

**URL-seen set**, ~10B entries at ~70k lookups/s:

- *In-memory Bloom filter:* ~9.6 bits per URL at 1% false positives ≈ 12 GB. Compact, but every false positive silently drops a new URL forever, and entries cannot be deleted or listed.
- *Central KV store or database:* exact, but every lookup is a network call, so it needs heavy batching to keep up.
- *Exact 8-byte fingerprints in each frontier node's RocksDB* (reference): domain sharding already routes each URL to its owner, so the check is a local read. About 4 GB per node fits in the page cache, and RocksDB's per-file Bloom filters keep most new-URL misses off disk.

**Content duplicates.** Exact copies are found with a 128-bit hash of the normalized
body, looked up in a global map from hash to canonical URL. Near-duplicates (same
article with a different date, ad block or navigation) need a similarity fingerprint:
SimHash maps a page's shingles to 64 bits so that similar pages differ in few bits,
and pages within a Hamming distance of 3 count as duplicates. Finding every
fingerprint within distance 3 among billions requires many permuted copies of the
index. Most near-duplicates, though, live within one site (session variants, print
views, sort orders), so the reference checks per registered domain. Parsers own
shards, so each holds its domains' fingerprints in memory; for a domain with millions
of pages, four tables keyed by the four 16-bit blocks narrow the candidates, since two
fingerprints within distance 3 must agree exactly on at least one block. Cross-site
near-duplicates, such as scraped copies, go to a daily offline job.

Exact duplicates are not indexed and their links are not extracted. Near-duplicates
are not indexed, but their links are still extracted and their re-crawl interval is
lengthened. A domain where a large share of recent fetches are near-duplicates gets a
smaller page budget, because that pattern usually means a trap.

### Freshness and re-crawl scheduling

100M fetches/day over 10B known URLs is one visit per URL every 100 days on average.
If 70% of the budget goes to the ~2B URLs that matter, each of those gets a visit
about every 29 days. Freshness comes from spending fetches where change and
importance are highest.

1. **Uniform re-crawl** every N days: simple, but wastes fetches on static pages and leaves fast-changing pages stale.
2. **Adaptive per-URL interval:** after each fetch, compare the main-content hash with the previous one. If it changed, halve the interval; if not, multiply it by 1.5; clamp to [1 hour, 180 days] and scale by importance.
3. **Change-rate model with budget optimization:** estimate each URL's change rate from its history (a Poisson model) and choose intervals that maximize importance-weighted freshness under the budget. Best on paper, and it shows a counter-intuitive result: pages that change far faster than any affordable interval deserve fewer fetches, since extra visits barely improve their freshness.

The reference uses option 2 plus a global budget controller: if the URLs due exceed
the day's capacity, the scheduler stretches all intervals by a common factor and
fetches the most important first. Option 3 is a later improvement.

Change detection uses the extracted main text, not raw bytes, because rotating ads,
timestamps and CSRF tokens change the bytes on every fetch. Conditional GETs make
unchanged checks cheap: a 304 has no body. News homepages, sitemaps with
lastmod dates and feeds sit in a fast lane with 5–15 minute intervals, and links found
there enter the highest priority band. The remaining ~30% of the budget goes to new
URLs and to slow sampling of the ~8B long-tail URLs; the split is tuned from measured
freshness and coverage.

### Spider traps, hostile servers and failure handling

**Traps** are endless URL spaces: calendars linking to next month forever, session IDs
in paths, faceted navigation, relative-link loops (`/a/b/a/b/...`) and deliberate
generators. No single rule catches them all, so the defenses are layered:

- URL length capped at 2,048 characters, path depth at 16, and repeating path segments rejected.
- A per-domain page budget scaled by domain importance; an unknown low-rank domain may hold, say, 10,000 URLs in the frontier, and anything beyond that is dropped or parked at the lowest priority.
- Learned parameter filtering: a query parameter whose values only produce near-duplicate pages is stripped for that host.
- Fetch limits: 10 s to connect, 30 s in total, 10 MB maximum body (truncate), at most 5 redirects, and early rejection by Content-Type.

**Failures.**

- *Fetcher crash:* leases not completed and confirmed within a few minutes are issued again, including pages that were fetched but never uploaded.
- *Frontier node crash:* every ~10 minutes each shard checkpoints its RocksDB state to object storage with its `url-intake` offset. When the etcd lease expires, another node takes the shard, restores the checkpoint and replays Kafka from that offset. Work since the checkpoint may run twice, which is harmless because writes are idempotent: metadata is an upsert by url_hash, page records are keyed by url_hash and fetch time, and downstream deduplicates by content hash.
- *Rebalancing:* the 256 logical shards map onto nodes through the lease table, so adding nodes moves whole shards and never re-hashes domains. A domain always has exactly one owner, so politeness holds during moves.
- *Stage failures:* Kafka is replicated 3× and parsers commit offsets after processing, so a parser crash means reprocessing, not loss.

## Key Points

```keypoints
- id: per-host-politeness
  title: Politeness enforced per host
  description: >
    robots.txt is fetched, cached for about a day and obeyed; each host gets at most
    one in-flight request and an adaptive delay between requests; 429/503 responses
    and errors trigger backoff.
  weight: 3
- id: prioritized-frontier
  title: A frontier that balances priority and politeness
  description: >
    Work is ordered by importance (link-based rank, depth, change rate) but handed
    out through per-host queues ordered by next-allowed fetch time, so important URLs
    go first without any host being hammered.
  weight: 3
- id: domain-partitioning
  title: Partition the crawl by host or domain
  description: >
    Hosts or domains are assigned to shards by hash, so each shard owns politeness,
    the seen-check and the queues for its hosts; discovered links are routed to the
    owning shard asynchronously, and throughput scales by adding shards.
  weight: 3
  signals: [event-stream, message-queue]
- id: url-dedup
  title: URL normalization and a scalable URL-seen set
  description: >
    URLs are normalized (case, ports, fragments, parameter order, session and
    tracking parameters) and checked against a seen-set sized for ~10B entries and
    ~70k lookups/s: exact fingerprints in a sharded store, or a Bloom filter with its
    false-positive cost acknowledged.
  weight: 3
  signals: [kv-store]
- id: content-dedup
  title: Exact and near-duplicate content detection
  description: >
    A content hash catches exact copies and a similarity fingerprint (SimHash or
    MinHash) catches near-duplicates; duplicates are not re-indexed, and sites full
    of them get a smaller budget.
  weight: 2
- id: adaptive-recrawl
  title: Adaptive re-crawl within a fixed budget
  description: >
    Each URL's revisit interval follows its observed change rate and importance,
    conditional GETs make unchanged checks cheap, and a global budget caps total
    fetches so freshness is spent where it matters.
  weight: 2
  signals: [scheduler]
- id: trap-defense
  title: Defenses against spider traps and hostile servers
  description: >
    Limits on URL length, path depth, per-domain page count, redirects, response size
    and time keep infinite URL spaces and slow servers from consuming the crawl.
  weight: 2
- id: decoupled-durable-storage
  title: Durable storage and decoupled pipeline stages
  description: >
    Raw pages go into large compressed files in object storage with metadata in a
    scalable store; fetching, parsing and indexing communicate through durable logs
    or queues, so each stage scales and fails independently.
  weight: 2
  signals: [object-storage, event-stream, wide-column-db, message-queue]
- id: crash-recovery
  title: Recovery from node failures without losing the frontier
  description: >
    Leases with deadlines return URLs held by dead fetchers, frontier state is
    checkpointed and rebuilt by replaying the intake log, and idempotent writes make
    repeated fetches harmless.
  weight: 2
- id: dns-async-fetch
  title: DNS caching and asynchronous fetching
  description: >
    A local caching resolver keeps DNS off the critical path, and fetchers use
    non-blocking I/O to hold thousands of connections, because the work is bound by
    latency rather than CPU.
  weight: 1
  signals: [dns]
```

## Trade-offs and Alternatives

- **Central frontier in Redis or a database with stateless fetchers.** Easier to build and debug; the better choice up to a few thousand pages/s and ~100M queued URLs, or for a focused crawl of known sites.
- **Bloom filter for the URL-seen set.** About 12 GB for 10B URLs at 1% false positives. Valid when memory per node is tight and losing ~1% of new URLs is acceptable.
- **Generation-based batch crawl.** Generate a fetch list from the URL database, fetch, parse, merge results back, repeat (the classic Hadoop-style crawler). Simple fault tolerance through batch retries, but freshness is measured in days. Good for archive, research or periodic full crawls.
- **Pages stored as versioned cells in the wide-column store** instead of object storage: random access by URL and version, at a higher cost per TB.
- **MinHash with LSH instead of SimHash** for near-duplicates; either is fine.
- **Geo-distributed fetcher pools** that crawl each host from the nearest region. Lower latency and less cross-region bandwidth; worth it at larger scale.
- **A separate headless-browser tier** for pages that need JavaScript. It costs 10–50× the CPU per page, so it is fed only pages detected as script-dependent.

## Common Mistakes

- One global FIFO or priority queue feeding all fetchers, which either hammers a single host or leaves fetchers idle waiting for it.
- Ignoring robots.txt, Retry-After, or per-IP limits on shared hosting.
- Checking seen URLs with a relational unique index at ~70k lookups/s, or keeping the seen-set in one process's memory with no persistence.
- Skipping URL normalization, so session IDs and parameter permutations generate endless duplicate URLs.
- One queue or topic per host: queue systems are not built for millions of topics.
- Treating the crawl as a single BFS pass with no re-crawl or freshness strategy.
- Treating DNS as free; uncached lookups add tens to hundreds of milliseconds per fetch.
- Following cross-host redirects inline, which bypasses the target host's politeness.

## Follow-up Questions

- **How would you add JavaScript rendering?** Detect pages with little text but heavy scripts and route them to a separate render queue served by headless browsers. Rendering costs 10–50× the CPU of plain parsing, so it gets its own budget, and subresource fetches still pass through per-host politeness and a shared cache.
- **A site owner says we overloaded their server. What do you do?** Lower that host's rate immediately with a policy override, then check the metrics: per-IP caps, robots handling, and whether many hostnames resolve to one server. Publish a stable user agent and verifiable IP ranges so owners can identify the crawler.
- **How would you scale to 10× the fetch rate?** Add frontier nodes (whole shards move to them), fetchers and parsers. Politeness means about 10× as many hosts must be in rotation, so discovery and per-domain budgets must widen too. Storage grows to ~7 PB/year, which makes retention and unchanged-page dedup more important.
- **How do you pick up new articles on a news site within minutes?** Put its homepages, sitemaps and feeds in a fast lane re-checked every 5–15 minutes with conditional GETs, accept push notifications of new URLs where sites offer them, and put newly found links in the top priority band.
- **How do you know the crawl is healthy?** Per-shard fetch rate and error mix, zero robots violations, duplicate ratio, frontier size and age, and a freshness probe: re-fetch a random sample and measure how many stored copies still match the live page.
- **How do you stop one huge site from dominating the crawl?** A per-domain budget scaled by importance caps how many of its URLs are queued, and per-host queues cap its fetch rate.
