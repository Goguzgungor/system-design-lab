---
slug: live-comments
title: Design Live Comments for Live Streams
difficulty: medium
category: social
tags: [real-time, websockets, pub-sub, fan-out, hot-keys, moderation]
summary: Let millions of viewers of a live video post comments and see everyone's comments appear within seconds, even on the biggest streams.
timeLimitMinutes: 45
---

## Problem

Our platform hosts live video streams: creators, sports, product launches. While a stream is live, viewers can type short comments that scroll beside the video, and everyone watching the same stream sees them appear almost immediately.

Design the live comments system. Most streams have a handful of viewers, but a few events draw millions of people at once, and those are the ones that must not fall over. Assume the video delivery itself already exists.

## Clarifying Questions

- **How big is it?** About 20M concurrent viewers at peak across 500k concurrent live streams. The largest single stream reaches 5M concurrent viewers.
- **How often do people comment?** On average a viewer posts once every 20 minutes, but key moments (a goal, a product reveal) cause bursts. On the largest stream, assume 2% of viewers comment within the same 10 seconds.
- **Must every viewer see every comment?** No. Nobody can read thousands of comments per second. On big streams, showing a representative subset is fine, but authors must always see their own comments, and comments from the streamer and moderators must always be shown.
- **How fresh and how ordered?** A comment should appear for other viewers within about 2 seconds. Roughly chronological order is enough; strict global ordering is not required.
- **What about moderation?** Streamers and moderators can delete comments, ban users and enable slow mode. The platform filters spam and abuse automatically. Deleted comments must disappear for viewers quickly.
- **Do comments need to be kept?** Yes, for moderation and for replay alongside the recorded video after the stream ends. The replay experience itself is a follow-up.
- **Anything beyond plain comments?** Reactions, replies, paid highlighted comments and direct messages are out of scope.

## Functional Requirements

- Post a text comment (up to 200 characters) to a live stream.
- Receive new comments for the stream being watched in near real time.
- On joining, show the most recent comments; allow scrolling back to older ones.
- Authors see their own comments immediately, even when the stream is too busy to show everyone's.
- Moderation: automatic spam and abuse filtering, delete comment, ban user, slow mode, blocked terms per stream.
- Show an approximate live viewer count.
- Persist comments for moderation and post-stream replay.
- Reactions, threaded replies, paid comments and direct messages (out of scope).
- Replay synchronized with the recorded video (out of scope for the core design; discussed as a follow-up).

## Non-Functional Requirements

- Scale: 20M concurrent connections, 500k concurrent streams, 5M viewers on the largest stream; 100k comments/s ingest at peak.
- Latency: post API p99 < 200 ms; post-to-display for other viewers p99 < 2 s.
- Availability: 99.95%. Under overload, degrade by showing fewer comments, never by dropping connections or rejecting all writes.
- Consistency: eventual and approximately time-ordered per stream; an author's own comment is visible to them immediately.
- Durability: an accepted comment is stored and not lost, even if it was never shown live.
- Moderation: a delete or automatic removal reaches viewers within about 2 seconds.
- Bounded per-viewer delivery: at most about 10 comments/s per viewer.

## Capacity Estimation

Writes:
- Average: 20M viewers / 1,200 s ≈ 17k comments/s at peak hour.
- Bursts across many streams at once: about 5× → 85k/s; design for 100k/s.
- Largest stream: 2% of 5M = 100k comments in 10 s → 10k comments/s on a single stream.

Why naive fan-out fails: 10k comments/s × 5M viewers = 50 billion deliveries/s for one stream. No network can do that and no human can read it. With a cap of 10 comments/s per viewer, that stream needs 5M × 10 = 50M deliveries/s.

Egress (comment payload ~300 B including denormalized display name and avatar URL):
- Hot stream: 50M/s × 300 B = 15 GB/s ≈ 120 Gbps before compression.
- All streams during a big moment: 50M/s for the hot stream plus ~15M other viewers at ~1 comment/s ≈ 65M deliveries/s ≈ 20 GB/s ≈ 160 Gbps raw, roughly 3× less after compression.

Connections: a tuned gateway holds about 100k WebSocket connections (roughly 10–20 KB each for socket and TLS buffers, so a few GB of memory; CPU for TLS and writes is the real limit). 20M / 100k = 200 gateways; provision about 300 so a zone outage and the reconnect storm that follows do not overload the rest. Per gateway: 160 Gbps / 300 ≈ 0.5 Gbps raw, well within a 10–25 Gbps NIC.

