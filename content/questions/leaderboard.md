---
slug: leaderboard
title: Design a Real-Time Gaming Leaderboard
difficulty: easy
category: data
tags: [sorted-set, ranking, real-time, idempotency, redis, hot-key]
summary: Rank tens of millions of players by season score in real time, with a global top N, each player's exact rank and the players around them.
timeLimitMinutes: 35
---

## Problem

We run a competitive mobile game. Players play short matches and earn points when they do well. We want a leaderboard that shows the best players of the current season and lets every player see where they stand.

The leaderboard should feel live: when a match ends, players expect to see their new rank almost immediately. Seasons last one month, after which everyone starts again from zero.

Design the backend for this leaderboard.

## Clarifying Questions

- **How many players?** About 25 million daily active players; up to 50 million score at least once in a season.
- **How do scores change?** The game server that hosted the match reports the result; each player gains 0–50 points. Points never decrease within a season. Clients never report scores.
- **Which views do we need?** The global top 10 (scrollable to 100), the player's own score and rank, and the five players directly above and below them.
- **Does the rank have to be exact?** Yes, even at rank 31 million. If that is expensive in your design, tell me what you would trade.
- **How are ties broken?** Whoever reached that score first ranks higher.
- **How fresh must it be?** A new score should show within a second or two of the match ending.
- **Friends or regional boards?** Not for now; I may ask later.
- **What happens to old seasons?** Final standings stay viewable but never change.

## Functional Requirements

- Accept match results from game servers and add points to each player's season score.
- Return the top N players of the current season (N ≤ 100) with display names.
- Return a player's score, exact rank, and the K players above and below (K ≤ 10).
- Start a fresh leaderboard every month; keep past seasons' final standings readable.
- Friends, regional and guild leaderboards (out of scope)
- Cheat detection beyond trusting only game servers (out of scope)

## Non-Functional Requirements

- **Freshness:** a score update is visible in rank queries within 2 s at p99.
- **Read latency:** top-N and rank queries under 50 ms p99.
- **Availability:** 99.9% for reads; an accepted match result is never lost.
- **Durability:** scores live in a durable store; the in-memory ranking can be rebuilt from it.
- **Correctness:** a retried result never adds points twice; ranks are deterministic.
- **Scale:** 50M ranked players per season; ~15k score updates/s and ~15k reads/s at peak.

## Capacity Estimation

- **Writes:** 25M DAU × 10 matches/day = 250M player results/day ÷ 86,400 s ≈ 2,900/s average; evenings and events reach ~5× → **~15,000 updates/s**.
- **Reads:** ~10 views per player per day → 250M/day ≈ 2,900/s average, **~15,000/s** peak. About half are the top-N list, identical for everyone.
- **Ranking memory:** each sorted-set member costs ~100–120 B (member string, 8-byte score, skip-list node, hash entry). 50M × ~110 B ≈ **5.5 GB** per season. Two seasons coexist during archiving (~11 GB) and snapshots need copy-on-write headroom, so a ~25 GB node is comfortable.
- **Ranking CPU:** log2(50M) ≈ 26 levels; an update or rank lookup costs a few microseconds. One primary handles well over 100k such operations/s, so 15k writes/s is easy.
- **Durable storage:** season totals 50M × ~60 B ≈ 3 GB per season. Idempotency records 250M/day × ~50 B ≈ 12.5 GB/day, kept 40 days ≈ 500 GB.
- **Bandwidth:** ~2 KB per view × 15k/s ≈ 30 MB/s.

## API Design

```http
POST /internal/v1/match-results          # game server -> Score Service, mTLS
{ "matchId": "m_8f3a91", "endedAt": "2026-12-18T20:14:03Z",
  "players": [ { "playerId": 4411, "points": 30 } ] }
-> 202 Accepted                          # idempotent on matchId

GET /v1/leaderboards/current/top?limit=10
-> { "season": "2026-12", "entries": [ { "rank": 1, "playerId": 77, "name": "...", "points": 18420 } ] }

GET /v1/leaderboards/current/players/{playerId}?around=5
-> { "rank": 31402117, "points": 140, "above": [ ... ], "below": [ ... ] }   # rank null if unscored

GET /v1/leaderboards/{season}/top?limit=100              # past season, from season_top
```

