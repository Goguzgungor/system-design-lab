---
slug: distributed-message-queue
title: "Design a Distributed Message Queue (Kafka)"
difficulty: hard
category: infrastructure
tags: [commit-log, partitioning, replication, consensus, consumer-groups, ordering, exactly-once, tiered-storage]
summary: Build a durable, partitioned, replicated log that producers append to and many consumer groups read and replay at their own pace.
timeLimitMinutes: 60
---

## Problem

Our company runs a few hundred services that pass events to each other: order events, clickstream, database change feeds, audit records. Today every team picks its own queue, and at peak they lose data or fall over.

We want one shared messaging platform. Design the messaging system itself, in the spirit of Kafka: the servers that accept messages, store them and hand them to consumers. Producers publish to named topics, and many different applications consume from those topics.

It has to be durable, fast, and able to grow with the company. Walk me through how you would build it.

## Clarifying Questions

- **Is this a queue where messages disappear once consumed, or a log that keeps them?** A log. Messages are retained for a configurable time (default 7 days) regardless of consumption, several independent applications read the same topic, and a consumer must be able to rewind and replay.
- **What scale should we plan for?** About 1 million messages per second on average and 3 million at peak across all topics, 1 KB per message including key and headers. Each topic is read by three consumer applications on average. A few thousand topics.
- **What ordering is required?** Messages with the same key must be consumed in the order they were produced. No ordering across different keys.
- **What delivery guarantee do consumers need?** At-least-once by default. Pipelines that read from one topic and write to another inside the platform want exactly-once.
- **How durable must it be?** Once a producer is told a message is accepted, it must survive the loss of any machine or of a whole availability zone.
- **What latency is expected?** Publish acknowledgement under 20 ms at p99, and publish-to-consume under 100 ms at p99 for consumers that are keeping up.
- **Single region?** One region with three availability zones. Cross-region replication is a later phase.
- **How large can a message be?** Up to 1 MB. Bigger payloads go to blob storage and the message carries a reference.

## Functional Requirements

- Create and delete topics with a partition count, replication factor and retention settings.
- Producers publish records (key, value, headers, timestamp) to a topic; records with the same key land in the same partition.
- Consumers join a consumer group; the group's members share the topic's partitions, and each group keeps its own position.
- Consumers commit offsets and can seek to the earliest or latest offset, or to a timestamp, to replay.
- Retention by time and size; log compaction (keep the latest record per key) for changelog topics.
- Idempotent publishing and atomic writes across partitions (transactions) for exactly-once pipelines.
- Per-client quotas and per-topic access control.
- Per-message routing rules, priorities and delayed delivery (out of scope).
- Cross-region replication (out of scope).
- Schema registry and stream processing (out of scope).

## Non-Functional Requirements

- **Throughput:** 3M msg/s (3 GB/s uncompressed) ingress at peak; about 9 GB/s of consumer reads uncompressed.
- **Latency:** produce p99 < 20 ms with full replication; end-to-end p99 < 100 ms for caught-up consumers.
- **Durability:** no acknowledged message lost with one broker or one AZ down; replication factor 3 with one replica per AZ.
- **Availability:** 99.99% for producing and consuming; partition leadership fails over within seconds.
- **Ordering:** total order within a partition, which gives per-key order.
- **Scalability:** add brokers and partitions online; retention must not dictate the number of brokers.
- **Metadata consistency:** one authoritative view of partition leaders and replica sets; a deposed leader must be fenced.

## Capacity Estimation

Assumptions: 1M msg/s average, 3M peak, 1 KB each; 3 consumer groups per topic on average; 7-day retention; batch compression 2:1 (conservative for JSON); replication factor 3.

**Throughput**
- Ingress: 1 GB/s average, 3 GB/s peak uncompressed → 0.5 GB/s average and 1.5 GB/s peak on the wire and on disk.
- Replication: every byte is copied to 2 followers → 3 GB/s broker-to-broker at peak, all of it cross-AZ.
- Consumer egress: 3 groups × 1.5 GB/s = 4.5 GB/s at peak.
- Requests: producers batch per partition (linger about 5 ms) and send every batch bound for one broker in one request. Batch size depends on each producer's rate to a partition: 1.5 GB/s over 20,000 partitions is only ~75 KB/s per partition, ~375 B per 5 ms window, so batches are large only on busy partitions, for keyless traffic (the sticky partitioner fills one batch at a time) or with few high-volume producers. Planning figure: ~4 KB per compressed batch → ~375k batches/s (~16k per broker), several per request, instead of 3M individual messages. Small, chatty producers threaten that budget; they get a longer linger or go through a batching proxy.