Storage:
- Daily volume: assume a daily average of 6k comments/s → 6k × 86,400 ≈ 520M comments/day × 300 B ≈ 155 GB/day.
- Hot store with 30-day retention: ≈ 4.7 TB, about 14 TB with 3× replication.
- Archive: ≈ 57 TB/year raw in object storage, roughly 15 TB compressed.

Cache: the last 100 comments for each live stream: 500k × 100 × 300 B ≈ 15 GB as an upper bound (most streams have far fewer), a small Redis cluster.

Kafka: 100k/s × 300 B = 30 MB/s at peak; 256 partitions keyed by stream_id. The hottest stream puts 10k/s × 300 B = 3 MB/s on one partition, comfortably within a single partition's capacity.

Latency budget: client to comment service 50–100 ms, Kafka produce with `acks=all` ~10 ms, aggregation window 0–500 ms plus ~100–300 ms pre-screening on busy streams, pub/sub ~5 ms, gateway write and last mile 100–200 ms. Quiet streams total a few hundred ms and the busiest worst case about 1.1 s, leaving headroom for the 2 s target.

## API Design

```text
POST /v1/streams/{stream_id}/comments
  Idempotency-Key: <client-generated uuid>        # a retried post is not duplicated
  { "text": "What a goal!" }
  → 201 { "comment_id": "7392051150391296", "created_at": "..." }
  → 429 when rate-limited or in slow mode (with retry_after)

GET  /v1/streams/{stream_id}/comments?before=<comment_id>&limit=50
  # scroll back; also the fallback when the live connection cannot give a snapshot

DELETE /v1/streams/{stream_id}/comments/{comment_id}     # author, streamer or moderator
POST   /v1/streams/{stream_id}/bans { "user_id": "u9", "duration_s": 600, "purge": true }
PUT    /v1/streams/{stream_id}/settings { "slow_mode_s": 10, "blocked_terms": ["..."] }

WSS /v1/live                                       # one connection per app session
  client → server  {"type": "join", "stream_id": "s1", "last_seen_id": "7392..."}
                   {"type": "leave", "stream_id": "s1"}
  server → client  {"type": "snapshot", "comments": [...]}
                   {"type": "batch", "comments": [...], "not_shown": 1240}
                   {"type": "delete", "comment_ids": ["..."]}
                   {"type": "viewers", "count": 4821133}
```

Writes go over HTTPS rather than the socket, so authentication, rate limiting and validation reuse the normal request stack, and gateways stay simple push servers. `not_shown` lets the client display "+1,240 more" on busy streams.

## Data Model

- **comments** (Cassandra): partition key `(stream_id, minute_bucket)`, clustering key `comment_id DESC`. Fields: user_id, display_name, avatar_url, text, created_at, video_offset_ms, status (visible, deleted, shadow), moderation_score. 30-day TTL, then archived. A normal stream writes a few KB per bucket. At 10k comments/s a minute bucket would reach 600k rows (about 180 MB), too large for one partition, so streams above 1k comments/s add a shard to the key, `(stream_id, minute_bucket, shard)` with `shard = hash(comment_id) mod 8` (not the raw id, whose low sequence bits are usually 0); the stream's metadata records the shard count so readers can merge.
- **streams** (Postgres, owned by the live video platform): stream_id, owner_id, status, started_at, settings (slow mode, blocked terms, followers-only), moderator ids.
- **Redis**:
  - `recent:{stream_id}`: sorted set scored by comment_id, trimmed to the last 100 broadcast comments; deletions are a `ZREM`.
  - `ban:{stream_id}`: set of user ids.
  - `slow:{stream_id}:{user_id}`: `SET NX EX <slow_mode_s>`, so a second comment fails until it expires.
  - `rl:{user_id}`: token bucket.
  - `idem:{user_id}:{key}`: 10-minute TTL.
  - `viewers:{stream_id}`: hash of gateway id → local count.
- **Gateway memory**: map from stream_id to local connections, plus a ring buffer of the last 50 comments for each stream the gateway serves.
- **Archive** (object storage): after the stream ends, `replay/{stream_id}/{minute}.json.gz`, sorted by video offset.

