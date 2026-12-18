---
id: stream-processor
name: Stream Processor
category: messaging
shortLabel: Stream Proc
icon: funnel
aliases: [stream processing, streaming job, real-time pipeline, flink, windowed aggregation, cep, real-time analytics]
examples: [Apache Flink, Kafka Streams, Spark Structured Streaming, Google Cloud Dataflow, ksqlDB]
---

An engine that runs continuous computations over unbounded event streams (filtering, enrichment, joins, windowed aggregation), keeping state locally and checkpointing it so it can recover after failures.

## When to use
- Real-time aggregates: trending topics, view counts, surge pricing per zone, ad clicks per minute.
- Detection on live data: fraud rules, anomaly alerts, sessionization.
- Continuous ETL: clean, enrich and route events from a stream into databases, search indexes or a warehouse within seconds.

## Trade-offs
- Time is hard: event time vs. processing time, out-of-order events, and watermarks that decide when a window closes. Late events are dropped or need corrections.
- Exactly-once results depend on checkpointed state plus transactional or idempotent sinks; calls to external systems can still repeat.
- Large state (per-user windows, stream joins) needs an embedded store such as RocksDB, checkpoints to object storage, and recovery slows as state grows.
- Heavier to operate than a batch job; changing a stateful job needs savepoints and state migration.
- Hot keys overload one task; pre-aggregate or salt the key.

## Interview tips
- Specify the window type (tumbling, sliding, session), its size, and how late data is handled (allowed lateness, side output).
- Explain the guarantee end to end: source offsets, checkpoint, sink. "Exactly-once" usually means each event affects state once, not that side effects happen once.
- Expect follow-ups on reprocessing after a bug (replay from the log), backpressure, and whether a Lambda (batch plus stream) or Kappa (stream only) design fits.