**Storage**
- Per day: 0.5 GB/s × 86,400 s ≈ 43 TB compressed.
- Keeping 7 days × 3 replicas on broker disks: 43 × 7 × 3 ≈ 900 TB, about 1.2 PB with 30% headroom.
- Reference: keep 24 h on local NVMe and move older segments to object storage. Local: 43 TB × 3 ≈ 130 TB, about 170 TB with headroom. Object storage: 43 TB × 6 days past local retention ≈ 260 TB stored once, because the object store provides its own redundancy.

**Brokers**
- Network: peak egress = 3 GB/s replication + 4.5 GB/s consumers = 7.5 GB/s. A 25 Gbit/s NIC is about 3 GB/s; running it at ≤ 40% gives ~1.2 GB/s per broker, so at least 7 brokers.
- Disk: 170 TB ÷ ~8 TB usable hot storage per broker (4 × 3.84 TB NVMe kept half full) ≈ 21 brokers.
- Choose 24 brokers, 8 per AZ. Losing an entire AZ leaves 16 brokers carrying 7.5 GB/s, about 470 MB/s each.
- Disk writes per broker at peak: (1.5 GB/s leader appends + 3 GB/s follower appends) ÷ 24 ≈ 190 MB/s, all sequential.

**Partitions and metadata**
- About 20,000 partitions × 3 replicas = 60,000 replicas ÷ 24 ≈ 2,500 replicas and ~830 leaderships per broker.
- Metadata: a few hundred bytes per partition → a few MB in total; every broker caches all of it.
- Offsets: 5,000 groups × ~40 partitions = 200k positions; committed every 5 s → 40k offset writes/s, spread over a 50-partition internal topic.

**Memory**
- 256 GB RAM per broker, ~6 GB JVM heap, the rest page cache. At 190 MB/s of writes the cache holds the last ~20 minutes at peak (about an hour at average load), so consumers within that window are served from memory.

## API Design

A binary protocol over long-lived TCP connections with TLS, not HTTP: requests are pipelined and batched per partition, and the record format on the wire is the format stored on disk, so the broker serves reads without re-encoding.

```text
Metadata(topics[])
    -> brokers[], per partition: leader, leaderEpoch, replicas[], isr[]
CreateTopic(name, partitions, replicationFactor, configs{retention.ms, cleanup.policy, min.insync.replicas})

Produce(acks=all, timeoutMs, [topic, partition, RecordBatch])
    RecordBatch = producerId, producerEpoch, baseSequence, compressed records
    -> per partition: baseOffset | NOT_LEADER | NOT_ENOUGH_REPLICAS | DUPLICATE_SEQUENCE
Fetch(maxWaitMs, minBytes, isolation=read_committed,
      [topic, partition, fetchOffset, currentLeaderEpoch, maxBytes])
    -> record batches, highWatermark, lastStableOffset, preferredReadReplica
ListOffsets(topic, partition, timestamp | EARLIEST | LATEST) -> offset

FindCoordinator(groupId | transactionalId) -> broker
ConsumerGroupHeartbeat(groupId, memberId, memberEpoch, subscribedTopics) -> target assignment
OffsetCommit(groupId, memberEpoch, [topic, partition, offset]) / OffsetFetch(groupId)

InitProducerId(transactionalId?) -> producerId, producerEpoch
AddPartitionsToTxn / AddOffsetsToTxn / EndTxn(COMMIT | ABORT)
```

- `Fetch` is a long poll: the broker parks it until `minBytes` are available or `maxWaitMs` passes, giving low latency without busy polling.
- `NOT_LEADER` makes the client refresh metadata and retry; with idempotence on, a retry cannot create a duplicate.
- Followers replicate with the same `Fetch` request, so replication and consumption share one code path.

## Data Model