Comment ids are 64-bit Snowflake-style values (millisecond timestamp, worker id, sequence) generated inside the comment service: unique without coordination and sortable by time, which gives ordering, pagination cursors and deduplication keys at once. Cassandra fits the write pattern: append-only at up to 100k/s, reads of the newest rows per stream, TTL expiry and no joins.

## High-Level Design

**Post path.** The client sends `POST /comments` through the load balancer and rate limiter (per user, per IP) to the comment service. The service authenticates the user, checks the ban set and slow-mode key in Redis, runs cheap synchronous filters (blocked terms, link policy, repeated text, new-account limits), assigns a Snowflake id, adds the author's display name and avatar, and produces the comment to Kafka topic `comments` keyed by stream_id with `acks=all`. It then returns 201, and the client shows the comment in its own list at once.

**Persist path.** Persister workers consume `comments` and upsert rows into Cassandra by comment_id, so redelivery is harmless. A separate consumer group sends comments to the toxicity classifier; if a comment scores as abusive, the moderation worker produces a delete event to the same topic and partition.

**Fan-out path.** Fan-out aggregators consume `comments`; each owns a set of partitions and therefore a set of streams. For a quiet stream (under ~10 comments/s), each comment is published at once. For a busy stream, the aggregator collects comments for 500 ms, selects at most 5 (streamer and moderators first, then a quality-weighted sample), pre-screens the selection with the classifier, and publishes one batch with a `not_shown` count. Either way it publishes to the pub/sub channel `s:{stream_id}` and updates `recent:{stream_id}` in Redis. Delete events are forwarded on the same channel.

**Delivery path.** Viewers hold one WebSocket to any gateway behind an L4 load balancer. On `join`, the gateway adds the connection to its local map; if this is its first viewer of that stream, it subscribes to `s:{stream_id}` in Redis sharded pub/sub. It sends a snapshot from its ring buffer (or from Redis if it has just subscribed). When a message arrives on the channel, the gateway serializes and compresses it once and writes the same bytes to every local viewer of that stream. Gateways report local viewer counts to Redis every 5 seconds, and the aggregators publish the summed count.

```graph
title: Live comments reference architecture
direction: LR
nodes:
  - id: viewer
    type: client
    label: Viewer App
  - id: lb
    type: load-balancer
    label: L4 Load Balancer
  - id: rl
    type: rate-limiter
    label: "Rate Limiter: user, IP"
  - id: comment
    type: service
    label: Comment Service
    note: sync filters, Snowflake id
  - id: kafka
    type: event-stream
    label: "Kafka: comments (key stream_id)"
  - id: persister
    type: worker
    label: Persister Workers
  - id: store
    type: wide-column-db
    label: "Cassandra: comments"
  - id: archive
    type: object-storage
    label: "S3: replay files"
  - id: classifier
    type: ml-model
    label: Toxicity Classifier
  - id: agg
    type: stream-processor
    label: Fan-out Aggregators
    note: sample and batch per stream
  - id: redis
    type: cache
    label: "Redis: recent, bans, counts"
  - id: pubsub
    type: message-queue
    label: "Redis sharded pub/sub: s:{stream}"
  - id: ws
    type: websocket-server
    label: WebSocket Gateways (~300)
edges:
  - from: viewer
    to: lb
    label: POST comment, WSS
  - from: lb
    to: rl
    label: HTTPS
  - from: rl
    to: comment
  - from: lb
    to: ws
    label: WebSocket
  - from: comment
    to: redis
    label: bans, slow mode
  - from: comment
    to: kafka
    label: produce, acks=all
  - from: comment
    to: store
    label: scroll-back reads
  - from: kafka
    to: persister
    style: dashed
  - from: persister
    to: store
    label: upsert by id
  - from: store
    to: archive
    label: export at stream end
    style: dashed
  - from: kafka
    to: classifier
    label: async scoring
    style: dashed
  - from: classifier
    to: kafka
    label: delete events
    style: dashed
  - from: kafka
    to: agg
    style: dashed
  - from: agg
    to: classifier
    label: pre-screen busy streams
  - from: agg
    to: redis
    label: recent buffer
  - from: agg
    to: pubsub
    label: comments, batches, deletes
  - from: pubsub
    to: ws
    label: subscribed streams
  - from: ws
    to: redis
    label: join snapshot, viewer counts
  - from: ws
    to: viewer
    label: push batches
    style: dashed
```

## Deep Dives

### Pushing comments to 20M viewers: transport and connections

