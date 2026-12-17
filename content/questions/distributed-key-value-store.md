---
slug: distributed-key-value-store
title: "Design a Distributed Key-Value Store"
difficulty: hard
category: infrastructure
tags: [consistent-hashing, replication, quorum, gossip, lsm-tree, conflict-resolution, anti-entropy, partitioning]
summary: Build a horizontally scalable, always-writable key-value store with tunable consistency, zone-aware replication and self-healing replicas.
timeLimitMinutes: 60
---

## Problem

Many of our services need a simple place to keep data by key: shopping carts, user sessions, preferences, per-user feature data, device state. Today each team runs its own database cluster, and the operational load is enormous.

Design a distributed key-value store that we would run as a shared platform. Clients put, get and delete values by key. The data will grow far beyond one machine, machines will fail every day, and the store must keep serving through all of it.

Focus on the storage system itself, not on an application that uses it.

## Clarifying Questions

- **How much data and traffic?** About 100 billion keys with values averaging 1 KB (maximum 1 MB). Peak 2M reads/s and 500k writes/s, roughly half that on average. Data roughly doubles every year.
- **Which operations are needed?** Get, put and delete by key, with an optional TTL. No range scans, secondary indexes or multi-key transactions.
- **Which matters more, availability or strong consistency?** Availability. Writes must succeed while nodes or a zone are down. Most callers want to read their own writes; some accept slightly stale data for lower latency. Let callers choose per request.
- **What should happen with concurrent writes to the same key?** Most teams are fine with last write wins. The cart team does not want concurrent "add item" calls to lose items. One team needs compare-and-set on single keys for rare updates.
- **What latency targets?** p99 under 10 ms for reads and writes inside the region; p50 around 1–2 ms.
- **Where is it deployed?** One region with three availability zones for now. Multi-region comes next year, so the design should not block it.
- **What durability is expected?** An acknowledged write must survive the loss of any node or any single zone.

## Functional Requirements

- `put(key, value, ttl?)`, `get(key)` and `delete(key)` on named tables.
- Per-request consistency level: ONE, QUORUM or ALL.
- Conflict handling per table: last-write-wins (default) or mergeable data types for sets and counters.
- Conditional write (compare-and-set) on a single key.
- TTL-based expiry.
- Add and remove nodes online.
- Range scans, secondary indexes and multi-key transactions (out of scope).
- Multi-region replication (out of scope for now, but the design must extend to it).

## Non-Functional Requirements

- **Availability:** 99.99% for reads and writes; writable with one node or one AZ down.
- **Latency:** p99 < 10 ms at QUORUM inside the region; p50 ~1–2 ms.
- **Scale:** 100B keys, ~110 TB logical today and doubling yearly; 2M reads/s and 500k writes/s at peak.
- **Durability:** 3 replicas in 3 AZs; writes acknowledged at QUORUM or ALL survive loss of any node or any single AZ (ONE trades this away for latency).
- **Consistency:** tunable. A QUORUM read after a completed QUORUM write returns that write or a newer one; all replicas converge eventually; compare-and-set is linearizable.
- **Elasticity:** adding a node moves only the data it takes over, throttled so latency targets hold.
- **Operability:** no central component on the request path; replicas heal themselves after failures.

## Capacity Estimation

Assumptions: 100B keys; key ~40 B, value ~1 KB, metadata ~30 B (timestamp, expiry, flags, lengths) → ~1.1 KB per record. Replication factor 3.

**Storage**
- Logical: 100B × 1.1 KB ≈ 110 TB.
- Replicated: × 3 = 330 TB.
- LSM overhead (leveled compaction space amplification plus temporary space during compactions) ~1.2× → ~400 TB on disk. Compression would reduce this; treat it as headroom.

**Nodes**
- Cap data at ~5 TB per node so a full rebuild (5 TB at ~500 MB/s ≈ 3 h) stays short.
- Each AZ holds one full replica: 400 TB ÷ 3 ≈ 133 TB per AZ ÷ 5 TB ≈ 27 nodes per AZ → 81 nodes.
- Node shape: 32 cores, 256 GB RAM, 4 × 3.84 TB NVMe (~15 TB raw). At ~5 TB of data the disks are a third full, leaving room for compaction and most of a year's growth before adding nodes.

