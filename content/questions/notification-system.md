---
slug: notification-system
title: Design a Notification System
difficulty: medium
category: messaging
tags: [push-notifications, queues, fan-out, idempotency, rate-limiting, scheduling]
summary: A multi-channel platform that delivers push, email, SMS and in-app notifications reliably while honoring user preferences and provider limits.
timeLimitMinutes: 45
---

## Problem

We run a large consumer app, and about a dozen product teams need to reach users: order updates, new messages, security alerts, one-time passcodes and marketing campaigns. Today each team integrates with email and push providers on its own. Users complain about both spam and missing alerts, and nobody can tell whether a given message was actually delivered.

Design a central notification platform that these teams call to notify users through mobile push, SMS, email and an in-app notification center. Focus on the backend platform, not the client apps.

## Clarifying Questions

- **Which channels must we support?** iOS and Android push, email, SMS and an in-app inbox. Web push is nice to have. We use third-party providers (APNs, FCM, an email delivery service, an SMS aggregator); we do not build mail servers or carrier links.
- **What scale should I plan for?** 500M registered users, 150M daily active. About 800M notifications per day, which turn into roughly 1B channel deliveries.
- **Who sends notifications, and what kinds?** Internal services only. A mix of critical (OTPs, security alerts), transactional (order shipped, new message) and promotional (campaigns to segments of up to 50M users).
- **How fast must they arrive?** Critical ones should reach the provider within a couple of seconds, transactional within about ten seconds. Campaigns can trickle out over tens of minutes.
- **Can we lose or duplicate notifications?** Losing an OTP or a security alert is not acceptable. An occasional duplicate push is tolerable but should be rare.
- **Do users control what they receive?** Yes: opt-outs per category and channel, quiet hours in their own time zone, and we must honor legal unsubscribe and SMS STOP requests. Product also wants a cap on promotional messages per user per day.
- **Do callers send the message text?** No. They reference a template and pass parameters; the platform localizes and renders.
- **Do we need tracking and analytics?** Delivery status per notification, yes. Open and click dashboards are out of scope beyond emitting events.

## Functional Requirements

- Send API: notify one user with a category, template, parameters, optional channel override, optional future send time and a time-to-live.
- Campaign API: send a template to a user segment, optionally at a local time of day, with throttling and cancellation.
- Deliver through push (several devices per user), email, SMS and the in-app inbox.
- Versioned, localized templates rendered per channel.
- User preferences: opt-in/opt-out per category and channel, quiet hours, time zone, locale; daily caps for promotional categories.
- Device registration and removal; automatic cleanup of invalid push tokens.
- Delivery status per notification and channel, fed by provider receipts, bounces and STOP replies.
- In-app inbox: list, unread count, mark as read.
- Escalation chains such as "email if the push is unopened after an hour" (out of scope).
- Building SMTP or SMS infrastructure, content A/B testing and analytics dashboards (out of scope).

## Non-Functional Requirements

- Throughput: 1B deliveries/day on average; peak 100k deliveries/s during campaign bursts.
- Latency from API accept to provider handoff: critical p99 < 2 s, transactional p99 < 10 s; a 50M-user campaign completes within 30 minutes.
- Send API: 99.99% availability, p99 < 50 ms. It keeps accepting requests while any provider is down.
- Durability: once the API returns 202, the notification is in a replicated log and is never lost.
- At-least-once handoff to providers with deduplication; duplicates below 0.01%.
- Isolation: a campaign burst must not delay OTPs, and one slow provider must not stall other channels.
- Compliance: an opt-out takes effect within one minute, including for messages already queued.
- Delivery status queryable for 30 days; inbox items kept for 90 days.

## Capacity Estimation

Assumptions: 800M logical notifications/day with 1.25 channels on average, so 1B deliveries/day: push 600M (counted per device), in-app 260M, email 130M, SMS 10M. About 70% are transactional and 30% come from campaigns.

