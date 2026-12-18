---
id: sql-db
name: Relational Database
category: database
shortLabel: SQL DB
icon: database
aliases: [rdbms, sql, relational db, oltp database, primary database, system of record, postgres, mysql, acid]
examples: [PostgreSQL, MySQL, Amazon Aurora, Google Cloud SQL, Microsoft SQL Server]
---

A database that stores rows in tables with a declared schema, enforces constraints and foreign keys, and runs multi-row ACID transactions queried with SQL. It is the default system of record for most transactional (OLTP) workloads.

## When to use
- Data has clear relationships and you need joins, secondary indexes and ad hoc queries.
- Correctness depends on transactions or constraints: payments, inventory, bookings, ledgers, unique usernames.
- The write load fits on one primary: a well-provisioned node sustains on the order of 10k write transactions/s and a few TB of data comfortably.
- Access patterns are still evolving and you want a flexible query layer.

## Trade-offs
- The single primary is both the write ceiling and the failover unit; going beyond it means sharding, which breaks cross-shard joins and transactions.
- Hot rows (a global counter, a flash-sale item) hit lock contention long before CPU runs out.
- Schema changes on large tables need online migration tooling and expand/contract deploys.
- Synchronous replication avoids data loss on failover but adds a network round trip to every commit; asynchronous replication can lose the last few transactions.

## Interview tips
- Justify it with a requirement (transactions, constraints, joins), not habit. Name the isolation level and locking approach you rely on: SELECT ... FOR UPDATE, serializable, or optimistic version columns.
- Show the capacity math: peak write QPS and data size against one primary, and say at what point you would add replicas, a cache, or shard.
- Expect follow-ups on indexes for your main queries, failover (RPO, RTO, who promotes), connection pooling (each Postgres connection is a process, so use PgBouncer or a proxy), and backups with point-in-time recovery.