**Request load at peak**
- Writes: 500k/s × 3 replicas = 1.5M replica writes/s ÷ 81 ≈ 18.5k/s per node.
- QUORUM reads: one data read plus one digest read per request → 4M replica reads/s ÷ 81 ≈ 49k/s per node.
- Coordination: 2.5M client requests/s ÷ 81 ≈ 31k/s per node.
- Write bandwidth: 18.5k × 1.1 KB ≈ 20 MB/s per node into the commit log; leveled compaction rewrites each byte ~10–30× (about 20× is typical), so ~400 MB/s of background disk writes per node at peak.

**Memory per node**
- Keys: 100B × 3 ÷ 81 ≈ 3.7B keys per node. Bloom filters at 10 bits per key (~1% false positives) ≈ 4.6 GB.
- Memtables ~4 GB, index samples ~2 GB, process heap ~16 GB; ~200 GB remains for the page cache, about 4% of the node's data. Access is skewed, so that holds most hot keys.

**Network**
- Client reads 2M × 1 KB = 2 GB/s, about as much again from data replicas back to coordinators, client writes ~0.55 GB/s, and replication 500k × 1.1 KB × 2 remote copies ≈ 1.1 GB/s: ~5.7 GB/s across the cluster, ~70 MB/s per node. Disk and compaction, not network, set the node count.

**Failure budget**
- A node down for 3 h at peak misses 18.5k writes/s × 10,800 s ≈ 200M writes ≈ 220 GB of hints, spread over the other 80 nodes (~2.7 GB each).

## API Design

```text
Client API (gRPC over TLS, token-aware client library)

Put(table, key, value, ttlSeconds?, consistency=QUORUM)      -> {timestamp}
Get(table, key, consistency=QUORUM)                          -> {value, timestamp} | NOT_FOUND
Delete(table, key, consistency=QUORUM)                       -> {timestamp}   writes a tombstone
CompareAndSet(table, key, expected: timestamp | value | ABSENT, newValue)
                                                             -> {applied, current}
CreateTable(name, replicasPerAz={a:1, b:1, c:1}, conflictMode=LWW | CRDT_SET | CRDT_COUNTER,
            defaultTtl?, tombstoneGraceSeconds=864000)

Internal, node to node

Mutate(key, value | tombstone, timestamp, expiry)            -> ack
Read(key, mode=DATA | DIGEST)                                -> record | hash(record)
GossipSyn(digests) / GossipAck(deltas, requests) / GossipAck2(deltas)
MerkleTree(tokenRange, depth)                                -> tree for anti-entropy repair
StreamRange(tokenRange)                                      -> SSTable sections (bootstrap, repair)
ReplayHints(targetNode)
```

- The client library caches the token map and sends each request to a replica of the key, which acts as coordinator. This saves a hop compared with a separate router tier.
- The returned `timestamp` is the version: it orders writes under last-write-wins and is what `CompareAndSet` can check against.
- Timeouts are ambiguous (the write may have landed on some replicas). Retrying a put or delete is safe because it writes the same value again, only with a newer coordinator timestamp; counter increments are not idempotent, so the library does not retry them automatically.

## Data Model

**Logical record:** table → key (bytes, ≤ 1 KB, typically under 100 B) → {value ≤ 1 MB, write timestamp (64-bit hybrid logical clock), expiry time, tombstone flag}. The token is a 64-bit Murmur3 hash of the key.

**Per storage node, one LSM tree per table**