Options:
1. **Short or long polling.** Polling every 2 s from 20M clients is 10M requests/s, mostly empty for quiet streams; long polling cuts that but re-establishes a request after every message on busy streams.
2. **Server-Sent Events.** One-way server push over plain HTTP, works through proxies, auto-reconnects with `Last-Event-ID`. A good fit because viewers mostly read.
3. **WebSockets.** Bidirectional, binary frames, and one connection can carry joins and leaves, viewer counts and later features such as reactions.

The reference uses WebSockets for delivery and plain HTTPS for posting. SSE would work equally well for the read side; the choice is about one connection serving several push features. Polling is not used for the live path.

Connection management is where real systems fail:
- **Sizing.** About 100k connections per gateway, 300 gateways. The L4 load balancer spreads new connections by least connections.
- **Reconnect storms.** When a gateway dies, its 100k clients reconnect. Clients wait a random 0–10 s before reconnecting and send `last_seen_id`, so the new gateway replays only what they missed from its ring buffer or from Redis. Without jitter, 100k simultaneous TLS handshakes overload neighbors and cascade.
- **Deploys.** Gateways drain over several minutes, telling batches of clients to reconnect elsewhere, instead of dropping everyone at once.
- **Slow consumers.** Each connection has a small bounded send queue. If a viewer on a weak network falls behind, the gateway drops the oldest pending batches for that connection. Live comments are ephemeral, and buffering without bound would exhaust gateway memory.
- **Encode once.** All viewers of a stream on a gateway get identical bytes, so the gateway serializes and compresses each batch once (compression context takeover disabled, so the compressed frame can be reused). Only TLS encryption is per connection.

### Hot streams: sample and batch instead of fanning out everything

At 10k comments/s on a 5M-viewer stream, delivering everything is 50 billion messages/s. The design must decide what each viewer sees.

Options:
1. **Deliver everything to everyone.** Impossible at this scale, and useless because the list scrolls faster than anyone can read.
2. **Client-side throttling.** Send everything to the client and let it display a subset. Saves nothing on the network.
3. **Server-side sampling per stream.** A single component sees the full comment flow of a stream and chooses a small, representative subset that all viewers share.
4. **Per-viewer personalized selection.** Each gateway picks comments per viewer (friends first, languages). Better relevance, but the gateway would need the full flow of every hot stream it serves, and selection runs per connection instead of once.

The reference uses option 3, done by the fan-out aggregator that owns the stream's Kafka partition:
- Below about 10 comments/s, every comment passes through immediately, so small streams have no added latency.
- Above it, the aggregator uses 500 ms windows and selects at most 5 comments per window (10/s). Streamer and moderator comments always pass; the rest are chosen by a weighted random sample that favors accounts in good standing and drops near-duplicates ("GOAL" ×3,000 becomes one comment plus a count).
- Only these selected comments go to the classifier before broadcast. Pre-screening 10 comments/s per hot stream is cheap, and these are the comments millions of people will see.
- Authors always see their own comment because the client inserts it locally on a 201, whether or not it was selected.

This turns the hot stream into 2 batches/s per pub/sub channel, regardless of how many people comment. Egress then scales with viewers × 10 comments/s, which the capacity estimate showed is feasible.

If one stream ever exceeds what a single partition and aggregator can take (roughly 50–100k comments/s), the comment service salts its key into 8 sub-keys (`stream_id#(hash(comment_id) mod 8)`, so a later delete lands on the same sub-key). Eight aggregators each sample with an eighth of the budget and publish to the same channel. Random sampling composes, and streamer comments still always pass.

### Routing comments to the gateways that need them

A viewer of stream S may be on any of 300 gateways. How does a comment for S reach exactly those gateways?

Options:
1. **Every gateway consumes the whole comment stream and filters.** Simple, but each gateway reads 100k comments/s to use a small fraction: 300 × 100k = 30M reads/s of mostly wasted work.
2. **Dynamic pub/sub subscriptions.** Each gateway subscribes to `s:{stream_id}` for exactly the streams its viewers are watching, and the pub/sub tier delivers each message only to subscribers.
3. **Stream-affinity placement.** A connection router sends all viewers of a stream to the same small set of gateways (consistent hashing on stream_id), so a small stream lives on one gateway. Internal fan-out shrinks, but load becomes uneven, hot streams still need many gateways, and a viewer switching streams must reconnect.

