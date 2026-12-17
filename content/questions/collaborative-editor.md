---
slug: collaborative-editor
title: "Design a Collaborative Editor (Google Docs)"
difficulty: hard
category: productivity
tags: [real-time, operational-transformation, crdt, websockets, consistency, event-log, snapshots, presence]
summary: Let many people edit the same rich-text document at once, see each other's changes and cursors in real time, and never lose an edit.
timeLimitMinutes: 60
---

## Problem

Design a web-based document editor like Google Docs. People create documents, share them
with colleagues, and several of them type into the same document at the same time.
Everyone should see the others' changes appear as they happen, along with where the
others are typing.

There is no save button: whatever you type should simply be there next time, even if
your laptop loses Wi-Fi in the middle of a sentence. People also expect to look back at
earlier versions of a document.

Focus on the editing experience and the backend that makes it work.

## Clarifying Questions

- **How many users and documents?** About 30 million daily active users and 2 billion stored documents. At peak around 6 million people have a document open at the same time.
- **How many people edit one document at once?** Most documents have one editor at a time, many have two to five. Support up to 100 simultaneous editors per document; beyond that, extra people can watch live but not edit.
- **What kind of content?** Rich text: paragraphs, headings, lists, bold and italic, links, and embedded images. Tables and spreadsheets are out of scope.
- **What latency do users expect?** Your own typing must feel instant. Other people's edits should show up within about 200 ms when you are in the same region.
- **Do we need offline editing?** Short disconnects of seconds to minutes must be seamless with no lost work. A full offline mode for days is a stretch goal, not a requirement.
- **What about history?** Users can browse the revision history, name versions and restore an old version.
- **Comments and permissions?** Comments anchored to text ranges, yes. Roles are owner, editor, commenter and viewer, plus link sharing. Suggestion mode is out of scope.

## Functional Requirements

- Create, open and edit documents; many users edit concurrently and all copies converge to the same content without losing anyone's changes.
- Show collaborators' presence, cursors and selections in real time.
- Save continuously and automatically; acknowledged edits survive any single server failure.
- Browse revision history, name versions, and restore a previous version.
- Comments anchored to text ranges that follow the text as it is edited.
- Sharing with roles (owner, editor, commenter, viewer) and link sharing; role changes take effect within seconds, including for people already in the document.
- Live read-only viewing for large audiences beyond the editor limit.
- Suggestion mode (out of scope); full multi-day offline mode (out of scope); full-text search across documents (out of scope); export to PDF or Word (out of scope).

## Non-Functional Requirements

- Convergence: every replica that has seen the same set of operations shows identical content, and each user's intent is preserved (an insertion lands where it was typed, even if others edited earlier in the document).
- Latency: local edits apply in under 16 ms (no network on the typing path); remote edits are visible within 200 ms p95 in-region and 500 ms p95 cross-region.
- Durability: an operation acknowledged by the server is never lost (RPO 0 for acknowledged edits); unacknowledged edits are kept on the client until acknowledged.
- Availability: 99.95% for editing. When a collaboration server dies, its documents resume on another server within about 10 seconds without data loss.
- Scale: 6M concurrent connections, about 4M active document sessions and 2.4M operations per second at peak.
- Consistency of metadata: permission changes are strongly consistent; revoking access is enforced on live sessions within a few seconds.

## Capacity Estimation

Assumptions: 30M DAU; 6M users with a document open at peak; 1.5 editors per active
document on average, so about 4M active document sessions; 20% of connected users are
typing at any instant (1.2M typists); typing averages a few characters per second
including pauses, and fast bursts are coalesced into one operation per round trip, so
about 2 operations per second per typist.

Operations:

- Peak: 1.2M typists × 2 ops/s = 2.4M ops/s. Daily average about a third of the peak: 0.8M ops/s.
- Ingress: 2.4M × 200 B (operation plus framing) ≈ 480 MB/s at peak.
- Egress: each operation goes back to its sender as an acknowledgement and to the document's other editors (0.5 on average, because most documents have one editor), so about 1.5 messages per op: 3.6M messages/s, about 700 MB/s.
- Presence: cursor updates are coalesced to at most 10 per second per user, and single-editor documents send none because nobody is watching. About half the connected users share a document with someone, at under one update per second on average, so roughly 2M small messages/s.

Connections and servers:

- 6M WebSockets at about 50,000 per collaboration server ≈ 120 servers. Run about 250 to leave headroom for failover, hot documents and rolling deploys.
- Per server at peak: 2.4M ÷ 250 ≈ 10,000 ops/s. Transforming an operation takes microseconds; the real costs are network I/O and the durable append.
- Memory: 4M sessions × about 150 KB (a 50 KB document model plus the last 1,000 operations for transforming late arrivals) ≈ 600 GB, about 2.4 GB per server.

Storage:

- Operation log: 0.8M ops/s × 100 B stored × 86,400 s ≈ 6.9 TB/day. Fine-grained operations are kept 30 days: about 210 TB, about 620 TB with 3x replication.
- Periodic snapshots every 1,000 operations: 800/s × 50 KB = 40 MB/s ≈ 3.5 TB/day, also kept 30 days.
- Latest snapshot of every document: 2B × 50 KB = 100 TB. Images are stored separately in object storage.
- Long-term history: hourly checkpoints of edited documents, stored as compressed deltas of about 5 KB against the previous checkpoint, with a full 50 KB snapshot every 24 deltas, so about 7 KB per checkpoint on average; about 100M per day ≈ 0.7 TB/day, about 250 TB/year in a cold storage tier.
- Metadata: 2B documents × 1 KB = 2 TB, plus about 6B permission rows × 100 B = 600 GB.

Document opens: 30M users × 10 opens/day = 300M/day, about 3,500/s on average and
10,000/s at peak. Loading a 50 KB snapshot per open is about 500 MB/s at peak from
object storage, well within its throughput.

## API Design

```http
POST   /v1/docs                              { "title": "Q3 plan" } → { "doc_id" }
GET    /v1/docs/{doc_id}                     → metadata, caller's role, latest snapshot (rev S)
POST   /v1/docs/{doc_id}/permissions         { "principal": "user:42", "role": "editor" }
GET    /v1/docs/{doc_id}/revisions?cursor=   → revision groups (who, when, rev range)
GET    /v1/docs/{doc_id}/revisions/{rev}     → document content at rev
POST   /v1/docs/{doc_id}/revisions/{rev}:restore
POST   /v1/docs/{doc_id}/versions            { "rev": 18233, "name": "Sent to legal" }
POST   /v1/docs/{doc_id}/comments            { "anchor_id": "a91", "body": "Source?" }

WSS    /v1/collab/{doc_id}
  C→S  join      { client_id, last_rev }               → S→C: ops since last_rev, collaborators
  C→S  op        { client_id, seq, base_rev, ops: [...] }
  S→C  ack       { seq, rev }
  S→C  remote_op { rev, user_id, ops: [...] }
  C↔S  presence  { rev, cursor, selection }             (ephemeral, never acknowledged)
```

- `ops` is a list of retain/insert/delete components with formatting attributes, for example `[retain 120, insert "hello" {bold}, delete 3]`.
- `(client_id, seq)` makes every operation idempotent: a resend after a reconnect is recognized and acknowledged again, not applied twice.
- `base_rev` is the last server revision the client had seen when it created the operation; the server uses it to decide what to transform against.

## Data Model

**Metadata: a strongly consistent relational store** (Spanner, or Postgres sharded by
doc_id). Sharing and access checks need transactions and strong consistency, and the
volume (2 TB plus 600 GB) is modest.

```text
documents         PK doc_id
  owner_id, title, link_role (none|viewer|commenter|editor), created_at, updated_at,
  latest_snapshot_rev, latest_snapshot_key, size_bytes, deleted_at
doc_permissions   PK (doc_id, principal_id); role, granted_by, granted_at
                  INDEX (principal_id, doc_id)          -- "shared with me"; a global index in Spanner,
                                                        -- a second table sharded by principal in Postgres
named_versions    PK (doc_id, rev); name, created_by, created_at
comments          PK (doc_id, comment_id); anchor_id, author_id, body, replies, resolved, created_at
```

**Operation log: a wide-column store with cheap single-row conditional writes**
(Bigtable or HBase; DynamoDB conditional puts work too). It is append-heavy (2.4M
writes/s at peak, the largest cluster in the design), read as ordered ranges per
document, and large, which suits a partitioned log far better than a relational
database. Cassandra fits the shape but its conditional writes run a Paxos round per
insert, which is costly at this rate.

