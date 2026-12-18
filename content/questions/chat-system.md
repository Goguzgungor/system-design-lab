---
slug: chat-system
title: "Design a Chat System (WhatsApp)"
difficulty: medium
category: messaging
tags: [websockets, real-time, message-ordering, delivery-receipts, presence, group-fan-out, multi-device, wide-column]
summary: Real-time 1:1 and group messaging with offline delivery, per-conversation ordering, read receipts, presence and multi-device sync.
timeLimitMinutes: 45
---

## Problem

We want to build a mobile-first messaging app in the spirit of WhatsApp. People chat one-to-one and in groups. When both sides are online, messages should appear almost instantly; when the recipient's phone is off or on a bad network, the message must still arrive later.

Users want to see whether a message was sent, delivered and read, and whether a contact is online. Many people use the app on a phone and a laptop at once, and both should show the same conversations.

Design the backend for this at the scale of a global consumer messaging product.

## Clarifying Questions

- **How many users and how much traffic?** Plan for 500M daily active users, each sending about 40 messages a day. Around 30% of daily users are connected at the evening peak.
- **How large can groups get?** Up to 1,024 members; the average group has about 10. Broadcast channels with millions of followers are out of scope.
- **Do we keep message history on the server?** Yes, durably, so offline devices can catch up and a newly linked device can load recent history.
- **Which devices does a user have?** One phone plus up to four linked devices (desktop, web, tablet), each with its own connection, all showing the same conversations.
- **What can a message contain?** Text, plus images, video, voice notes and documents up to 100 MB. Focus on text; treat an attachment as a reference to an uploaded file.
- **Is the content end-to-end encrypted?** Assume yes, but the cryptographic protocol and key distribution are out of scope. The server stores and forwards opaque payloads it cannot read or search.
- **What status do users see?** Sent (the server has it), delivered (it reached the recipient's device; in a group, every member's device) and read. Presence ("online", "last seen") and typing indicators are wanted.

## Functional Requirements

- Send and receive 1:1 messages in real time.
- Group conversations of up to 1,024 members; create groups, add and remove members.
- Offline delivery: messages wait on the server until a device reconnects; users with no connected device get a push notification.
- Message status for 1:1 and group messages: sent, delivered, read.
- Multi-device: every device of a user receives incoming messages and the user's own outgoing messages, in the same order.
- Attachments sent as references to uploaded, encrypted blobs.
- Presence (online / last seen) and typing indicators.
- Scroll back through history; sync recent history to a newly linked device.
- Voice and video calls (out of scope).
- Server-side search of message content (out of scope; content is encrypted).
- Broadcast channels and stories (out of scope).

## Non-Functional Requirements

- **Latency:** send-to-receive p50 < 200 ms and p99 < 500 ms when both users are online in the same region, excluding last-mile radio time; cross-region p99 < 1 s.
- **Durability:** once the sender sees "sent", the message is never lost: it is on at least 2 of 3 replicas before the acknowledgement.
- **Ordering:** every participant and device sees a conversation's messages in the same order, and one sender's messages are never reordered.
- **Delivery semantics:** at-least-once on the wire, exactly-once on screen (duplicates are removed by id).
- **Availability:** 99.99% for sending and receiving. Presence and typing are best effort and may be a few seconds stale.
- **Scale:** 500M DAU, about 200M concurrent connections, about 700K messages/s at peak.
- **Mobile efficiency:** one long-lived connection per device, small binary frames, few radio wake-ups, cheap reconnects.

## Capacity Estimation

**Message rate**
- 500M DAU × 40 messages = 20B messages/day.
- Average: 20B / 86,400 s ≈ 231K messages/s. Peak at 3× ≈ 700K messages/s.

**Fan-out**
- 80% of messages are 1:1 and 20% go to groups averaging 10 members (9 recipients). Recipient users per message ≈ 0.8 × 1 + 0.2 × 9 = 2.6.
- Users average ~1.5 devices, and the sender's other devices also need a copy: device deliveries per message ≈ 2.6 × 1.5 + 0.5 ≈ 4.4. Peak ≈ 700K × 4.4 ≈ 3.1M deliveries/s.
- Receipts cover ranges, so at most one delivered and one read receipt per recipient: ≤ 2 × 2.6 × 700K ≈ 3.6M frames/s. Total real-time frames at peak stay under ~7M/s.