Clients can only read; only game servers write.

## Data Model

**Redis sorted set `lb:{season}`**, the ranking index. Member: `playerId`. Score: `points × 2^22 + (2^22 − 1 − secondsSinceSeasonStart)`, using the time the player reached their current total. A season is at most 2,678,400 s < 2^22, and points stay below 2^30, so the value is under 2^52 and exact in a double. More points rank higher; equal points rank the earlier time higher.

**DynamoDB `season_scores_{season}`** (one table per season), the source of truth: key `playerId`; `points`, `reachedAt`, `finalRank`. Key-only access at 15k writes/s with conditional transactions suits a key-value store; per-season tables keep rebuild scans to one season.

**DynamoDB `applied_results`**: key `(playerId, matchId)`, TTL 40 days. Inserted in the same transaction as the increment, conditional on not existing.

**DynamoDB `season_top`**: `(season, rank)` → player and points for the top 1,000 of finished seasons.

**Kafka `score-events`**: key `playerId`, 32 partitions, 7-day retention.

## High-Level Design

**Write path**
1. When a match ends, the game server sends each player's points to the Score Service over mTLS.
2. The Score Service checks point limits and the season, publishes one event per player to Kafka (keyed by `playerId`, `acks=all`), and returns 202. A retried match republishes the same events.
3. A Leaderboard Updater runs one DynamoDB transaction per event: insert `applied_results(playerId, matchId)` if absent and add the points to the season total. A failed condition means a duplicate, and nothing is added.
4. It reads the new total (strongly consistent) and writes `ZADD lb:{season} GT <composite> <playerId>`. An absolute value that can only rise makes duplicates and reordering harmless.
5. It commits the Kafka offset. End to end takes tens of milliseconds.

**Read path**
1. Clients call the Leaderboard Service through the API gateway.
2. Top N: `ZREVRANGE lb:{season} 0 N-1 WITHSCORES`. The list is the same for everyone, so each instance caches it for one second. Redis then sees one top-N call per instance per second instead of ~7,500.
3. Personal view: `ZREVRANK` gives rank r in O(log n); `ZREVRANGE max(0, r-5) r+5` returns the neighbors (a negative start would index from the tail). Names come from a profile cache in one batch.
4. Rank reads go to Redis replicas, whose millisecond lag is well inside the freshness target.

**Season rollover.** The season comes from the match's `endedAt`, so results after midnight go to new keys with no reset step. After a 15-minute grace period, a scheduled Season Finalizer pages through the old set. It writes full standings to S3, the top 1,000 to `season_top` and `finalRank` to each row, then expires the key.

```graph
title: Real-time leaderboard
direction: LR
nodes:
  - id: client
    type: client
    label: Game Client
  - id: game-servers
    type: app-server
    label: Game Servers
    note: authoritative match results
  - id: gateway
    type: api-gateway
    label: API Gateway
  - id: lb-svc
    type: service
    label: Leaderboard Service
    note: 1 s in-process top-100 cache
  - id: profile-cache
    type: cache
    label: "Redis: profile cache"
  - id: score-svc
    type: service
    label: Score Service
  - id: kafka
    type: event-stream
    label: "Kafka: score-events"
  - id: updater
    type: worker
    label: Leaderboard Updaters
  - id: ddb
    type: kv-store
    label: DynamoDB (season scores, applied results)
  - id: redis
    type: cache
    label: Redis primary (lb:{season} ZSET)
  - id: redis-replica
    type: read-replica
    label: Redis replicas
  - id: finalizer
    type: scheduler
    label: Season Finalizer
  - id: archive
    type: object-storage
    label: S3 (final standings)
edges:
  - from: client
    to: game-servers
    label: play match
  - from: client
    to: gateway
    label: HTTPS reads
  - from: gateway
    to: lb-svc
  - from: lb-svc
    to: redis-replica
    label: ZREVRANK / ZREVRANGE
  - from: lb-svc
    to: profile-cache
    label: batch names
  - from: lb-svc
    to: ddb
    label: past seasons
  - from: game-servers
    to: score-svc
    label: match result (mTLS)
  - from: score-svc
    to: kafka
    label: publish, acks=all
  - from: kafka
    to: updater
    label: consume
    style: dashed
  - from: updater
    to: ddb
    label: txn dedupe + add
  - from: updater
    to: redis
    label: ZADD GT
  - from: redis
    to: redis-replica
    label: replication
    style: dashed
  - from: finalizer
    to: redis-replica
    label: page final set
    style: dashed
  - from: finalizer
    to: ddb
    label: finalRank, top 1000
    style: dashed
  - from: finalizer
    to: archive
    label: full standings
    style: dashed
```

