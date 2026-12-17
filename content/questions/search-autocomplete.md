---
slug: search-autocomplete
title: Design Search Autocomplete (Typeahead)
difficulty: medium
category: data
tags: [trie, top-k, caching, read-heavy, stream-processing, batch-processing]
summary: Suggest the most popular completions for a search prefix within milliseconds as the user types, ranked by popularity and freshness.
timeLimitMinutes: 45
---

## Problem

Our search engine wants to show query suggestions under the search box as the user
types. After each keystroke the user should see a short list of likely completions of
what they have typed so far, and picking one runs that search.

Design the backend that powers these suggestions. Assume a large, global search
product with many millions of users.

## Clarifying Questions

- **How are suggestions ranked?** By how often people searched for that query recently, with more weight on recent searches. Trending queries should surface quickly.
- **How many suggestions, and what matching?** Up to 10 completions that start with the typed prefix. No spelling correction or mid-string matching in the first version.
- **What scale?** About 1 billion searches per day across all languages.
- **How fresh must suggestions be?** A breaking news query should appear within about ten minutes of the spike. Everything else can lag by an hour.
- **Is personalization required?** Only the user's own recent searches, which the app already stores on the device. Server-side personalization is out of scope.
- **Do we need to filter suggestions?** Yes. No offensive or dangerous completions, no personal data, and the ability to remove a specific suggestion quickly for legal reasons.
- **Which clients?** Web and mobile apps, worldwide, with one suggestion index per locale.

## Functional Requirements

- Given a prefix and locale, return up to 10 completions ranked by time-decayed popularity.
- Collect submitted searches to compute popularity.
- Surface trending queries within minutes of a spike.
- Never return blocked, offensive or personally identifying suggestions; support urgent removals.
- Merge the user's recent searches on the client (device-local history).
- Spelling correction, fuzzy and mid-string matching (out of scope).
- Server-side personalization and ads in suggestions (out of scope).

## Non-Functional Requirements

- Latency: server-side p99 under 10 ms; end-to-end p99 under 100 ms, well inside the ~150–200 ms between keystrokes.
- Scale: ~175k suggestion requests/s at peak; ~12k logged searches/s on average.
- Availability: 99.95%. Autocomplete is an enhancement; if it fails, the search box must still work.
- Freshness: base rankings updated hourly; trending queries visible within ~10 minutes.
- Consistency: eventual. Replicas may serve different index versions for a few minutes.
- Safety: a removed suggestion disappears everywhere within 5 minutes.

## Capacity Estimation

Assumptions: 1B searches/day; a typical query is ~20 characters; with client debouncing
about 6 suggestion requests per search; peak is 2.5× average.