Everything the platform persists is itself a log; there is no external database.

**Partition log** (local disk, one directory per partition replica, e.g. `orders-17/`)

| File | Content |
|---|---|
| `00000000000052428800.log` | Segment of record batches in offset order, named by its base offset; rolled at 1 GiB or 6 hours |
| `.index` | Sparse offset index: relative offset (4 B) → file position (4 B), one entry per ~4 KB of log |
| `.timeindex` | Timestamp (8 B) → relative offset (4 B), for seeking by time |
| `.snapshot` | Producer state at the segment boundary: producerId → epoch, last sequence and offset, open transaction start |
| `leader-epoch-checkpoint` | (leader epoch, start offset) pairs, used for truncation after failover |

A record batch header holds base offset, length, partition leader epoch, CRC, attributes (codec, transactional, control), last offset delta, base and max timestamp, producerId, producerEpoch, base sequence and record count. Records inside store only offset and timestamp deltas plus key, value and headers, so per-record overhead is a few bytes.

**Cluster metadata** (Raft log on the controllers, replicated to every broker)

| Record | Key fields |
|---|---|
| Broker | brokerId, AZ, endpoints, incarnation id, broker epoch, fenced flag |
| Topic | topicId (UUID), name, configs |
| Partition | topicId, partition, replicas[], isr[], leader, leaderEpoch, partitionEpoch |

**Internal compacted topics**

| Topic | Key → value | Notes |
|---|---|---|
| `__consumer_offsets` (50 partitions) | (group, topic, partition) → offset, leader epoch, commit time; plus group membership records | The group coordinator is the leader of partition hash(group) mod 50 |
| `__transaction_state` (50 partitions) | transactionalId → producerId, epoch, state, partitions in the transaction | Same placement rule for the transaction coordinator |
| Remote log metadata | (topicId, partition, segmentId) → offset range, leader epochs, object key, state | Tracks segments moved to object storage |

Keeping these as logs reuses the replication, leader election and compaction machinery already built for data, and every coordinator rebuilds its state by replaying its partition.

## High-Level Design

**Write path**
1. A producer fetches metadata from any broker and caches the leader of each partition. It hashes the record key (murmur2 mod partition count) to pick a partition; keyless records stick to one partition until a batch fills.
2. Records accumulate per partition for up to ~5 ms, are compressed as one batch, and are sent to the partition leader (broker 1 in the graph).
3. The leader checks the CRC and the producer sequence, stamps the base offset and leader epoch into the batch header without recompressing, and appends the batch to the active segment in the page cache.
4. The two followers, in the other AZs, are already long-polling the leader with `Fetch`. They receive the batch, append it, and their next fetch reports their new log end offset.
5. Once every member of the in-sync replica set (ISR) has the batch, and the ISR has at least 2 members, the leader advances the high watermark and acknowledges the producer.

**Read path**
1. Each consumer heartbeats to its group coordinator (a broker role) and receives its assigned partitions.
2. The consumer long-polls `Fetch` from an in-sync replica in its own AZ (a follower such as broker 2, or the leader) to avoid cross-AZ transfer. Only records below the high watermark are returned. Data in the page cache goes to the socket with zero copy.
3. Offsets older than the 24 h local retention are read by the broker from object storage, with read-ahead and a small local chunk cache.
4. The consumer commits its position to the group coordinator, which appends it to `__consumer_offsets`.

**Control plane**
- A 3-node Raft controller quorum, one node per AZ, owns cluster metadata: broker liveness through heartbeats, partition leaders and ISR, topic creation and reassignments. Brokers replicate the metadata log and apply it locally.
- Transaction coordinators (a broker role) run two-phase commit for transactional producers, persist state in `__transaction_state`, and write commit markers into data partitions.
- Partition leaders upload closed segments older than 24 h to object storage and then delete the local copies.
- Brokers export metrics (consumer lag, under-replicated partitions, bytes in and out); a partition balancer uses them to submit throttled reassignment plans to the controller.

The graph shows one partition (P7) whose leader is broker 1. In the real cluster every broker leads some partitions and follows others, so load and failure impact are spread evenly.

