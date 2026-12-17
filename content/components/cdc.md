---
id: cdc
name: Change Data Capture
category: messaging
shortLabel: CDC
icon: database-zap
aliases: [change data capture, binlog tailing, wal streaming, debezium, change stream, outbox relay]
examples: [Debezium, AWS DMS, Google Datastream, DynamoDB Streams, MongoDB change streams]
---

A pipeline that reads a database's transaction log (WAL, binlog, oplog) and emits each committed insert, update and delete as an ordered event, without changing application code or running queries against the tables.

## When to use
- Keeping derived stores in sync with the source of truth: search index, cache invalidation, warehouse, read models.
- Reliable event publishing with a transactional outbox: write the business row and an outbox row in one transaction, and let CDC publish the outbox to a stream.
- Migrations: replicate a live table into a new database or shard layout while traffic continues.

## Trade-offs
- Emits row-level changes, not business intents; consumers become coupled to the source schema unless you publish curated outbox events.
- Ordering is per row or per partition, and connector restarts redeliver events (at-least-once), so consumers must apply changes idempotently.
- The log is a hard dependency: if the connector falls behind log retention it must resnapshot, and in Postgres an abandoned replication slot retains WAL until the primary's disk fills.
- Initial snapshots of large tables, schema changes, and failover of the source database need careful handling.

## Interview tips
- Use it to answer "how do you avoid dual writes": writing to the database and then to Kafka separately loses or reorders events on partial failure; CDC or an outbox fixes that.
- Describe the path: database log, connector, event stream keyed by primary key, then consumers that upsert idempotently (using a version or log position to discard stale updates).
- Expect questions on lag monitoring, replays, deletes and tombstones, schema evolution, and the initial backfill.