- **Logged searches:** 1B / 86,400 s ≈ 11,600/s average, ~30k/s peak.
- **Suggestion requests:** 6 × 1B = 6B/day ≈ 69k/s average, ≈ 175k/s peak.
- **Origin load:** short prefixes are few and very hot, so browser and CDN caches absorb an assumed ~40%, leaving ≈ 105k/s at origin at peak.
- **Serving fleet:** an in-memory lookup takes microseconds; HTTP and serialization dominate, so budget ~30k requests/s per node. With 3 regions, each sized to take half the global peak during a regional failover (~53k/s), that is 2 nodes plus a spare per region, ~4 with headroom: ~12 nodes in total.
- **Response size:** 10 suggestions × ~25 B plus overhead ≈ 400 B (~200 B compressed). 175k/s × 400 B ≈ 70 MB/s of egress at peak.
- **Query logs:** 1B × ~100 B = 100 GB/day raw, ~25 GB/day as compressed columnar files; 90 days ≈ 2.3 TB.
- **Scores table:** ~1.5B distinct (locale, query) pairs seen in 90 days × ~50 B ≈ 75 GB.
- **Serving index:** keep the top 100M queries (avg 20 B) that pass the filters. In a radix trie, chains of single-child nodes are merged, so there are at most 2 × 100M = 200M nodes, of which at most 100M are internal nodes that need their own top-K list (a leaf's list is just its own query). Storing top-15 as 4-byte query ids: 100M × 60 B = 6 GB. Node structure: 200M × ~24 B ≈ 4.8 GB. Query strings: 2 GB. Scores: 0.4 GB. Total ≈ 13 GB for all locales, which fits in RAM on every serving node.
- **Distribution:** one 13 GB snapshot per hour to ~12 nodes ≈ 160 GB/hour from object storage, which is trivial.

## API Design

```http
GET /v1/suggest?q=new%20yo&locale=en-US&limit=10
200 OK
Cache-Control: public, max-age=300
{ "q": "new yo", "version": "2026121810",
  "suggestions": ["new york times", "new york weather", "new york knicks"] }
# Client sends the normalized prefix so CDN keys are stable; the server
# normalizes again. No user id, so the response is cacheable.

POST /v1/suggest/events
{ "events": [{ "q": "new yo", "shown": [...], "picked": 1, "ts": 1797588000 }] }
# Batched, async; feeds quality metrics. Searches themselves are logged by search.

POST /v1/admin/blocklist
{ "pattern": "<text>", "match": "exact|prefix|contains", "locale": "*", "reason": "legal" }
# Pushed to serving nodes within a minute; also applied at the next index build.
```

## Data Model

- **Query log event** (Kafka topic `search-queries`): locale, raw and normalized query, timestamp, hashed user id, source (typed or picked from suggestions). Partitioned by hashed user id: keying by query would put a viral query's whole spike on one partition. Consumers pre-aggregate before grouping by query.
- **Hourly aggregates** (object storage, Parquet): `(locale, query, hour) → count, distinct-user sketch`. Cheap to scan and the input to every batch job.
- **Scores table** (Parquet, rewritten hourly): `(locale, query) → decayed_score, distinct_users, first_seen, last_seen, policy_flags`. About 75 GB; a columnar file is enough because it is only read and rewritten in bulk.
- **Serving snapshot** (object storage, versioned): one binary radix trie per locale, laid out as flat arrays of nodes, edge labels, top-K lists and query strings with offsets instead of pointers, so it can be memory-mapped without parsing. A manifest records version, checksum and build time.
- **Live version** (etcd): the snapshot version serving nodes should run, so a rollback is one write.
- **Trending overlay** (Redis): `overlay:{locale}` → a versioned list of up to ~50k (query, boost) pairs, rewritten every minute.
- **Blocklist** (Postgres): id, pattern, match type, locale, reason, author, created_at. A small table that needs an audit trail and an admin UI, so a relational store fits.

## High-Level Design

**Read path.** The client normalizes and debounces input, cancels stale requests and
keeps a per-session cache of prefix → results. Requests go to a CDN keyed by
(locale, normalized prefix). On a miss, a regional load balancer forwards to any
Suggest Service node, since every node holds the full index for all locales, which
also lets any region absorb another's traffic. The node walks the radix trie along the
prefix (if the prefix ends mid-edge, the node below that edge is the answer) and reads
its precomputed top-15.
It merges in trending overlay entries that match the prefix, removes anything on the
emergency blocklist, and returns the top 10. The client places the user's matching
recent searches above them.

**Write path (batch).** The search service publishes every submitted search to Kafka,
and a sink writes the events to object storage. Every hour a Spark job aggregates the
new hour into counts, folds them into the decayed scores, applies the build-time
filters (blocklist, classifier, PII rules, minimum distinct users), keeps the top
queries per locale (about 100M in total), builds one trie snapshot per locale, and
writes them with a manifest. It then sets the new version in etcd. Serving nodes download the snapshot, verify the checksum, run canary queries,
and switch to it atomically, keeping the previous version for rollback.

**Write path (streaming).** A Flink job reads the same topic, counts queries in
one-minute windows, compares recent rates with each query's normal rate (derived from
the base scores, reloaded hourly), and writes the trending overlay to Redis every
minute. Serving nodes poll it every 30 s.

