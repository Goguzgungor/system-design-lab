---
slug: unique-id-generator
title: Design a Distributed Unique ID Generator
difficulty: easy
category: infrastructure
tags: [snowflake, id-generation, clock-skew, coordination, sharding, uuid]
summary: Issue unique, roughly time-ordered 64-bit IDs at hundreds of thousands per second across three regions, with no coordination per ID.
timeLimitMinutes: 35
---

## Problem

Our platform is moving from one large relational database to many sharded databases in three regions. Every table uses the database's auto-increment column as its primary key, and that stops working once rows of the same table are written to many independent shards.

Design a system that gives any backend service (orders, posts, messages, payments) unique IDs for the records it creates, at large scale.

## Clarifying Questions

- **What are the IDs used for?** Primary keys of core entities in sharded databases, and keys on events derived from them.
- **Any size constraint?** They must fit a signed 64-bit integer; schemas and indexes use BIGINT.
- **Must IDs be ordered?** Roughly by creation time, so recent rows cluster in indexes and lists can page by ID. Strict global ordering is not required.
- **What scale?** About 150k IDs/s on average and 600k at peak across three regions, expected to double within three years.
- **Must IDs be contiguous?** No. Gaps are fine; uniqueness is the only hard guarantee.
- **Latency and availability?** Under 2 ms p99 in-region, and a region must keep issuing IDs when cut off from the others.
- **Are IDs secret?** No. Some appear in URLs, but access control never depends on them being unguessable.

## Functional Requirements

- Return one ID or a batch, unique across all regions, services and time.
- IDs are positive signed 64-bit integers that increase roughly with creation time (k-sorted).
- Decode an ID into its timestamp and origin for debugging and time-range queries.
- Contiguous numbering, strict per-entity ordering, opaque public IDs (out of scope).

## Non-Functional Requirements

- Uniqueness: zero duplicates across restarts, clock corrections and node replacement. This outranks availability.
- Latency: p99 under 2 ms per in-region call; microseconds when served from a client buffer.
- Availability: 99.99% per region, with no cross-region dependency on the hot path.
- Throughput: 600k IDs/s peak now, 1.2M/s in three years, without changing the format.
- Lifetime: the format must last at least 50 years.

## Capacity Estimation

**Volume**
- 150k IDs/s × 86,400 s ≈ 13B IDs/day.
- Peak 600k/s; the largest region takes half, 300k/s.

**Bit budget (64 bits)**
- 1 sign bit, always 0, so IDs stay positive in signed BIGINT columns and languages without unsigned integers.
- 41 bits of milliseconds since a custom epoch of 2026-01-01: 2^41 ms ≈ 69.7 years, until 2095.
- 10 bits of worker ID: 3 bits region (8 regions) + 7 bits node (128 per region).
- 12 bits of sequence: 4,096 IDs per ms per worker, 4.096M/s.

**Fleet**
- RPC handling is the limit, not bits. A node serves ~50k RPCs/s; with an average batch of 20 IDs, the largest region needs 300k / 20 = 15k RPCs/s, under a third of one node. Run 6 per region (2 per availability zone) for failures and rolling deploys; 6 of 128 worker IDs leaves room for lease churn and growth.
- Per node at peak: 300k / 6 = 50k IDs/s = 50 per ms against a ceiling of 4,096 per ms.

**Storage and network**
- The service stores no IDs. etcd holds two small keys per worker ID: 3 × 128 × 2 × ~200 B ≈ 150 KB.
- Payload: 600k × 8 B = 4.8 MB/s.
- Downstream, 8-byte keys instead of 16-byte UUIDs save 8 B per row in every index holding the key: 13B × 8 B ≈ 104 GB/day per index.

## API Design

```http
POST /v1/ids:batch                      (gRPC GetIds in practice)
{ "count": 20 }                         1–1,000 per call
→ 200 { "ids": ["127337572543795217", "127337572543795218", ...] }

GET /v1/ids/127337572543795217/decode
→ 200 { "time": "2026-12-18T09:14:03.112Z", "region": 1, "node": 9, "sequence": 17 }
```

IDs travel as strings in JSON because JavaScript numbers lose precision above 2^53 (about 9 × 10^15); these IDs are already above 10^17. Callers use a thin client library that buffers up to 40 IDs, refills asynchronously at half, and discards buffered IDs older than 1 s so an ID's timestamp stays close to when it is used.

