---
id: logging
name: Log Aggregation
category: observability
shortLabel: Logging
icon: scroll-text
aliases: [logs, centralized logging, log pipeline, elk, audit log, siem]
examples: [OpenSearch, Elasticsearch (ELK), Grafana Loki, Splunk, Fluent Bit, Vector]
---

A pipeline that ships logs from every service through agents to a central store where they are indexed, searched and retained, used for debugging, incident investigation, audit and security analysis.

## When to use
- Any distributed system: one request crosses many services, so per-host log files are useless during an incident.
- Audit and compliance trails (who changed what and when) with tamper-resistant, long retention.
- Security monitoring and deriving alerts from events that are not otherwise instrumented.

## Trade-offs
- Volume and cost: 1,000 hosts x 1 GB/day is 1 TB/day, and full-text indexing all of it is expensive. Sample debug logs, keep errors, and tier old data to object storage.
- Logging must never take down the request path: agents should buffer and drop under pressure rather than block the application or fill the disk.
- Unstructured text is hard to query; use structured JSON with consistent fields such as request_id, trace_id and user_id.
- Personal data and secrets leak into logs easily, so redaction and access control are required.

## Interview tips
- Mention structured logs carrying a correlation or trace ID propagated across services, so one request can be followed end to end.
- Describe the pipeline: agent, buffer (often Kafka), indexer, object storage archive, with retention per tier (for example 7 days hot, 30–90 days warm, a year or more cold for audit).
- Know when to reach for logs versus metrics and traces during an incident, and which events you log at all at high QPS.