```graph
title: Search autocomplete reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Browser / App
    note: debounce, cancel, session cache
  - id: cdn
    type: cdn
    label: CDN (locale + prefix)
  - id: lb
    type: load-balancer
    label: Regional L7 Load Balancer
  - id: suggest
    type: app-server
    label: Suggest Service
    note: in-memory trie, full replica
  - id: search
    type: service
    label: Search Service
  - id: queries
    type: event-stream
    label: "Kafka: search-queries"
  - id: trending
    type: stream-processor
    label: "Flink: trending detector"
  - id: overlay
    type: cache
    label: "Redis: trending overlay"
  - id: logs
    type: object-storage
    label: "S3: query logs + hourly counts"
  - id: builder
    type: batch-processor
    label: "Spark: scoring + trie build"
    note: hourly
  - id: snapshots
    type: object-storage
    label: "S3: trie snapshots (versioned)"
  - id: version
    type: coordination
    label: "etcd: live snapshot version"
  - id: blocklist
    type: sql-db
    label: "Postgres: blocklist"
edges:
  - from: client
    to: cdn
    label: GET /suggest?q=
  - from: cdn
    to: lb
    label: cache miss
  - from: lb
    to: suggest
  - from: client
    to: search
    label: submit search
  - from: search
    to: queries
    label: query events
    style: dashed
  - from: queries
    to: trending
    style: dashed
  - from: trending
    to: overlay
    label: trending set every 60 s
    style: dashed
  - from: overlay
    to: suggest
    label: poll every 30 s
    style: dashed
  - from: queries
    to: logs
    label: hourly sink
    style: dashed
  - from: logs
    to: builder
    style: dashed
  - from: blocklist
    to: builder
    label: build-time filter
  - from: builder
    to: snapshots
    label: new snapshot
    style: dashed
  - from: builder
    to: version
    label: publish version
    style: dashed
  - from: version
    to: suggest
    label: version change
    style: dashed
  - from: snapshots
    to: suggest
    label: download + swap
    style: dashed
  - from: blocklist
    to: suggest
    label: emergency removals
    style: dashed
```

## Deep Dives

### Serving structure: precomputed top-K per prefix

The request is "top 10 queries starting with P", up to 105k times a second, in a few
milliseconds.

1. **Database range scan** (`WHERE query LIKE 'p%' ORDER BY score LIMIT 10`): the index finds the range, but it must rank every completion in it. For "s" that is millions of rows. Unusable on the hot path.
2. **Trie with a traversal at request time:** walk to the prefix node, then search its subtree for the best 10. Lookup is fast but the subtree under a short prefix holds millions of queries.
3. **Trie with top-K stored at every node** (reference): the build step computes each node's best K once, so a request costs one walk of length |P| plus copying K ids, a few microseconds whatever the subtree size.
4. **Prefix → top-K in a distributed KV store** (Redis, DynamoDB): the same precomputation stored as flat keys. Simple to operate, but every request pays a network hop, and storing every prefix as its own key costs far more memory than a trie that shares them.
5. **A search engine's completion suggester** (FST-based, as in Elasticsearch or OpenSearch): good features (fuzzy matching, context filters), but at 100k+ requests/s it costs more hardware and gives less control over tail latency.

The reference uses option 3 as a radix trie, chosen because the whole thing is ~13 GB
and fits in each node's memory. Three details matter. First, a radix trie stores at
most 2N nodes, and only internal nodes need their own list, which keeps the size
predictable. Second, the build computes lists bottom-up: a node's top-K is the best K
from its own query (if it is a complete query) and its children's lists, so the whole
build is linear in trie size times K. Third, nodes store top-15, not 10, so the serving
layer can drop blocklisted entries and merge trending ones without leaving holes.