**Connections**
- 30% of 500M DAU online at peak = 150M users × ~1.3 connected devices ≈ 200M concurrent connections.
- At ~200K connections per gateway host (~20 KB of TLS and session state each ≈ 4 GB RAM), that is 1,000 hosts; provision ~1,500 so the fleet survives losing a zone.

**Storage**
- A stored message is ~100 B of ciphertext plus ~100 B of metadata (ids, seq, sender, timestamps, flags) ≈ 200 B.
- 20B × 200 B = 4 TB/day ≈ 1.5 PB/year; with replication factor 3 ≈ 4.4 PB/year.
- Media: 5% of messages with a 200 KB average attachment = 1B × 200 KB = 200 TB/day ≈ 73 PB/year. It dwarfs text, so it lives in object storage with lifecycle tiering.
- Per-user conversation index: 500M users × ~200 conversations × ~50 B ≈ 5 TB (15 TB replicated).

**Bandwidth**
- Message ingress at peak: 700K × ~300 B framed ≈ 210 MB/s ≈ 1.7 Gbps; delivery egress ≈ 3.1M × 300 B ≈ 930 MB/s ≈ 7.5 Gbps.
- Kafka ingests ~210 MB/s into `messages` and the same into `sequenced`; 1,024 partitions average ~700 messages/s each, so each sequencer worker owns a few partitions.
- Media upload: 200 TB/day / 86,400 s ≈ 2.3 GB/s ≈ 19 Gbps on average; downloads multiply by recipients and are served by the CDN.

**Memory**
- Session registry: 200M device entries × ~100 B ≈ 20 GB; presence: 500M users × ~40 B ≈ 20 GB.
- Throughput, not size, sets the shard count: ~2M lookups/s at peak plus presence writes, at ~150K ops/s per Redis shard, needs ~30–50 primaries with replicas.

## API Design

Real-time traffic uses one persistent, TLS-encrypted WebSocket per device with compact protobuf frames.

```text
# Client -> server
SEND       {client_msg_id, conversation_id, type, payload, media_ref?}
           -> ACK {client_msg_id, server_ts}                   # "sent" tick; durable now
DELIVERED  {conversation_id, up_to_seq}                        # device stored up to seq
READ       {conversation_id, up_to_seq}
TYPING     {conversation_id, active}                           # never stored
PRESENCE_SUB {user_ids[]}                                      # contacts on screen only
SYNC       {since_token}                                       # on (re)connect
           -> SYNC_RESULT {changed: [{conversation_id, last_seq}], next_token}
FETCH      {conversation_id, after_seq, limit}                 # pull a missing range

# Server -> client
MESSAGE    {conversation_id, seq, msg_id, client_msg_id, sender_id, sender_device, type, payload, server_ts}
RECEIPT    {conversation_id, user_id, delivered_seq, read_seq}
PRESENCE   {user_id, online, last_seen}
```

```http
POST   /v1/media/uploads                       -> {media_id, upload_url}   # pre-signed URL
GET    /v1/conversations/{id}/messages?before_seq=&limit=50                # scroll-back
POST   /v1/groups                              {name, member_ids[]}
POST   /v1/groups/{id}/members                 {user_ids[]}                # admin only; sequenced event
DELETE /v1/groups/{id}/members/{user_id}
POST   /v1/devices                             {platform, push_token, identity_key}
```

## Data Model

Messages and per-user indexes live in a wide-column store (Cassandra or ScyllaDB): millions of small writes per second, reads are seq ranges of one conversation, multi-datacenter replication, and no cross-row transactions needed.