```graph
title: Partitioned, replicated log cluster (one partition's replicas shown)
direction: LR
nodes:
  - id: producers
    type: client
    label: Producer clients
    note: batching, idempotent, key partitioner
  - id: broker-1
    type: service
    label: Broker 1, AZ-a (leader of P7)
    note: local NVMe segments + page cache
  - id: broker-2
    type: service
    label: Broker 2, AZ-b (follower of P7)
  - id: broker-3
    type: service
    label: Broker 3, AZ-c (follower of P7)
  - id: controller
    type: coordination
    label: Raft controller quorum (3 nodes)
    note: metadata log, leader election
  - id: txn-coord
    type: service
    label: Transaction coordinator (broker role)
  - id: txn-log
    type: event-stream
    label: __transaction_state (compacted)
  - id: group-coord
    type: service
    label: Group coordinator (broker role)
  - id: offsets
    type: event-stream
    label: __consumer_offsets (compacted)
  - id: consumers
    type: client
    label: Consumer groups
    note: pull with long-poll fetch
  - id: object-store
    type: object-storage
    label: Object storage (segments older than 24 h)
  - id: monitoring
    type: monitoring
    label: Metrics (lag, under-replicated, bytes)
  - id: balancer
    type: worker
    label: Partition balancer
edges:
  - from: producers
    to: broker-1
    label: Produce to leader (acks=all)
  - from: broker-1
    to: broker-2
    label: replicate (follower fetch)
  - from: broker-1
    to: broker-3
    label: replicate (follower fetch)
  - from: controller
    to: broker-1
    label: metadata log
    style: dashed
  - from: controller
    to: broker-2
    label: metadata log
    style: dashed
  - from: controller
    to: broker-3
    label: metadata log
    style: dashed
  - from: broker-1
    to: controller
    label: heartbeat, ISR change
  - from: producers
    to: txn-coord
    label: begin / commit txn
  - from: txn-coord
    to: txn-log
    label: txn state
  - from: txn-coord
    to: broker-1
    label: commit markers
  - from: consumers
    to: group-coord
    label: heartbeat, offset commit
  - from: group-coord
    to: offsets
    label: append offsets
  - from: consumers
    to: broker-2
    label: Fetch (same-AZ replica)
  - from: broker-1
    to: object-store
    label: tier closed segments
    style: dashed
  - from: broker-1
    to: monitoring
    label: metrics
    style: dashed
  - from: monitoring
    to: balancer
    label: load stats
    style: dashed
  - from: balancer
    to: controller
    label: reassignment plan
```

## Deep Dives

### Storage engine: a segmented append-only log

Each broker absorbs ~190 MB/s of writes at peak and serves more than that in reads, so per-message overhead must be near zero.

Options:
- **Rows in a general-purpose database** (B-tree or LSM, delete on acknowledgement). Every message costs index updates and later a delete: 3M msg/s × 3 replicas is 9M row writes/s plus as many deletes, with random I/O and tombstone compaction. Simple queues start here and stall here.
- **Segmented append-only files per partition** (reference). Appends are sequential writes into the page cache. Finding an offset is a binary search over the in-memory list of segment base offsets, then over the sparse `.index`, then a scan of at most ~4 KB. Retention deletes whole segment files, which costs nothing per message. Because the stored batch is byte-for-byte what the producer sent, reads can go from page cache to socket with sendfile; with TLS the encryption happens in user space or kernel TLS, costing CPU but keeping the no-re-encoding benefit.
- **Writing straight to object storage.** Brokers buffer ~100–250 ms, write one object holding batches from many partitions, and a separate sequencer assigns offsets. Cheapest storage and no cross-AZ replication traffic, but produce p99 in the hundreds of milliseconds breaks the 20 ms target.

Durability does not depend on fsync per write. A batch is acknowledged when it sits in the page cache of three brokers in three AZs, and the OS flushes in the background. The remaining risk is a simultaneous power loss on every ISR member before the flush, which AZ placement makes very unlikely; a topic that cannot accept even that can set a flush interval and pay latency. After a crash, a broker re-validates segments written after its last recovery checkpoint by CRC and truncates a torn tail batch.