Throughput:
- Average deliveries: 1B / 86,400 s ≈ 11.6k/s. Transactional API calls: 560M / 86,400 ≈ 6.5k/s; campaigns arrive as a few large jobs.
- Daily peak ≈ 2.5 × average ≈ 29k/s. A 50M-user campaign in 30 minutes adds 50M × 1.25 / 1,800 s ≈ 35k/s. Together ≈ 64k/s, so provision for 100k/s.
- SMS: 10M/day ≈ 115/s average, around 1k/s at peak. At roughly one cent per message that is about $100k per day, which is why SMS is reserved for critical categories.

Storage:
- Request records: 800M × ~500 B (ids, template reference, parameters) ≈ 400 GB/day.
- Delivery records: 1B × ~300 B (status, timestamps, provider message id, error code) ≈ 300 GB/day.
- 30-day TTL on both: 700 GB × 30 ≈ 21 TB, about 63 TB with 3× replication.
- Inbox: 260M × ~500 B (rendered title, body, deep link) ≈ 130 GB/day; 90 days ≈ 11.7 TB, about 35 TB replicated.
- Device tokens: 500M users × 1.5 devices × ~300 B ≈ 225 GB. Preferences are stored only as overrides of category defaults, well under 100 GB.
- Kafka: ~20k messages/s average × ~1 KB ≈ 20 MB/s; 3-day retention ≈ 5.2 TB, about 16 TB replicated.

Memory: preferences and device tokens for daily actives take 150M × (200 B + 1.5 × 300 B) ≈ 100 GB, which fits a Redis cluster of about 8 primaries with replicas. Templates are a few MB and are cached in each process.

Bandwidth: push ≈ 600M × 1 KB ≈ 7 MB/s average; email ≈ 130M × 40 KB ≈ 5.2 TB/day ≈ 60 MB/s average. Bandwidth is not the constraint; provider quotas and per-call latency are.

Workers: a push sender multiplexing many HTTP/2 streams sustains about 2k sends/s, so 60k push/s at peak needs about 30 instances plus headroom. A router instance (cache lookups plus rendering) handles about 3k/s, so roughly 35 instances cover 100k/s.

## API Design

```http
POST /v1/notifications
Idempotency-Key: 7f3c9a...                 # required, unique per caller per logical event
{ "user_id": "u123", "category": "order_shipped", "template_id": "order_shipped",
  "params": {"order_id": "A-981", "eta": "2026-12-20"},
  "channels": ["push", "in_app"],          # optional; default comes from the category
  "priority": "transactional",             # critical | transactional | promotional
  "send_at": null, "ttl_seconds": 86400 }
→ 202 { "notification_id": "n_01HX..." }   # same id returned on a retried key

GET  /v1/notifications/{notification_id}
→ 200 { "channels": [{"channel": "push", "device": "d1", "status": "sent"}, ...] }

POST /v1/campaigns
{ "segment_id": "lapsed_30d", "template_id": "winter_sale", "category": "promo",
  "send_at": "2026-12-20T10:00", "local_time": true, "max_rate_per_sec": 30000 }
→ 202 { "campaign_id": "c_77" }
POST /v1/campaigns/{campaign_id}/cancel     # stops unsent batches

PUT  /v1/users/{user_id}/preferences        # category × channel switches, quiet hours, tz, locale
POST /v1/users/{user_id}/devices            # { platform, token, app_version } → device_id
DELETE /v1/users/{user_id}/devices/{device_id}

GET  /v1/users/{user_id}/inbox?cursor=...&limit=20
POST /v1/users/{user_id}/inbox/read         # { "up_to": "<item id>" } moves the read watermark

POST /v1/provider-events/{provider}         # receipts, bounces, complaints, STOP replies
```

Product services authenticate as services; the inbox, preference and device endpoints are called by the apps for the signed-in user.

## Data Model