```text
messages                      -- Cassandra
  PRIMARY KEY ((conversation_id, bucket), seq)    -- bucket = seq / 10,000 → ≤ ~2 MB partitions
  msg_id (64-bit, time-ordered), sender_id, sender_device_id, client_msg_id,
  type, payload (opaque ciphertext), media_ref, server_ts, flags (edited, deleted)

user_conversations            -- Cassandra, one partition per user (~200 rows)
  PRIMARY KEY ((user_id), conversation_id)
  last_seq, last_msg_ts, read_seq, muted, archived

receipt_cursors               -- Cassandra
  PRIMARY KEY ((conversation_id), user_id) -> delivered_seq, read_seq
```

The bucket is derived from seq, so a reader always knows which partition holds a range, and a busy group never grows one unbounded partition.

Sequencer state (last_seq and the last 7 days of client_msg_ids per conversation) lives in each sequencer's local RocksDB store with a compacted Kafka changelog and a warm standby, so it commits atomically with the sequencer's output.

Conversations and membership are low-volume, need transactional admin operations and constraints (member cap, admin roles), and go in a relational store (MySQL or Postgres) sharded by conversation_id:

```text
conversations (conversation_id PK, kind 1:1|group, name, created_by, created_at, member_count)
members       (conversation_id, user_id) PK, role, joined_seq
devices       (user_id, device_id) PK, platform, push_token, identity_key
```

A 1:1 conversation id is a hash of the sorted pair of user ids, so both users derive the same id without a lookup race.

Redis holds ephemeral state: `sess:{user_id}` → hash of device_id → (gateway_id, connection_epoch), expiring unless heartbeats refresh it, and `pres:{user_id}` → (online, last_seen), with last_seen written on disconnect.

## High-Level Design

**Connect.** Each device opens a TLS WebSocket through an L4 load balancer to a gateway, which authenticates the device and registers the session through the Presence / Session Service in Redis (user, device → gateway, epoch). Gateways hold no business logic, so they rarely need redeploying.

**Send (write path).**
1. The device sends `SEND` with a client-generated `client_msg_id` and keeps it in a local outbox until acknowledged.
2. The gateway forwards it over a gRPC stream to the Chat Service instance chosen by hash(conversation_id), which checks rate limits and size and appends to Kafka topic `messages`, keyed by conversation_id (`acks=all`, min in-sync replicas 2).
3. When Kafka acknowledges, the gateway returns `ACK`: the message is durable and the sender sees one tick.
4. Sequencer workers consume `messages`, one owner per partition, so a conversation's messages pass through one worker in order. The worker drops duplicates by client_msg_id, checks cached membership, assigns `seq = last_seq + 1` and a time-ordered msg_id, and appends the result to topic `sequenced`. Output, state changes and consumed offsets commit in one Kafka transaction every ~20–50 ms, which fences a stale owner.

**Deliver.**

5. Delivery workers consume `sequenced` (read-committed) and upsert the message row. For 1:1 chats and groups of up to 32 members, they upsert last_seq into each member's `user_conversations` row, look up sessions in Redis, and push `MESSAGE` to the gateway holding each connected device, including the sender's other devices, committing offsets afterwards. Larger groups are handed to Group Fan-out Workers through a task topic, so one large group cannot stall its partition.
6. Recipients with no connected device get a job on the Push Service (APNs / FCM), collapsed per conversation.
7. The device stores the message and replies `DELIVERED(up_to_seq)`; the Chat Service advances the receipt cursor and sends `RECEIPT` to the sender's devices. `READ` works the same way.

**Sync (read path).** On reconnect the device sends `SYNC(since_token)`. The Chat Service reads the user's `user_conversations` partition (~10 KB), returns conversations whose last_seq changed, and the device `FETCH`es missing ranges from `messages`. Ranges are keyed by seq, so repeated syncs are harmless. Scroll-back and group management use the REST API.

**Media.** The client gets a pre-signed URL from the REST API, uploads the encrypted blob to object storage, and sends a message whose encrypted payload carries the media_id and decryption key. Recipients download through the CDN.

