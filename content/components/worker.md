---
id: worker
name: Background Worker
category: compute
shortLabel: Worker
icon: cog
aliases: [consumer, job worker, async worker, task worker, queue consumer, job processor, background job]
examples: [Celery, Sidekiq, Kafka consumer group, AWS Lambda on SQS, Kubernetes Jobs, BullMQ]
---

A process that pulls jobs from a queue or stream and does work outside the request path: sending email, transcoding video, fan-out writes, indexing, calling slow third parties.

## When to use
- Work that takes longer than a user should wait (more than ~100–200 ms) or whose result the user does not need immediately.
- Absorbing bursts: the queue buffers the spike and workers drain it at a steady rate.
- Retrying unreliable operations such as external APIs and webhooks without blocking users.
- Fan-out, batch updates and any job that should scale independently of web traffic.

## Trade-offs
- Delivery is at-least-once in practice, so jobs must be idempotent (dedupe keys, conditional writes) or you send duplicate emails and double-charge.
- Poison messages that always fail need bounded retries with backoff and a dead-letter queue.
- Results are asynchronous: clients learn the outcome by polling, a callback or a push.
- Ordering holds only per partition or message group, and only if one worker handles a key at a time.
- Queue lag is the main health signal; without an alert on it, backlogs grow unnoticed.

## Interview tips
- Size the pool with Little's law: 500 jobs/s at 2 s each needs about 1,000 concurrent job slots.
- Autoscale on queue depth or consumer lag, not CPU.
- Expect "a worker crashes mid-job; what happens?" The visibility timeout or uncommitted offset makes the job reappear, and idempotency makes the retry safe.
- Say how the user gets the result and what happens when a job fails permanently.
