---
slug: dropbox
title: "Design Dropbox / Google Drive"
difficulty: medium
category: productivity
tags: [file-sync, chunking, deduplication, metadata, conflict-resolution, notifications, blob-storage]
summary: Keep files in sync across devices and shared folders with chunked uploads, dedup, an ordered metadata journal, conflict handling and change notifications.
timeLimitMinutes: 45
---

## Problem

We want to build a cloud file storage and sync product similar to Dropbox or Google Drive. A user installs a desktop app that watches a folder on their computer. Anything they put in that folder should show up on their other computers, on their phone and on the web.

Users can also share folders with other people and work on the same set of files. Files range from small text documents to multi-gigabyte videos and disk images.

Design the backend and the sync protocol between clients and the service. Assume the scale of a large consumer product.

## Clarifying Questions

- **How many users, and how active are they?** 500 million registered, 100 million daily active, each with about three linked devices (one or two computers and a phone).
- **How large are files?** Up to 50 GB. Most are documents and photos; the average file is a few megabytes and the average user stores about 4 GB.
- **Do we need real-time co-editing inside documents, like Google Docs?** No. We sync whole files. Two people changing the same file at once is a conflict to handle safely, not to merge.
- **Can users work offline?** Yes. The desktop client accepts changes offline and reconciles them on reconnect without losing anyone's edits.
- **How quickly should a change appear elsewhere?** For a small file, within a few seconds after the upload finishes, on every device that is online.
- **What kind of sharing?** Shared folders with editor or viewer roles, plus read-only links to a file or folder. In large companies a shared folder can have thousands of members.
- **Do we keep history?** Yes. Earlier versions and deleted files can be restored for 30 days.
- **Do we design the storage layer?** No. Assume a durable object store exists (cloud or in-house).

## Functional Requirements

- Upload, download, create, rename, move and delete files and folders from desktop, mobile and web.
- Desktop clients sync a local folder in both directions automatically, including changes made offline.
- Changes reach all of the user's online devices and all members of shared folders.
- Share folders with other users (viewer or editor) and create read-only shared links.
- Version history and restore of deleted files for 30 days.
- Detect concurrent edits and keep both versions instead of losing one.
- Resumable upload and download of large files.
- Real-time co-editing inside documents (out of scope).
- Full-text search, previews and thumbnails (out of scope).
- Team administration and billing (out of scope).

## Non-Functional Requirements