**Tiered storage.** Closed segments older than 24 h are uploaded by the partition leader, recorded in the remote log metadata, then deleted locally. This cuts local disk from ~1.2 PB to ~170 TB, decouples retention from broker count, and means rebalancing or replacing a broker moves only one day of data. A consumer reading old data pays object-store latency (tens of milliseconds per chunk), hidden by prefetching large ranges.

**Compaction.** For changelog topics, a cleaner thread rewrites old segments keeping only the newest record per key. Delete markers (null values) are kept for a grace period, such as 24 h, so a consumer catching up still sees the delete.

### Replication, acknowledgements and the high watermark

Each partition has a leader and two followers in different AZs. Followers pull from the leader with the same `Fetch` request consumers use, which batches naturally and tells the leader exactly how far each follower has replicated.

**In-sync replicas.** A follower stays in the ISR while it has caught up to the leader's log end within the last 30 s. The leader proposes ISR changes to the controller, which accepts them only if the leader's epoch is current. With `acks=all` and `min.insync.replicas=2`:
- the leader acknowledges only after every ISR member has the batch;
- if the ISR shrinks below 2, produce requests fail with NOT_ENOUGH_REPLICAS instead of silently accepting a single-copy write;
- one broker or AZ down: writes continue on 2 replicas; two down: the partition rejects writes, choosing consistency over availability.

**High watermark.** Consumers see only offsets that every ISR member has. Otherwise a consumer could read a record that vanishes when a follower that never received it becomes leader.

**Leader epochs.** Every leadership change increments the partition's leader epoch, which is stamped on each batch. Suppose leader B1 appends offsets 100–104 at epoch 5 and crashes before the followers fetch them; those writes were never acknowledged. B2 becomes leader at epoch 6 and writes different records at 100–102. When B1 returns, it asks B2 where epoch 5 ended, gets 100, truncates 100–104 and refetches. Truncating to the old high watermark instead can, in rare double-failure sequences, discard acknowledged data or leave replicas with different records at the same offset.

**No unclean election.** If every ISR member is gone, the partition stays offline rather than electing a stale replica that would drop acknowledged writes. A topic whose data matters less than availability, such as debug metrics, can opt in.

**ISR versus majority quorum.** A Raft group per partition acknowledges after 2 of 3 replicas, so one slow follower does not hurt p99. ISR waits for all in-sync members, so a slow follower raises tail latency until it is dropped after the lag timeout; in return, every acknowledged record is on every ISR member and survives the loss of all but one of them. At RF 3 with a minimum of 2, both tolerate one failure for writes. The reference keeps ISR; per-partition Raft is equally valid.

**Cross-AZ traffic.** Replication must cross AZs (3 GB/s at peak). Consumers reading from an in-sync replica in their own AZ avoid another ~3 GB/s (two thirds of 4.5 GB/s) at the cost of a few milliseconds, because a follower learns the high watermark one fetch later than the leader.

### Cluster metadata and controller failover

Something must decide who leads each of 20,000 partitions, notice dead brokers within seconds, and stop a deposed leader from acknowledging writes.

Options:
- **External coordination service (ZooKeeper or etcd) plus one elected controller broker.** The long-time standard. On controller failover the new controller reloads all metadata from the store, which takes time proportional to the partition count and stretched recovery to minutes in large clusters. It also means two distributed systems to run and secure.
- **A built-in Raft quorum that stores metadata as a log** (reference). Three controller nodes (five for very large clusters) replicate the metadata log. Standby controllers already hold the full state in memory, so failover is a Raft election that completes in about a second. Brokers replicate the same log and apply deltas, so propagation is incremental and any broker can answer `Metadata`.
- **Consensus per partition.** Each partition is its own Raft group and elects its own leader, so no central component sits on the failover path. Topic creation, placement and balancing still need a cluster-level authority, and 20,000 groups need heartbeats batched per broker pair to stay cheap.

Failure handling in the reference:
1. Brokers heartbeat the active controller every 2 s. After ~9 s of silence the controller records the broker as fenced in the metadata log; when it returns it must re-register and receives a new broker epoch.
2. For every partition the dead broker led, the controller picks a new leader from the ISR, increments the leader epoch and writes one change record per partition. About 830 partitions produce a few hundred KB of metadata, which brokers apply in well under a second.
3. Clients get NOT_LEADER or see a newer epoch, refresh metadata and retry.

