---
id: scheduler
name: Scheduler
category: compute
shortLabel: Scheduler
icon: calendar-clock
aliases: [cron, job scheduler, timer service, delayed jobs, task scheduler]
examples: [Kubernetes CronJob, Amazon EventBridge Scheduler, Quartz, Apache Airflow, Temporal schedules, Redis sorted-set timers]
---

Triggers work at a given time: recurring jobs (cron) or one-off delayed jobs such as "send a reminder at 09:00 in the user's time zone" or "release this seat hold in 15 minutes".

## When to use
- Periodic maintenance: compaction, reports, purging expired data, re-indexing.
- Per-entity timers at scale: reminders, scheduled posts, retry delays, cart or seat-hold expiry.
- Starting batch pipelines on a fixed cadence.

## Trade-offs
- A single cron host is a single point of failure, and running cron on every node fires each job N times. Use leader election, a lock, or a managed scheduler.
- Firing is at-least-once: after a crash or failover a job may run twice, so jobs must be idempotent.
- Millions of one-off timers do not fit cron. Store them indexed by due time (a database table or a Redis sorted set scored by timestamp), partition across scheduler instances, and poll only the current time bucket; or use a queue with delayed delivery.
- Everyone scheduling for midnight or the top of the hour creates load spikes; add jitter where precision is not promised.
- Storing local times breaks on time-zone changes and DST.

## Interview tips
- Separate the trigger from the work: the scheduler enqueues a job and workers execute it.
- Expect "how do you schedule 100 million reminders?" Shard by due-time bucket, scan only the current bucket, hand due items to a queue.
- State the precision you promise (seconds or minutes) and how missed triggers are caught up after downtime.
- Store instants in UTC and keep the user's time zone separately for recurring local-time schedules.