## Deep Dives

### Choosing the ranking structure

The hard query is an arbitrary player's exact rank, not the top 10.

- **Relational table indexed on points.** Top N is an index scan with `LIMIT`. Rank is `COUNT(*) WHERE points > :mine`, and a B-tree keeps no subtree counts, so a median player's query walks ~25M entries. At ~7,500 rank reads/s this cannot work.
- **Periodic batch ranking.** Sort everyone every few minutes and store ranks. Reads are trivial, but it breaks the 2 s freshness target.
- **In-memory order-statistic structure.** A Redis sorted set is a skip list whose links record how many elements they span, plus a member-to-score hash. Updates and rank lookups are O(log n); the rank is the sum of spans along the search path.

The reference uses the sorted set: every query takes microseconds at 50M members. It is an index rebuilt from the durable store, not the system of record.

### Score encoding and ties

Redis orders equal scores by member bytes, so rank would depend on player ID. Options:

- **Composite score (reference).** Points in the high bits, inverted time in the low bits. One set answers every query, and `GT` stays valid because the composite rises whenever points rise. Check the bit budget: 30 + 22 bits fit the 53-bit exact range of a double, but millisecond timestamps would need 32 bits and leave only 21 for points.
- **Lexicographic members.** Score 0 for all, member `invertedPoints|time|playerId`, queried with lex ranges. It works, but each update must delete the old member, and lookup by player needs a second index.
- **Shared ranks.** If product wants ties to share a rank, keep the composite for order and display `ZCOUNT(lb, (points + 1) × 2^22, +inf) + 1`.

If points could ever drop (an admin removing cheated points), `GT` no longer fits. The updater writes the absolute total without it, which stays safe because each player's events flow through one Kafka partition and one consumer.

### Idempotent updates and recovery

Duplicates come from game server retries and from updater crashes between the database write and the offset commit. `ZINCRBY` straight from an at-least-once queue double-counts on every redelivery, and only a full rebuild repairs it.

The reference splits the concerns. **Totals are exactly-once:** the conditional `applied_results` insert and the increment share one transaction. **The index is convergent:** Redis receives absolute totals with `GT`, so replaying any event moves it toward the right value, never past it. A duplicate adds no points but still re-sends the current total.

**Redis failure.** The primary runs AOF (fsync every second) with replicas in another zone. A promoted replica may miss the last few hundred milliseconds of writes, so the updater group rewinds a few minutes of offsets, which re-sends affected totals without adding points. After a total loss, a parallel scan of the season table with pipelined `ZADD` at ~200k/s rebuilds 50M members in about 4–5 minutes.

### The hot key and growing past one node

A leaderboard is one key, so it lives on one shard no matter how big the cluster is. The reference caches the shared top-N list for one second per instance and spreads rank reads over two or three replicas. Writes stay on the primary at 15k/s.

If one board outgrows a node (500M players ≈ 55 GB):
- **Hash-shard players across S sets.** Top N merges S × N entries; rank is the sum over shards of `ZCOUNT(score > mine)`, which is S parallel O(log n) calls. Even load, but every rank read fans out.
- **Range-shard by score.** Rank is the cached counts of higher shards plus the local rank, and top N touches one shard. The top shard is hot, and boundaries drift as scores inflate.
- **Exact head, approximate tail.** Exact ranks for the top ~100k; a percentile from a score histogram for everyone else. Needs product sign-off.

The reference stays on one primary, since 5.5 GB fits easily, with hash sharding as the growth path. Many separate boards (regional, daily) are easier: each is its own key.

## Key Points