```text
op_log            key: (doc_id # bucket, rev)    bucket = rev / 100,000, rev ascending
  ops (binary; one or more consecutive revisions starting at rev, each with its user_id, client_id, client_seq), server_ts
  write: insert only if (doc_id, rev) does not exist      -- the sequencing fence
  TTL 30 days; compaction workers write hourly checkpoints before rows expire
```

Bucketing by `rev / 100,000` bounds the size of any one partition for very long-lived
documents.

**Snapshots: object storage.** `docs/{doc_id}/snap/{rev}` for periodic snapshots and
`docs/{doc_id}/ckpt/{rev}` for long-term checkpoints, with an index table `(doc_id, rev)
→ kind, key` in the metadata store. Images live under `docs/{doc_id}/img/` and are served
through the CDN with signed URLs.

**Sessions and presence: memory only**, on the collaboration server that owns the
document. Nothing about cursors is persisted.

## High-Level Design

**Opening a document.** The editor bundle loads from the CDN. The client calls the Doc
API, which checks the caller's role through the Auth/ACL service (cached in Redis,
backed by the metadata store), and returns the latest snapshot at revision S. The client
renders it immediately, opens a WebSocket for the document and joins with
`last_rev = S`; the owner replies with the operations committed after S (at most about
1,000).

**Routing to the document's owner.** Every document being edited has exactly one
collaboration server acting as its owner and sequencer. Collaboration servers register
in a coordination service (etcd), which maintains the membership of a consistent-hash
ring. The L7 load balancer hashes the doc_id in the WebSocket path onto that ring, so all
editors of a document land on the same server. On the first join, the owner loads the
snapshot and the log tail and keeps the document in memory.

**Editing.** The user types; the client applies the change locally at once, then sends it
as an operation carrying its `base_rev`. The client keeps at most one operation in flight
and buffers further keystrokes into a single pending operation. The owner:

1. checks that the sender's role allows editing (role cached in the session);
2. drops it if `(client_id, seq)` was already applied, and re-sends the acknowledgement;
3. transforms it against every operation committed after `base_rev`;
4. assigns the next revision and appends it to the operation log with a conditional insert (operations that queue up behind an in-flight append for the same document go out together in the next write);
5. after the append succeeds, acknowledges the sender and broadcasts the transformed operation to the other editors;
6. publishes the committed operation to Kafka `committed-ops`.

Receiving clients transform incoming operations against their own unacknowledged ones
and apply the result, so every replica converges.

**Presence** (cursors, selections, who is here) travels over the same WebSocket and is
relayed by the owner to the other editors. It is throttled, never persisted, and dropped
when a client disconnects.

**Background work.** Snapshot workers consume `committed-ops`, and once a document has
accumulated 1,000 operations since its last snapshot, or goes idle for 5 minutes, they
build a new snapshot from the previous one plus the log, write it to object storage and
record its revision in the metadata store. Compaction workers create hourly checkpoints
for long-term history so that fine-grained operations can expire after 30 days. A viewer
fan-out service also consumes `committed-ops` to stream changes to large read-only
audiences without loading the owner.

**Comments, sharing and history** go through the Doc API and the metadata store. Comment
anchors themselves are markers inside the document model, so they move with the text.