```graph
title: Chat system reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Phone / Desktop / Web
  - id: lb
    type: load-balancer
    label: L4 Load Balancer
  - id: gateway
    type: websocket-server
    label: WebSocket Gateways
    note: ~200K conns/host, no business logic
  - id: chat
    type: service
    label: Chat Service
    note: validate, rate-limit, sync, receipts
  - id: kafka
    type: event-stream
    label: "Kafka: messages (key = conversation_id)"
  - id: sequencer
    type: stream-processor
    label: Sequencer Workers
    note: dedupe, assign seq, exactly-once
  - id: seqlog
    type: event-stream
    label: "Kafka: sequenced (transactional)"
  - id: delivery
    type: worker
    label: Delivery Workers
    note: persist, index, push
  - id: fanout
    type: worker
    label: Group Fan-out Workers
  - id: cassandra
    type: wide-column-db
    label: "Cassandra: messages, user_conversations"
  - id: sessions
    type: cache
    label: "Redis: sessions + presence"
  - id: presence
    type: service
    label: Presence / Session Service
  - id: push
    type: notification-service
    label: Push Service
  - id: apns
    type: third-party-api
    label: APNs / FCM
  - id: api
    type: app-server
    label: REST API (history, groups, media)
  - id: groupdb
    type: sql-db
    label: "MySQL (sharded): conversations, members"
  - id: media
    type: object-storage
    label: "Object storage: encrypted media"
  - id: cdn
    type: cdn
    label: CDN (media download)
edges:
  - from: client
    to: lb
    label: WebSocket + HTTPS
  - from: lb
    to: gateway
  - from: lb
    to: api
  - from: gateway
    to: chat
    label: frames (gRPC stream)
  - from: chat
    to: kafka
    label: append, acks=all
  - from: kafka
    to: sequencer
    label: one owner per partition
    style: dashed
  - from: sequencer
    to: seqlog
    label: seq + state + offsets, one tx
    style: dashed
  - from: sequencer
    to: groupdb
    label: membership (cached)
  - from: seqlog
    to: delivery
    label: read-committed
    style: dashed
  - from: delivery
    to: cassandra
    label: message + member last_seq
  - from: delivery
    to: groupdb
    label: member lists (cached)
  - from: delivery
    to: sessions
    label: where are devices
  - from: delivery
    to: gateway
    label: deliver to online devices
    style: dashed
  - from: delivery
    to: fanout
    label: large-group tasks
    style: dashed
  - from: fanout
    to: cassandra
    label: member last_seq
  - from: fanout
    to: gateway
    style: dashed
  - from: delivery
    to: push
    label: offline recipients
    style: dashed
  - from: fanout
    to: push
    style: dashed
  - from: push
    to: apns
  - from: apns
    to: client
    label: wake-up notification
    style: dashed
  - from: gateway
    to: presence
    label: connect, heartbeat
  - from: presence
    to: sessions
  - from: chat
    to: cassandra
    label: sync reads, receipt cursors
  - from: chat
    to: sessions
    label: sessions, group receipt sets
  - from: api
    to: cassandra
    label: history pages
  - from: api
    to: groupdb
  - from: api
    to: media
    label: pre-signed URLs
  - from: client
    to: media
    label: upload blob
  - from: client
    to: cdn
    label: download media
  - from: cdn
    to: media
    label: origin fetch
```

## Deep Dives

### Routing a message to the right connection

200M connections are spread over ~1,500 gateways, and a recipient may be on any of them, on several devices, or nowhere.

- **Session registry plus direct RPC (reference).** Redis maps user → device → (gateway, epoch); delivery is one lookup and one RPC. Stale entries after a crash are cleaned up by the epoch and a 90 s TTL, and a failed delivery RPC falls back to a push notification.
- **Pub/sub per user.** Gateways subscribe to `user:{id}` for their connected users and senders publish blindly. No lookup, but the broker is fire-and-forget and must track ~200M live subscriptions.
- **Deterministic placement.** Each user connects to gateway hash(user_id), so no registry is needed, but every fleet change forces reconnects and the load balancer must understand users.

The registry wins because failures degrade safely: socket delivery is an optimisation, and storage plus sync guarantee arrival.