| Structure | Location | Purpose |
|---|---|---|
| Commit log | NVMe, 32 MB append-only segments | Every mutation, group-committed; replayed after a crash; a segment is recycled once its memtable data is flushed |
| Memtable | RAM | Sorted map key → newest record; flushed to an SSTable at ~256 MB |
| SSTable data file | NVMe, immutable | Records sorted by token then key, in compressed 16 KB blocks with checksums |
| SSTable index + summary | NVMe + RAM | Key → block offset; a sampled summary kept in memory |
| Bloom filter | RAM | Skips SSTables that cannot contain the key |
| SSTable metadata | NVMe | Min/max timestamp, token range, tombstone counts, repaired-at marker |
| Hints | NVMe, one queue per target node | Mutations for a replica that was down, kept up to 3 h |

**Cluster topology** (a Raft-replicated log on three small dedicated nodes, one per AZ; cached by every storage node and client)

| Record | Fields |
|---|---|
| Node | nodeId, address, AZ, tokens[16], state (JOINING, NORMAL, LEAVING, REPLACING) |
| Ring epoch | epoch number, pending range movements |
| Table | name, replicas per AZ, conflict mode, default TTL, tombstone grace period |

An LSM tree on local NVMe fits a write-heavy workload of blind writes (no read before write). Topology changes are rare but must be agreed by everyone, so they go through a small consensus log instead of being negotiated by gossip; liveness, which changes constantly, stays with gossip.

## High-Level Design

**Write path** (QUORUM: N = 3, W = 2)
1. The client library hashes the key to a token and looks up its cached ring: the replicas are the next three distinct nodes clockwise from the token, one per AZ. It sends the request to the replica in its own AZ, which becomes the coordinator.
2. The coordinator stamps the write with a hybrid-logical-clock timestamp and sends the mutation to all three replicas in parallel, itself included.
3. Each replica appends to its commit log (group commit, fsync at most every 2 ms), inserts into the memtable and acknowledges.
4. After two acknowledgements the coordinator replies to the client. The third normally arrives a millisecond later; if that replica is down or times out, the coordinator stores a hint for it.

**Read path** (QUORUM: R = 2)
1. The coordinator sends a full data read to the replica with the lowest recent latency and a digest read to one other replica.
2. Each replica checks its memtable, then the SSTables whose Bloom filter may contain the key, and keeps the version with the highest timestamp.
3. If the digests match, the coordinator returns the value. If not, it fetches full records from both, returns the newest, and writes that version to the stale replica before answering (blocking read repair), so a later quorum read cannot return an older value.
4. If a replica has not answered within its own p99 latency, the coordinator sends the read to the third replica as well (speculative retry).

**Background paths**
- Gossip: every second each node exchanges heartbeat state with up to three random peers, and a phi-accrual failure detector on each node marks peers up or down for routing.
- Topology service: joins, decommissions and replacements are serialized through its Raft log; every change creates a new ring epoch that nodes and clients pick up.
- Hinted handoff replays stored hints when gossip reports the replica back.
- Anti-entropy repair compares Merkle trees per token range between replicas and streams only the slices that differ, finishing every range within the tombstone grace period.
- Compaction merges SSTables in the background; immutable SSTables are snapshotted to object storage for backup.
- Nodes export latency, pending hints and compaction backlog to monitoring.