The reference uses option 2 with Redis sharded pub/sub, where each channel lives on one shard chosen by hash slot. Classic cluster-wide Redis pub/sub would broadcast every message to every node and would not scale. Sizing: each gateway serves about 67k viewers, so the tier holds roughly 10M subscriptions. Least-connections placement spreads any stream with more than a few hundred viewers over nearly all 300 gateways, and such streams post most comments, so the safe bound is every published message reaching every gateway: 17k/s × 300 ≈ 5M deliveries/s at normal peak, ~10M/s in bursts (sampling caps busy streams at 2 batches/s). At 0.5–1M deliveries/s per shard, 16–32 shards suffice. The saving over option 1 is the long tail and raw hot-stream traffic; stream-affinity placement is the next lever. Gateways unsubscribe 30 s after the last local viewer leaves, which avoids churn when viewers flip between streams.

Joining without gaps: the gateway subscribes first, then sends the snapshot (local ring buffer or `recent:{stream_id}`), and the client merges both by comment_id, dropping duplicates. Doing it in the other order loses comments published between the snapshot and the subscription.

Ordering: one aggregator owns a stream at a time and publishes to one channel, and Kafka preserves per-partition order, so comments arrive in time order. Snowflake ids from different comment-service hosts can disagree by a few milliseconds of clock skew, which no viewer can perceive. If an aggregator fails, the partition moves to another instance, which resumes from the last committed offset. A few comments may be broadcast twice (clients drop duplicate ids) or skipped live (they are still stored).

### Moderation and deletes at live speed

Options:
1. **Hold every comment until an ML classifier approves it.** Safest, but adds 100–300 ms of inference to every comment and requires capacity for 100k comments/s.
2. **Publish first, remove later.** Lowest latency; abusive comments are visible for a second or two before a delete follows.
3. **Hybrid.** Cheap synchronous checks on every comment, pre-screening only for what a hot stream broadcasts, and asynchronous scoring of everything else with retraction.

The reference uses the hybrid. On the write path, in under 10 ms: ban set, slow-mode key, per-user rate limit, the streamer's blocked terms, link rules, and duplicate-text detection. Comments from shadow-banned users are accepted and returned to the author, but never published, so the spammer gets no signal. Every comment is also scored asynchronously within about a second. Comments that fail, and manual deletes by streamers or moderators, become delete events produced to the stream's partition. The aggregator forwards them on the channel, gateways remove the comment from their ring buffers and tell clients to hide it, Redis does a `ZREM`, and Cassandra marks the row deleted. A ban with `purge` emits deletes for that user's recent comments in the stream.

Because deletes travel the same ordered path as comments, a delete can never overtake the comment it removes.

## Key Points

```keypoints
- id: server-push-connections
  title: Persistent connections for server push
  description: >
    Viewers receive comments over long-lived connections (WebSocket or SSE) rather than
    polling, with capacity planned per server (about 100k connections each, hundreds of
    servers for 20M viewers).
  weight: 3
  signals: [websocket-server]
- id: targeted-fanout-routing
  title: Route each comment only to servers with viewers of that stream
  description: >
    A per-stream pub/sub channel with dynamic subscriptions, or stream-affinity placement,
    so servers do not consume or filter the whole global comment flow.
  weight: 3
  signals: [message-queue, event-stream]
- id: hot-stream-sampling
  title: Bounded per-viewer rate on huge streams
  description: >
    Naive fan-out on a multi-million-viewer stream is billions of messages per second, so
    comments are sampled, prioritized (streamer and moderators first) and batched once per
    stream, capping each viewer at a readable rate. Authors still see their own comments.
  weight: 3
  signals: [stream-processor]
- id: durable-write-path
  title: Validated, durable write path decoupled from delivery
  description: >
    Posts are validated, rate-limited and assigned ids, then appended to a durable log
    before acknowledgement; persistence and fan-out consume it independently.
  weight: 2
  signals: [event-stream, wide-column-db]
- id: join-and-resume
  title: Snapshot on join and gap-free resume
  description: >
    A recent-comments buffer serves joining viewers; reconnecting clients send the last
    seen id; subscribe-then-snapshot plus deduplication by id avoids gaps and duplicates.
  weight: 2
  signals: [cache, kv-store]
- id: connection-resilience
  title: Reconnect storms, deploys and slow consumers
  description: >
    Jittered reconnects, gradual draining on deploys, spare capacity for losing a zone,
    and bounded per-connection send queues that drop old comments for slow clients.
  weight: 2
  signals: [load-balancer]
- id: live-moderation
  title: Moderation that keeps up with live traffic
  description: >
    Cheap synchronous checks (bans, slow mode, rate limits, blocked terms), asynchronous
    abuse scoring, and deletes propagated to viewers as events within seconds.
  weight: 2
  signals: [rate-limiter, ml-model]
- id: ordering-ids
  title: Time-ordered ids and approximate ordering
  description: >
    Coordination-free, time-sortable comment ids give ordering, pagination cursors and
    deduplication keys; per-stream order is approximate, which the product accepts.
  weight: 1
  signals: [id-generator]
- id: storage-partitioning
  title: Storage partitioned by stream and time
  description: >
    Comments are stored by stream with time bucketing, plus extra sharding for very busy
    streams, so no partition grows without bound or becomes a write hotspot.
  weight: 1
  signals: [wide-column-db, sharded-db]
```