```keypoints
- id: ordered-rank-index
  title: In-memory ordered index with O(log n) rank
  description: >
    Uses a structure with O(log n) updates, top-N ranges and rank-of-member (sorted
    set, skip list with spans, order-statistic tree) and explains why COUNT(*) on a
    relational index cannot serve exact ranks for 50M players.
  weight: 3
  signals: [cache, kv-store]
- id: rank-and-neighbors
  title: Top N, exact rank and neighbors answered directly
  description: >
    Top N is a range from the head; the personal view is a rank lookup plus a range
    around that rank; the identical top-N list is cached briefly.
  weight: 3
- id: durable-source-of-truth
  title: Durable scores separate from the rebuildable index
  description: >
    Results and season totals are persisted durably (database or replicated log); the
    in-memory ranking can be lost and rebuilt from them in minutes.
  weight: 3
  signals: [kv-store, sql-db, event-stream]
- id: idempotent-score-updates
  title: Retries never double-count points
  description: >
    Results are deduplicated per player and match; the index gets absolute,
    only-increasing totals instead of blind increments, so redelivery is harmless.
  weight: 2
- id: deterministic-ties
  title: Deterministic tie-breaking
  description: >
    Ties go to whoever reached the score first, encoded in the sort key without
    precision loss, or are handled explicitly as shared ranks.
  weight: 2
- id: season-lifecycle
  title: Season reset without mass deletes
  description: >
    Each season has its own key or table, routed by match end time, with a grace
    period for late results and an archive of final standings.
  weight: 2
  signals: [scheduler, object-storage]
- id: server-authoritative-writes
  title: Only trusted game servers write scores
  description: >
    Scores come from authenticated game servers with sanity checks; clients are
    read-only.
  weight: 2
- id: hot-key-and-scale-out
  title: The single hot key and growth past one node
  description: >
    Recognizes one board is one hot key; scales reads with replicas and short caches,
    and explains a sharding scheme (hash shards with scatter-gather rank, score-range
    shards, or approximate tail ranks) if a board outgrows a node.
  weight: 1
  signals: [read-replica]
```

## Trade-offs and Alternatives

- **Synchronous write-through, no Kafka.** The Score Service runs the transaction and `ZADD` inline: simpler, but no burst buffering or replay. Fine at this scale with a periodic reconciliation job.
- **PostgreSQL as the source of truth.** Per-season table plus `applied_results` with a unique (player, match) constraint in one local transaction. 15k upserts/s is near one primary's limit, so shard by player or batch writes.
- **Durable Redis-compatible store only.** Engines that commit writes to a multi-zone log (such as MemoryDB) can be index and system of record at once, with a Lua script deduplicating by match ID. Fewer parts; good for smaller games.
- **Custom ranking service.** A sharded in-process order-statistic tree, worth it when ranking rules are complex (multi-key sorts, decay).
- **Batch ranks or percentiles for the tail.** Exact live ranks only near the top, the better choice at hundreds of millions of players.

## Common Mistakes

- Computing rank with `ORDER BY` / `COUNT(*)` against a relational table on every request.
- Letting the game client submit its own score.
- `ZINCRBY` from an at-least-once queue without deduplication.
- Keeping scores only in Redis with no persistence or rebuild plan.
- Ignoring ties, or packing timestamps and points into a double past 2^53.
- Hash-sharding the board without explaining how rank and top N then work.
- Resetting a season with a mass delete at midnight while matches are still finishing.

## Follow-up Questions

- **How would you add friends leaderboards?** Fetch a few hundred friends' scores from the global set with one `ZMSCORE`, sort in the service, and cache for a few seconds. No per-player sorted sets are needed.
- **How would you add regional leaderboards?** One set per region and season; the updater writes the same composite to the global and regional keys. Region is fixed at season start to stop region hopping.
- **How would you add daily boards?** Another key per day with a TTL, fed absolute daily totals kept in the same DynamoDB transaction, not `ZINCRBY`; it holds only that day's ~25M active players (~2.75 GB).
- **How do you tell a player "you climbed 1,204 places"?** The updater calls `ZREVRANK` before and after its `ZADD` and publishes the difference to a notification topic.
- **A cheater is found mid-season. What happens?** Ban them, `ZREM` them from all boards and drop their future events. For a rollback, send an admin event on their Kafka partition; the updater writes the lower total without `GT`.
- **Can the top-10 screen update live?** Polling every few seconds with an ETag is cheap given the one-second cache; a WebSocket push works but adds a stateful tier.
- **What if a whole region fails?** Replicate the score tables across regions; the standby rebuilds its sorted set in about five minutes.
