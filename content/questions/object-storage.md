---
slug: object-storage
title: "Design Object Storage (S3)"
difficulty: hard
category: infrastructure
tags: [storage, durability, erasure-coding, replication, metadata, consistency, multipart-upload, partitioning]
summary: Build an exabyte-scale object store with a partitioned metadata index, erasure-coded placement, 11-nines durability and multipart upload.
timeLimitMinutes: 60
---

## Problem

Design an object storage service like Amazon S3. Customers create buckets and store objects in them by key: anything from a few bytes of JSON to multi-terabyte video files and database backups. They read objects back, list them by prefix and delete them.

The service is multi-tenant and is the storage layer underneath many other systems, so losing data is the worst possible failure. It must keep working when disks, servers and even an entire data center fail.

You are building the store itself, not an application on top of one. Assume we run our own hardware in one region.

## Clarifying Questions

- **What scale are we designing for?** About 1 EB of stored data and 10 trillion objects in the region, growing about 50% per year.
- **What does the traffic look like?** About 2M requests/s on average and 5M at peak: roughly 70% GET/HEAD, 15% PUT, 10% LIST and 5% DELETE.
- **How big are objects?** Heavily skewed: the median is about 16 KB, the mean about 100 KB, the maximum 5 TB. A single PUT may carry up to 5 GB; larger objects must use multipart upload.
- **What durability and availability are expected?** 99.999999999% (11 nines) annual durability per object and 99.99% availability. Losing an entire availability zone must not lose data and should not stop reads or writes.
- **What consistency do clients get?** Strong: after a successful PUT or DELETE, every subsequent GET, HEAD and LIST reflects it.
- **What features are in scope?** Buckets, PUT, GET with byte ranges, HEAD, DELETE, LIST with prefix and delimiter, multipart upload, optional versioning and conditional writes. Lifecycle tiering, cross-region replication, event notifications and query-in-place are out of scope.
- **What hardware do we have?** One region with three availability zones (AZs). Storage servers hold 60 × 30 TB HDDs each; NVMe servers are available for metadata.

## Functional Requirements

- Create, delete and list buckets; bucket names are unique.
- PUT an object (up to 5 GB in one request), GET it (whole or byte range), HEAD it, DELETE it.
- LIST objects in a bucket by prefix, with an optional delimiter that groups keys into common prefixes, paginated.
- Multipart upload: initiate, upload parts in parallel (up to 10,000 parts), complete, abort; objects up to 5 TB.
- Optional per-bucket versioning: every PUT creates a version; DELETE adds a delete marker.
- Conditional writes: create only if absent, or replace only if the current ETag matches.
- Authentication with signed requests and authorization with account and bucket policies.
- Storage-class tiering, lifecycle rules, cross-region replication, event notifications (out of scope).

## Non-Functional Requirements

- **Durability:** 11 nines annual per object. An acknowledged write is never lost; silent corruption is detected and repaired.
- **Availability:** 99.99% for reads and writes; keeps serving through the loss of an entire AZ. Data survives an AZ loss plus one more failure.
- **Consistency:** strong read-after-write and list-after-write; an overwrite is atomic (readers see the old or the new object, never a mix).
- **Latency:** small-object GET time-to-first-byte p99 < 100 ms; small PUT p99 < 200 ms; large-object throughput scales with parallel range reads and parts.
- **Scale:** 10T objects, 1 EB growing to 1.5 EB within a year, 5M requests/s peak, no hard limit on objects per bucket.
- **Cost:** raw storage overhead about 1.7× for the bulk of data, not 3×.

## Capacity Estimation

**Requests at peak (5M/s).** GET/HEAD 3.5M/s, PUT 750K/s, LIST 500K/s, DELETE 250K/s.

**Bandwidth.** Ingest: 2M × 15% = 300K PUT/s × 100 KB ≈ 30 GB/s average, 75 GB/s at peak (600 Gbps). Egress: 1.4M GET/s × 100 KB ≈ 140 GB/s average, 350 GB/s at peak (2.8 Tbps). Daily ingest ≈ 30 GB/s × 86,400 ≈ 2.6 PB/day; with deletes and overwrites, net growth is about 1.4 PB/day (0.5 EB/year).