```graph
title: Leaderless replicated key-value store (one key's replicas shown)
direction: LR
nodes:
  - id: client
    type: client
    label: Services with token-aware client
  - id: coordinator
    type: service
    label: Coordinator (role of any storage node)
    note: timestamps, quorum, speculative retry
  - id: node-a
    type: kv-store
    label: Storage node A, AZ-a
    note: commit log + memtable + SSTables
  - id: node-b
    type: kv-store
    label: Storage node B, AZ-b
  - id: node-c
    type: kv-store
    label: Storage node C, AZ-c
  - id: hints
    type: message-queue
    label: Hinted handoff queue (on coordinator)
  - id: gossip
    type: coordination
    label: Gossip + phi-accrual failure detector
    note: peer-to-peer, runs on every node
  - id: topology
    type: coordination
    label: Topology service (3-node Raft)
    note: ring membership, token ownership
  - id: repair
    type: worker
    label: Anti-entropy repair (Merkle trees)
  - id: compaction
    type: worker
    label: Leveled compaction
  - id: backup
    type: object-storage
    label: Object storage (SSTable snapshots)
  - id: monitoring
    type: monitoring
    label: Metrics (p99, hints, compaction backlog)
edges:
  - from: client
    to: coordinator
    label: get/put to local-AZ replica
  - from: topology
    to: client
    label: ring epoch + token map
    style: dashed
  - from: topology
    to: coordinator
    label: ring epoch
    style: dashed
  - from: coordinator
    to: node-a
    label: mutate / data read
  - from: coordinator
    to: node-b
    label: mutate / digest read
  - from: coordinator
    to: node-c
    label: mutate (third replica)
  - from: coordinator
    to: hints
    label: hint if replica down
    style: dashed
  - from: hints
    to: node-c
    label: replay on recovery
    style: dashed
  - from: node-a
    to: gossip
    label: heartbeats
    style: dashed
  - from: gossip
    to: coordinator
    label: up/down state
    style: dashed
  - from: repair
    to: node-a
    label: Merkle tree compare
    style: dashed
  - from: repair
    to: node-c
    label: stream differing slices
    style: dashed
  - from: compaction
    to: node-a
    label: merge SSTables
    style: dashed
  - from: node-a
    to: backup
    label: snapshots
    style: dashed
  - from: node-a
    to: monitoring
    label: metrics
    style: dashed
```

## Deep Dives

### Partitioning: consistent hashing with virtual nodes

The goal is to spread 100B keys evenly over 81 nodes, and when a node joins or leaves, to move only about 1/N of the data.

Options:
- **hash(key) mod N.** Going from 81 to 82 nodes keeps a key in place only when h mod 81 equals h mod 82, about 1.2% of keys; nearly everything moves. Rejected.
- **Consistent hashing with virtual nodes** (reference). Tokens live on a 64-bit ring and each physical node owns 16 tokens. A key belongs to the first token clockwise from its hash; its replicas are that owner plus the next nodes clockwise, skipping any node in an AZ already used, so each AZ holds exactly one copy. A joining node takes 16 small ranges from about 16 different nodes, so roughly 1/82 of the data moves and it streams from many sources in parallel. New tokens are chosen by an allocation algorithm that splits the most loaded ranges rather than at random, which keeps per-node ownership within a few percent using only 16 tokens.
- **Many fixed partitions with a placement map** (for example 8,192 equal hash ranges, each assigned to 3 nodes). Balancing means moving whole partitions, per-partition files make streaming and repair simple, and a hot partition can be split. It requires an authoritative placement map, which is cheap here because the topology service already exists. Equally valid; it becomes the better choice past a few hundred nodes or when hot ranges need splitting.
- **Range partitioning on the key** (ordered ranges that split as they grow). Enables scans, which are out of scope, and sequential keys concentrate writes on one range.

**Why 16 tokens, not 256.** With hundreds of tokens per node, nearly every pair of nodes in different AZs shares some range, so any two simultaneous failures make a few ranges lose quorum, and repair has to coordinate with almost every peer. Fewer tokens shrink that overlap and the number of ranges to repair, while the allocation algorithm keeps the balance that randomness alone would not.

**Topology changes.** A joining node registers in the topology log as JOINING with its tokens. While it streams, coordinators send writes for the affected ranges to both the old and the new owners, so nothing written during the move is missed. When streaming finishes, the node becomes NORMAL in a new ring epoch and the old owners drop the ranges after cleanup. Serializing changes through Raft prevents two concurrent joins from computing overlapping ownership, a class of bugs gossip-only membership suffers from. A coordinator that sees a request tagged with a stale ring epoch forwards it and returns the new epoch to the client.

### Replication and tunable quorums

Each key has N = 3 replicas, one per AZ. R and W are chosen per request:

| Level | W / R | Guarantee | Use |
|---|---|---|---|
| QUORUM / QUORUM | 2 / 2 | R + W > N: every read quorum overlaps every write quorum, so a read returns the latest completed write | Default |
| ONE / ONE | 1 / 1 | Fastest and most available; reads may be stale | Caches, metrics, idempotent re-computable data |
| ONE write, QUORUM read | 1 / 2 | No overlap guarantee | Rarely sensible |
| ALL | 3 | Fails if any replica is down | Almost never |