### Building, scoring and shipping the index

Options for keeping the trie current:

1. **Update in place on every search:** ~12k updates/s, each touching ~20 nodes from the root down, so the hottest nodes become lock contention points. Replicas drift apart, and one coordinated spam campaign moves rankings instantly.
2. **Streaming deltas:** a stream job computes score changes and nodes apply them. Fresher, but ordering, replica agreement and recovery after a node restart become hard problems.
3. **Periodic immutable snapshots** (reference): rebuild hourly and swap. User traffic never writes to the serving structure, every node serves the same version, and a bad build can be rolled back.

**Score.** An exponentially decayed count with a 7-day half-life, updated hourly:
`S_h = S_(h-1) × 0.5^(1/168) + count_h`, where 0.5^(1/168) ≈ 0.9959. Only the new hour
is read, never 30 days of logs, and older searches fade smoothly. A query becomes
eligible only after enough distinct users have searched it (for example 50 in 30
days, tracked with mergeable distinct-count sketches). This protects privacy, since a rare query can reveal one person's data, and it
resists manipulation. Searches that came from clicking a suggestion count slightly
less, which damps the loop where whatever is shown gets picked and stays on top.

**Build and ship.** The job sorts the eligible queries per locale, builds each trie,
and writes it in a flat, pointer-free layout. A node memory-maps the file instead of
deserializing it and reads it through once to warm the page cache, so it is ready
seconds after the download. The rollout is staged:

- The builder publishes a manifest (version, checksum, locales) and sets the version in etcd.
- One canary node per region loads the snapshot, checks the checksum, compares golden prefixes against the previous version (no empty results, no large unexplained shifts) and watches error rates.
- The rest of the fleet then switches, keeping the old snapshot mapped until the new one serves cleanly. The swap needs about 2 × 13 GB of RAM, so nodes have 64 GB.

A rollback means setting the previous version in etcd. If the pipeline stops, nodes
keep serving the last good snapshot: rankings go stale but nothing breaks.

### Trending queries within minutes

Hourly snapshots cannot show breaking news, so freshness comes from a separate overlay
rather than faster rebuilds.

- The Flink job keys the stream by (locale, normalized query) and keeps one-minute counts for the last hour. A query is trending when its last 15 minutes exceed both an absolute floor (for example 200 searches from distinct users) and about 5× its expected rate from the base score.
- Each minute it writes the top ~50k trending queries per locale, with a boost score, to Redis. Queries that are completely new, such as a name nobody searched yesterday, enter the same way.
- Every 30 s, serving nodes load the overlay into a small in-memory trie. A request takes the base top-15 and the overlay's matches for the prefix, ranks them by base score plus boost, filters and returns 10.
- Worst-case delay: ~1 min of windowing + 1 min to publish + 30 s polling + 5 min CDN TTL ≈ 8 minutes, inside the 10-minute target. Lowering the CDN TTL trades cache hits for freshness.

The stream job holds only the last hour of counts: ~20M distinct queries per hour
with sparse per-minute buckets is a few GB of state. A Count-Min Sketch could bound
that memory further at the cost of approximate counts, which is acceptable for spike
detection.

### Scaling the read path

Most of the latency budget goes to the network, so the design removes requests before
optimizing servers.