## Data Model

The service stores no IDs. Its state:

- **Worker lease, etcd per region:** `/idgen/r1/workers/9` → `{holder: "idgen-r1-b-2"}`, bound to a 30 s lease and deleted when it expires. Created by a transaction that succeeds only if the key is absent, so two nodes can never hold the same worker ID.
- **Ceiling, same etcd, no lease:** `/idgen/r1/ceilings/9` → `{max_ts_ms: 30359658112}` (ms since the ID epoch), the highest timestamp the holder may issue; it outlives the holder. etcd fits both: tiny data, linearizable writes through Raft, leases and compare-and-swap built in.
- **Node memory:** `worker_id`, `last_ts_ms`, `sequence`, time of last successful renewal.
- **Layout constants:** epoch and bit widths, compiled into the service and the decode library; never changed once IDs exist.
- **Callers' databases:** IDs as BIGINT primary keys. Shard by a hash of the full ID, not by ID range (every new row would land on the newest range) or by low bits (see deep dives).

## High-Level Design

**Startup.** A node waits until chrony reports its clock synchronized to the regional time source. It then claims a free worker ID in its region's etcd with a create-if-absent transaction, reads the `max_ts_ms` ceiling left by any previous holder, and waits until its clock passes it. Only then does it pass readiness and join the internal load balancer.

**Issue path.** A caller's client library refills its buffer with a batch over gRPC through the load balancer. The node reads its clock under a lock (or one compare-and-swap on a packed state word). A new millisecond resets the sequence to 0; the same millisecond increments it; past 4,095 the node waits for the next millisecond. It builds `(ts − epoch) << 22 | region << 19 | node << 12 | sequence` and returns the batch. With no I/O, a batch takes microseconds; the RPC dominates.

**Background.** Every 5 s the node renews its lease and raises its ceiling. It exports clock offset, backward jumps, sequence-exhaustion waits and lease age; alerts fire on offset above 20 ms or any failed renewal.

**Regions.** Each region has its own etcd and region code, so regions never coordinate and an isolated region keeps issuing IDs no other region can produce.

```graph
title: Snowflake-style ID service (two regions)
direction: LR
nodes:
  - id: client
    type: client
    label: Web / mobile apps
  - id: svc
    type: service
    label: Caller services, region 1
    note: client lib buffers up to 40 IDs
  - id: lb
    type: load-balancer
    label: Internal L4 LB (gRPC)
  - id: idgen
    type: id-generator
    label: ID nodes, region 1
    note: 6 nodes, one worker ID each
  - id: etcd
    type: coordination
    label: "etcd: leases + ceilings, region 1"
  - id: svc-r2
    type: service
    label: Caller services, region 2
  - id: idgen-r2
    type: id-generator
    label: ID nodes, region 2
    note: own region code
  - id: etcd-r2
    type: coordination
    label: "etcd: leases + ceilings, region 2"
  - id: time
    type: third-party-api
    label: Regional NTP / PTP time servers
  - id: mon
    type: monitoring
    label: Clock offset and lease alerts
  - id: db
    type: sharded-db
    label: Postgres shards (BIGINT PKs)
edges:
  - from: client
    to: svc
    label: HTTPS
  - from: svc
    to: lb
    label: GetIds batch
  - from: lb
    to: idgen
  - from: idgen
    to: etcd
    label: claim + renew every 5 s
    style: dashed
  - from: svc
    to: db
    label: insert with ID
  - from: svc-r2
    to: idgen-r2
    label: GetIds batch
  - from: idgen-r2
    to: etcd-r2
    label: claim + renew every 5 s
    style: dashed
  - from: svc-r2
    to: db
    label: insert with ID
  - from: time
    to: idgen
    label: clock sync
    style: dashed
  - from: time
    to: idgen-r2
    label: clock sync
    style: dashed
  - from: idgen
    to: mon
    style: dashed
  - from: idgen-r2
    to: mon
    style: dashed
```

## Deep Dives

### Choosing an ID scheme

