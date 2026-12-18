---
id: event-stream
name: Event Stream
category: messaging
shortLabel: Event Stream
icon: waves-horizontal
aliases: [kafka, log, commit log, event bus, pub/sub, topic, streaming platform, kinesis, pulsar, pubsub, event log, event sourcing]
examples: [Apache Kafka, Amazon Kinesis Data Streams, Apache Pulsar, Redpanda, Azure Event Hubs]
---

A durable, partitioned, append-only log of events that many consumer groups read independently at their own offsets, with retention of days or longer. Order is guaranteed only within a partition.

## When to use
- One event has several consumers: search indexing, analytics, notifications and cache invalidation all react to "order placed".
- High-throughput ingestion: clickstreams, location updates, logs and metrics, up to millions of events/s per cluster.
- Replay: rebuild a derived store, backfill a new service, or reprocess after a bug by resetting offsets.
- Event-driven architectures and event sourcing.

## Trade-offs
- Ordering holds only per partition, so key events that must stay ordered (by user_id, order_id) to the same partition; a hot key overloads one partition.
- Partition count caps consumer parallelism within a group, and increasing it for keyed topics remaps keys and breaks ordering during the change.
- At-least-once by default; exactly-once needs idempotent producers plus transactional or idempotent sinks.
- Classic consumer groups commit one offset per partition, with no per-message ack or delay: one failing message blocks its partition unless you add retry topics and a DLQ. Kafka share groups add queue-style acks but give up ordering.
- Operational weight: brokers, storage, rebalances and consumer lag all need care.

## Interview tips
- Name the topic, partition key and partition count with math: 200k events/s x 1 KB is 200 MB/s; at a conservative 10 MB/s per partition that is 20 partitions, so provision 32–64 for headroom.
- Explain queue vs. stream: competing consumers with deletion versus a retained log read by independent consumer groups.
- Expect questions on ordering, consumer lag, rebalancing, retention and log compaction, and what "exactly-once" really covers.