- **Client:** wait ~50–100 ms after a keystroke before sending, cancel the in-flight request when the prefix changes, ignore responses for stale prefixes, reuse one HTTP/2 or HTTP/3 connection, and cache results per prefix for the session. Fast typists skip intermediate prefixes, which is where the ~6 requests per search come from.
- **CDN and browser cache:** responses carry no user data, so (locale, prefix) is a complete cache key. The few thousand most common short prefixes take a large share of traffic and are almost always edge hits. A TTL of ~5 minutes balances freshness against hit rate.
- **Replication over sharding:** at 13 GB, each node holds the whole index, so any node can answer any request and capacity is added by adding replicas.
- **When sharding becomes necessary** (many more queries or locales, mid-string matching that multiplies entries, larger K): shard by prefix range with boundaries chosen from measured traffic and size, not one shard per first letter. "s" and "c" carry far more traffic than "x" and "q". A range split inside "s" would make the prefix "s" span shards, so prefixes of up to 3 characters are kept in a small head table on every shard and range boundaries fall only between 4-character prefixes. Each request then touches exactly one shard.
- **Regions:** three regions each serve their nearby users from local replicas; snapshots replicate through object storage, and the CDN's origin failover steers traffic away from a failed region.

### Filtering harmful and private suggestions

Suggestions are content the product appears to endorse, so filtering is a requirement.

- **Build time:** a policy classifier (hate, sexual, violent and dangerous content, with stricter rules for queries about people), PII detectors (phone numbers, emails, ID formats), the blocklist, and the distinct-user threshold. Anything flagged never enters a snapshot.
- **Serve time:** the emergency blocklist, kept small, is pushed to every node within a minute and applied to base and overlay results; that is why nodes store top-15. Legal removals also trigger a CDN purge of affected prefixes, so the 5-minute target holds despite the TTL.
- **Trending is riskier** because it skips the hourly review: overlay entries pass the same classifier in the stream job, and sensitive categories need a higher threshold.

## Key Points

```keypoints
- id: precomputed-topk
  title: Precompute the top completions for every prefix
  description: >
    Each prefix's best K completions are computed ahead of time (trie node lists or
    a prefix-to-top-K map), so a request costs O(prefix length) with no subtree
    traversal or database scan on the hot path.
  weight: 3
- id: offline-aggregation
  title: Aggregate query logs asynchronously, off the request path
  description: >
    Searches are logged to a durable stream and aggregated asynchronously (batch,
    streaming or both); the serving index is rebuilt and swapped in, or updated from
    aggregated deltas, so user traffic never writes synchronously to the read path.
  weight: 3
  signals: [event-stream, batch-processor, stream-processor, message-queue]
- id: read-latency-caching
  title: Meet the per-keystroke latency budget with client and edge caching
  description: >
    Clients debounce and cancel stale requests; non-personalized responses keyed by
    locale and prefix are cached in the browser and at the edge, absorbing the hot
    short prefixes; server time stays within a few milliseconds.
  weight: 3
  signals: [cdn, cache]
- id: in-memory-scaling
  title: Size the index and scale it in memory
  description: >
    The index size is estimated and the index is served from memory: fully
    replicated behind a load balancer when it fits on one node, or sharded by
    traffic-balanced prefix ranges (not by first letter) when it does not.
  weight: 2
  signals: [load-balancer]
- id: time-decayed-ranking
  title: Rank by time-decayed popularity
  description: >
    Scores weight recent searches more (exponential decay or sliding windows), so
    stale queries fade without rescanning months of logs.
  weight: 2
- id: trending-freshness
  title: Surface trending queries within minutes
  description: >
    A streaming path detects spikes and new queries and merges them into results
    between full rebuilds, with the cache TTL counted in the freshness budget.
  weight: 2
  signals: [stream-processor]
- id: suggestion-safety
  title: Filter offensive, private and manipulated suggestions
  description: >
    Policy classifiers, PII rules, a distinct-user threshold and a blocklist apply
    at build time, with a fast serve-time removal path for urgent takedowns.
  weight: 2
- id: safe-index-rollout
  title: Versioned index rollout with rollback
  description: >
    Snapshots are versioned and checksummed, rolled out through a canary, and can be
    rolled back; serving continues on the last good version if the pipeline fails.
  weight: 1
  signals: [object-storage]
- id: personalization-separation
  title: Keep personalization out of the shared response
  description: >
    User-specific suggestions are merged on the client or fetched separately, so
    the global response stays cacheable.
  weight: 1
```

