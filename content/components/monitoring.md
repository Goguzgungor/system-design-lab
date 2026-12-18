---
id: monitoring
name: Monitoring & Alerting
category: observability
shortLabel: Monitoring
icon: activity
aliases: [metrics, alerting, observability, dashboards, slo, apm, tracing, health checks, sli]
examples: [Prometheus, Grafana, Alertmanager, Datadog, Amazon CloudWatch, OpenTelemetry]
---

A system that collects metrics and health checks from every component, stores them as time series, shows them on dashboards, and alerts people when service-level objectives are at risk. It is often paired with distributed tracing.

## When to use
- In every production design: you should know the system is unhealthy before users report it.
- Defining and tracking SLOs, for example 99.9% of requests succeed within 200 ms; the 0.1% error budget equals about 43 minutes of full outage per 30 days.
- Driving automation: autoscaling on CPU or queue depth, automatic rollback of a bad canary.

## Trade-offs
- Metric cardinality drives cost; per-user or per-request labels explode the number of series.
- Noisy alerts cause fatigue. Alerting on causes (CPU at 80%) instead of user-facing symptoms (error rate, latency) pages people for nothing.
- Averages hide tail latency, and percentiles cannot be averaged across hosts; aggregate histograms instead.
- The monitoring stack must survive the outage it reports, so run it independently of production and monitor the monitor.

## Interview tips
- Name the few signals that matter for this design: latency, traffic, errors and saturation, plus domain metrics such as consumer lag, cache hit rate, replication lag or match rate.
- Alert on SLO burn rate rather than raw thresholds, and attach a runbook to each page.
- Cover the asynchronous paths too: queue age, DLQ size and stream lag are where silent failures hide.
- Expect follow-ups on debugging a p99 regression: metrics to localize, traces to find the slow hop, logs for the details.
