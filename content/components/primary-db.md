---
id: primary-db
name: Primary DB (Writes)
category: database
shortLabel: Primary
icon: database-arrow-up
aliases: [primary, leader, master, writer, write replica, read-write, source]
examples: [PostgreSQL primary, MySQL source, Amazon RDS primary instance, Cloud SQL primary instance]
---

The one node of a replicated database that accepts writes. It records every commit in its write-ahead log or binlog and streams that log to the replicas, which replay it in order.

## When to use
- Designs with read replicas: it shows where writes land and which node the replicas follow. Without replicas, draw a Relational Database.
- Reads that must see the latest commit: a user's own recent writes, uniqueness checks, a balance before a debit.
- Transactions and constraints on one authoritative copy: a single writer has no write conflicts.

## Trade-offs
- It is the write ceiling: every write, index update and replica stream goes through one machine. Rule of thumb: thousands to tens of thousands of small write transactions/s, depending on hardware and transaction size; beyond one node's writes or data, shard (one primary per shard).
- Asynchronous replication keeps commits fast, but a failover loses what the promoted replica had not received. Synchronous replication adds a round trip per commit and loses no acknowledged commit if a synchronous replica is promoted; writes stall when none answers (MySQL semi-sync falls back to async after a timeout instead).
- Failover takes tens of seconds to minutes (detect, promote the most caught-up replica, repoint clients and replicas); writes fail meanwhile.
- A primary that is partitioned rather than dead keeps accepting writes (split brain) unless fenced: a lease it must renew, or a term number replicas reject.

## Interview tips
- State the replication mode and what a failover costs, e.g. a synchronous standby in another zone (PostgreSQL `synchronous_standby_names`): no acknowledged write lost, about 30 s without writes. Semi-sync guarantees that only until it falls back to async.
- Say who triggers failover (Patroni with etcd, Orchestrator, a managed service) and how clients find the new primary (DNS, endpoint switch, proxy).
- Replicas and caches add no write capacity.