```graph
title: Real-time collaborative editor
direction: LR
nodes:
  - id: client
    type: client
    label: Browser editor
    note: local OT engine, IndexedDB queue
  - id: cdn
    type: cdn
    label: CDN (editor bundle, images)
  - id: lb
    type: load-balancer
    label: L7 LB (hash doc_id on ring)
  - id: api
    type: app-server
    label: Doc API (open, share, history)
  - id: auth
    type: auth-service
    label: Auth + ACL Service
  - id: acl-cache
    type: cache
    label: "Redis: roles, doc metadata"
  - id: meta
    type: sql-db
    label: "Spanner: docs, ACLs, comments"
  - id: collab
    type: websocket-server
    label: Collab Servers
    note: one owner/sequencer per doc
  - id: coord
    type: coordination
    label: "etcd: server membership, ring"
  - id: oplog
    type: wide-column-db
    label: "Bigtable: op log (doc_id, rev)"
  - id: blobs
    type: object-storage
    label: "S3: snapshots, checkpoints, images"
  - id: kafka
    type: event-stream
    label: "Kafka: committed-ops"
  - id: snapw
    type: worker
    label: Snapshot + Compaction Workers
  - id: fanout
    type: service
    label: Viewer Fan-out
edges:
  - from: client
    to: cdn
    label: static assets, images
  - from: client
    to: lb
    label: HTTPS + WSS
  - from: lb
    to: api
    label: REST
  - from: lb
    to: collab
    label: WSS by doc_id
  - from: coord
    to: lb
    label: ring updates
    style: dashed
  - from: collab
    to: coord
    label: membership heartbeat
  - from: api
    to: auth
    label: check role
  - from: collab
    to: auth
    label: role on join
  - from: auth
    to: acl-cache
  - from: auth
    to: meta
    label: on cache miss
  - from: api
    to: meta
    label: docs, comments, versions
  - from: api
    to: blobs
    label: load snapshot
  - from: collab
    to: oplog
    label: conditional append
  - from: collab
    to: blobs
    label: load on takeover
  - from: collab
    to: kafka
    label: committed ops
    style: dashed
  - from: kafka
    to: snapw
    style: dashed
  - from: snapw
    to: oplog
    label: read ops
  - from: snapw
    to: blobs
    label: write snapshots
  - from: snapw
    to: meta
    label: latest snapshot rev
  - from: kafka
    to: fanout
    style: dashed
  - from: fanout
    to: client
    label: read-only live stream
    style: dashed
```

## Deep Dives

### Concurrency control: OT, CRDTs or locking

Two people edit "abc" at revision 10. Alice inserts "X" at position 1; Bob deletes
the character at position 2 ("c"). Applied naively in different orders, Alice ends up
deleting "b" instead of "c" and the copies diverge. Index-based edits need a concurrency
control scheme.

- **Locking** (one editor per document or per paragraph) avoids conflicts by forbidding them. It is simple, but it is not real-time collaboration and fails the requirements.
- **Last-writer-wins on the whole document or block** silently discards one person's edit. Acceptable for small independent fields, not for running text.
- **Operational transformation (OT).** Operations are index-based; when two operations are concurrent, the later one is rewritten against the earlier one. Bob's `delete(2)`, transformed against Alice's `insert(1, "X")`, becomes `delete(3)`. With a central server that assigns a single total order, the transformation functions only need to make one pair of concurrent operations converge (the property called TP1). Peer-to-peer OT also needs a much harder property (TP2), and several published algorithms turned out to violate it; the central server removes that problem.
- **CRDTs** (sequence types in the RGA, YATA or Fugue family, as in Yjs, Automerge or Loro). Every character gets a unique id and inserts reference their neighbours' ids, so concurrent operations commute and no central ordering is required. Costs: per-character metadata (modern libraries compress it well), tombstones for deleted text that need garbage collection, and rich-text formatting semantics that need careful design.

The reference uses **OT with server ordering**, as described in the High-Level Design. The
client protocol keeps at most one operation in flight. When a remote operation arrives,
the client transforms it against its in-flight and buffered operations before applying
it, and transforms those operations against it in turn. When the acknowledgement arrives,
the buffer becomes the next in-flight operation. Because each client waits for its ack,
the server transforms an operation against at most the operations committed during one
round trip, usually zero to a few. Ties (two inserts at the same position) are broken the
same way on server and clients: the operation committed first goes first, so the outcome
is deterministic.

Why OT here: the product is server-centric with a permission check on every edit; revision
numbers give a linear history that makes snapshots, version history and catch-up trivial
(`ops after rev R`); and operations stay compact. The cost is that a server must sequence
every document and long offline periods are hard. A CRDT design is equally valid and is
the better choice when offline-first editing or multi-region active-active editing matter
more (see Trade-offs).

Rich text is modelled as a linear sequence of characters and block markers (paragraph,
heading, list item) with formatting attributes, so the same retain/insert/delete
transformation covers structure and formatting.

### One owner per document: routing, failover and hot documents

OT with server ordering needs one sequencer per document. Options for getting all
editors to it:

- **Stateless servers with ordering in the database.** Any server accepts an operation, reads the head revision, transforms, and appends with a compare-and-set; other servers learn about it through a per-document pub/sub channel. No sticky routing, but every operation costs extra database round trips and busy documents retry on CAS conflicts. Workable at small scale.
- **An explicit per-document assignment** recording which server owns which document. Placement is precise and load-aware, but 4M ownership records with thousands of placement writes per second strain etcd or ZooKeeper even when keys share one lease per server, so it needs a purpose-built placement service.
- **Consistent hashing on doc_id** over the collaboration servers, with only server membership (about 250 entries) in the coordination service. The owner keeps the document in memory and orders operations in-process.