At W = 2 the write latency is the second-fastest of three replicas, so one slow node does not hurt p99; cross-AZ round trips are about 1 ms, leaving most of the 10 ms budget for disk and queueing.

Caveats an interviewer will probe:
- **Quorum is not linearizability.** A write that reached one replica before its coordinator crashed is neither failed nor visible: one reader may see it and the next may not. Blocking read repair makes reads monotonic once a reader has seen a value, but readers racing an in-flight write can still disagree. Linearizable operations need consensus.
- **Sloppy quorum.** The original Dynamo design let writes land on substitute nodes outside the key's replica set during failures, maximizing write availability but breaking the R + W > N overlap. The reference uses strict quorums over the real replicas; hints do not count toward W. With one replica per AZ, losing a whole AZ still leaves two real replicas, so strict QUORUM stays available.
- **Tail latency.** Replica choice by recent latency, speculative retries at the replica's p99, and avoiding replicas that report a large compaction backlog keep p99 under 10 ms when one node is slow.

**Compare-and-set.** Requests that must be linearizable run a Paxos round per key among its three replicas: prepare with a ballot, read the current value, propose, then commit. That is about four round trips (4–6 ms in-region), and contention on one key causes retries. Only `CompareAndSet` pays this cost. Mixing plain LWW writes with CAS on the same key defeats the guarantee, so a table opts in and routes all its writes through Paxos. The alternative, a Raft leader per range, makes every operation linearizable and CAS cheap, but a leader failure makes the range unwritable for an election timeout of 1–3 s, which conflicts with the always-writable requirement.

### Conflict resolution, clocks and deletes

Concurrent writes to one key from different coordinators happen in normal operation (two app servers updating the same session) and during partitions.

Options:
- **Last-write-wins by timestamp** (default). Every version carries a 64-bit timestamp, and replicas, read repair and compaction keep the highest. No client logic and constant metadata. The risk is clock skew: a coordinator whose clock runs 50 ms fast makes its writes beat later writes from other nodes. Mitigations: hybrid logical clocks (physical time plus a counter; a node never issues a timestamp lower than one it has seen), tight time sync with alerts above a few milliseconds of skew, and refusing to coordinate when local skew exceeds a bound. LWW still silently drops one of two truly concurrent writes, which is fine for sessions and preferences.
- **Version vectors with siblings** (the original Dynamo approach). Each version carries (node, counter) pairs; versions where neither vector dominates are concurrent and both are kept as siblings for the client to merge on the next read. Nothing is lost, but every client must implement merging, vectors grow with the number of coordinators unless bounded (dotted version vectors keyed by replica), and naive merges bring deleted cart items back.
- **CRDTs** (reference for the cart team). The table declares a mergeable type: an observed-remove set, a counter, or a map of LWW registers. Replicas merge deterministically without coordination, so two concurrent "add item" calls both survive, and a remove only cancels the adds it observed. Costs: per-element metadata and a limited set of operations.
- **Compare-and-set** for the team that needs strict read-modify-write, serialized per key by Paxos as above.

The reference uses LWW with hybrid logical clocks by default, CRDT types for tables that need merges, and CAS where a single serialized update is required.

**Deletes and tombstones.** A delete writes a tombstone with a timestamp; data is never removed in place. If one replica missed the delete and the others purged their tombstone, repair would copy the old value back, resurrecting deleted data. So tombstones are kept for a grace period (10 days by default), every token range must be fully repaired within that period, and compaction purges a tombstone only after it expires. TTL records turn into tombstones at expiry, and time-bucketed compaction drops whole expired files. Workloads that delete heavily, such as a queue built on the store, pile up tombstones that slow reads; the platform warns on high tombstone-per-read ratios.

### Failure detection, hinted handoff and anti-entropy

Failures arrive on three timescales and need different tools.