- **Central auto-increment (ticket server).** One table hands out numbers, often two servers with odd/even offsets for redundancy. Compact and ordered, but every ID is a call to a write-bound central database.
- **Range allocation.** Nodes take blocks of e.g. 10,000 numbers from a database row in one transaction and issue from memory, prefetching the next block early. Coordination drops 10,000×, but order holds only within a node: two nodes issue from different blocks at the same moment, so IDs do not track time.
- **UUIDv4.** 122 random bits, no coordination, but 128 bits breaks the BIGINT constraint, and random keys scatter inserts across B-tree pages.
- **UUIDv7 (RFC 9562).** 48-bit millisecond timestamp plus up to 74 random bits: time-ordered and coordination-free. The best default when 128-bit keys are acceptable; here they are not.
- **Random 64 bits.** A 50% collision chance arrives after about 1.18 × 2^32 ≈ 5.1B IDs, under 10 hours of our traffic.
- **Time + worker + sequence in 64 bits (Snowflake-style).** Fits BIGINT, k-sorted, no per-ID coordination. **The reference picks this.** Uniqueness then rests on unique worker IDs and a clock that never repeats a millisecond.

### Bit layout and sequence overflow

Every bit moved between fields trades lifetime, fleet size and per-node throughput. 40 time bits would last only 34.8 years. Coarser ticks stretch lifetime: 39 bits of 10 ms units last about 174 years, at the cost of coarser ordering and lower throughput per worker. Starting the epoch at 2026 rather than 1970 avoids wasting 56 years of range. Splitting the 10 worker bits into 3 region bits and 7 node bits lets each region allocate workers on its own.

If a node issues 4,096 IDs within one millisecond, it spins until the clock ticks. Capping a batch at 1,000 keeps one request from draining a millisecond; at 50 IDs/ms per node this is rare and costs under 1 ms.

The low 12 bits are the sequence, which is mostly 0 at low per-node rates, so sharding by `id mod 16` sends most rows to shard 0. Callers must hash the full ID before taking a modulus.

### Assigning worker IDs safely

A duplicated worker ID produces duplicate IDs silently, so this is the core correctness problem.

- **Static configuration.** Simple, but cloned images, autoscaling and copy-paste mistakes create duplicates.
- **Derived from IP or MAC.** 7 bits cannot represent an address space; truncation collides.
- **Kubernetes StatefulSet ordinals.** Unique per pod while the platform guarantees at most one pod per ordinal; reasonable for one cluster per region.
- **Leases in a coordination service (etcd or ZooKeeper).** **The reference.**

The node creates `/idgen/r1/workers/{n}` only if absent, bound to a 30 s lease, trying free numbers in random order. Every 5 s it refreshes the lease, then raises its ceiling to `now + 15 s` in a transaction guarded on the worker key still carrying its own lease ID, not its hostname, which a replacement pod can share. It never issues a timestamp past the last ceiling etcd confirmed, so if renewals fail it stops within 15 s, before the lease expires. A new holder waits until its clock passes the stored ceiling, so old and new holders' timestamps never overlap, even if the old node was paused past its lease or its clock ran fast. The price: an etcd outage longer than 10–15 s stops issuance in that region, which a 5-member etcd across three zones makes rare; uniqueness outranks availability.

### Clocks that move backwards

NTP step corrections, VM pauses and migrations, manual changes and leap-second handling can move the wall clock back. Reusing a millisecond with the same worker ID and sequence produces duplicates. Options:

- **Refuse:** return errors while `now < last_ts`; safe, and callers retry another node.
- **Wait:** sleep through small gaps (up to ~10 ms); mark the node unready on larger ones.
- **Logical clock:** use `max(now, last_ts)` and let sequence overflow advance it; never blocks, but IDs run ahead of real time under sustained skew.
- **Monotonic clock:** read wall time once at startup, then advance with the OS monotonic clock, which is never stepped backwards.

The reference anchors wall time at startup (after the ceiling wait) and advances by the monotonic clock, so in-process jumps cannot repeat a millisecond. A watchdog compares it with wall time; divergence above 100 ms drains the node, releases its worker ID, and restarts it through the normal claim path. Chrony is configured to slew rather than step after boot and to smear leap seconds.

## Key Points