The reference uses consistent hashing. The safety net is the conditional append: the
operation log accepts revision N+1 for a document only once. If two servers ever believe
they own the same document (a network partition, or a ring change that has not yet
propagated), only one append for each revision succeeds. A rejected append means someone
else wrote that revision: the server re-reads the log tail, and if the ring no longer
maps the document to it, it disconnects its clients so they reconnect to the real owner.
A server that loses its coordination-service session also stops serving on its own, so a
partitioned owner fences itself within seconds. The ring is a routing optimization;
correctness comes from the log.

Failover when a server dies:

1. Its coordination-service session expires after about 5 seconds; the ring drops it and its documents map to their successors.
2. Its 20,000–25,000 clients reconnect with exponential backoff and jitter, spreading the load over several seconds.
3. The new owner loads the latest snapshot and the log tail. Nothing acknowledged is lost, because acknowledgement came only after the durable append.
4. Clients send `join` with their `last_rev`, receive the operations they missed, rebase their pending edits on them, and resend the in-flight one with its original `(client_id, seq)`. If that operation had been committed before the crash (the ack was lost), the owner finds it in the log tail and only re-acknowledges it.

Adding servers moves about 1/N of the documents. The old owner hands over gracefully: it
stops accepting operations, tells its clients to reconnect, and the new owner loads from
the log. The pause is a few hundred milliseconds, hidden by local echo.

Hot documents: 100 active editors produce about 200 ops/s, and broadcasting each to 99
others is about 20,000 messages/s, well within one server. Large audiences are the real
risk: an all-hands document with 10,000 viewers must not hang off the owner. Viewers
connect to the Viewer Fan-out service, which consumes `committed-ops` and pushes batched
operations every 250 ms or so. A delay of a second is fine for readers. Joiners beyond
the 100-editor cap are placed in viewer mode.

### Durability, snapshots and version history

The operation log is the source of truth; snapshots are caches of it.

- **Write path.** The owner acknowledges an operation only after the conditional append is committed by the store (replicated within the region, typically 5–10 ms). Appends for one document are sequential, which alone would cap a document at 100–200 ops/s; operations that queue up behind an in-flight append are therefore written together as one row keyed by the batch's first revision. The conditional insert still fences, because every writer starts its batch right after the last batch it knows about, so two writers that disagree collide on the same key.
- **Snapshots.** Without them, opening a document with a million revisions would replay a million operations. Snapshot workers write one every 1,000 operations or after 5 idle minutes, so opening a document costs one object read (about 50 KB) plus at most about 1,000 operations from the log, a few milliseconds of replay. Workers do this rather than owners so that snapshotting does not depend on a session surviving, and owners stay lean.
- **Gap detection.** The owner publishes to Kafka after the append, so a crash between the two can lose an event. Consumers track the last revision per document; a gap in revision numbers triggers a backfill read from the log, so nothing depends on Kafka being complete.
- **Version history.** Revisions are grouped into entries by author and time for display. Showing revision R means loading the nearest snapshot at or before R and replaying at most 1,000 operations. After 30 days the fine-grained operations expire, and history continues at hourly checkpoint granularity; named versions are pinned as permanent snapshots.
- **Restore.** Restoring revision R never rewrites history. The owner computes the difference between the current content and revision R and commits it as a new operation, so collaborators see the restore like any other edit and the restore itself can be undone.

The alternative of storing only full snapshots on every save (a classic autosave) loses
fine-grained history and sends whole documents over the network on every edit; storing
only the operation log forever makes opening old documents slow. The combination keeps
both cheap.

### Reconnects, offline edits, cursors and comment anchors

**Short disconnects.** The client stores its in-flight and buffered operations, plus its
last acknowledged revision, in IndexedDB, so even a tab crash loses nothing that was
typed. On reconnect it joins with `last_rev`, receives the operations it missed,
transforms its pending edits against them, and resends. The `(client_id, seq)` pair
makes resends safe.