Gateways are the fragile, stateful part. Deploys drain hosts over several minutes with jittered reconnects. When a zone fails, ~60M devices reconnect at once; jittered exponential backoff (1–60 s), connection-rate limits at the load balancer and a delta-only sync keep the storm survivable. App-level pings every 30–60 s keep NAT mappings alive.

### Ordering, idempotency and the delivery guarantee

Timestamps cannot order a conversation: device clocks are wrong, server clocks skew, and two group members can send in the same millisecond. The system needs one dense sequence per conversation.

- **Single writer through a partitioned log (reference).** Kafka keyed by conversation_id puts a conversation on one partition, and its owner assigns seq from local state. No locks or per-message round trips, and one worker handles thousands of messages per second per conversation.
- **Atomic counter in a store.** Redis `INCR` or a conditional database update per message: an extra round trip, and numbers reissued after a Redis failover unless it persists synchronously.
- **Time-ordered global ids (Snowflake-style).** No coordination, but ids are not dense, so a client cannot detect a missed message, and cross-sender order depends on clock sync.

**Fencing the single writer.** A consumer group guarantees one owner per partition only in the coordinator's view. A worker frozen in a long GC pause is replaced, then wakes and carries on. Writing straight to Cassandra, it could store X as seq 101 after its successor read last_seq = 100 and stored Y as 101, silently overwriting an acknowledged message. A lease check before each write cannot close the gap, since the pause can fall between check and write; the system written to must reject the stale owner.

- **Compare-and-set per message** (`IF last_seq = 100`): simple and correct, but a Paxos round per message.
- **Kafka transactions (reference).** Output, state changelog and offsets commit atomically, checked against the consumer-group generation. The stale owner's commit is rejected and its transaction aborted, so read-committed consumers never see its seqs, and the successor restores state from the changelog. The cost is one more hop and tens of milliseconds of commit interval.

Dense sequences give gap detection: a device holding seq 41 that receives 43 waits about a second for 42, then fetches it. Delivery therefore need not be ordered, so fan-out can run in parallel. One sender's order is preserved because the gateway forwards a connection's frames in order to the Chat Service instance for that conversation, whose idempotent Kafka producer keeps partition order.

Idempotency spans the path. The client retries an unacknowledged message with the same `client_msg_id`; the sequencer finds it in its state and drops the copy, and the client matches the sequenced original by `client_msg_id`. A delivery worker that crashes before committing its offset is replaced by one that replays the tail of `sequenced`, rewriting identical rows and repeating idempotent pushes, so nothing stays half-delivered. Devices drop seqs they already store. "Sent" means durable in Kafka, "delivered" means persisted on the device, and every failure in between is repaired by replay or sync.

### Offline delivery, sync and multi-device

- **Per-device inbox queue.** Fan-out writes a copy into each device's pending queue and deletes it on acknowledgement. Reconnect is trivial, but constant deletes build up tombstones in an LSM store, writes multiply by device count, and a new device gets no history.
- **Per-user inbox with a per-user sequence.** Each device keeps one cursor and syncs with one range query, but this needs a second serialization point keyed by user and N full appends per group message.
- **Per-conversation log plus a per-user conversation index (reference).** The body is stored once; each member's index row gets the new last_seq (a ~50 B upsert). A device compares the index with its local per-conversation cursors and pulls missing ranges. New and returning devices share one code path, with no per-user counter.

Push notifications cover users with no live session, or whose delivery RPC failed. If half of recipients are offline, raw peak demand is ~900K pushes/s; collapsing per conversation and per-device rate caps cut this several-fold. The push carries only the conversation id and an encrypted preview; the app wakes, connects and syncs.

Each device is another endpoint: the sender's other devices receive the sequenced copy of the sender's own message, so all devices converge on one order. A newly linked device loads the conversation index, the newest 50 messages of each recent conversation, and older pages lazily.

### Group fan-out and membership changes

A group message is stored once, but each member needs an index upsert and each connected device a push: up to 1,024 upserts and ~1,500 pushes for the largest groups.