**Detection: gossip with phi accrual.** Each node keeps (generation, heartbeat version, state) for every peer. Once per second it sends digests to up to three random peers, and both sides exchange whatever is newer. Information reaches all 81 nodes in O(log N) rounds, a few seconds. Instead of a fixed timeout, a phi-accrual detector models the arrival intervals of each peer's heartbeats and marks it down when the suspicion level crosses a threshold, which tolerates GC pauses and network jitter without flapping. "Down" only changes routing; ownership changes only through the topology service when a node is declared permanently gone. Central heartbeats to a coordination service would also work at 81 nodes; gossip avoids a single hot spot and keeps working if that service is unreachable.

**Short outages (seconds to hours): hinted handoff.** The coordinator stores a mutation for a down replica as a hint and replays it when gossip shows the replica up, throttled so the recovering node is not flooded. With a 3 h window a down node accumulates ~220 GB of hints across the cluster at peak, ~2.7 GB per coordinator. Hints are best-effort: the coordinator holding them can fail too, so they shorten the inconsistency window but do not guarantee convergence.

**Read repair** fixes divergence for keys that are read, as described in the read path.

**Anti-entropy repair** covers everything else: cold keys, lost hints, restored disks. For each token range the replicas build Merkle trees over their data; comparing roots and descending only into subtrees whose hashes differ finds divergent slices with little traffic, and only those slices are streamed. A node holds ~4.9 TB across 48 range replicas (16 tokens × 3), about 100 GB each; a tree with 2^15 leaves puts ~3 MB under each leaf, so one bad key costs a ~3 MB transfer, not 100 GB. Building trees means reading the data, so repair is incremental: SSTables already repaired are marked and excluded, and a scheduler rolls through ranges so each completes well within the 10-day tombstone grace period.

**Permanent failure.** A replacement node takes over the dead node's tokens (recorded in the topology log as REPLACING) and streams each range from the surviving replicas, about 5 TB from dozens of peers in parallel; throttled at ~500 MB/s inbound it finishes in roughly 3 h. During that time the affected ranges run on two replicas, and QUORUM still succeeds.

### Storage engine: LSM tree and compaction

Each node handles ~18.5k replica writes/s (blind writes, no read needed) and ~49k replica reads/s at peak, within a 10 ms p99 end to end.

Options:
- **B-tree with in-place pages.** A read follows one root-to-leaf path, usually one disk read with upper levels cached. Every write dirties a 4–16 KB page for a ~1 KB record and also goes to a write-ahead log, causing random writes, page splits and fragmentation. Strong for read-heavy, update-in-place workloads; weaker for our write rate.
- **LSM tree** (reference). Writes append to the commit log and go into the memtable; full memtables flush as immutable sorted SSTables. Reads check the memtable, then SSTables from newest to oldest, and Bloom filters skip ~99% of files that do not hold the key. Immutable files make snapshots (hard links), streaming, checksumming and Merkle-tree building simple.

The real decision is the compaction strategy:
- **Size-tiered:** merge files of similar size. Lowest write amplification, but one key can be spread across many files (more reads per lookup), and big merges need up to 2× space temporarily.
- **Leveled** (reference default): each level is 10× larger than the previous and its files do not overlap, so a point read touches at most one file per level, in practice one or two disk reads after Bloom filters. Space amplification is ~1.1×; write amplification is ~10–30×.
- **Time-window:** for write-once data with TTLs, compact within time buckets and drop whole files when they expire.

**Cost check for leveled compaction.** At average load a node takes ~10 MB/s of replica writes; with ~20× write amplification that is ~200 MB/s of compaction writes, about 17 TB/day on 15 TB of NVMe, roughly 1.1 drive writes per day. That rules out read-optimized SSDs rated well below 1 drive write per day; the reference buys mixed-use drives and lets write-heavy tables choose size-tiered. For values above a few KB, key-value separation (values in their own log, only keys and pointers compacted) cuts write amplification sharply.

**Commit log durability.** Group commit with an fsync at most every 2 ms adds about 1 ms on average and guarantees an acknowledged write is on disk on two nodes in different AZs. Periodic fsync (every few seconds) is cheaper and relies on replicas failing independently; it is offered per table for caches.