## Trade-offs and Alternatives

- **SSE instead of WebSockets.** Equally valid for one-way delivery, simpler through proxies and HTTP/2, with built-in resume via `Last-Event-ID`. Better when comments are the only real-time feature.
- **Stream-affinity routing instead of pub/sub.** Consistent hashing of stream_id to a gateway set cuts internal fan-out for the long tail of small streams. Better when most streams are small and viewers rarely switch streams; needs spill-over logic for hot streams.
- **Gateways consume Kafka directly and filter.** Removes the pub/sub tier. Fine at tens of gateways and a few thousand comments per second; wasteful at this scale.
- **CDN-served comment snapshots for mega-events.** The aggregator writes the selected comments for a hot stream to a small JSON object every second, and clients poll it through the CDN with short caching. Latency rises to 2–4 s, but the CDN absorbs millions of viewers and the gateway tier is spared. Good for one-off events with tens of millions of viewers.
- **A managed real-time messaging service.** Hosted WebSocket or pub/sub products remove connection management. Better for a small team; cost per connection and per message dominates at 20M connections.
- **Hold-for-review moderation.** For children's content or high-risk streams, holding every comment for classification is worth the extra latency.
- **DynamoDB or another key-value store instead of Cassandra.** The same partition design works; choose based on what the team already operates.

## Common Mistakes

- Fanning out every comment to every viewer without doing the math for the biggest stream.
- Having every real-time server receive the entire global comment stream, or using cluster-wide broadcast pub/sub, so internal traffic grows with servers × comments.
- Clients polling the database for new comments, or gateways querying the database on every message.
- One storage partition per stream with no time bucketing, which grows without bound and turns hot streams into hotspots.
- Ignoring reconnect storms, the join snapshot and slow clients; assuming connections are free.
- Promising strict global ordering or exactly-once display, which the product does not need.
- Treating moderation as an afterthought: no rate limits or slow mode, and deletes that do not reach viewers who already received the comment.

## Follow-up Questions

- **How would you replay comments in sync with the recorded video?** At stream end, export comments sorted by video offset into one-minute compressed files in object storage behind the CDN. The player fetches the file for its current position and prefetches the next. Deleted comments are excluded at export, and later deletes trigger a re-export.
- **How do you make sure a viewer sees comments from friends on a 5M-viewer stream?** Handle it at write time: when a comment is posted to a busy stream, look up which of the author's friends are watching that stream (a per-stream presence index keyed by user) and send it to those users' connections directly. Authors have hundreds of friends and few are watching, so this is cheap compared to per-viewer filtering of the full flow.
- **How would you add heart reactions arriving at millions per second?** Do not forward individual reactions. Gateways or aggregators count them per stream per second and broadcast totals; clients animate the count.
- **What happens if a fan-out aggregator crashes?** Its Kafka partitions move to other instances, which resume from the last committed offset within seconds. Some comments are re-broadcast and dropped by id on clients, or skipped live; none are lost from storage.
- **A big event starts and 1M viewers join in one minute. What breaks first?** TLS handshakes on gateways and snapshot reads. Scale gateways ahead of scheduled events, serve snapshots from gateway memory after the first local viewer, and keep connection admission behind jittered retries.
- **How would you run this across regions?** Each viewer connects to the nearest region. Each stream has a home region running its aggregator; comments posted elsewhere are forwarded there, and the sampled batches are mirrored to other regions' pub/sub tiers, so cross-region traffic is about 10 comments/s per hot stream rather than its full flow.