**Longer offline periods.** The owner keeps about 1,000 recent operations in memory; older
gaps are paged from the log. After hours offline a client may need to rebase against
thousands of operations. Transforming is cheap, but the merged result can surprise the
user (for example, editing a paragraph someone else deleted), so the client shows that
offline changes were merged and keeps a local copy of its version for manual recovery.
Beyond the 30-day log retention, the client cannot rebase and saves its version as a
copy. True multi-day offline editing is where CRDTs are the stronger choice.

**Cursors and selections.** A cursor is an index at a revision, so it shifts as text is
inserted before it. Each client transforms remote cursors with the same functions it uses
for operations. Updates are coalesced to at most 10 per second, carry no acknowledgement,
and expire after about 30 seconds without a heartbeat so that crashed clients do not
leave ghost cursors behind.

**Comment anchors.** Storing a comment's range as fixed offsets in the metadata store
would break as soon as anyone typed above it. Instead, the range is stored as a pair of
zero-width markers inside the document model; OT moves them with the text, and the
comment row references the anchor id. If all the anchored text is deleted, the comment
is shown as detached, with the originally quoted text.

**Permissions mid-session.** A role change is committed in the metadata store and
published to the owner of that document, which updates the cached role in each affected
session. Operations from a user who has been downgraded to viewer are rejected from that
point on, and a revoked user is disconnected within seconds. Commenters may only send
operations that add or remove comment anchors.

## Key Points

```keypoints
- id: convergent-concurrency-control
  title: Concurrency control that guarantees convergence
  description: >
    Concurrent edits are merged with operational transformation (with a single ordering
    authority per document) or with a sequence CRDT, so all replicas converge and each
    user's intent is preserved. Locking, whole-document last-writer-wins or sending full
    text diffs are not acceptable answers.
  weight: 3
- id: optimistic-local-apply
  title: Local edits apply instantly; the network is off the typing path
  description: >
    The client applies its own edits immediately, keeps unacknowledged operations in a
    pending queue (one in flight, the rest buffered), and rebases them on incoming remote
    operations.
  weight: 2
- id: per-document-ordering
  title: All editors of a document reach one ordering point
  description: >
    Each active document has a single sequencer (for example consistent hashing on the
    document id over stateful collaboration servers) that assigns monotonically
    increasing revisions, or the design uses a CRDT that needs no total order.
    Split-brain is made safe by a fence such as a conditional append on the revision.
  weight: 3
  signals: [coordination]
- id: realtime-transport
  title: Persistent bidirectional connections with fan-out
  description: >
    Clients hold WebSocket (or equivalent) connections; committed operations are pushed
    to co-editors within about 200 ms, with connection counts and servers sized
    explicitly.
  weight: 2
  signals: [websocket-server]
- id: durable-op-log
  title: Operations made durable before acknowledgement, and idempotent
  description: >
    Each operation is appended to a replicated, partitioned log before it is
    acknowledged, and is deduplicated by client id and sequence number so retries after
    reconnects never apply an edit twice.
  weight: 3
  signals: [wide-column-db, kv-store]
- id: snapshots-and-history
  title: Snapshots bound load time and back version history
  description: >
    Periodic snapshots plus a bounded tail of operations make opening a document fast;
    history is served from snapshots and replay, older operations are compacted into
    checkpoints, and restore creates a new revision instead of rewriting history.
  weight: 2
  signals: [object-storage, worker]
- id: failover-and-reconnect
  title: Server failure and reconnects without lost or duplicated edits
  description: >
    When an owner dies, documents move to another server that reloads from durable
    storage; clients reconnect with their last revision, catch up, rebase and resend
    pending operations, with jittered backoff to avoid a reconnect storm.
  weight: 2
- id: ephemeral-presence
  title: Presence and cursors kept ephemeral and transformed
  description: >
    Cursors and selections are throttled, not persisted, expire without heartbeats, and
    are transformed like operations so they stay in the right place.
  weight: 1
- id: access-control-live
  title: Permissions enforced on every operation, including mid-session changes
  description: >
    Roles are checked on join and per operation from session state, and role changes
    propagate to live sessions so revoked or downgraded users lose access within seconds.
  weight: 2
  signals: [auth-service]
- id: large-audiences
  title: Hot documents and large audiences handled separately from editing
  description: >
    The number of editors per document is capped, and large read-only audiences are
    served by a separate fan-out path so they do not overload the document's sequencer.
  weight: 1
```

## Trade-offs and Alternatives

