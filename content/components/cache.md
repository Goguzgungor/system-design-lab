---
id: cache
name: Cache
category: cache
shortLabel: Cache
icon: zap
aliases: [in-memory cache, redis, memcached, distributed cache, read-through cache, application cache, bloom filter, cache penetration, valkey, cache-aside, session cache, presence cache]
examples: [Redis, Valkey, Memcached, Amazon ElastiCache, Caffeine (in-process), Dragonfly]
---

An in-memory key-value layer that serves hot data in well under a millisecond, absorbing reads that would otherwise hit the database or recompute expensive results.

## When to use
- Read-heavy workloads with skewed access, where a small fraction of keys gets most reads.
- Expensive computed results: timelines, aggregated counts, session data, rate-limit counters.
- Protecting a database whose read capacity cannot grow further affordably.

## Trade-offs
- Staleness: cache-aside with TTLs is eventually consistent; write-through stays fresher but slows writes; invalidation can race with concurrent reads unless you delete after the database commit and keep TTLs short or use versioned keys.
- Memory is expensive; size it to the working set: 20% of 500 GB hot means about 100 GB of RAM across a few shards with replicas.
- A cold cache or mass expiry sends a thundering herd to the database (coalesce requests, jitter TTLs); one hot key can saturate a shard (replicate it or add an in-process tier).
- Cache penetration: keys that exist nowhere (typos, scans, attackers) always miss and hit the database. Cache a short-lived "not found", or put a Bloom filter of valid keys in front: "no" is certain, "maybe" goes on. It must be updated on every insert (else a new key gets a false "no") and, since it cannot delete, rebuilt periodically; ~10 bits per key gives ~1% false positives.
- Hit ratio drives everything: going from 90% to 99% cuts database reads by 10x.

## Interview tips
- State the pattern (cache-aside, read-through, write-through, write-back), the key, the TTL and the expected hit ratio.
- Expect "how do you keep the cache consistent with the database?" and "what happens when a cache node dies?"
- Show that the database survives a cache outage or cold start, for example with load shedding.
- Mention partitioning with consistent hashing and replicas for availability.