**Fencing a zombie leader.** An old leader cut off from the controller may still be reachable by producers. With `acks=all` it can never acknowledge: the followers have switched to the new leader and stop fetching from it, and its request to shrink the ISR is rejected because its leader epoch is stale. Its producers time out and retry against the new leader. Consumers send their current leader epoch in `Fetch`, so a broker with a stale view refuses to serve them instead of returning divergent data.

Failover time is dominated by detection: up to the ~9 s session timeout after a hard crash (tunable lower at the risk of false fencing) and near zero for a controlled shutdown, where the broker hands off leadership before it stops. Rolling upgrades therefore cause no produce errors beyond a retry.

### Consumer groups, offsets and exactly-once

**Assignment.** Within a group each partition is assigned to exactly one member, which preserves per-partition order and caps a group's parallelism at the partition count. Groups are independent: each has its own offsets and reads at its own pace.

**Rebalancing.** Options:
- *Eager:* on any membership change every member revokes all its partitions and rejoins. Simple, but each deploy of a 200-member group pauses all consumption for seconds.
- *Cooperative, client-driven:* only partitions that change owner are revoked, in two rounds coordinated through a client-side leader.
- *Server-driven incremental* (reference): members heartbeat to the coordinator, which computes the target assignment; each member converges independently, releasing a partition before another member is given it. There is no global barrier, and one slow member cannot stall the group.

Static member ids let a restarting instance reclaim its partitions without triggering a rebalance.

**Offsets.** A commit appends (group, topic, partition) → offset to `__consumer_offsets`, and compaction keeps only the latest value. The coordinator serves offsets from memory and rebuilds them by replaying its partition after failover. At-least-once means process, then commit; a crash between the two redelivers messages, so consumers make side effects idempotent (upsert by business key, or dedupe on a message id). Committing before processing gives at-most-once.

**Idempotent producer.** Each producer gets a producerId and numbers its batches per partition. The leader remembers the last 5 sequence ranges per producer per partition, answers a duplicate with the original offset, and rejects a gap. A retry after a lost acknowledgement therefore neither duplicates nor reorders, even with 5 requests in flight.

**Transactions** for read-process-write pipelines:
1. The producer registers its transactionalId with its transaction coordinator. A new instance with the same id bumps the producer epoch, fencing the old instance.
2. Before writing to a partition for the first time in a transaction, the producer registers that partition with the coordinator.
3. The producer writes its output records and the input offsets it consumed, both inside the transaction.
4. On commit the coordinator logs PREPARE_COMMIT, writes a commit marker into every involved partition, then logs COMPLETE. A coordinator crash after PREPARE_COMMIT resumes from its log and finishes writing markers.
5. Consumers in read_committed mode read only up to the last stable offset (the first offset of the oldest open transaction) and skip batches of aborted transactions.

Costs: committing every ~100 ms adds that much end-to-end latency, and a hung transaction holds back the last stable offset until its timeout aborts it. Exactly-once stops at the platform boundary; writing to an external database still needs idempotent writes or storing the offsets atomically with the results in that database.

### Partitions, hot keys and elastic scaling

**Sizing partitions.** Partitions = max(topic throughput ÷ per-partition write budget, topic throughput ÷ throughput of one consumer instance). A 200 MB/s topic whose consumers each handle 5 MB/s needs 40; round up to 64 for growth. Over-provisioning matters because adding partitions changes hash(key) mod N: new records for a key land in a different partition from its older ones, so per-key order breaks across the change. When a keyed topic must grow, either pause producers and let consumers drain before switching, or create a new topic with more partitions and migrate producers, then consumers.

**Hot partitions.** One key can never exceed one partition's throughput or one consumer's speed. Options: salt the key (key-0 … key-7) when order only matters per sub-entity; aggregate on the producer side; or give a hot tenant its own topic. Keyless traffic uses a sticky partitioner that fills one batch at a time and rotates, which spreads load evenly and keeps batches large.

**Adding brokers.** New brokers start empty; partitions move by reassignment:
1. The controller adds the new broker to a partition's replica list, and it fetches from the leader like any follower.
2. Reassignment traffic is throttled, for example to 300 MB/s per broker, so live traffic keeps its latency.
3. Once caught up it joins the ISR; the controller removes an old replica and moves leadership if needed.