## Trade-offs and Alternatives

- **Search engine completion suggester** (Elasticsearch or OpenSearch). The better choice for catalogs up to tens of millions of entries at moderate QPS, or when fuzzy matching and filters (category, availability) matter more than raw throughput.
- **Prefix → top-K in Redis or DynamoDB** instead of an in-process trie. Simpler deploys and no custom file format, at the cost of a network hop and more memory; cap prefix length (e.g. 20 characters) to bound key count.
- **Sharding by prefix range** instead of full replication. Required once the index outgrows one node's memory; balance ranges by traffic and replicate short prefixes everywhere.
- **Streaming-only pipeline** where a stream job owns all counts and pushes deltas. Fresher rankings and no batch job, with harder recovery and replica consistency; reasonable when freshness dominates.
- **Shipping the index to the client** for small vocabularies (product names, contacts, commands under ~1M entries). Zero network latency, works offline.
- **Retrieve-then-rerank:** take the top 50 candidates from the trie and rerank with a learned model using context (time, location, session). Better quality for a few extra milliseconds; the trie stays the candidate generator.
- **Daily instead of hourly rebuilds** plus the trending overlay. Cheaper; fine if the overlay carries freshness.
- **Real-time counters per prefix** (a Redis sorted set per prefix, incremented on every search). Fine for a small product at a few hundred searches/s. At 30k searches/s it means ~600k sorted-set writes/s, sets must be trimmed (losing counts for queries outside them), decay needs extra work, and every search moves live rankings, which invites manipulation.

## Common Mistakes

- Running `LIKE 'prefix%' ORDER BY count` against a database on every keystroke.
- Traversing the subtree at request time instead of precomputing top-K.
- Updating the serving trie synchronously on every search, which creates write contention on the hottest nodes.
- Sharding by first letter, which leaves the "s" shard overloaded and the "x" shard idle.
- No debouncing or cancellation on the client, and rendering responses that arrive out of order.
- Putting the user id in the cache key or response, which destroys CDN hit rates.
- Forgetting the data pipeline: no plan for how searches become counts and counts become the index.
- No filtering, so offensive, defamatory or private suggestions reach users.

## Follow-up Questions

- **How would you add typo tolerance?** Keep the exact path as is. When it returns too few results, and only for prefixes of 4+ characters, run a bounded edit-distance search (Levenshtein automaton, distance 1–2) over the trie and penalize corrected matches in the score. It costs more CPU, so it runs only on that fallback path.
- **How would you match words in the middle of a query, like "york" for "new york times"?** Index each query under every word start (or its last few words), with a lower score for non-initial matches. Index size grows by roughly the average word count per query (~3–4×), which may force sharding.
- **How do you stop people from gaming suggestions?** Count distinct users rather than raw searches, rate-limit and discount repeated searches from one user or IP, drop traffic flagged as bots, and send sudden spikes of unknown queries through a stricter review before they reach the overlay.
- **How would you support languages like Chinese or Japanese?** Normalize with Unicode NFKC and case folding, keep one index per locale, and index the forms users actually type, such as romanized or phonetic input. Suggestions must work with input-method composition, which changes the prefix in ways other than appending.
- **How would you add server-side personalization?** Generate candidates from the global trie, then rerank with a per-user profile (recent topics, location) in a separate, uncached call or a personalization layer behind the CDN. Keep the global response cacheable and limit personalized results to a few slots.
- **A bad snapshot shipped and suggestions look wrong. What happens?** Canary checks should catch it before full rollout; if not, set the previous version in etcd, nodes switch back within a minute, and the CDN TTL clears edges within 5 minutes. Then fix the pipeline's validation rules.
- **How do you measure quality?** Suggestion click-through rate, keystrokes saved per search, the position of the picked suggestion, the share of searches that started from a suggestion, latency percentiles, and offline replay of logged prefixes against a candidate snapshot.