**Raw capacity.** 1 EB with RS(9,6) erasure coding (1.67×) = 1.67 EB. Recent data kept 3-way replicated for about 3 days adds ~10 PB. With 20% free headroom: 1.68 / 0.8 ≈ 2.1 EB raw → 2.1 EB / 30 TB ≈ 70,000 drives → ~1,170 storage servers, ~390 per AZ.

**Disk IOPS sanity check.** 70,000 HDDs × ~120 random IOPS ≈ 8.4M IOPS. Peak small GETs need about 3.5M IOPS (one seek each, because the index stores the exact offset), PUTs are sequential appends, and background work is mostly sequential. This leaves headroom only if hot objects are cached and no read path needs more than one seek in the normal case, which shapes the design.

**Failures.** At a 1% annual failure rate, 70,000 drives lose ~700 per year, about 2 per day. A failed drive holds ~24 TB; rebuilding it with RS(9,6) reads 9 × 24 TB ≈ 216 TB. With a 20 GB/s repair budget that takes ~3 hours.

**Metadata.** Per object ~400 B (key ~100 B, version, size, ETag, checksum, timestamps, ~32 B locator, user metadata, flags). 10T × 400 B ≈ 4 PB, ×3 replicas = 12 PB on NVMe. At ~21 TB used per node, ~570 metadata nodes. At ~20 GB per partition that is 200K partitions, ~1,050 partition replicas per node.

**Metadata load.** Writes ≈ 1M/s at peak (PUT, DELETE, part records), each a consensus commit replicated to 3 AZs: 3M replica writes/s / 570 nodes ≈ 5K/s per node. Reads ≈ 4M/s point lookups and LIST pages, served by partition leaders.

**Front-ends.** 3.4 Tbps of client traffic at ~25 Gbps usable per server (data passes in and out) needs ~140 servers; 5M requests/s at ~20K requests/s per server needs ~250. Run ~400 across 3 AZs to survive an AZ loss.

## API Design

```http
PUT    /{bucket}                                   create bucket
PUT    /{bucket}/{key}                             body ≤ 5 GB
       headers: x-checksum-crc32c, If-None-Match: * | If-Match: <etag>
  → 200 {ETag, VersionId} | 412 Precondition Failed
GET    /{bucket}/{key}?versionId=..                Range: bytes=0-1048575
  → 200 | 206 + bytes, ETag, checksum
HEAD   /{bucket}/{key}                             → metadata only
DELETE /{bucket}/{key}?versionId=..                → 204 (delete marker if versioned)
GET    /{bucket}?prefix=logs/&delimiter=/&max-keys=1000&continuation-token=..
  → {Contents: [...], CommonPrefixes: [...], NextContinuationToken}
POST   /{bucket}/{key}?uploads                     → {UploadId}
PUT    /{bucket}/{key}?uploadId=..&partNumber=N    body 5 MB–5 GB → {ETag}
POST   /{bucket}/{key}?uploadId=..                 body: [{PartNumber, ETag}, ...]
  → {ETag: "<md5 of part md5s>-N", VersionId}
DELETE /{bucket}/{key}?uploadId=..                 abort the upload
```

- Every request is signed: an HMAC over the canonical request with the account's secret key, verified by the front-end. Requests use `bucket.region` host names resolved by DNS.
- Clients send a checksum (CRC32C or SHA-256) with the body; the object is committed only if the server computes the same value.
- The continuation token is an opaque, encrypted "last key returned", so pagination survives partition splits.

## Data Model