With tiered storage only the local 24 h moves: moving one broker's worth of hot data (~7 TB) at 300 MB/s takes ~6.5 h, versus ~35 h for the ~38 TB each broker would hold without tiering.

**Balancing.** The balancer weighs bytes in and out, disk use, CPU and leader counts to propose moves that even out load while keeping exactly one replica per AZ, and periodically restores preferred leaders so leadership spreads out again after failovers.

**Quotas.** Per-client byte-rate quotas protect shared brokers. A client over its quota receives its response delayed by a computed throttle time rather than an error, which slows it smoothly and keeps other tenants' latency stable.

## Key Points

```keypoints
- id: partitioned-append-only-log
  title: Topics as partitioned, append-only logs addressed by offset
  description: >
    Each topic is split into partitions; each partition is an ordered, append-only
    log addressed by offset. Keys hash to partitions, giving per-key order and
    horizontal scale. Messages are retained by time or size, not deleted when
    consumed, so many groups can read and replay.
  weight: 3
  signals: [event-stream]
- id: replicated-durability
  title: Replication across zones with a clear acknowledgement rule
  description: >
    Three replicas in different zones; a write is acknowledged only after the
    in-sync (or majority) replicas have it, with a minimum replica count; a high
    watermark hides unreplicated records from consumers; stale replicas are not
    elected leader.
  weight: 3
- id: metadata-consensus-fencing
  title: Consensus-backed metadata, leader election and fencing
  description: >
    A consensus-replicated controller (or per-partition consensus) tracks broker
    liveness, partition leaders and replica sets; epochs fence deposed leaders and
    zombie producers so two leaders can never both acknowledge writes.
  weight: 3
  signals: [coordination]
- id: consumer-groups-offsets
  title: Consumer groups with durable, consumer-owned offsets
  description: >
    Partitions are divided among the members of a group, each group stores its
    committed offsets durably, consumers pull with long polling (natural
    backpressure) and can rewind to an offset or timestamp, and rebalancing avoids
    stopping the whole group.
  weight: 3
- id: sequential-io-batching
  title: Sequential I/O, batching and zero-copy reads
  description: >
    Segment files with sparse offset indexes, page-cache reads, producer-side
    batching and compression, and the wire format stored on disk so reads avoid
    re-encoding; retention deletes whole segments.
  weight: 2
- id: delivery-semantics
  title: Explicit delivery semantics and exactly-once mechanics
  description: >
    At-least-once by default with idempotent consumers; producer ids and sequence
    numbers deduplicate retries without reordering; transactions with commit
    markers make read-process-write atomic within the platform, and external sinks
    still need idempotence.
  weight: 2
- id: retention-and-tiering
  title: Retention, compaction and cheap long-term storage
  description: >
    Time and size retention, key-based compaction for changelog topics, and
    offloading closed segments to a cheaper tier so retention does not dictate
    broker count or rebalancing time.
  weight: 2
  signals: [object-storage]
- id: scaling-and-hot-partitions
  title: Partition sizing, hot partitions and online rebalancing
  description: >
    Partition counts sized from throughput and consumer speed with headroom,
    awareness that adding partitions remaps keys, mitigations for hot keys, and
    throttled data movement when brokers are added.
  weight: 2
- id: capacity-and-cross-az-cost
  title: Capacity math for disk, network and cross-zone traffic
  description: >
    Broker count derived from replicated write volume, consumer fan-out and
    retention; recognition that replication and remote-zone consumer reads
    dominate network cost, and that consumers can read from a same-zone replica.
  weight: 1
- id: quotas-and-observability
  title: Multi-tenant protection and operational signals
  description: >
    Per-client quotas enforced by throttling, plus monitoring of consumer lag,
    under-replicated partitions and request latency to drive alerts and
    balancing.
  weight: 1
  signals: [monitoring, rate-limiter]
```

## Trade-offs and Alternatives