```keypoints
- id: scheme-fits-constraints
  title: Scheme chosen against the stated constraints
  description: >
    Fits 64 bits, roughly time-ordered, no coordination per ID; rejects alternatives
    with reasons (UUIDs too large, random 64-bit collides by the birthday bound, a
    central counter bottlenecks).
  weight: 2
  signals: [id-generator]
- id: uniqueness-by-construction
  title: Uniqueness by construction
  description: >
    Each ID combines a timestamp, a unique generator identity and a per-tick sequence,
    so every node mints IDs locally with no shared state on the hot path.
  weight: 3
  signals: [id-generator]
- id: bit-budget-math
  title: Bit layout justified with numbers
  description: >
    Shows lifetime (2^41 ms ≈ 69 years from a custom epoch), worker count and per-tick
    throughput against the required scale, and keeps the sign bit clear.
  weight: 3
- id: unique-worker-ids
  title: Generator identities can never collide
  description: >
    Worker IDs come from leases in a strongly consistent store or another at-most-one
    mechanism; a node stops issuing before its identity can be reassigned.
  weight: 3
  signals: [coordination]
- id: clock-rollback
  title: Backward clock movement handled
  description: >
    Detects a clock behind the last issued timestamp and waits, refuses, or uses a
    monotonic or logical clock, so a millisecond is never reused.
  weight: 3
- id: sequence-overflow
  title: Sequence exhaustion within a tick
  description: >
    When the per-tick sequence runs out, the generator waits for the next tick
    instead of wrapping, and batch sizes are capped.
  weight: 2
- id: no-single-point-of-failure
  title: Highly available issuance
  description: >
    Several generator nodes per region behind a load balancer, region bits so regions
    never coordinate, client retries and buffering to hide brief outages.
  weight: 2
  signals: [load-balancer]
- id: ordering-and-usage-caveats
  title: Honest ordering and usage caveats
  description: >
    States that IDs are only k-sorted across nodes, sends them as strings to
    JavaScript clients, and shards by a hash of the ID rather than range or low bits.
  weight: 1
  signals: [sharded-db]
```

## Trade-offs and Alternatives

- **UUIDv7 or ULID** when 128-bit keys are acceptable: no worker IDs and no service, and a clock rollback costs ordering, not uniqueness.
- **Embedded generator library** in each service process: no network hop at all. Better with a bounded number of long-lived processes; thousands of autoscaled pods exhaust worker bits and spread clock risk across every host.
- **Range allocation from a database**: compact numbers and no clock dependency, when time ordering is not needed.
- **IDs generated inside a sharded database** (timestamp, logical shard ID and a per-shard sequence combined by a function at insert): no separate service when all writes go through that database.
- **StatefulSet ordinals** for worker IDs when the platform already guarantees one holder per identity.
- **A different bit split**, such as 13 worker bits and 9 sequence bits (8,192 workers, 512 IDs per ms each), for embedded generators.
- **A consensus-replicated sequencer per partition** when a strict total order is required (ledger entries, per-chat message order), accepting lower throughput per partition.

## Common Mistakes

- Random 64-bit IDs or hashes without the birthday-bound arithmetic.
- Ignoring clocks that move backwards.
- Worker IDs in static config files that cloned machines duplicate.
- Reassigning a worker ID the moment its previous holder disappears.
- Claiming global strict ordering; across nodes, order is only as good as clock sync.
- A single auto-increment database as the allocator: a bottleneck and a single point of failure.
- Sharding by `id mod N` on the low bits.
- Returning 64-bit IDs as JSON numbers.

## Follow-up Questions

- **How do you get the creation time from an ID?** `(id >> 22) + epoch` in milliseconds; this enables time-range queries and time-based partitioning without a separate column.
- **A region needs more than 128 workers. What changes?** Assign it a second unused region code (5 of 8 are free), doubling its workers without changing the layout.
- **Can these IDs appear in public URLs?** They leak creation time and rough volume and are enumerable. For public use, expose a keyed, reversible encoding of the ID or a separate random public ID.
- **etcd in a region is down for minutes. What happens?** Nodes stop at their ceilings within 15 s, client buffers last briefly, then callers fall back to a neighbouring region's ID service; IDs remain unique because the region bits differ, at the cost of ~70 ms latency.
- **How do you test uniqueness?** Property tests with a fake clock that stalls and jumps back under many threads, plus a canary that pulls IDs from every node and checks for duplicates.
- **How would you hit 10× the throughput?** Add nodes and enlarge batches; 1,024 workers × 4.096M/s ≈ 4B IDs/s, so the bits never limit.