**Bucket registry** (in the coordination service's strongly consistent store; low QPS): `bucket_name → bucket_id, owner_account, created_at`, unique by name. **Bucket config** (`bucket_id → versioning, policy, encryption settings`) is read on every request, so front-ends cache it and receive change notifications.

**Object index**: an ordered key-value store, range-partitioned, each partition replicated with Raft across 3 AZs on NVMe (an LSM engine such as RocksDB).

| Key (sorted) | Value |
|---|---|
| (bucket_id, object_key, version_ts descending) | version_id, is_delete_marker, size, etag, checksum, content_type, user_metadata, created_at, locator |

The locator is either `{extent_id, offset, length}` for single-part objects or a reference to a part manifest for multipart objects. Versions sort newest first, so "latest version" is one seek; an unversioned bucket keeps one version per key.

**Multipart state**, in a separate column family that shares the index's key ranges, so it lives in the same partition as the target key: `uploads (bucket_id, object_key, upload_id) → initiated_at, owner` and `parts (bucket_id, object_key, upload_id, part_number) → size, etag, checksum, locator`.

**Extent map** (owned by the Extent Manager, its own Raft-replicated store partitioned by extent_id): `extent_id → state (open / sealed / erasure-coded), length, replica set or 15 fragment locations, live_bytes, created_at`.

**Storage nodes**: large append-only extent files on each HDD. Each record is `[header: object hash, version, length, CRC32C][bytes]`. Millions of small objects share one extent, so there is no file or inode per object.

The key design choice is the **indirection**: the index maps keys to (extent, offset), and only the Extent Manager maps extents to disks. Repair, rebalancing and re-encoding move fragments by updating one extent record, without touching any of the trillions of index rows.

## High-Level Design

**Small PUT (≤ 16 MB).**

1. DNS resolves the bucket endpoint to load balancers in all three AZs; any front-end can serve any request.
2. The front-end verifies the signature (secret keys cached), evaluates IAM and bucket policy (cached), and reads the bucket config.
3. It streams the bytes to the primary of an open extent: a 3-replica set with one replica per AZ, chosen by the Extent Manager. The primary assigns the offset, appends, and forwards to the two secondaries; it acks once all three have persisted the record. If a replica is slow or down, the extent is sealed at its last good offset and the append is retried on a fresh extent. The front-end computes CRC32C and MD5 while streaming and rejects the request if the client's checksum does not match.
4. The front-end sends a put-version command to the Raft leader of the index partition that owns the key, found through the partition map it caches from the coordination service. The leader checks conditions (If-None-Match, If-Match), assigns a version ID, and commits once 2 of 3 replicas have the entry. Only then does the client get 200. This commit is the moment the object exists.

**PUTs and multipart parts larger than 16 MB** are erasure-coded inline: the front-end cuts the stream into stripes, computes RS(9,6) parity and writes 15 fragments in parallel to 15 nodes (5 per AZ), then commits the index entry the same way.

**GET.** Index lookup at the partition leader → locator → extent location (cached; sealed extents rarely move) → read the byte range from one replica, or from the data fragment that holds it (occasionally two), verifying the CRC. If a node does not answer within ~p95 latency, the front-end hedges: it reads another replica or reconstructs the range from 9 other fragments. Hot versions are served from a front-end cache.

**LIST** scans the partition(s) covering the prefix in key order at the leader, folds keys into common prefixes when a delimiter is given, and returns up to 1,000 entries plus a continuation token.

**DELETE** commits a delete marker (versioned bucket) or a tombstone. Bytes are reclaimed later.

**Background.**

- **EC workers** take sealed extents older than ~3 days, read one replica, compute RS(9,6) and write 15 fragments across the AZs, update the extent map, then delete the replicas.
- **Repair and scrub workers** rebuild fragments that the Extent Manager or the independent durability auditor reports missing, and read every byte every ~2 weeks to catch silent corruption.
- **GC and compaction workers** consume the index change log. Each superseded or deleted version reduces its extent's live bytes. Extents below ~50% live are compacted: live records are copied to new extents, index locators are updated with compare-and-set, and the old extent is retired after a hold period.

```graph
title: Object storage reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: SDKs / CLI / Services
  - id: dns
    type: dns
    label: DNS (bucket.region endpoints)
  - id: lb
    type: load-balancer
    label: Load Balancers (per AZ)
  - id: fe
    type: app-server
    label: API Front-end Fleet
    note: sig check, streaming, stateless
  - id: iam
    type: auth-service
    label: IAM & Bucket Policy
  - id: cache
    type: cache
    label: "Front-end cache: configs, maps, hot data"
  - id: index
    type: sharded-db
    label: Object Index (range partitions)
    note: Raft x3 AZ, NVMe, LSM
  - id: coord
    type: coordination
    label: "Coordination: partition map, leases, buckets"
  - id: extent
    type: service
    label: Extent Manager / Placement
  - id: storage
    type: object-storage
    label: Storage Nodes (HDD extents, 3 AZs)
    note: replicated or RS(9,6) fragments
  - id: ec
    type: worker
    label: Erasure-Coding Workers
  - id: repair
    type: worker
    label: Repair & Scrub Workers
  - id: audit
    type: monitoring
    label: Durability Auditor / Fleet Health
  - id: log
    type: event-stream
    label: Index Change Log
  - id: gc
    type: worker
    label: GC & Compaction Workers
edges:
  - from: client
    to: dns
    label: resolve
  - from: client
    to: lb
    label: HTTPS, signed
  - from: lb
    to: fe
  - from: fe
    to: iam
    label: authorize
  - from: fe
    to: cache
  - from: fe
    to: index
    label: lookup / commit
  - from: fe
    to: extent
    label: allocate / locate
  - from: fe
    to: storage
    label: stream bytes
  - from: fe
    to: coord
    label: partition map, buckets
  - from: index
    to: coord
    label: leader leases
  - from: storage
    to: extent
    label: heartbeats
    style: dashed
  - from: ec
    to: storage
    label: replicas → RS(9,6)
    style: dashed
  - from: ec
    to: extent
    style: dashed
  - from: repair
    to: extent
    label: lost fragments
    style: dashed
  - from: repair
    to: storage
    label: rebuild, scrub
    style: dashed
  - from: storage
    to: audit
    label: fragment inventory
    style: dashed
  - from: audit
    to: repair
    label: under-protected extents
    style: dashed
  - from: index
    to: log
    label: committed changes
    style: dashed
  - from: log
    to: gc
    style: dashed
  - from: gc
    to: extent
    label: live bytes
    style: dashed
  - from: gc
    to: storage
    label: compact
    style: dashed
  - from: gc
    to: index
    label: relocate (CAS)
    style: dashed
```

## Deep Dives

### The metadata index: partitioning, LIST and hot keys

The index holds 10T entries (4 PB), takes ~1M writes/s and ~4M reads/s at peak, must be linearizable per key, and must list keys by prefix in order.

1. **Relational database sharded by bucket.** Familiar, but a single bucket can hold hundreds of billions of objects and receive a large share of traffic, so one shard per bucket cannot hold it. Sharding inside a bucket brings us to option 3 anyway.
2. **Hash-partitioned key-value store on (bucket, key).** Load spreads evenly and hot spots are rare. But LIST by prefix has to query every partition of the bucket and merge-sort the results, which is expensive for large buckets. A separate ordered index maintained asynchronously makes LIST lag behind writes, which breaks list-after-write.
3. **Range-partitioned ordered store with consensus per range (reference).** Keys are sorted by (bucket, key, version). A LIST touches one or a few adjacent partitions. Each partition is a Raft group with one replica per AZ; a partition map in the coordination service tells front-ends which partition owns which key range. Front-ends cache the map; a request to the wrong node returns "not owner" and triggers a refresh.

**Splitting.** A partition splits when it exceeds ~20 GB or sustains more than its budget (a few thousand writes/s or ~10K reads/s) for a few minutes. Load-based splits pick the key that halves recent traffic, and the new half moves to a less loaded node through a Raft membership change. Cold, small adjacent ranges merge. Many small buckets share one partition.

**Sequential keys** are the classic failure: keys like `logs/2026-12-18T10:00:01...` send every new write to the rightmost partition, and splitting only helps keys that are already written. Mitigations, in order: split proactively at the tail, return 503 "slow down" so well-behaved clients back off, and advise customers to put a high-cardinality component early in the key. A per-bucket hashed-key mode is possible but gives up ordered LIST for that bucket.

**Delimiter LIST without scanning everything.** For `prefix=logs/ delimiter=/`, when the scan meets `logs/2026/a.gz`, it emits the common prefix `logs/2026/` and seeks directly past the end of that range instead of scanning millions of keys underneath it. A page of 1,000 entries therefore costs at most about 1,000 seeks.

**Why not store small objects inline in the index?** It saves a disk read, but puts object bytes on NVMe replicated 3×. Inlining the ~5T objects under 16 KB (averaging perhaps 6 KB) would add ~30 PB, ~90 PB with replicas, to an index that is otherwise 12 PB. Inlining only objects under ~1 KB is a reasonable refinement.

### Data placement: replication vs erasure coding

| | 3× replication (one per AZ) | RS(9,6), 5 fragments per AZ |
|---|---|---|
| Raw overhead | 3.0× | 1.67× |
| Raw disk for 1 EB (20% headroom) | ~3.75 EB | ~2.1 EB |
| Losses tolerated | any 2; AZ + 1 more | any 6; AZ + 1 more |
| Normal small read | 1 IO on any replica | 1 IO on the data fragment holding the range |
| Degraded small read | 1 IO on another replica | 9 IOs to reconstruct |
| Repair reads per lost TB | 1 TB | 9 TB |
| Write of a 16 KB object | 3 small appends | 15 writes of ~2 KB: terrible |

At 1 EB the difference is ~1.65 EB of raw disk, about 55,000 drives. That is the business case for erasure coding. The costs are repair traffic, degraded-read amplification and a poor fit for small writes.

Because Reed-Solomon is **systematic**, the 9 data fragments hold the original bytes in order, so a normal small read touches one node. Coding happens at the **extent** level (1 GB extents split into nine ~111 MB data fragments plus six parity fragments), never per object.

**The reference is a hybrid.** Small writes append to 3-way replicated open extents: three sequential appends give low latency and no read-modify-write. Extents are sealed at 1 GB or after ~10 minutes and erasure-coded once they are ~3 days old. By then many short-lived objects are already deleted, and most reads of fresh data (which tend to be the hottest) have happened. Objects larger than 16 MB are erasure-coded inline because they are bandwidth-bound, not latency-bound. The replicated hot period costs ~10 PB of raw disk, about 0.5% of the fleet.

**Placement rules** enforced by the Extent Manager:

- 5 fragments per AZ, each in a different rack, never two on one host; data fragments split 3/3/3 across AZs.
- **Declustered** placement: each extent picks its 15 drives pseudo-randomly from the eligible set, so a failed drive's fragments have partners on thousands of other drives and the rebuild runs in parallel across the fleet.
- Weighting by free space *and* recent IOPS, so new empty drives do not absorb all the hot new data; a rebalancer moves cold extents onto new capacity instead.

**AZ-loss amplification.** If an AZ is down, a third of the data fragments of every stripe are unreachable, so a third of small EC reads need 9 IOs instead of 1. Average IOs per read rise to 2/3 × 1 + 1/3 × 9 ≈ 3.7 while only two-thirds of the drives remain: about 5.5× the per-drive load for those reads. The hot replicated period, the hot-object cache, and IOPS headroom keep this survivable. Pure 3× replication only raises per-drive load by 1.5× when an AZ is lost, a real advantage for read-heavy hot data.

**Alternatives.** Local reconstruction codes (LRC) add local parity groups, so a single lost fragment is rebuilt from ~5 reads instead of 9, at slightly higher overhead. Wider codes help less than they seem here: to survive an AZ plus one more failure, parity must exceed a third of the fragments, so overhead stays above 1.5× (15+9 is 1.6×) while repair reads grow. A code like 17+3 (1.18×) fits only a cold tier that accepts losing data with an AZ, or one spread over more sites.

### Durability: the math, repair and what actually loses data

**Independent failures (simplified model).** Drive annual failure rate (AFR) 1%. With a repair window of W hours, the chance that a given drive fails inside the window is p = 0.01 × W / 8,760.

- **3× replication, 24 h repair:** p ≈ 2.7×10⁻⁵. An object is lost if, after one replica fails (rate 3 × 0.01 = 0.03/year), both others fail within the window: 0.03 × p² ≈ 2.3×10⁻¹¹ per year, just under 11 nines. With a 2 h repair window it is ~1.6×10⁻¹³. **Repair speed matters as much as the replica count.**
- **RS(9,6), 3 h repair:** p ≈ 3.4×10⁻⁶. Data is lost only if 6 more of the other 14 fragments fail within the window: 0.15 × C(14,6) × p⁶ ≈ 0.15 × 3,003 × 1.5×10⁻³³ ≈ 7×10⁻³¹. Absurdly small.

The lesson is that **independent disk failures do not lose data in a well-run system; correlated failures and software do.** Durability engineering focuses on those:

- **Correlated hardware:** a bad firmware or drive batch, a power or cooling event in a room, a rack switch. Mix drive models and batches within a stripe and spread fragments across racks and AZs.
- **Silent corruption (bit rot, misdirected writes, bad RAM).** Every record carries a CRC32C written at ingest and checked on every read. Scrubbers read all 2.1 EB every ~2 weeks: about 1.7 TB/s across the fleet, ~25 MB/s per drive, roughly 10% of a drive's sequential bandwidth at low priority. The client's checksum is verified before commit and returned on GET, so integrity is end to end.
- **Software and operators.** Roll out storage-node and GC changes one AZ at a time, with canaries and automatic halts. Because a stripe has only 5 fragments per AZ, a bad deployment confined to one AZ cannot destroy a stripe.
- **Deletion is the riskiest code path.** A GC bug is a fleet-wide correlated failure. Physically erasing an extent requires that its live bytes are zero by accounting, that an independent scan confirms no index row references it, and that a soft-delete hold of several days has passed.

**Repair pipeline.** The Extent Manager marks fragments lost on disk failure reports or after a node has missed heartbeats for ~15 minutes; the delay avoids rebuilding petabytes for a reboot. Stripes are repaired in order of risk: a stripe missing 4 fragments goes before one missing 1. Repair traffic is throttled against foreground load: ~216 TB per failed drive, ~3 h at 20 GB/s, ~430 TB/day for two failures. A separate durability auditor recounts fragments per extent from the storage nodes' own inventories and flags any extent below target redundancy to the repair workers, as an independent check on the Extent Manager's bookkeeping.

### Strong consistency and atomic writes

**Data first, then metadata.** Bytes are durable on all replicas (or all 15 fragments) before the index entry is proposed. The Raft commit of the index entry is the single linearization point: before it, the object does not exist; after it, every reader sees it. A crash in between leaves unreferenced bytes (orphans), never a visible partial object. Orphans count as dead bytes from the start and are reclaimed by compaction; a weekly reconciliation joins index locators against extent contents to catch drift in either direction.

**Linearizable reads.** GET, HEAD and LIST are served by the partition leader, which holds a time-based lease, so it can answer without a consensus round while guaranteeing no newer leader exists. Stale reads from followers are not allowed for the key → version lookup.

**What is safe to cache.** A version's bytes and locator never change, so caching by (bucket, key, version_id) is always safe, as are sealed extent locations (a stale location fails the read and triggers a refresh). Only "which version is latest" needs freshness. Front-ends that want to cache that too can validate cheaply: the leader keeps an in-memory high-water mark of the last write sequence per key-hash bucket, and a cached entry is served only if its sequence is at least that mark. That turns a full lookup into a tiny check.

**Concurrent writers.** Two PUTs to the same key are ordered by the leader's commit order, not by client timestamps; the later commit becomes the latest version. Version IDs combine a hybrid logical clock with the partition's sequence number, so they are unique and monotonic per key even across leader changes.

**Conditional writes** are evaluated by the leader inside the same Raft proposal: `If-None-Match: *` (create only if absent) and `If-Match: <etag>` (compare-and-swap). They let clients build locks and atomic manifest swaps; table formats on object storage depend on exactly this.

**LIST consistency and pagination.** A LIST page is a scan at the leader at one read timestamp, so it reflects every write committed before the request. The continuation token holds the last key, not a partition ID, so the next page routes by key and survives splits and leader moves.

**Overwrite during a read.** A GET that started on the old version keeps its locator and reads the old bytes. Compaction and GC hold dead extents for at least 24 hours before reclaiming them, so in-flight readers always finish.

### Multipart upload and very large objects

A 5 TB object at ~200 MB/s on a single stream takes about 7 hours, and one network error would restart it. Multipart gives parallelism (parts in flight until the client's network is the limit: ~30 minutes at 25 Gbps), retry per part, and uploads whose final size is unknown when they start.

1. **Initiate** creates an upload record keyed by (bucket, key, upload_id) in the partition that owns the key. A random upload ID means concurrent uploads to the same key do not interfere.
2. **UploadPart** (part number 1–10,000, 5 MB–5 GB, the last part may be smaller) stores the bytes like any large PUT, erasure-coded inline, and writes a part record with size, MD5, checksum and locator. Uploading the same part number again replaces the record; the old bytes become garbage.
3. **Complete** sends the ordered list of (part number, ETag). The leader checks that every part exists with a matching ETag and that all but the last are at least 5 MB. It then commits, in one Raft proposal on one partition, a new object version whose locator is a **manifest**: the ordered part locators with cumulative offsets. **No data is copied.** The upload record is removed, but its result is kept for a while so a retried Complete returns the same answer.
4. **Abort**, or a lifecycle rule for uploads idle for N days, marks the parts as garbage. Incomplete uploads consume storage and are billed, which customers often forget.

**Manifest size.** 10,000 parts × ~60 B ≈ 600 KB is too big for an index row, so large manifests are stored as small internal objects and the index row points to them. A ranged GET binary-searches the cumulative offsets to find the parts it needs and reads them in parallel.

**ETag and integrity.** The multipart ETag is the MD5 of the concatenated part MD5s plus `-N`, not the MD5 of the content, so clients must not treat it as a content hash. For end-to-end integrity the service also offers a full-object CRC, which can be combined mathematically from the part CRCs without rereading the data.

**Two uploads to the same key** each complete as an ordinary versioned write; the later commit becomes the latest version, and the other remains as an older version (versioned bucket) or becomes garbage.

## Key Points

```keypoints
- id: separate-metadata-and-data
  title: Separate the metadata index from the data plane
  description: >
    A partitioned index maps (bucket, key, version) to a locator, data lives on
    storage nodes, and an extent map adds indirection so repair and rebalancing never
    rewrite per-object metadata.
  weight: 3
  signals: [sharded-db, kv-store, object-storage]
- id: ordered-partitioned-index
  title: Ordered, partitioned, consensus-replicated index
  description: >
    The index is range-partitioned by bucket and key so prefix LIST is a scan of
    adjacent partitions; each partition is replicated with consensus across AZs and
    split by size and load.
  weight: 3
  signals: [sharded-db, coordination]
- id: redundancy-across-failure-domains
  title: Redundancy scheme chosen with numbers, spread across failure domains
  description: >
    Compares replication (3× cost, cheap repair and reads) with erasure coding (~1.5–1.7×,
    more repair and degraded-read IO), places copies or fragments across AZs and
    racks, and erasure-codes at the extent level rather than per small object.
  weight: 3
  signals: [object-storage, worker]
- id: durability-engineering
  title: Durability through fast repair, checksums and correlated-failure defenses
  description: >
    Durability depends on repair time as much as redundancy; end-to-end checksums and
    background scrubbing catch silent corruption; staged rollouts and guarded deletion
    address the correlated failures that dominate real data loss.
  weight: 3
  signals: [worker, monitoring]
- id: atomic-commit-strong-consistency
  title: Durable data first, then an atomic metadata commit
  description: >
    Bytes are persisted before the index entry is committed, so a crash leaves only
    orphans (later collected), never a visible partial object; per-key linearizable
    reads and conditional writes give read-after-write and list-after-write.
  weight: 3
- id: multipart-upload
  title: Multipart upload without copying data
  description: >
    Parts are uploaded independently and in parallel with per-part retry; completion
    atomically commits a manifest referencing the parts; aborted or abandoned uploads
    are cleaned up.
  weight: 2
- id: small-object-packing
  title: Pack small objects into large append-only extents
  description: >
    Avoids per-object files and inode overhead; the index stores the exact offset, so
    a small GET costs one disk seek and writes are sequential appends.
  weight: 2
  signals: [object-storage]
- id: hot-partition-handling
  title: Handle hot and sequential key ranges
  description: >
    Load-based splitting, throttling with retryable errors and key-design guidance
    address hot prefixes, including the rightmost-partition problem of
    timestamp-ordered keys.
  weight: 2
  signals: [coordination]
- id: space-reclamation
  title: Asynchronous, safe space reclamation
  description: >
    Deletes and overwrites only change metadata; live-byte accounting drives
    compaction of mostly-dead extents, and physical erasure waits for verification
    and a hold period.
  weight: 1
  signals: [worker, event-stream]
- id: tail-latency-reads
  title: Bounded tail latency on reads
  description: >
    Hedged reads to another replica or a reconstruction from parity keep p99 low when
    a disk or node is slow, and caching of immutable versions absorbs hot objects.
  weight: 1
  signals: [cache]
```

## Trade-offs and Alternatives

- **3× replication for everything.** Simpler, cheapest repair, no degraded-read amplification and the best small-object latency. The right choice for a smaller deployment or a premium low-latency tier; at exabyte scale it costs roughly 1.65 EB more raw disk per EB stored.
- **Erasure coding everything on write (no replicated stage).** Removes the re-encoding pass and the temporary 3× cost. Works well when objects are mostly large; for small objects it needs a write buffer (for example an NVMe log) to batch writes into stripes.
- **Local reconstruction codes or wider codes** instead of RS(9,6). LRC cuts single-failure repair reads roughly in half; wider codes approach 1.5× while still surviving an AZ loss, and go much lower only for a tier that gives that up. Both are valid when repair bandwidth or cost dominates.
- **Hash-partitioned metadata** (Dynamo or Cassandra style) with scatter-gather or an asynchronously maintained LIST index. Valid if LIST can be slower or eventually consistent; it removes sequential-key hot spots.
- **A general-purpose transactional store for metadata** (a FoundationDB- or Spanner-style database) instead of purpose-built Raft partitions. Fewer components to build, multi-key transactions for free; you inherit its scaling limits and latency.
- **Computed placement** (CRUSH-style hashing, as in Ceph) instead of a central extent map. No placement lookup on the read path and no map to scale, but topology changes force data movement and per-extent control is lost.
- **Haystack-style volumes with an in-memory needle index on each storage node** instead of offsets in the global index. Equivalent for one-seek reads; it moves some metadata to the storage tier.
- **A flash tier for small or hot objects.** Removes HDD IOPS pressure from the small-object path at higher cost per byte.

## Common Mistakes

- Storing each object as a file on a local file system, or erasure-coding each tiny object separately, which multiplies IOPS and inode overhead.
- Hash-partitioning the index and still claiming ordered, strongly consistent prefix LIST is cheap.
- Committing metadata before data is durable, or never cleaning up orphans from failed uploads.
- Claiming 11 nines from a replica count alone, without repair time, scrubbing for silent corruption, or correlated failures.
- Placing all copies or fragments in one AZ or rack, or ignoring the read amplification when an AZ is lost.
- Completing a multipart upload by copying all parts into a new object.
- Deleting bytes synchronously on DELETE, which breaks in-flight readers and makes a GC bug instantly fatal.
- Ignoring hot partitions from sequential keys.

## Follow-up Questions

- **An AZ is down for six hours. What happens?** Index partitions keep a 2-of-3 majority and stay writable; for a long outage, temporary third replicas are added in the healthy AZs so one more server failure cannot cost a partition its quorum. New open extents are placed with replicas in the two healthy AZs (for example two plus one), flagged for re-placement later. Reads of EC data reconstruct missing fragments, and the hot-object cache and IOPS headroom absorb the amplification. Repair of the AZ's fragments does not start automatically, because rebuilding a third of the fleet would take weeks, needs more free space than the two remaining AZs have, and the AZ will almost certainly return; operators decide whether to declare it lost.
- **How would you add cross-region replication?** Consume the index change log and copy new versions to the destination region asynchronously, preserving version IDs. Conflicts resolve by version timestamp. Expose per-object replication status and an RPO target in minutes; deletes replicate as delete markers.
- **A customer writes 100K objects/s with keys starting with a timestamp. What happens and what do you do?** All writes hit the rightmost partition, which handles a few thousand writes/s, so most requests get 503 slow-down. Split at the tail proactively, and advise a hashed or high-cardinality key prefix; offer a hashed-key bucket mode if they do not need ordered LIST.
- **How would you add lifecycle transitions to a cold tier?** A scheduled batch job scans each bucket's index range against its rules, copies eligible data into cold extents on denser, cheaper media, and switches locators with compare-and-set. GC then reclaims the old extents. Restores reverse the copy.
- **How do you implement WORM / object lock for compliance?** Store retain-until and legal-hold flags on the version. The index leader rejects deletes and overwrites of locked versions, and GC and compaction must preserve them; in compliance mode not even the account owner can shorten retention.
- **How do you bill storage per bucket?** Consume the index change log to maintain per-bucket byte and object counters (including incomplete multipart parts), sample them hourly into byte-hours, and reconcile daily against a scan of the index.
- **How would you roll out a storage-node software change safely?** Canary on a few nodes, then one AZ at a time with automatic halts on error rates, checksum failures or redundancy drops reported by the durability auditor. Because each stripe has at most 5 fragments per AZ, a bad build in one AZ cannot destroy data.
