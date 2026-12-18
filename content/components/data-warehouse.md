---
id: data-warehouse
name: Data Warehouse
category: storage
shortLabel: Warehouse
icon: warehouse
aliases: [olap, analytics database, dwh, lakehouse, bi store, analytical store, analytics, reporting]
examples: [Snowflake, Google BigQuery, Amazon Redshift, Databricks SQL, Azure Synapse Analytics]
---

A columnar analytical database for scans and aggregations over large historical datasets, usually with storage separated from compute, serving SQL to analysts, dashboards and batch jobs. It is the OLAP side of the system, fed from the operational stores.

## When to use
- Business reporting and dashboards: revenue per day, funnels, cohorts, experiment analysis.
- Joining data from many sources (product database, event streams, payments, marketing) into one model.
- Queries that scan billions of rows but touch few columns, which would take minutes on an OLTP database and hurt production traffic.

## Trade-offs
- Not for user-facing requests at high QPS and low latency: queries take seconds, and high concurrency is limited or expensive.
- Data arrives through batch ELT or micro-batches, so freshness is minutes to hours unless you add streaming ingestion.
- Scan-based pricing punishes unpartitioned tables and SELECT *; partitioning and clustering by date and common filters matter.
- Updating or deleting individual rows is costly, so deletion requests (for example GDPR) need a plan.

## Interview tips
- Keep it off the request path: operational database, then CDC or an event stream, then the lake or warehouse; analytics never query the primary.
- Show the volume math (events per day x bytes, with columnar compression around 5–10x) and the partitioning scheme.
- Expect questions on freshness requirements, idempotent loads and deduplication, schema evolution, and when a real-time OLAP store (ClickHouse, Pinot, Druid) is needed for user-facing analytics instead.
