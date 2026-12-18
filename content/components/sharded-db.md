---
id: sharded-db
name: Sharded Database
category: database
shortLabel: Sharded DB
icon: grid-2x2
aliases: [sharding, partitioned database, horizontal partitioning, shards, distributed sql, consistent hashing]
examples: [Vitess, Citus, MongoDB sharded cluster, CockroachDB, Google Spanner, YugabyteDB]
---

A database split horizontally into shards, each owning a subset of rows chosen by a shard key and served by its own primary and replicas. It scales writes and storage beyond one machine.

## When to use
- Write throughput or data size exceeds one primary, e.g. 50k writes/s or 20+ TB.
- Most queries carry a natural key (user_id, tenant_id, order_id) that routes them to a single shard.
- Isolation needs: a large tenant or a data-residency region gets its own shard.

## Trade-offs
- Queries without the shard key become scatter-gather across every shard; cross-shard joins and transactions need application logic, two-phase commit, or sagas.
- A poor key creates hot shards: celebrity accounts, or monotonically increasing keys under range partitioning that send every new write to the last shard.
- Resharding is the hardest operation. Hash mod N moves almost every row when N changes; consistent hashing, or many logical shards (say 4,096) mapped onto fewer physical nodes, moves only what must move.
- Global unique constraints and secondary indexes no longer come for free.

## Interview tips
- Choose the shard key from the dominant access pattern and say why; show per-shard load (peak QPS / shard count) with headroom for skew.
- Explain hash vs. range partitioning and where routing lives: a client library, a proxy, or a directory service.
- Expect follow-ups on hot keys, resharding without downtime, globally unique IDs, and queries by a secondary attribute (a separate index table keyed by that attribute, or a search index fed by CDC).
- Distributed SQL (Spanner, CockroachDB) shards transparently and keeps transactions, at the cost of higher write latency from consensus.
