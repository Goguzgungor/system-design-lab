---
id: primary-db
name: Primary DB (Writes)
category: database
shortLabel: Primary
icon: database-arrow-up
aliases: [primary, leader, master, writer, write replica, read-write, source]
examples: [PostgreSQL primary, MySQL source, Amazon Aurora writer, Cloud SQL primary instance, MongoDB replica set primary]
---

The one node of a replicated database that accepts writes. It commits every transaction to its write-ahead log or binlog and streams that log to the replicas, which replay it in order.

## When to use
- Any design with read replicas, to show where writes land and which node the replicas follow. Without replicas, draw a Relational Database.
- Reads that must see the latest commit: a user's own recent writes, uniqueness checks, a balance before a debit.
- Transactions and constraints on one authoritative copy; a single writer has no write conflicts to resolve.

## Trade-offs
- It is the write ceiling: every write, index update and replica stream goes through one machine. Past roughly 10k write transactions/s, or more data than one node holds, shard: one primary per shard.
- Asynchronous replication keeps commits fast, but a failover loses what the promoted replica had not received. Synchronous replication adds a round trip to every commit and loses no acknowledged commit if a synchronous replica is promoted; writes stall when none answers (MySQL semi-sync falls back to async after a timeout instead).
- Failover takes tens of seconds to minutes: detect the failure, promote the most caught-up replica, repoint clients and the other replicas. Writes fail meanwhile.
- A primary that is partitioned rather than dead keeps accepting writes (split brain) unless fenced: a lease it must renew, or a term number replicas reject.

## Interview tips
- State the replication mode and what a failover costs, e.g. semi-sync to one replica in another zone: no acknowledged write lost, about 30 s without writes.
- Say who decides on failover (Patroni with etcd, Orchestrator, a managed service) and how clients find the new primary (DNS or endpoint switch, a proxy).
- Replicas and caches add no write capacity; when writes outgrow one node, show the numbers and shard.