- **Consensus per partition** (a Raft group per partition, as some Kafka-compatible brokers do): acknowledges on a majority, so one slow replica does not raise p99, and leader election needs no central controller. Better when tail latency on heterogeneous hardware matters most; needs batched heartbeats to scale to tens of thousands of partitions.
- **Stateless brokers over a separate storage layer** (Pulsar with BookKeeper-style storage nodes): brokers own no data, so broker failover and scaling move nothing, and storage nodes scale independently. Better for very many topics and multi-tenant clusters; costs an extra tier to operate and an extra network hop on writes.
- **Object-storage-native ("diskless") brokers:** no local log and no broker-to-broker replication; produce latency of hundreds of milliseconds. Much cheaper where cross-AZ traffic is billed; the better choice for log shipping and analytics ingestion with relaxed latency.
- **External coordination service for metadata** (ZooKeeper or etcd with an elected controller): valid at moderate partition counts; slower controller failover and one more system to run.
- **A traditional broker-side queue** (AMQP-style, per-message acknowledgement, delete on acknowledgement): better when the need is per-message routing, priorities, delays, individual redelivery and dead-lettering at lower throughput, and replay is not needed.
- **Queue-style shared consumption on top of the log:** many consumers per partition with per-record acknowledgement and redelivery counts. Better for job-queue workloads whose parallelism should not be capped by partition count; gives up per-key order.
- **Push delivery** instead of pull: slightly lower latency per message, but the broker must track every consumer's pace and needs explicit flow control; pull with long polling gives backpressure and batching for free.
- **fsync on every batch:** a valid choice for topics that must survive correlated power loss across zones; costs produce latency and throughput.

## Common Mistakes

- Designing a database table with a status column and polling workers; it collapses at millions of messages per second and cannot serve independent consumer groups.
- Deleting messages once consumed, which breaks multiple consumer groups and replay.
- Promising global ordering, or forgetting that adding partitions breaks per-key order.
- Acknowledging after the leader write alone, or allowing unclean leader election, while claiming no acknowledged message is ever lost.
- Placing all replicas of a partition in one AZ, or ignoring the cross-AZ traffic that replication and consumer reads generate.
- Claiming end-to-end exactly-once without explaining producer idempotence, transactions and idempotent external sinks.
- Leaving the controller as a single point of failure, or having no epochs to fence a deposed leader.
- Assuming a consumer group can use more consumers than the topic has partitions.

## Follow-up Questions

- **How would you add delayed or retry-with-backoff delivery?** Use a few retry topics with fixed delays (1 min, 10 min, 1 h). A consumer of each pauses its partition until the head record is due, then republishes it to the main topic; after the last tier the record goes to a dead-letter topic. Arbitrary per-message delays need a timer service (a timing wheel or a store sorted by due time) outside the log.
- **How would you replicate to a second region?** Asynchronous mirroring: a replicator consumes from the source cluster and produces to the destination, keeping keys and partition counts. Offsets differ between clusters, so it also publishes offset translations for consumer failover. Recovery point equals the replication lag (seconds); active-active needs topic prefixes or headers to prevent loops.
- **A consumer group is 12 hours behind. What happens and what do you do?** Its fetches miss the page cache and read from disk, which can evict tail data other consumers need; reads are throttled and prefetched to limit that. Scale the group up to the partition count; if one partition is the bottleneck, fix the hot key. Beyond 24 h its reads come from object storage at higher latency.
- **How do you handle a 50 MB message?** Store the payload in object storage and publish a reference with a checksum (claim check). Raising the size limit would inflate broker memory per request, replication fetch sizes and latency for every partition sharing those brokers.
- **How is ordering preserved when the producer retries?** With idempotence on, sequence numbers let the leader reject out-of-order batches, so up to 5 in-flight requests are safe. Without idempotence, ordering under retries requires one request in flight per connection.
- **How do you upgrade brokers with zero downtime?** Roll one broker at a time with a controlled shutdown that moves leadership away first, and wait for under-replicated partitions to return to zero before the next. New protocol features stay disabled until every node runs the new version, then are switched on cluster-wide.
- **How does a consumer start reading from yesterday 09:00?** `ListOffsets` with that timestamp uses each partition's time index to return the first offset at or after it; the consumer seeks each partition there.
- **How do you isolate a noisy tenant?** Per-client byte-rate and request-rate quotas, limits on partitions per tenant, ACLs on topics and groups, and, for a tenant that still dominates, a dedicated cluster.
