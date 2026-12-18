---
id: read-replica
name: Read Replica
category: database
shortLabel: Replica
icon: database-backup
aliases: [replica, follower, secondary, read-only copy, standby, replication, read scaling]
examples: [PostgreSQL streaming replica, MySQL replica, Amazon Aurora reader, Cloud SQL read replica]
---

A copy of a primary database that continuously applies the primary's write-ahead log or binlog and serves read-only queries. It scales reads and doubles as a failover candidate.

## When to use
- Read-heavy workloads (10:1 reads to writes or more) where reads can tolerate slight staleness: product pages, profiles, feeds.
- Moving expensive reporting or export queries off the primary.
- A warm standby for failover, or a replica in another region to serve local reads and support disaster recovery.

## Trade-offs
- Replication is usually asynchronous, so replicas lag: normally milliseconds, but seconds or minutes during write bursts, long transactions or replica overload. A user can save a change and then not see it.
- No help with write throughput or dataset size; every replica stores the full data set and replays every write.
- Synchronous or semi-synchronous replicas prevent data loss on failover but add commit latency and can stall writes when a replica is slow.
- Long queries on a replica can conflict with log replay: they get cancelled or replication falls behind.

## Interview tips
- Say how you provide read-your-writes: send a user's reads to the primary for a short window after their write, or read from a replica only once it has replayed past that write's log position (LSN or GTID).
- Quantify: if one node serves about 20k reads/s and peak is 100k, you need five replicas plus headroom. Compare with a cache, which is often cheaper for a small hot set.
- Expect questions on monitoring lag, failover (promotion, split brain, async writes lost), and whether stale reads are acceptable for each read path.