- **Inline fan-out** in the delivery worker is fastest for small groups but stalls every other conversation on that Kafka partition while a large group is processed.
- **Chunked asynchronous fan-out (reference above 32 members).** The delivery worker persists the message, then emits tasks of ~200 members each to a Kafka topic for Group Fan-out Workers. Chunks may finish out of order; clients order by seq.
- **Fan-out on read.** Devices pull the group's last_seq instead of receiving index writes. Right for channels with 100K+ followers, unnecessary at a 1,024 cap where write amplification is bounded.

Membership must change at a precise point in the stream. An add or remove is written to the members table and appended as a system event to the group's Kafka partition, so it gets a seq and delivery switches member lists at exactly that point: a removed member receives nothing after it, and a new member's `joined_seq` clamps history reads. With end-to-end encryption, sender keys let one ciphertext serve all members.

### Receipts, presence and typing at scale

**Receipts as cursors.** Delivery and reading are monotonic within a conversation, so one high-water mark per (conversation, member) encodes every message's status. A row per message per recipient would be ~2.6 × 2 states × 20B ≈ 100B rows/day. In 1:1 chats a cursor change is forwarded to the sender's devices. In groups, "delivered to all" for message s means the minimum delivered_seq across members is at least s; the receipt handler keeps a Redis sorted set per active group (member → cursor) and notifies the sender when the minimum advances. Cursors must never go backwards when two devices report out of order; writing with the seq as the cell's write timestamp makes last-write-wins keep the highest value.

**Presence.** Connection state at the gateways plus heartbeats every 30 s with a 90 s TTL. Broadcasting every online/offline flip to all contacts would cost 500M users × ~20 flips/day × ~200 contacts ≈ 2T events/day (~23M/s) for a cosmetic feature. Instead, clients subscribe only to contacts whose chat is on screen, and going offline is debounced by 10–20 s because mobile connections drop constantly. "Last seen" is written on disconnect and filtered by privacy settings on read.

**Typing.** Gateway-to-gateway for online members only; never stored, throttled to one event per ~3 s per conversation.

## Key Points

```keypoints
- id: persistent-connections
  title: Persistent connections with a way to locate each device
  description: >
    Devices hold a long-lived bidirectional connection (WebSocket, MQTT or similar) to a
    gateway tier, and a registry or pub/sub routing maps each device to its gateway, so
    the server pushes instead of clients polling.
  weight: 3
  signals: [websocket-server, cache, kv-store]
- id: per-conversation-ordering
  title: Consistent per-conversation order with gap detection
  description: >
    A single writer (partitioned log, owner service or atomic counter) assigns a dense
    sequence per conversation instead of relying on timestamps, and a stale owner is fenced
    (transactional commit or conditional write) so no number is issued twice; all devices
    agree on order and can detect and fetch missing messages.
  weight: 3
  signals: [event-stream, id-generator]
- id: durable-idempotent-send
  title: Durable before acknowledged, idempotent retries
  description: >
    "Sent" is acknowledged only after durable replication; clients retry with a
    client-generated id that the server deduplicates, giving at-least-once delivery and
    exactly-once display.
  weight: 3
- id: offline-sync
  title: Offline delivery through storage, sync and push notifications
  description: >
    The durable store, not the socket, is the source of truth. Reconnecting devices sync
    from cursors, and users with no live connection get a collapsed push notification
    that wakes the app to sync.
  weight: 3
  signals: [notification-service, wide-column-db]
- id: message-store-partitioning
  title: Write-optimised message store partitioned by conversation
  description: >
    A horizontally scalable store absorbs millions of small writes per second, keyed by
    conversation with bounded buckets so history and sync are single-partition range reads.
  weight: 2
  signals: [wide-column-db, kv-store, sharded-db]
- id: group-fan-out
  title: Group fan-out that does not block other conversations
  description: >
    Group messages are stored once and fanned out, large groups asynchronously in chunks;
    membership changes are ordered relative to messages.
  weight: 2
  signals: [worker, message-queue, event-stream]
- id: receipts-as-watermarks
  title: Delivery and read receipts as per-member watermarks
  description: >
    Receipts are monotonic, so one delivered/read cursor per member replaces per-message
    receipt rows; group "delivered to all" is the minimum cursor across members.
  weight: 2
- id: multi-device
  title: Multi-device consistency
  description: >
    Each device is an endpoint with its own connection and cursors; the sender's other
    devices receive outgoing messages too, and new devices load history via sync.
  weight: 2
- id: scoped-presence
  title: Presence and typing kept ephemeral and narrowly fanned out
  description: >
    Presence comes from connection state and heartbeats with TTLs and is pushed only to
    users viewing that contact; typing events are never persisted.
  weight: 2
  signals: [cache, kv-store]
- id: media-out-of-band
  title: Media uploaded out of band
  description: >
    Attachments go to object storage via pre-signed URLs and download through a CDN; the
    message carries only a reference and the decryption key.
  weight: 1
  signals: [object-storage, cdn]
```

