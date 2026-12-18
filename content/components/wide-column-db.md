---
id: wide-column-db
name: Wide-Column Database
category: database
shortLabel: Wide-Column
icon: columns-3
aliases: [wide column, column family, cassandra, bigtable, lsm store, nosql, bloom filter]
examples: [Apache Cassandra, ScyllaDB, Google Cloud Bigtable, Apache HBase, Azure Cosmos DB for Apache Cassandra]
---

A partitioned, replicated store where each row is located by a partition key and holds many cells sorted by clustering columns, built on LSM trees for very high write throughput. It suits large, append-heavy data read by known keys.

## When to use
- Write-heavy workloads at scale: chat messages, activity feeds, IoT readings, event history, with hundreds of thousands of writes/s across a cluster.
- Queries are known up front and look like "rows in this partition, ordered by time", for example messages of one conversation ordered by message ID.
- Multi-region writes: Cassandra and ScyllaDB replicate without a primary, with tunable consistency per query.

## Trade-offs
- Query-first modeling: each access pattern gets its own denormalized table; no joins, weak ad hoc queries.
- Partitions must stay bounded (about 100 MB), so long-lived keys are bucketed by time, such as (chat_id, month).
- Deletes write tombstones; delete-heavy or queue-like usage slows reads until compaction removes them.
- Leaderless setups are eventually consistent by default; lightweight transactions use Paxos and cost several round trips.
- Compaction, repair and tombstone tuning need operational care.
- A read may check the memtable and many SSTables. Each SSTable keeps an in-memory Bloom filter on the partition key: "no" skips the file, "maybe" costs a read. No false negatives; ~10 bits per key gives ~1% false positives (Cassandra: bloom_filter_fp_chance). It cannot delete, so compaction rebuilds it.

## Interview tips
- Write out the primary key, partition key plus clustering columns, and say which query each table serves.
- Do the partition math: 1,000 messages/day at 200 bytes is 200 KB/day, so a monthly bucket stays near 6 MB.
- Expect questions on consistency levels (QUORUM writes plus QUORUM reads give read-your-writes), hot partitions, and why LSM trees favor writes over reads.
- Know the contrast with a KV store and a time-series database.