- **Durability:** a committed file version is never lost or corrupted (11 nines for content, inherited from the object store). Metadata never references a block that does not exist.
- **Consistency:** changes inside one namespace (a user's root folder or a shared folder) are totally ordered; a device synced to journal position N sees exactly the state at N. Writers read their own commits; other online devices converge within seconds.
- **Latency:** metadata API p99 < 200 ms; folder listing p99 < 300 ms; a small change visible on other online devices p99 < 5 s after commit.
- **Availability:** 99.99% for metadata and commit APIs; the client keeps working offline when the service is unreachable.
- **Efficiency:** changing 1 MB inside a 2 GB file uploads roughly one block, not 2 GB; identical content is stored once.
- **Scale:** 100M DAU, ~75M concurrently connected desktop clients, ~2 EB of logical data.

## Capacity Estimation

**Connections.** 100M DAU × ~1.5 desktop clients × ~50% online at peak ≈ 75M long-lived connections. Phones use mobile push instead.

**Commits (metadata writes).** 100M DAU × 20 file changes/day = 2B commits/day → 2×10^9 / 86,400 ≈ 23K commits/s average, ~70K/s at peak (3×).

**Metadata reads.** Each commit wakes about 3 other devices (the user's other clients plus shared-folder members), and each calls the delta API: 70K × 3 ≈ 210K delta reads/s at peak, plus ~50K/s web and mobile listings → ~260K reads/s.

**Upload bandwidth.** Each DAU uploads ~10 MB/day of blocks new to its namespaces: 100M × 10 MB = 1 PB/day → 10^15 / 86,400 ≈ 11.6 GB/s (~93 Gbps) average, ~35 GB/s at peak.

**Download bandwidth.** Each new block is fetched by ~2.5 other devices: ~29 GB/s average, ~87 GB/s (~700 Gbps) at peak. File bytes therefore flow between clients and the block tier, never through metadata servers.

**Storage.** 500M users × 4 GB = 2 EB logical. Block dedup and compression save ~25% → ~1.5 EB unique. Growth is under 1 PB/day after global dedup, roughly 300 PB/year before version expiry. The object store adds its own redundancy (~1.5× with erasure coding) → ~2.3 EB raw.

**Metadata.** 500M users × ~1,000 files = 500B file rows × ~300 B ≈ 150 TB. 30 days of journal: 2B commits/day × 30 × 300 B ≈ 18 TB. With indexes and revisions, ~200 TB. At ~2 TB per MySQL primary that is ~100 primaries; we run 4,096 logical shards on ~128 clusters (primary + 2 replicas), each taking 70K × ~3 row writes / 128 ≈ 1,600 writes/s at peak.

**Block index.** ~600B unique blocks (average ~2.5 MB, because small files produce one short block) × ~80 B (32-byte hash, locator, size, refcount) ≈ 50 TB, plus ~700B (namespace, block) pairs × ~50 B ≈ 35 TB for `ns_blocks`, in a sharded key-value store.

**Cache.** Hot listings, ACLs and namespace heads for daily users: 100M × ~20 KB ≈ 2 TB → ~40 nodes with 64 GB each.

**Notification servers.** 75M connections at ~250K idle connections per server → 300 servers; run ~450 so the fleet survives losing an availability zone.

## API Design

```http
POST /v2/blocks/missing              {ns_id, hashes: [sha256, ...]}
  → {missing: [sha256, ...]}         # blocks the caller must upload
PUT  /v2/blocks/{sha256}             body: compressed block (≤ 4 MB raw)
  → 201 | 200                        # idempotent; server re-hashes the bytes
POST /v2/files/commit                {ns_id, path, parent_rev, block_list, size, mtime, client_op_id}
  → 200 {file_id, rev, journal_id} | 409 {latest_rev} | 412 {missing}
GET  /v2/delta?ns_id=..&cursor=..&min_journal_id=..
  → {entries: [...], cursor, has_more, reset}
GET  /v2/notify (WebSocket)          client sends {ns_id: cursor, ...}
  ← {ns_id, journal_id}              # a hint only; client then calls /delta
GET  /v2/blocks/{sha256}?file_id=..  → bytes, or 302 to a signed object-store URL
POST /v2/files/move | delete | restore   {ns_id, file_id, parent_rev, ...}
GET  /v2/files/{file_id}/revisions   → [{rev, size, mtime, author}]
POST /v2/shares                      {folder_id, invitee, role} → {shared_ns_id}
POST /v2/links                       {file_id, expires_at} → {token}
```

- Only the commit changes visible state; uploaded blocks are invisible until referenced.
- `parent_rev` is the revision the client edited (optimistic concurrency); `client_op_id` makes retries idempotent.
- `reset: true` means the cursor is older than the retained journal; the client re-lists and reconciles by hash.
- Block downloads require a readable `file_id`; a hash alone is never a capability.

## Data Model

The central concept is the **namespace**: a user's root folder is one, and every shared folder is its own namespace mounted into each member's tree. Every change happens inside exactly one namespace.

**Metadata: sharded MySQL (Vitess-style), shard key `ns_id`.** A commit must atomically check `parent_rev`, enforce unique names in a folder, update the file row and append to the journal: one local transaction on one shard. A relational store provides the transactions, unique indexes and ordered range scans this needs.

| Table | Primary key | Key fields |
|---|---|---|
| namespaces | ns_id | type (root/shared), owner_id, journal_head |
| members | (ns_id, user_id) | role; on the namespace's shard, for ACL checks |
| mounts | (user_id, ns_id) | mount_path, role; on the user's root shard, builds the user's tree |
| files | (ns_id, file_id) | parent_id, name, name_key (NFC + case-folded), latest_rev, size, block_list, is_deleted; unique (ns_id, parent_id, name_key) |
| journal | (ns_id, journal_id) | file_id, rev, op (add/edit/move/delete), path, block_list, size, device_id; append-only, gap-free per namespace |
| revisions | (ns_id, file_id, rev) | block_list, size, author, expires_at (30 days) |

Files above ~1,000 blocks store their block list as a separate blob and keep only its hash in the row.

**Block index: sharded key-value store, key = SHA-256.** Value: object-store locator, stored size, compression, refcount. The same store holds `ns_blocks`, keyed (ns_id, hash): the blocks a namespace has uploaded or references. Both are high-volume point lookups, which suits a KV store.

**Block bytes: object store**, key = hash. Blocks are immutable, so retries and caching are trivially safe.

**Client state: SQLite on each device**: three trees (see deep dives), per-namespace cursors, upload and download queues.

## High-Level Design

**Write path (a desktop user saves a file).**

1. The file watcher reports the change. The sync engine waits for writes to settle, splits the file into 4 MB blocks, hashes each with SHA-256 and compresses it.
2. The client calls `blocks/missing`, which the Block Service answers from the namespace's `ns_blocks` set, and uploads only missing blocks in parallel. The Block Service re-hashes each upload, stores it in the object store only if the hash is globally new, and records it in the block index and `ns_blocks`.
3. The client calls `files/commit` with `parent_rev` and the block list. The Metadata Service checks the caller's role (cached ACL), confirms every block is in the namespace's `ns_blocks`, and in one transaction on the namespace's shard verifies `parent_rev`, updates the file row, inserts a revision and appends a journal entry. A stale `parent_rev` returns 409.
4. Binlog CDC publishes the committed journal row to Kafka, partitioned by `ns_id`. Events come from the database log, so there is no dual write that could lose a change or announce an uncommitted one.

**Sync path (the user's other devices and shared-folder members).**

5. Each desktop client keeps one WebSocket (long-poll fallback) to the Notification Service, subscribed with its namespace cursors. On a Kafka event the service sends "namespace X changed up to J" to subscribed connections; phones get an APNs/FCM push.
6. The client calls `delta` with its cursor, served from a replica or the cache; a replica that has not applied `min_journal_id` forwards to the primary.
7. For each entry the client downloads only blocks it does not already have locally (from any file), via the Block Service or signed object-store URLs, writes a temp file, verifies it, renames it into place atomically and advances its cursor.

**Background.** Workers consume the same stream to maintain block refcounts and expire revisions after 30 days. A block whose refcount stays at zero for a grace period is deleted; a weekly mark-and-sweep job corrects refcount drift. Every API call carries an OAuth token checked by the Auth service.

```graph
title: File sync reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Desktop / Mobile / Web Client
    note: watcher, chunker, SQLite state
  - id: lb
    type: load-balancer
    label: L7 Load Balancer
  - id: auth
    type: auth-service
    label: Auth (OAuth tokens)
  - id: meta
    type: app-server
    label: Metadata Service
    note: commit, delta, list, share
  - id: block
    type: service
    label: Block Service
    note: missing check, upload, download
  - id: notify
    type: websocket-server
    label: Notification Service
    note: ~75M WebSocket / long-poll conns
  - id: push
    type: third-party-api
    label: APNs / FCM
  - id: cache
    type: cache
    label: Redis (ACLs, listings, ns heads)
  - id: metadb
    type: sharded-db
    label: MySQL sharded by namespace
    note: files, journal, revisions
  - id: blockidx
    type: kv-store
    label: Block Index (hash → locator, refs)
  - id: objstore
    type: object-storage
    label: Object Store (4 MB blocks)
  - id: cdc
    type: cdc
    label: Binlog CDC
  - id: stream
    type: event-stream
    label: "Kafka: ns-journal"
  - id: gc
    type: worker
    label: Refcount / GC / Version-Expiry Workers
edges:
  - from: client
    to: lb
    label: HTTPS
  - from: lb
    to: auth
    label: token check
  - from: lb
    to: meta
  - from: lb
    to: block
  - from: client
    to: notify
    label: WebSocket
  - from: meta
    to: cache
  - from: meta
    to: metadb
    label: commit txn / delta
  - from: meta
    to: blockidx
    label: verify blocks
  - from: block
    to: blockidx
  - from: block
    to: objstore
    label: put / get blocks
  - from: metadb
    to: cdc
    label: binlog
    style: dashed
  - from: cdc
    to: stream
    style: dashed
  - from: stream
    to: notify
    label: ns changed
    style: dashed
  - from: notify
    to: push
    label: wake mobile
    style: dashed
  - from: notify
    to: cache
    label: subscription registry
  - from: stream
    to: gc
    style: dashed
  - from: gc
    to: blockidx
    label: refcounts
    style: dashed
  - from: gc
    to: objstore
    label: delete unreferenced
    style: dashed
```

## Deep Dives

### Chunking, deduplication and resumable transfer

**Whole-file upload** is simplest, but any edit re-uploads the entire file and a failed 50 GB upload starts over.

**Fixed-size blocks (4 MB, SHA-256).** An in-place edit or append re-uploads only the affected blocks; identical blocks are stored once; uploads are resumable and parallel per block; the hash doubles as the storage key. The weakness is the shift problem: inserting bytes near the start moves every later block boundary, changing every later hash.

**Content-defined chunking (rolling hash such as FastCDC).** Boundaries are placed where a rolling hash matches a pattern, so an insert changes only one or two chunks. Better dedup for insert-heavy files, at the cost of client CPU (about 1 GB/s per core) and variable chunk sizes.

Many common formats are either compressed containers that rewrite most bytes on save (office documents, media), where nothing helps, or files updated in place at fixed offsets (databases, VM images), where fixed blocks work well. **The reference picks fixed 4 MB blocks** for simplicity and predictable index size: a 50 GB file is 12,800 blocks and a 400 KB block list. Content-defined chunking is a valid upgrade, as is an rsync-style binary delta for small edits inside large blocks.

**Dedup scope matters for security.** If the server skips the upload whenever any user anywhere already has a hash, an attacker can test whether a specific document exists in the system, and anyone who knows a hash could claim the content. The reference separates the two benefits:

- **Bandwidth dedup is scoped to the namespace.** `blocks/missing` reports a block as present only if this namespace already uploaded or references it (`ns_blocks`); otherwise the client uploads it. Commits accept only blocks in `ns_blocks`, so knowing a hash never lets a client claim content.
- **Storage dedup is global and invisible.** The Block Service re-hashes uploaded bytes; if the hash already exists in the block index it stores nothing new.

**Resumability.** Every block PUT is idempotent by hash and the upload queue lives in SQLite, so after a crash the client re-asks `blocks/missing` and continues. The commit happens only after all blocks are present; a half-uploaded file never becomes visible.

### The metadata journal and the sync protocol

Millions of clients must converge on the same tree with work proportional to the number of changes, across offline periods of days.

1. **Periodic full listing and diff.** Work is O(files) per sync with no ordering; 75M clients doing it every minute is infeasible.
2. **Per-user change feed (fan-out on write).** Reads are trivial, but one commit in a 10,000-member shared folder becomes 10,000 writes, and joining a large folder needs a backfill.
3. **Per-namespace ordered journal with cursors (reference).** One append per commit. Each device keeps a cursor per mounted namespace, and `delta` is a range scan: `journal_id > cursor ORDER BY journal_id LIMIT 2000`. A shared folder is written once and read by all members. Joining a folder starts that namespace from a snapshot listing plus its current cursor.

**Why shard by namespace, not by user.** Members of a shared folder commit to the same namespace; with `ns_id` as the shard key every commit is a single-shard transaction. Sharding by user would turn every shared-folder commit into a cross-shard write.

**Gap-free ordering.** Cursors only work if a reader can never see `journal_id` 11 before 10 commits, which auto-increment does not guarantee under concurrency. The commit transaction therefore locks the namespace row and writes `journal_head + 1`. This serializes commits per namespace at roughly 1,000–2,000/s, far above even a busy team folder.

**Replica reads.** Delta reads go to replicas. Because the journal is append-only and ordered, a lagging replica returns a correct prefix, never a wrong answer. The notification carries the journal position J, the client sends `min_journal_id=J`, and a replica that is behind J forwards to the primary.

**Retention and reset.** The journal is kept for 30 days. A client offline longer gets `reset` and re-lists; files are compared by block hash, so unchanged files are not downloaded again.

**Cross-namespace moves** (dragging a file out of a shared folder) can span two shards. They run as a saga keyed by `client_op_id`: add the file in the destination with the same block list (no data copy), then delete it in the source. Retries are idempotent; the file briefly appearing in both places is acceptable.

### Notifying devices of changes

About 75M desktop clients stay connected, nearly all idle, and a change must reach them within a few seconds.

- **Plain polling** every 30 s costs 75M / 30 ≈ 2.5M requests/s, almost all empty, and adds up to 30 s of delay.
- **Long polling** holds a request open ~90 s and returns on change. It works through strict proxies, but reconnects cost ~830K requests/s of pure overhead.
- **WebSocket** keeps one connection with a periodic heartbeat: the cheapest per idle client and the lowest latency, but it needs connection draining on deploys.
- **Mobile push (APNs/FCM)** is the only option for backgrounded phones; it is best-effort and rate-limited.

**The reference uses WebSocket for desktops (long-poll fallback) and mobile push for phones.** A notification carries only "namespace X changed up to J", no paths or data, so delivery can be at-most-once: correctness comes from cursors, and every client calls `delta` on reconnect anyway.

**Fan-out.** When a client subscribes, its notification server records `ns_id → server_id` in a registry (Redis, TTL refreshed by heartbeats). Router consumers read Kafka (partitioned by `ns_id`), look up which servers hold subscribers and send one message per server, which fans out to its local connections.

**Hot namespaces.** A 20,000-member company folder receiving 50 commits/s would trigger a million delta calls per second. Three mitigations bound this: coalesce notifications per namespace (at most one per ~2 s, carrying the latest J); add 0–2 s of client jitter before calling `delta`; and cache delta responses for hot namespaces by journal range, which is safe indefinitely because journal entries are immutable.

**Reconnect storms.** Servers drain gradually on deploys and clients reconnect with jittered exponential backoff, so a restart does not produce 250K simultaneous reconnects.

### Conflict resolution and the client sync engine

**Server side: optimistic concurrency.** Each commit carries `parent_rev`; the server accepts it only if `parent_rev == latest_rev`, otherwise it returns 409. The server never merges file content.

**Client side: three trees.** The client's SQLite database holds the *remote* tree (server state at its cursor), the *local* tree (what is on disk) and the *synced* tree (the last state both agreed on, the merge base). Comparing local with synced tells what the user changed; comparing remote with synced tells what the server changed. Without the base, a file missing locally is ambiguous: did the user delete it, or did the server just add it?

| Case | Resolution |
|---|---|
| Edit vs edit | First commit wins. The losing client renames its copy to "report (Alice's conflicted copy 2026-12-18).docx", commits it as a new file and downloads the winner into the original name. Both versions survive. |
| Edit vs delete | The edit wins and the file is recreated; losing work is worse than an unwanted file. |
| Rename/move vs edit | Identity is `file_id`, not path, so both apply: the edited content appears at the new path. |
| Concurrent create, same name | Folders merge; files become a conflicted copy. |
| Names differing only by case or Unicode form | `name_key` (NFC + case fold) is unique per folder, so the second becomes a conflicted copy instead of breaking Windows and macOS clients. |
| Add inside a folder deleted elsewhere | The add recreates the parent folder. |

**Rejected alternatives.** Last-writer-wins by timestamp silently drops an edit and depends on device clocks. Version vectors detect concurrency without a central authority, but each namespace already has one ordered journal, so a revision number suffices. CRDTs and operational transforms belong to real-time co-editing, which is out of scope.

**Engine details that prevent data loss.** File-system events can be dropped, so a periodic rescan compares mtime, size and inode and re-hashes only changed files. A settle delay avoids uploading half-written files. A download replaces the target only if the local file has not changed since the download started.

## Key Points

```keypoints
- id: chunked-dedup-uploads
  title: Block-level chunking with content hashes
  description: >
    Files are split into hash-identified blocks, so an edit uploads only changed
    blocks, identical content is stored once, and large transfers are resumable and
    parallel.
  weight: 3
  signals: [object-storage, kv-store]
- id: metadata-content-separation
  title: Separate metadata from file content
  description: >
    Metadata (names, revisions, block lists, ACLs) lives in a transactional store and
    immutable blocks in a blob store. Blocks are uploaded first and a metadata commit
    makes them visible, so metadata never references missing data.
  weight: 3
  signals: [sql-db, sharded-db, object-storage]
- id: ordered-change-log
  title: Ordered change log with per-device cursors
  description: >
    Each namespace (user root or shared folder) has an ordered, gap-free change
    journal; devices pull changes since their cursor, which costs O(changes),
    survives offline periods and serves all members of a shared folder.
  weight: 3
  signals: [sharded-db, sql-db]
- id: push-change-notifications
  title: Push a change hint to online devices, then pull
  description: >
    Long-lived connections and mobile push tell devices that a namespace changed. The
    hint carries no data, so delivery can be lossy; correctness comes from the
    cursor-based pull. Fan-out is driven by a change stream.
  weight: 2
  signals: [websocket-server, notification-service, event-stream]
- id: conflict-handling
  title: Concurrent edits never lose data
  description: >
    Commits use optimistic concurrency on the base revision; a rejected client keeps
    its version as a conflicted copy instead of last-writer-wins. Clients keep a
    merge base to tell local deletes from remote adds.
  weight: 3
- id: sharding-by-namespace
  title: Shard metadata so a commit is a single-shard transaction
  description: >
    Partitioning by namespace (not user) keeps every commit, including shared-folder
    commits, on one shard; hot shared folders are protected by coalescing
    notifications and caching immutable journal ranges.
  weight: 2
  signals: [sharded-db, cache]
- id: versioning-and-gc
  title: Version history and safe garbage collection
  description: >
    Old revisions reference immutable blocks for 30 days; blocks are reclaimed by
    refcounting or mark-and-sweep with a grace period, never synchronously on delete.
  weight: 2
  signals: [worker]
- id: dedup-side-channel
  title: Dedup without leaking other users' content
  description: >
    Skip-upload is decided per namespace, global dedup happens invisibly on the
    server, and a hash alone never grants download access.
  weight: 1
```

## Trade-offs and Alternatives

- **Content-defined chunking instead of fixed blocks.** Better dedup and smaller uploads for files with insertions; worth it when such files dominate. Costs client CPU and variable chunk sizes.
- **Per-user change feeds (fan-out on write)** instead of per-namespace journals. Simpler client logic and reads; a good choice when sharing is rare or groups are small, poor for large team folders.
- **A distributed SQL database (Spanner, CockroachDB, or a FoundationDB-based layer) for metadata** instead of sharded MySQL. Cross-namespace moves become real transactions and resharding is automatic, at the cost of higher commit latency and less operational familiarity.
- **Long polling only, or plain polling with ETags,** instead of WebSockets. Fine at smaller scale or behind restrictive networks; costs more requests and latency at 75M clients.
- **Cloud object store vs an in-house erasure-coded store.** A cloud store is the right start; at exabyte scale an in-house store can cut cost substantially, and immutable hash-addressed blocks make migration easy.
- **Operational transform or CRDT document model** (Google Docs style) when real-time co-editing is in scope; it complements, not replaces, the file-sync layer.

## Common Mistakes

- Uploading whole files on every change, or storing file bytes in the metadata database.
- Clients listing the entire tree on every poll instead of pulling changes since a cursor.
- Last-writer-wins by timestamp, which silently discards one user's edit.
- Sending file content through the notification channel, making it a second source of truth that must be reliable.
- Committing metadata before blocks are uploaded, or deleting blocks as soon as a file is deleted (breaks version history and files sharing the block).
- Sharding metadata by user, which turns every shared-folder change into a cross-shard write.
- Global "already have this hash" responses that let users probe for other users' files.
- Ignoring case-insensitive file systems and Unicode normalization, which creates duplicate or unreachable files on some clients.

## Follow-up Questions

- **How do you upload a 50 GB file over an unreliable connection?** As 12,800 independent 4 MB blocks, 4–8 in flight, each idempotent by hash. The queue lives in SQLite, so after any failure the client re-asks which blocks are missing and continues; one commit at the end makes the file visible.
- **Ransomware encrypts every file in an account. How do you recover?** Earlier revisions and their blocks are retained for 30 days. Find the journal position before the attack and, per file, commit the revision current at that point as a new revision; clients sync the restored state normally. The journal also reveals the pattern (mass rewrites from one device) so that device can be paused.
- **How would you add end-to-end encryption?** Clients encrypt blocks with keys the server never sees, wrapped per user and per shared folder. Cross-user dedup disappears (convergent encryption restores it but leaks equality), server-side previews and search stop working, and key recovery and sharing become the hard problems.
- **How does a client handle a folder with a million files?** File-system events for incremental changes, a cheap periodic rescan by mtime, size and inode, re-hashing only changed files, and deltas applied in pages inside batched SQLite transactions.
- **How do you move block storage from a cloud object store to your own?** Dual-write new blocks, copy old ones in the background, verify each by hash, switch the block-index locator per block, and delete the old copy after a soak period. Clients see no change.
- **A member is removed from a shared folder. What happens?** The membership row and their mount are deleted; their clients see the mount disappear in their root namespace's delta and remove the local copy. ACL checks on `delta` and block downloads cut off access immediately.
