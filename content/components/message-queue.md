---
id: message-queue
name: Message Queue
category: messaging
shortLabel: Message Queue
icon: inbox
aliases: [queue, job queue, task queue, work queue, broker, mq, kafka, rabbitmq, sqs, dead letter queue, dlq]
examples: [Amazon SQS, RabbitMQ, Azure Service Bus, Google Cloud Tasks, BullMQ]
---

A broker that holds messages until a consumer processes and acknowledges them, spreading work across competing consumers. Each message is normally handled by one consumer and then removed.

## When to use
- Moving slow or unreliable work off the request path: sending email, resizing images, calling third parties, generating reports.
- Absorbing bursts: producers enqueue at peak rate while workers drain at a steady rate.
- Decoupling services so a downstream outage delays work instead of failing user requests.

## Trade-offs
- Delivery is at-least-once in practice: a consumer can finish the work and crash before acking, so the message is redelivered. Handlers must be idempotent.
- Ordering is weak by default; FIFO queues or message groups give per-key ordering at lower throughput.
- Poison messages retry forever without a retry limit and a dead-letter queue.
- Messages disappear after processing, so you cannot replay history or attach a new consumer to past data; an event stream does that.
- A growing backlog hides problems until latency targets are already missed.

## Interview tips
- State the delivery guarantee and how processing stays idempotent: idempotency key, dedup table, or conditional writes.
- Mention visibility timeout or ack deadline, retries with exponential backoff and jitter, and a DLQ with alerting.
- Size the workers with Little's law: 2,000 jobs/s at 500 ms each needs about 1,000 concurrent workers; autoscale on queue depth and age of the oldest message.
- Be ready to explain why a queue rather than an event stream, and how you enqueue atomically with a database write (transactional outbox).
