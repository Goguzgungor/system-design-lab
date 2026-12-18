---
id: time-series-db
name: Time-Series Database
category: database
shortLabel: Time-Series DB
icon: chart-spline
aliases: [tsdb, time series, metrics store, telemetry store, historian, metrics db]
examples: [Prometheus, InfluxDB, TimescaleDB, VictoriaMetrics, Amazon Timestream]
---

A database built for timestamped measurements: append-mostly writes, heavy compression, storage partitioned by time, and fast range queries with aggregation and downsampling over time windows.

## When to use
- Metrics, IoT sensor readings, market ticks, application telemetry: high write rate, read by series and time range.
- You need rollups (per minute, per hour), retention policies that drop or downsample old data, and functions such as rate, percentiles and moving averages.
- Example scale: 10,000 hosts x 500 metrics every 10 s is 500,000 points/s; at about 1.5 bytes per compressed point that is roughly 65 GB/day.

## Trade-offs
- High cardinality is the main failure mode: labels such as user_id or request_id create millions of series and blow up the index and memory.
- Updating or deleting individual points is expensive or unsupported, and out-of-order writes may be accepted only within a limited window.
- Not a general-purpose store: weak at joins and at entity lookups that are not time-based.
- Long retention at full resolution is costly, while downsampling loses detail.

## Interview tips
- Describe the series model (metric name plus tags) and keep high-cardinality identifiers out of tags.
- Show the ingest math and a retention plan: raw data for 7–15 days, 1-minute rollups for months, hourly for years, old blocks in object storage.
- Expect questions on late data, how a one-year query stays fast (pre-aggregated rollups), and when a columnar OLAP store (ClickHouse, Druid) fits better for event-level analytics.