- **notification_requests** (Cassandra): partition key `notification_id`. Fields: caller, user_id, category, priority, template_id and version, params, send_at, expires_at, created_at. TTL 30 days.
- **deliveries** (Cassandra): partition key `notification_id`, clustering key `(channel, device_id)`. Fields: status (queued, suppressed, sending, sent, delivered, failed, expired), attempts, provider_message_id, last_error, updated_at. TTL 30 days. A copy keyed by `(user_id, day)` serves support lookups.
- **inbox_items** (Cassandra): partition key `user_id`, clustering key `item_id` (time-ordered, descending, derived from the request's created_at and delivery id, so reprocessing overwrites rather than duplicates). Fields: title, body, deep_link, image_url, category. TTL 90 days. **inbox_state** holds `last_read_item_id`, so mark-all-read is one write and the unread badge counts items above the watermark (capped at 99).
- **device_tokens** (DynamoDB-style key-value store): partition key `user_id`, sort key `device_id`. Fields: platform, token, app_version, locale, last_seen, enabled.
- **preferences** (same key-value store): partition key `user_id`. Fields: overrides map of `category → channel → on/off`, quiet hours, time zone, locale. Missing entries fall back to category defaults.
- **templates, categories, campaigns** (Postgres): template_id, version, channel, locale, subject and body with placeholders; category defaults and priority; campaign definition, status and progress cursor. Low volume; one primary plus a replica suffices.
- **scheduled_jobs** (Postgres, partitioned by due minute): `(due_minute, job_id)`, payload reference, state.
- **Redis**: `idem:{caller}:{key}` → notification_id and state (TTL 24 h); `cap:{user}:{category}:{date}` counters; `sent:{delivery_id}` dedup claims (TTL 6 h); cached preferences and tokens.

Why these stores: requests, deliveries and inbox items are about 2B writes/day, append-mostly, read by key and expired by TTL, which suits a wide-column store. Tokens and preferences are single-key lookups for 500M users at up to 100k/s, which suits a key-value store behind a cache. Templates and campaigns are small and benefit from transactions.

## High-Level Design

**Send path.** A product service calls `POST /v1/notifications` through the API gateway, which authenticates the caller and enforces its quota. The Notification API validates the request, claims the idempotency key in Redis (a retried key returns the original id), derives `notification_id` deterministically from caller and key, and produces the request to Kafka (`requests.critical`, `requests.transactional` or `requests.promotional`, keyed by user_id) with `acks=all`. That produce is the commit point; only then does it return 202. If `send_at` is in the future, the request goes to the scheduler's table instead, and the scheduler produces it when due. Either way the API makes exactly one durable write, so there is no dual-write gap; routers persist the request record.

**Routing.** Router workers consume the request topics, with separate consumer pools per priority. For each request they write the request record, load preferences and devices (Redis, falling back to the key-value store), apply opt-outs, quiet hours and frequency caps, pick channels, render the template per channel and locale, write one delivery row per channel and device with status `queued`, and produce one message per delivery to a channel topic (`push.critical`, `push.bulk`, `email.bulk`, `sms.critical` and so on). In-app deliveries are written straight to the inbox store; apps fetch them on open or via the app's existing real-time channel.

**Sending.** Channel senders consume their topic, claim the delivery in Redis to suppress duplicates, take a token from the provider's rate limiter and call the provider (HTTP/2 to APNs and FCM, the email provider's API, the SMS aggregator's API). They update the delivery status. Retryable failures go to delayed retry topics; permanent failures are marked failed; an "unregistered" token response disables that device.

**Feedback.** Providers call our webhook endpoint with delivery receipts, bounces, spam complaints and STOP replies. Each provider call carries our delivery id as metadata, so the webhook handler maps events straight to the delivery row; it updates status, suppresses hard-bounced addresses, and turns STOP or complaints into preference changes. APNs and FCM only confirm acceptance, so push receipt and open events come from the app itself.

**Campaigns.** The campaign service reads the segment snapshot, splits it into batches of 1,000 user ids and produces them to `requests.promotional` at the campaign's maximum rate. The same routers expand them.

```graph
title: Notification platform reference architecture
direction: LR
nodes:
  - id: callers
    type: service
    label: Product Services
  - id: app
    type: client
    label: Mobile / Web App
  - id: gw
    type: api-gateway
    label: API Gateway
    note: service auth, per-caller quotas
  - id: api
    type: app-server
    label: Notification API
  - id: redis
    type: cache
    label: "Redis: idempotency, prefs, caps"
  - id: sched
    type: scheduler
    label: "Scheduler: send_at, local time"
  - id: campaign
    type: service
    label: Campaign Service
  - id: req
    type: event-stream
    label: "Kafka: requests by priority"
  - id: router
    type: worker
    label: Router Workers
    note: prefs, caps, render, fan-out
  - id: kv
    type: kv-store
    label: "DynamoDB: prefs, device tokens"
  - id: pg
    type: sql-db
    label: "Postgres: templates, campaigns"
  - id: chan
    type: event-stream
    label: "Kafka: channel topics + retries"
  - id: senders
    type: worker
    label: Channel Senders
    note: push, email, SMS pools
  - id: providers
    type: third-party-api
    label: APNs, FCM, email, SMS providers
  - id: store
    type: wide-column-db
    label: "Cassandra: deliveries, inbox"
  - id: webhook
    type: app-server
    label: Provider Webhook Handler
edges:
  - from: callers
    to: gw
    label: POST /notifications
  - from: app
    to: gw
    label: inbox, prefs, devices
  - from: gw
    to: api
  - from: api
    to: redis
    label: claim idempotency key
  - from: api
    to: req
    label: produce, acks=all
  - from: api
    to: sched
    label: future send_at
  - from: api
    to: kv
    label: prefs, device writes
  - from: api
    to: store
    label: inbox reads
  - from: sched
    to: pg
    label: scheduled_jobs
  - from: sched
    to: req
    label: due jobs
    style: dashed
  - from: campaign
    to: req
    label: throttled batches
    style: dashed
  - from: campaign
    to: pg
  - from: gw
    to: campaign
    label: POST /campaigns
  - from: router
    to: sched
    label: quiet-hours deferral
    style: dashed
  - from: req
    to: router
    style: dashed
  - from: router
    to: redis
    label: prefs cache, caps
  - from: router
    to: kv
    label: cache miss
  - from: router
    to: pg
    label: templates (cached)
  - from: router
    to: store
    label: delivery rows, inbox
  - from: router
    to: chan
    label: per-delivery msgs
    style: dashed
  - from: chan
    to: senders
    style: dashed
  - from: senders
    to: providers
    label: rate-limited calls
  - from: senders
    to: redis
    label: dedup claim, opt-out check
  - from: senders
    to: store
    label: status
  - from: providers
    to: app
    label: push, SMS, email
    style: dashed
  - from: providers
    to: webhook
    label: receipts, bounces, STOP
    style: dashed
  - from: webhook
    to: store
    label: status
  - from: webhook
    to: kv
    label: opt-outs, dead tokens
```

## Deep Dives

### Reliable delivery: durability, idempotency and retries

Three things go wrong in practice: callers retry after timeouts, workers crash between steps, and providers fail or throttle.

Options for the overall contract:
1. **Call the provider synchronously from the API.** Simple, but the API's availability and latency become those of the slowest provider, and a provider outage drops requests.
2. **Durable log plus at-least-once workers with deduplication.** The API acknowledges only after the request is in a replicated log; every later step is idempotent.
3. **Exactly-once end to end.** Kafka transactions give exactly-once between topics, but the final step is an HTTP call to APNs or an SMS aggregator, which cannot take part in that transaction. Exactly-once delivery to a device is not achievable; claiming it is a red flag.

The reference picks option 2, with deduplication at three layers:
- **API.** The caller's `Idempotency-Key` is claimed with `SET NX` in Redis for 24 hours, first as `pending`, then `accepted` after Kafka acknowledges. A retry that finds `accepted` returns the original id; one that finds a stale `pending` (the earlier produce failed) produces again. Because `notification_id` is a hash of caller and key, any duplicate this creates, or one caused by Redis losing the key in a failover, carries the same id and is dropped downstream.
- **Router.** If a router crashes after producing some deliveries but before committing its Kafka offset, the request is reprocessed. Delivery ids are deterministic (`notification_id + channel + device_id`) and rows are upserts. The router skips deliveries whose row is already past `queued`, so only a crash mid-request leaks duplicate channel messages.
- **Sender.** Before calling the provider, the sender claims `sent:{delivery_id}` with `SET NX` and a 60-second expiry; on success it sets the value to `done` with a 6-hour TTL (longer than the retry horizon); on a retryable failure it deletes the claim before re-queuing. A duplicate fails the claim and is skipped. If a sender dies mid-call, the claim expires and a redelivered copy sends again. The gap between the provider accepting and the sender recording `done` is the only source of duplicates, far below 0.01%. For push, a collapse id equal to the delivery id makes the device show a duplicate as one notification.

Retries: a 5xx or timeout moves the message to a retry topic with increasing delays (for example 30 s, 5 min, 30 min, 2 h, with jitter). Each retry consumer waits until the head message is due, so the main topic never blocks behind failures. After the last attempt the message goes to a dead-letter topic with an alert. Every message carries `expires_at`: an OTP with a 5-minute TTL is marked `expired` rather than sent late, because a stale code is worse than none. Permanent errors (invalid address, unregistered token, payload too large) are not retried.

```graph
title: Sender retry flow
direction: LR
nodes:
  - id: main
    type: event-stream
    label: "Kafka: push.bulk"
  - id: sender
    type: worker
    label: Push Sender
  - id: dedup
    type: cache
    label: "Redis: sent:{delivery_id}"
  - id: apns
    type: third-party-api
    label: APNs / FCM
  - id: retry
    type: message-queue
    label: Retry topics 30s, 5m, 30m, 2h
  - id: dlq
    type: message-queue
    label: Dead-letter topic
edges:
  - from: main
    to: sender
    style: dashed
  - from: sender
    to: dedup
    label: SET NX lease
  - from: sender
    to: apns
  - from: sender
    to: retry
    label: 5xx, timeout
    style: dashed
  - from: retry
    to: sender
    label: when due
    style: dashed
  - from: sender
    to: dlq
    label: attempts exhausted
    style: dashed
```

### Priority isolation and provider rate limits

A 50M-user campaign produces tens of millions of messages in minutes. If OTPs share a queue with it, an OTP waits behind the backlog and misses its 2-second target.

- **One queue with a priority field.** Kafka has no priorities; brokers that do still share consumers and provider quota, so a low-priority backlog can starve the urgent path.
- **Separate topics and consumer pools per priority and channel.** Critical traffic gets its own topics, reserved router and sender instances, and where possible its own provider account. Campaign lag can grow for minutes without touching it, and a slow email provider only backs up email topics.
- **A fully separate deployment ("cell") for critical traffic.** Strongest isolation at higher operational cost.

The reference uses separate topics and pools, and promotional consumers pause when critical lag crosses a threshold, so they yield shared resources such as Redis.

Provider quotas are the real throughput ceiling. Each provider account has a token bucket in Redis; senders take tokens in batches of 100, so coordination costs one Redis call per 100 sends. On 429s or a burst of 5xx errors a circuit breaker opens: senders pause their Kafka partitions instead of spinning on retries, lag builds in Kafka (the buffer), and a periodic probe decides when to resume. Critical SMS fails over to a second aggregator. Each campaign also has its own `max_rate_per_sec`, so one campaign cannot take the whole promotional quota.

### Preferences, quiet hours, caps and scheduling

Where to evaluate preferences:
- **At the API.** Rejects early, but scheduled and queued messages would ignore an opt-out made after the request.
- **In the router, just before rendering.** Covers most of the delay, using cached preferences.
- **Again in the sender.** Catches opt-outs made while a message sat in a retry topic or a long campaign backlog.

The reference checks in the router and repeats a cheap opt-out check in the sender. Preference writes go to the key-value store and then publish an invalidation that deletes the Redis entry; cache entries also have a 60-second TTL, which bounds staleness to the one-minute compliance target. Critical categories such as OTPs and security alerts bypass preferences, quiet hours and caps, but still respect legal SMS opt-outs. Email always includes a one-click unsubscribe header, which large mailbox providers now require from bulk senders.

Quiet hours: if a non-critical notification lands inside the user's quiet window, the router re-enqueues it in the scheduler for the end of the window plus random jitter, provided it is still within its TTL; otherwise it is suppressed and recorded as such.

Frequency caps: `INCR cap:{user}:{category}:{local date}` with a 48-hour expiry. The router increments before sending and suppresses once over the cap. Counting before sending can over-count when a later step fails, but under-delivering a promotion is acceptable.

Scheduling options:
- **Redis sorted set by due time.** Fast, but memory-heavy at tens of millions of entries, and durability depends on Redis persistence.
- **Broker delay features.** Fixed tiers or maximum delays of minutes do not fit "next Tuesday 9:00".
- **Time-bucketed table.** Jobs are partitioned by due minute; scheduler workers own ranges of buckets, read due rows each minute, produce them to Kafka and mark them done. Restarts are safe because ids are deterministic.

The reference uses the time-bucketed table. Local-time campaigns do not create one job per user: the campaign service groups the segment by UTC offset (about 40 offsets, including half-hour zones) and schedules one job per group.

### Bulk campaigns to tens of millions of users

Options:
1. **Caller loops over users and calls the single-send API.** 50M HTTP calls, no global throttle, no way to cancel, and the caller must track progress itself.
2. **Campaign service expands batches.** It snapshots the segment (from the data warehouse or a segment service) into object storage, then a job reads it in batches of 1,000 user ids, produces one Kafka message per batch, and records the cursor in Postgres after each batch.
3. **Pre-render every message offline** with a batch job and stream them to senders. Efficient for identical content but duplicates the preference and cap logic and renders messages for users who will be suppressed.

The reference picks option 2. Batching cuts Kafka messages 1,000×, and routers apply preferences, caps and quiet hours exactly as for transactional traffic, so that logic lives in one place. The producer enforces `max_rate_per_sec`. Cancellation flips the campaign status: the campaign service stops producing and routers check the cached status before expanding a batch, so sending stops within seconds. After a crash the job resumes from the last committed cursor; the re-produced batch uses deterministic ids (`campaign_id + user_id`), so its deliveries are dropped as duplicates. The snapshot makes the audience fixed and reproducible while the send runs.

## Key Points

```keypoints
- id: async-durable-ingest
  title: Accept fast, persist, deliver asynchronously
  description: >
    The send API validates, writes the request to a durable replicated log or queue and
    returns 202; workers deliver later. Provider outages and slowness never block callers
    or lose accepted notifications.
  weight: 3
  signals: [event-stream, message-queue]
- id: idempotent-at-least-once
  title: At-least-once with idempotency and deduplication
  description: >
    Caller idempotency keys, deterministic notification and delivery ids, and a dedup claim
    before the provider call keep duplicates rare. Exactly-once to the device is not
    possible, and the design says so.
  weight: 3
- id: priority-isolation
  title: Critical traffic isolated from bulk traffic
  description: >
    OTPs and security alerts use separate queues, worker capacity and ideally provider
    quota, so a campaign backlog or one slow channel cannot delay them.
  weight: 3
- id: preferences-compliance
  title: Preferences, opt-outs and caps enforced close to send time
  description: >
    Per-category and per-channel opt-outs, quiet hours in the user's time zone,
    promotional frequency caps, unsubscribe and STOP handling, re-checked for queued and
    scheduled messages so opt-outs take effect quickly.
  weight: 3
  signals: [cache, kv-store]
- id: retries-backoff-ttl
  title: Retries with backoff, expiry and a dead-letter path
  description: >
    Transient failures retry with exponential backoff and jitter without blocking the main
    queue; messages carry a TTL so stale OTPs are dropped; exhausted messages go to a DLQ
    with alerting; permanent errors are not retried.
  weight: 2
  signals: [message-queue]
- id: provider-rate-limits
  title: Respect provider quotas with backpressure and failover
  description: >
    Rate limiting per provider account, circuit breaking on 429 or 5xx bursts with the
    queue absorbing the backlog, and a fallback provider for critical channels.
  weight: 2
  signals: [rate-limiter]
- id: campaign-fanout
  title: Bulk sends expanded in throttled, resumable batches
  description: >
    Segments are snapshotted and expanded in batches at a controlled rate, with progress
    checkpoints, cancellation and local-time scheduling, instead of millions of
    individual API calls.
  weight: 2
  signals: [scheduler, batch-processor]
- id: device-token-lifecycle
  title: Multi-device token management
  description: >
    Users have several devices; tokens are registered and refreshed by the app, and tokens
    the push provider reports as unregistered are disabled so sends are not wasted.
  weight: 2
  signals: [kv-store]
- id: delivery-tracking-inbox
  title: Delivery status and in-app inbox storage
  description: >
    Per-channel delivery status updated from sender results and provider receipts, and an
    inbox store partitioned by user with TTLs, sized for about a billion writes per day.
  weight: 1
  signals: [wide-column-db]
- id: templates-localization
  title: Templates rendered per channel and locale
  description: >
    Callers pass a template id and parameters; the platform owns versioned, localized
    templates so content and compliance footers are consistent.
  weight: 1
```

## Trade-offs and Alternatives

- **Managed queues (SQS-style) instead of Kafka.** Per-message acknowledgement, visibility timeouts, built-in delay and dead-letter queues simplify retries. Better for a smaller team or lower volume; Kafka wins when replay, very high throughput and per-user ordering matter.
- **A pub/sub fan-out service per channel (SNS-style or a hosted notification product).** Valid when the company does not want to own sender code. Preferences, caps and template logic still need to live somewhere you control.
- **A workflow engine per notification.** Durable workflows make escalation chains ("push, then email if unopened in an hour", digests) easy to express. Heavier per message, so it suits lower-volume transactional flows; high-volume campaigns stay on queues.
- **Relational store partitioned by day instead of Cassandra for delivery logs.** Works at tens of millions of rows per day with daily partitions dropped after 30 days; at a billion rows per day a wide-column or key-value store is easier to scale.
- **One generic sender with channel plugins instead of separate pools.** Fewer services to run, but isolation must then come from separate topics and per-channel concurrency limits.

## Common Mistakes

- Calling APNs, FCM or the SMS provider synchronously inside the send API, so provider latency and outages hit every caller.
- Putting OTPs and marketing campaigns on the same queue and worker pool.
- Promising exactly-once delivery, or having no idempotency key and no dedup, so every retry becomes a duplicate notification.
- Checking preferences only when the request arrives, so scheduled or backlogged messages ignore a fresh opt-out; ignoring quiet hours, time zones and legal unsubscribe.
- Retrying without backoff, jitter or a TTL: retry storms against a struggling provider and OTPs delivered after they expire.
- Treating a user as having one device token, and never removing tokens the provider reports as invalid.
- Sizing only the API and forgetting that provider quotas, not servers, limit throughput; no plan for campaign bursts.

## Follow-up Questions

- **How would you implement "send push now; if not opened within an hour, send email"?** Schedule a check job keyed by notification_id for an hour later. When it fires, read the open status (reported by the app); if unopened and email is allowed, emit an email request. With many such chains, a workflow engine expresses this more cleanly.
- **The SMS provider is down for 30 minutes. What happens?** The breaker opens, critical SMS fails over to the second aggregator, other SMS waits in Kafka, expired messages are marked expired, and an alert fires. On recovery, drain at the quota rate.
- **How do you send digests such as "5 people liked your post"?** Buffer those events per user and category for a window (say 15 minutes), then render one notification from them. On push, a collapse key replaces earlier notifications for the same thread.
- **How do you guarantee an opt-out is honored within a minute?** Write-through to the key-value store, invalidate the cache, keep a short cache TTL, and re-check opt-outs in the sender so messages already queued are suppressed.
- **How would you run this in several regions?** Each region runs the full pipeline; users are homed to a region and requests route there, so idempotency and caps stay region-local. Providers are called from the nearest region, and templates replicate globally.
- **A team accidentally starts a campaign to all 500M users. How do you limit the damage?** Campaign rate limits slow the blast, campaigns above a size threshold need approval, and cancellation makes routers drop remaining batches within seconds.