## Trade-offs and Alternatives

- **Store-and-forward without server-side history.** The server deletes a message once every recipient device has acknowledged it; history lives on devices and encrypted user backups, and new devices get it by device-to-device transfer. Far less storage; suits strict privacy goals.
- **Per-user inbox with a per-user sequence.** Simplest client sync (one cursor per device), at the cost of N appends per group message and a second serialization point.
- **Conditional writes instead of Kafka transactions.** Each seq is claimed with a compare-and-set on the conversation's last_seq: one hop fewer, at a Paxos round per message; cheap on stores with native conditional writes (DynamoDB, Spanner-style).
- **Conversation-owner service instead of Kafka.** Instances own conversations through leases from a coordination service and assign seq in memory: fewer hops, but custom failover, fencing and replay logic.
- **Actor-per-session runtimes (Erlang/BEAM, Akka).** Each connection is a lightweight process and the runtime routes between nodes, replacing the explicit registry.
- **Pub/sub routing.** Gateways subscribe to per-user topics on Redis sharded pub/sub or NATS instead of registry plus RPC.
- **Other stores.** HBase, Bigtable or DynamoDB fit equally well, as does MySQL sharded by conversation_id (for example with Vitess).
- **Other transports.** MQTT instead of WebSocket on mobile; long polling or server-sent events as a fallback where WebSockets are blocked.

## Common Mistakes

- Ordering by client or server timestamp, which breaks under clock skew and cannot detect a missing message; or trusting a consumer group or lease alone to keep one sequencer per conversation.
- Polling over HTTP at this scale instead of holding persistent connections.
- Acknowledging "sent" before the message is durable, or relying on the socket push with no store and sync behind it.
- Storing a receipt row per message per recipient instead of per-member cursors.
- Broadcasting every presence change to all contacts.
- A single relational `messages` table with a global auto-increment id and no partitioning plan for petabytes per year.
- Forgetting multi-device: the sender's other devices, per-device cursors and new-device history.
- Sending media bytes through the chat path, or ignoring reconnect storms after a gateway or zone failure.

## Follow-up Questions

- **How would you run this across multiple regions?** Devices connect to the nearest region. Each conversation has a home region where its sequencer runs; other regions forward sends there (~100 ms extra for remote members). Messages replicate asynchronously to other regions for local sync reads; failover moves conversation homes once replication catches up.
- **How do you support editing and "delete for everyone"?** As new sequenced events referencing the target seq, applied by every device; the server tombstones the stored payload and enforces a time limit.
- **How do you fight spam when the server cannot read messages?** Rely on metadata: rate limits for new accounts and messages to non-contacts, number and device reputation, and forwarding limits on viral content; a user's report uploads the reported messages from their device.
- **How does end-to-end encryption change the design?** Each device has its own keys, so a 1:1 message is encrypted separately per recipient device and per other sender device, raising text storage ~1.5–3×. A key service publishes identity and pre-keys. Server-side search and notification previews disappear.
- **How would you support channels with millions of followers?** Switch to fan-out on read: followers' devices pull the channel log, recent pages are cached at the edge, notifications are sampled or batched, and per-follower receipts become aggregate view counters.