```graph
title: Write path inside one storage node
direction: LR
nodes:
  - id: mutation
    type: service
    label: Mutation from coordinator
  - id: commit-log
    type: kv-store
    label: Commit log (append, group fsync)
  - id: memtable
    type: cache
    label: Memtable (sorted, in RAM)
  - id: l0
    type: kv-store
    label: SSTables L0 (flushed)
  - id: compactor
    type: worker
    label: Leveled compaction
  - id: levels
    type: kv-store
    label: SSTables L1..L4 (non-overlapping)
edges:
  - from: mutation
    to: commit-log
    label: append
  - from: mutation
    to: memtable
    label: insert
  - from: memtable
    to: l0
    label: flush at 256 MB
    style: dashed
  - from: l0
    to: compactor
    style: dashed
  - from: compactor
    to: levels
    label: merge, drop old versions
    style: dashed
```

## Key Points

```keypoints
- id: hash-partitioning-minimal-movement
  title: Partitioning that moves little data when nodes change
  description: >
    Keys are hashed onto a ring with virtual nodes, or onto many fixed partitions,
    so load is even and adding or removing a node moves only about 1/N of the data;
    plain hash mod N is rejected.
  weight: 3
- id: zone-aware-replication
  title: N-way replication with replicas in different failure domains
  description: >
    Each key is stored on 3 nodes chosen deterministically from the ring or a
    placement map, one per availability zone, so any node or zone can fail
    without data loss or unavailability.
  weight: 3
- id: tunable-quorum-consistency
  title: Tunable consistency with read and write quorums
  description: >
    Per-request R and W, with R + W > N for read-your-writes and lower levels for
    latency-sensitive callers; acknowledges that quorums alone are not
    linearizable and that compare-and-set needs consensus.
  weight: 3
- id: write-optimized-storage-engine
  title: Per-node storage engine matched to the workload
  description: >
    A per-node engine such as an LSM tree (commit log, memtable, immutable sorted
    files, Bloom filters, compaction) for high write rates, with the compaction
    strategy and its write and space amplification justified; a B-tree is
    acceptable if its costs are addressed.
  weight: 3
  signals: [kv-store]
- id: conflict-resolution-versioning
  title: Versioning and conflict resolution for concurrent writes
  description: >
    A defined rule for concurrent updates: timestamps with last-write-wins (and
    the clock-skew risk), version vectors with client merges, or mergeable data
    types; deletes as tombstones kept long enough to prevent resurrection.
  weight: 2
- id: decentralized-failure-detection
  title: Membership and failure detection without a single point of failure
  description: >
    Nodes learn liveness through gossip or heartbeats with an adaptive detector;
    a temporarily unreachable node only changes routing, while ownership changes
    are serialized and versioned.
  weight: 2
  signals: [coordination]
- id: temporary-failure-handling
  title: Staying writable and fast through temporary failures
  description: >
    Writes meant for a down replica are kept as hints and replayed when it
    returns; reads repair stale replicas; speculative retries hide slow replicas
    from p99.
  weight: 2
- id: anti-entropy-repair
  title: Background anti-entropy so replicas converge
  description: >
    Replicas compare Merkle trees (or equivalent range digests) and stream only
    differing slices, on a schedule shorter than the tombstone grace period.
  weight: 2
- id: elastic-scaling-rebalancing
  title: Online scaling with throttled data streaming
  description: >
    New nodes take over ranges while old owners keep serving, writes go to both
    during the move, streaming is throttled to protect latency, and data per node
    is bounded so rebuilds finish in hours.
  weight: 2
- id: capacity-and-hot-keys
  title: Capacity math and hot-key handling
  description: >
    Node count derived from replicated storage and per-node request rates, memory
    for Bloom filters and page cache, and a plan for hot keys such as short-lived
    caching, request coalescing or spreading reads over replicas.
  weight: 1
  signals: [cache]
```

## Trade-offs and Alternatives

