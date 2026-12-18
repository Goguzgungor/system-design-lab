---
id: batch-processor
name: Batch Processor
category: messaging
shortLabel: Batch Proc
icon: factory
aliases: [batch job, etl, mapreduce, spark job, offline pipeline, nightly job, spark, hadoop]
examples: [Apache Spark, Hadoop MapReduce, Amazon EMR, Google Cloud Dataflow, AWS Glue]
---

An engine that runs large, finite jobs over data at rest by splitting the input into partitions processed in parallel across a cluster, retrying failed tasks. Jobs run on a schedule or on demand and produce derived datasets.

## When to use
- Heavy periodic computation where minutes-to-hours latency is fine: daily reports, billing runs, recommendation features, search index rebuilds.
- Whole-dataset work: backfills, reprocessing after a bug, compaction, deduplication, preparing ML training data.
- Algorithms that need all the data at once, such as PageRank or collaborative filtering.

## Trade-offs
- High latency by design; results are only as fresh as the last run.
- Shuffles (joins, group-bys) dominate cost, and a skewed key turns one straggler task into the job's runtime.
- Jobs must be idempotent and rerunnable: write to a new partition or temporary location and swap it in instead of appending.
- Spiky cluster cost; spot instances cut it but cause task retries.
- Running both batch and streaming means two code paths for the same logic (Lambda architecture).

## Interview tips
- State input size, output, schedule and deadline, for example 5 TB/day that must finish within 2 hours, which sets the cluster size.
- Explain how results reach the online system: bulk load into a KV store, swap a table or index alias, or publish files to object storage.
- Expect questions on idempotent reruns, skew handling (salting, broadcast joins), dependency orchestration (Airflow or a workflow engine), and why batch is acceptable rather than streaming.