- **CRDT instead of OT.** A sequence CRDT (Yjs, Automerge or Loro style) lets clients merge without a central ordering, which makes long offline editing, peer-to-peer sync and multi-region active-active straightforward. The server still relays, authorizes and persists updates and compacts them into snapshots. It is the better choice for offline-first or local-first products; the costs are metadata and tombstone growth and more work to get rich-text formatting semantics right.
- **Stateless collaboration servers with ordering in the database.** Each operation does a compare-and-set on the document's head revision, and servers exchange operations through a pub/sub channel per document. No consistent hashing or ownership handoff, at the cost of a database round trip per operation and retries on busy documents. A sensible choice for smaller scale or when operational simplicity matters most.
- **Explicit document placement instead of consistent hashing.** A placement service assigns each opened document to a server by current load and records the assignment; routing looks it up. Better load balance, and open documents stay put when servers are added, at the cost of building and operating that service. The same log fence is still needed.
- **Relational operation log.** A sharded Postgres table keyed by `(doc_id, rev)` gives the same fence through its primary key and is simpler to operate at tens of thousands of operations per second. It becomes the wrong choice at millions of writes per second.
- **Block-based documents.** Modelling the document as a tree of blocks with last-writer-wins on block properties and a text CRDT or OT inside each block suits block editors (outliners, wikis) and simplifies structural moves.
- **Server-Sent Events plus HTTP POST** instead of WebSockets works through restrictive proxies and is easier to load-balance, at the cost of more per-message overhead and slightly higher latency.
- **Owner-generated snapshots.** The owner already holds the materialized document and could upload snapshots directly, saving the workers' replay. Valid; the reference prefers workers so snapshotting continues independently of sessions.
- **Per-document home region with migration.** Instead of routing distant editors to one region, the document's owner can move to the region where most current editors are. Useful for globally distributed teams.

## Common Mistakes

- Sending the whole document, or a text diff, on every change and resolving conflicts with last-writer-wins, which loses edits.
- Broadcasting index-based operations without a total order or transformation, so replicas diverge.
- Letting editors of the same document connect to different servers that each apply operations independently, with no single ordering point and no fence against split-brain.
- Acknowledging an edit before it is durable, or writing each keystroke synchronously to a relational database without checking whether millions of writes per second fit.
- Replaying the entire history to open a document because there are no snapshots.
- Persisting cursors and presence in a database, or forgetting to transform cursor positions.
- Waiting on the server before showing the user's own keystrokes.
- Checking permissions only when the document is opened, so a revoked user can keep editing.

## Follow-up Questions

- **How would you support editing offline for several days?** Switch the document model to a sequence CRDT, or keep OT but treat a long-offline client as a branch that is rebased on return with a merge review. CRDTs merge arbitrary histories deterministically, so they are the usual answer; the server stores the merged state and compacts tombstones once all known replicas have seen the deletions.
- **How do you make it multi-region?** Each document has a home region where its owner runs, normally where it was created, and the operation log replicates asynchronously to another region for disaster recovery. Distant editors still get instant local echo but wait one long round trip for remote edits. If a document's editors are mostly elsewhere, its ownership migrates. Active-active editing of one document in two regions requires a CRDT.
- **How do you implement undo?** Undo is local: each client keeps a stack of its own operations, and undoing one means inverting it and transforming the inverse against all operations committed since, then sending it as a normal new operation. Undoing someone else's change is not allowed.
- **How would you add full-text search across documents?** An indexer consumes `committed-ops`, debounces per document (re-index at most every 30 seconds while it is being edited), reads the latest content, and updates a search index. Queries filter by the caller's accessible documents through a permission join or per-document access lists stored with the indexed content.
- **How do you detect a convergence bug in production?** Clients periodically send a hash of their content at a given revision; the owner compares it with its own. A mismatch forces the client to reload from the server's state and records telemetry with the operation sequence for debugging.
- **How do you handle a document that grows very large?** Partition the operation log by revision bucket so no partition grows without bound, load documents incrementally (visible pages first), and keep snapshots in chunks so that a small edit does not rewrite a 10 MB snapshot.
- **What happens if Kafka is down?** Editing continues, because the critical path is client, owner and operation log. Snapshot and viewer fan-out fall behind and catch up from the log using revision gaps when Kafka recovers; document opens get slower because the log tail since the last snapshot grows.