- **Leader-based replication per range** (Raft or Multi-Paxos per range, as in Spanner-, TiKV- or CockroachDB-style stores): linearizable reads and writes, cheap compare-and-set, no conflicts to resolve, and followers catch up from the log, so far less repair machinery. Costs: every write goes through the range leader, and a leader failure makes the range unwritable for 1–3 s. Better when correct concurrent updates matter more than always-writable.
- **Fixed partitions or splitting tablets with a placement service** instead of virtual nodes: easier balancing, hot ranges can be split, simpler per-partition repair and streaming. Better at hundreds of nodes or with skewed load.
- **Ordered range partitioning with automatic splits:** the right choice if range scans become a requirement; it must guard against sequential-key hotspots, for example by hashing a key prefix.
- **Heartbeats to a central coordination service** (ZooKeeper or etcd) instead of gossip: simpler to reason about at ~100 nodes; gossip scales further and keeps working when that service is unreachable.
- **B-tree storage engine:** valid for read-dominated tables with modest write rates; lower read amplification, predictable latency and no compaction debt.
- **Version vectors with sibling values** instead of LWW: valid when clients can merge; no concurrent update is lost.
- **Chain replication:** strong consistency with reads served by the tail and high throughput; needs a configuration master, and a failed node stalls its chain until reconfigured.
- **Replicated in-memory store with persistence** (Redis Cluster-like): better when data fits in RAM and sub-millisecond latency matters; at 110 TB logical it is very expensive.

## Common Mistakes

- Partitioning with hash mod N, so every scaling event reshuffles almost all data.
- Claiming strong consistency from R + W > N alone, or using R = 1 and W = 1 while promising read-your-writes.
- Ignoring concurrent writes, or using wall-clock last-write-wins without discussing clock skew.
- Deleting data in place, which repair later resurrects, or keeping tombstones forever.
- Choosing replicas as adjacent ring nodes without zone awareness, so one AZ outage loses quorum for many keys.
- Relying on hinted handoff alone, with no anti-entropy repair for keys that are never read.
- Putting a central metadata lookup on every request instead of caching the ring in clients and nodes.
- Packing 50 TB onto each node, so a rebuild takes days and ranges stay under-replicated.

## Follow-up Questions

- **How would you extend this to three regions?** Replicate per region (3 replicas in each, 9 total), use LOCAL_QUORUM so requests wait only for in-region replicas, and replicate across regions asynchronously, with the coordinator forwarding one copy per remote region. LWW or CRDT merge handles cross-region conflicts; EACH_QUORUM is available for rare writes that must be durable everywhere, and cross-region compare-and-set pays several cross-region round trips (hundreds of milliseconds) for its Paxos phases.
- **One key receives 300k reads/s. What do you do?** Three replicas cannot absorb it. Cache that key on coordinators or in the client library for a short TTL (say 1 s) with request coalescing so one miss hits storage, and serve it at consistency ONE from any replica. For a hot write key, split it into sub-keys (sharded counters) and merge on read.
- **How do you back up and restore to a point in time?** Snapshot SSTables with hard links (they are immutable), upload them incrementally to object storage, and archive commit log segments. Restore loads the snapshot into a cluster with the same token layout and replays archived commit logs up to the target time.
- **How would you add range queries later?** Make the key composite: a partition key that is hashed for placement plus a sort key ordered within the partition, which gives scans within one partition (the wide-column model). Global ordered scans require range partitioning.
- **A node's disk is at 90%. What went wrong and what do you do?** Likely compaction falling behind, a tombstone buildup, oversized partitions or unbalanced token ownership. Throttle that node's incoming streams, add nodes or rebalance tokens, fix the compaction backlog, and alert at 60–70% so there is room for compaction.
- **How do you detect silent data corruption?** Every SSTable block has a checksum verified on read and during compaction and repair; a mismatch quarantines the file, the node serves from other SSTables or replicas, and repair restores the range from healthy replicas.
- **How do you remove a node safely?** Mark it LEAVING in the topology log; its ranges stream to their new owners while it still serves, writes go to both, and only after streaming completes does a new ring epoch drop it.
