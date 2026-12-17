---
slug: distributed-email
title: "Design an Email Service (Gmail)"
difficulty: hard
category: productivity
tags: [smtp, durability, sharding, search, spam-filtering, sync, notifications, blob-storage]
summary: Build a consumer email service that sends and receives internet mail, stores billions of mailboxes, and offers search, spam filtering and real-time sync.
timeLimitMinutes: 60
---

## Problem

Design a web-based email service like Gmail. Users get an address, send and receive mail
to and from anyone on the internet, organize it, search it, and read it on several devices.

New mail should show up quickly, nothing a user has received should ever disappear, and
the service should keep spam and dangerous messages out of the inbox.

Assume this is a large consumer service with hundreds of millions of daily users. Walk me
through how you would build the backend.

## Clarifying Questions

- **What is in scope?** Sending and receiving mail (including mail to and from other providers), conversations, labels and folders, attachments, search, spam and malware filtering, and real-time updates across devices. Calendar, chat and contacts beyond address autocomplete are out of scope.
- **What scale?** About 1 billion mailboxes and 500 million daily active users. A mailbox receives about 30 legitimate messages a day; active users send about 5.
- **How much storage per user?** A 15 GB quota. The average mailbox holds about 2–3 GB and grows by a few hundred MB a year.
- **Message size limits?** Up to 25 MB per message including attachments. Bigger files are shared as links, which you can ignore.
- **How fast should delivery be?** Mail between two of our users should appear within a few seconds. For external mail, a few seconds after the other server hands it over.
- **Do clients other than ours need access?** Our web and mobile apps first. Supporting standard IMAP and SMTP submission for third-party clients is worth discussing briefly.
- **Deletion and privacy?** Trash and Spam are purged after 30 days, and data a user deletes must be truly gone within a bounded time. Encrypt in transit and at rest; end-to-end encryption is out of scope.

## Functional Requirements

- Send mail with To/CC/BCC and attachments up to 25 MB to our users and external addresses.
- Receive internet mail over SMTP; reject or filter spam, phishing and malware.
- List conversations by label (Inbox, Sent, user labels), open a thread, mark read/unread, star, archive, delete, report spam.
- Full-text search over one's own mailbox with operators (from:, to:, has:attachment, before:, label:).
- Drafts with autosave; sync state across web and mobile; real-time new-mail notifications.
- User filters (auto-label, archive, forward) and blocked senders.
- Bounce notifications when external delivery fails permanently.
- IMAP access for third-party clients (brief discussion).
- Calendar, chat, contacts management, end-to-end encryption (out of scope).

## Non-Functional Requirements

- Durability: once the service accepts a message (SMTP 250 or a successful send API call), it is never lost; stored mail targets eleven nines.
- Availability: 99.99% for reading and sending. Inbound SMTP should also be highly available, although senders retry for days during an outage.
- Latency: inbox list p99 < 200 ms, open a message p99 < 300 ms, search p99 < 500 ms; internal delivery p99 < 10 s from send to recipient's inbox; push notification within 5 s of delivery.
- Consistency: read-your-writes and atomic updates within a mailbox (message, labels, counters, change log move together); search index and cross-region replicas are eventually consistent, with search lag under ~10 s.
- Scale: 1B mailboxes, ~700K deliveries/s at peak, exabytes of stored mail.
- Security: TLS for every hop we control, encryption at rest, isolation between mailboxes, protection against account takeover and outbound spam.

## Capacity Estimation

**Traffic**
- Deliveries: 1B mailboxes × 30 = 30B/day ÷ 86,400 ≈ 350K/s average, ~700K/s at peak (2×).
- The SMTP edge also turns away about as many spam attempts again, so it handles ~1.4M message attempts/s at peak. Most are rejected after cheap connection checks, before any message body is transferred.
- User sends: 500M × 5 = 2.5B/day ≈ 29K/s average, ~60K/s peak. Internal recipients are already counted in deliveries.
- Mailbox API calls (list, open, modify, sync): 500M × 40 = 20B/day ≈ 230K/s average, ~500K/s peak.
- Message opens: 500M × 15 = 7.5B/day ≈ 87K/s, ~200K/s peak; at ~30 KB per body that is ~6 GB/s from the blob tier.
- Searches: 500M/day ≈ 6K/s average, ~15K/s peak.

**Storage**
- Average raw message ~50 KB: ~15 KB of headers and HTML body plus ~35 KB of attachments amortized (about 10% of messages carry ~350 KB). Body text compresses ~3×, attachments are stored once per content hash, and a message sent to several of our users is stored once. Effective size ~30 KB per delivery.
- Blobs: 30B × 30 KB = 900 TB/day ≈ 330 PB/year logical; erasure coding at ~1.4× overhead → ~460 PB/year raw. Total stored ≈ 1B × 2.5 GB = 2.5 EB, most of it older than a month and rarely read.
- Metadata: ~600 B per delivered message (ids, thread, labels, flags, sender, subject, snippet, blob references) → 18 TB/day ≈ 6.6 PB/year, ~26 PB/year with three Raft replicas plus the DR copy. The mail already stored (2.5 EB ÷ 30 KB × 600 B) implies ~50 PB of metadata today.
- Search index: ~4 KB of indexable text per message, index ≈ 40% of text → ~1.6 KB per message → ~48 TB/day ≈ 17.5 PB/year.

**Write load and connections**
- Each delivery writes ~5 metadata rows (message, thread, label index, counters, change log) → ~3.5M row writes/s at peak, grouped into ~700K per-mailbox transactions.
- Ingest bandwidth: at most 700K/s × 50 KB ≈ 35 GB/s (~280 Gbps) across the regional SMTP edges; less in practice, because one multi-recipient message counts as several deliveries.
- Push: ~50M concurrent web connections at ~100K per server → ~500 notifier servers; mobile devices go through the platform push services.

## API Design

```http
GET  /v1/threads?label=INBOX&limit=50&pageToken=...
     -> {threads:[{threadId, subject, snippet, participants, lastDate, unread, labelIds}], nextPageToken}

GET  /v1/threads/{threadId}
     -> {messages:[{messageId, from, to, cc, date, bodyHtml, attachments:[{id, name, size}]}]}

GET  /v1/messages/{messageId}/attachments/{attachmentId}
     -> 302 to a short-lived signed blob URL

POST /v1/attachments                  resumable upload -> {attachmentId}

POST /v1/messages/send
     {clientMsgId, to[], cc[], bcc[], subject, bodyHtml, attachmentIds[], inReplyTo?}
     -> {messageId, threadId}         clientMsgId makes client retries idempotent

PUT  /v1/drafts/{draftId}             autosave; version number rejects stale overwrites

POST /v1/messages/batchModify        {messageIds[], addLabelIds[], removeLabelIds[]}

GET  /v1/search?q=from:alice has:attachment invoice&pageToken=...

GET  /v1/changes?since=88127340
     -> {changes:[{seq, type, messageId, labelsAdded, labelsRemoved}], historySeq}
     410 Gone if `since` is older than the change log retention -> full resync

WS   /v1/stream                       server pushes {historySeq} hints

SMTP :25 inbound MX; :587 authenticated submission and IMAP :993 for third-party clients
```

## Data Model

**Mailbox metadata** lives in a store sharded by `userId`, where each shard is a
Raft-replicated group with a single leader and multi-row transactions inside the shard
(a Spanner-style database with tables interleaved under the user, or sharded MySQL with
userId as the sharding key). Every query is scoped to one mailbox, and one delivery must
update several rows atomically, so the mailbox is the unit of partitioning and of
transactions. Each shard's Raft group spans three zones in the user's home region, with an
asynchronous replica in a second region for disaster recovery. A directory maps userId → shard
so mailboxes can be moved when shards fill.

| Table | Key | Fields |
|---|---|---|
| mailbox | userId | historySeq, quotaUsedBytes, settings, filters |
| messages | (userId, messageId) | threadId, internalDate, from, to/cc summary, subject, snippet, labelIds, flags (read, starred), size, mimeBlobRef, attachment hashes, rfcMessageId, deliveryKey |
| threads | (userId, threadId) | subject, participants, messageIds, labelIds, lastDate, unreadCount |
| label_index | (userId, labelId, lastDate desc, threadId) | snippet; range scan gives a label's newest threads |
| label_counts | (userId, labelId) | total, unread |
| changes | (userId, seq) | type, messageId, labels added/removed; kept 30 days |
| rfc_ids | (userId, rfcMessageId) | messageId, threadId; used for threading and dedup |

`messageId` is a 64-bit time-ordered id; `deliveryKey` = hash(ingestId, recipient) with a
unique constraint, so retried deliveries are no-ops.

**Blobs** (erasure-coded object storage, hot tier on SSD for the last ~30 days, colder tiers
after): compressed MIME without large attachments, keyed by message content hash;
attachments keyed by SHA-256 of their content and reference-counted. Deduplication happens
server-side and is invisible to clients. Each blob is encrypted with its own data key, and
every mailbox that references it stores that data key wrapped with the user's key. Destroying
a user's key makes all of that user's references unreadable; the blob itself is deleted when
its last reference goes away.

**Address directory** (replicated key-value store, cached at the SMTP edge): address or
alias → userId, used to accept or reject `RCPT TO` in microseconds.

**Search index**: per-user inverted index segments; details in the deep dive.

**Connection registry** (Redis): userId → notifier nodes holding that user's open connections.

## High-Level Design

**Inbound mail.** Senders find our SMTP edge through MX records. The edge checks the
connecting IP's reputation and rate limits, validates each recipient against the address
directory, verifies SPF, DKIM and DMARC, and receives the message. Before answering 250 it
writes the raw MIME to the blob store and a small pointer record to the Kafka topic
`inbound-mail`, both replicated across zones. Delivery workers consume the topic, run spam,
phishing and malware classification, apply user filters, assign the thread, and write the
message row, thread, label index, counters and change log entry in one transaction on the
recipient's shard. For multi-recipient mail they repeat the metadata write per recipient,
all pointing at the same blob.

**Change propagation.** Every committed mailbox transaction appears on the Kafka topic
`mailbox-changes` through change data capture. Indexers consume it and update the
recipient's search index. The notifier consumes it and pushes a "mailbox changed" hint to
open web sessions and through the mobile push services. The same stream invalidates cached
inbox pages and counts.

**Reading.** Clients call the Mailbox API through the API gateway. The first inbox page and
label counts come from Redis when present, otherwise from a range scan on `label_index` in
the user's shard. Opening a message reads the MIME blob; attachments are served through
signed URLs straight from the blob store. Search goes to the user's index partition and then
filters results against current labels in the metadata store.

**Sending.** The Send service checks per-account rate limits, stores the composed MIME in the
blob store, and writes the Sent copy to the sender's mailbox in one transaction with an
idempotency key. Internal recipients are handed to `inbound-mail`, so they share the
delivery path (with lighter spam checks). External recipients go to outbound queues keyed by
destination domain. Outbound MTAs look up MX records, sign with DKIM, deliver over TLS, and
retry temporary failures with backoff for up to 5 days. Permanent failures produce a bounce
message that goes back through `inbound-mail` to the sender.

```graph
title: Email service reference architecture
direction: LR
nodes:
  - id: ext
    type: third-party-api
    label: Other mail providers (SMTP)
  - id: smtpin
    type: service
    label: Inbound SMTP edge (MX)
    note: reputation, SPF/DKIM/DMARC
  - id: inq
    type: event-stream
    label: "Kafka: inbound-mail"
  - id: dir
    type: kv-store
    label: Address directory (cached)
  - id: spam
    type: ml-model
    label: Spam / phishing / malware models
  - id: delivery
    type: worker
    label: Delivery workers
    note: filters, threading, fan-out
  - id: blob
    type: object-storage
    label: "Blob store: MIME + attachments"
  - id: meta
    type: sharded-db
    label: Mailbox metadata (sharded by user)
  - id: events
    type: event-stream
    label: "Kafka: mailbox-changes"
  - id: search
    type: search-index
    label: Per-user search index + indexers
  - id: notify
    type: notification-service
    label: Notifier (WebSocket, APNs/FCM)
  - id: client
    type: client
    label: Web / Mobile clients
  - id: gw
    type: api-gateway
    label: API Gateway
  - id: mailapi
    type: service
    label: Mailbox API
  - id: cache
    type: cache
    label: "Redis: inbox pages + counts"
  - id: send
    type: service
    label: Send Service
    note: rate limits, idempotency
  - id: outq
    type: message-queue
    label: Outbound queues (per domain)
  - id: smtpout
    type: worker
    label: Outbound MTAs
    note: DKIM signing, retries, bounces
edges:
  - from: ext
    to: smtpin
    label: SMTP + TLS
  - from: smtpin
    to: dir
    label: RCPT TO lookup, quota
  - from: smtpin
    to: blob
    label: raw MIME
  - from: smtpin
    to: inq
    label: pointer, then 250 OK
  - from: inq
    to: delivery
    style: dashed
  - from: delivery
    to: spam
    label: classify
  - from: delivery
    to: blob
    label: split + dedupe parts
  - from: delivery
    to: meta
    label: one tx per recipient
  - from: meta
    to: events
    label: CDC
    style: dashed
  - from: events
    to: search
    label: index
    style: dashed
  - from: events
    to: notify
    label: new mail
    style: dashed
  - from: events
    to: cache
    label: invalidate
    style: dashed
  - from: notify
    to: client
    label: push hint
    style: dashed
  - from: client
    to: gw
    label: HTTPS
  - from: gw
    to: mailapi
  - from: mailapi
    to: cache
  - from: mailapi
    to: meta
  - from: mailapi
    to: search
    label: search
  - from: mailapi
    to: blob
    label: bodies, signed URLs
  - from: gw
    to: send
  - from: send
    to: blob
  - from: send
    to: meta
    label: Sent copy
  - from: send
    to: inq
    label: internal recipients
    style: dashed
  - from: send
    to: outq
    label: external recipients
    style: dashed
  - from: outq
    to: smtpout
    style: dashed
  - from: smtpout
    to: ext
    label: SMTP + DKIM
  - from: smtpout
    to: inq
    label: bounces
    style: dashed
```

## Deep Dives

### Accepting mail without losing or duplicating it

SMTP has a clear handoff: when the receiver answers 250 to the message data, the sender
deletes its copy. Anything we lose after that is gone for good, while a failure before 250
is harmless because the sender retries. So the design must make the message durable before
replying, and keep the SMTP session short.

Options:
- **Local spool on the MTA's disk** (classic mail servers). Fast and simple, but a dead disk
  or host loses accepted mail unless the spool is replicated, and recovery is per-host.
- **Write into the mailbox store during the SMTP session.** Lowest delivery latency, but the
  session now depends on the metadata shards, spam models and multi-recipient fan-out. A slow
  shard turns into SMTP timeouts and duplicate retries.
- **Durable intake, then asynchronous delivery.** Write the raw MIME (up to 25 MB, too big for
  a Kafka record) to the blob store, publish a pointer record {ingestId, blobRef, envelope
  sender, recipients, auth results} to `inbound-mail` with acknowledgement from replicas in at
  least two zones, then reply 250. Typical added latency is ~20–50 ms.

**Reference choice: durable intake plus asynchronous delivery.** The 250 reply depends only on
two highly available replicated systems, and everything slow happens afterwards with retries.

Making delivery effectively once:
- Kafka and the workers give at-least-once processing. Each per-recipient delivery carries
  `deliveryKey = hash(ingestId, recipient)`; the transaction inserts the message row only if
  the key is new, so a retried delivery commits nothing new.
- Senders also retry when a connection drops after we stored the message but before they saw
  250. A second ingest gets a new ingestId, so the worker also checks `rfc_ids` for the same
  RFC Message-ID with the same content hash within a few days and drops the duplicate.
- Fan-out: a message to 40 of our users is one ingest record and one blob; the worker writes 40
  metadata transactions on (usually) 40 shards. A mailing list that expands to 100K members is
  expanded by a separate job in chunks of a few thousand recipients, rate-limited so it cannot
  starve normal mail.

Rejecting versus filtering: anything we can decide during the session (bad IP reputation,
unknown recipient, DMARC reject policy) is refused with a 5xx code, so the sender learns about
it. After 250 we never bounce spam, because the sender address is usually forged and the bounce
would hit an innocent party (backscatter). Accepted spam goes to the Spam label and malware is
quarantined.

### Mailbox storage: threads, labels and per-user consistency

Every read and write in a mail client is scoped to one mailbox, and a single user action
touches several records. Archiving a thread removes the Inbox label from its messages,
deletes a `label_index` row, decrements counters and appends to the change log. If those
diverge, the unread badge drifts and devices sync to wrong states. So the mailbox is the unit
of partitioning and of transactions.

Options:
- **Sharded relational or Spanner-style store keyed by userId.** Multi-row transactions within
  a shard, secondary structures maintained exactly, mature tooling for moving tenants between
  shards. At ~50 PB of metadata and ~2 TB per shard, that is ~25,000 shards, growing by ~3,300
  a year, with only ~30 delivery transactions/s per shard at peak, which is comfortable.
- **Wide-column store with userId as the partition key.** Excellent write throughput and
  storage density, but atomicity across rows is limited (single-row, or a batch within one
  partition), so counters and the change log need idempotent designs plus periodic recounts.
- **One mailbox file or embedded database per user on a storage node** (how many IMAP servers
  work). Strong per-user consistency and simple queries, but replication, failover and
  rebalancing are custom work.

**Reference choice: sharded transactional store keyed by userId**, because the atomic
per-mailbox update is what keeps counters, label listings and sync correct. The wide-column
option is a valid alternative if the candidate explains how they keep the derived rows consistent.

Design details:
- **Labels, not folders.** A message can carry many labels; Inbox, Sent, Trash and Spam are
  system labels. Listing a label is a range scan on `(userId, labelId, lastDate desc)`, and the
  first page of 50 threads is one short scan.
- **Threading is per user.** At delivery, look up `In-Reply-To` and `References` in the user's
  `rfc_ids`; if found, join that thread. Otherwise fall back to the normalized subject (strip
  "Re:", "Fwd:") with an overlapping participant within the last few weeks, or start a new thread.
  Threads are per mailbox because each participant holds a different subset of messages.
- **Hot mailboxes.** A shared support address receiving 100 messages/s makes every delivery
  update the same mailbox row (history sequence, counters). Deliveries for mailboxes flagged as
  hot go to a dedicated lane (a queue partition keyed by userId) where one consumer applies them
  in batches of tens of messages per transaction. Size is not the problem: even a 5M-message
  mailbox is only ~3 GB of metadata, so a mailbox never spans shards; big ones are simply moved
  to emptier shards through the directory.
- **Counters** are updated in the same transaction and recomputed by a nightly job for safety.
- **Quota** is checked at `RCPT TO` time against the cached usage in the address directory: a
  full mailbox gets a temporary 4xx, so the sender retries and the user has time to free space.
  Mail already accepted is still delivered, allowing a small overshoot.

### Searching a user's mailbox

Searches are always within one mailbox. A global index partitioned by term would make every
query read posting lists that mix a billion users and then filter by user, which wastes almost
all the work. Partitioning the index by user makes each query hit one partition.

Options:
- **Elasticsearch or OpenSearch with routing by userId.** Quick to build and fine up to tens of
  millions of mailboxes. At 1B mailboxes and ~17 PB/year of index, shard counts, segment merge
  load and per-document updates (every label or read-state change rewrites a document) become
  the bottleneck.
- **Custom per-user index segments.** Each user's index is a small LSM structure: new messages
  go into a small fresh segment, background merges combine segments, and deletes are tombstones
  removed at merge time. Indexes of recently active users sit on SSD index servers; the rest
  live in blob storage and are loaded on first search (a few hundred ms, once).
- **No index, scan metadata.** Works for header-only queries on small mailboxes, fails on
  full-text queries over 100K messages.

**Reference choice: custom per-user segments.** Only ~500M searches a day spread over 1B
mailboxes, so most indexes are cold and belong on cheap storage. The work scales with one
mailbox, not with the corpus.

Design details:
- **Keep mutable state out of the text index.** Labels, read and starred change constantly. The
  index stores immutable content (from, to, subject, body text, attachment names and extracted
  text up to a cap, date). The search service gets candidate messageIds, then filters by labels
  and flags from the metadata store. Hot filters like `in:inbox` use a per-user label bitmap
  cached next to the index.
- **Freshness.** Indexers consume `mailbox-changes`, fetch body text from the blob store and
  append to the fresh segment within seconds. Users often search for mail that just arrived
  (a verification code), so the target is p99 < 10 s of lag.
- **Ranking.** Operator queries sort by date; free text ranks by a mix of text relevance,
  recency and the user's interactions with the sender.
- **Deletion.** A permanently deleted message gets a tombstone at once and is physically removed
  at the next merge, which is forced within a bounded time to meet deletion commitments.

### Spam, phishing and outbound abuse

More than half of all inbound attempts are unwanted, and the filters must run at ~1.4M
attempts/s without slowing legitimate mail. The reference uses a cascade from cheap to
expensive:

1. **Connection checks** (before the body arrives): IP and network reputation, reverse DNS,
   rate limits per IP and per network, TLS. This rejects most bulk spam for almost no cost.
2. **Recipient checks**: reject unknown addresses and throttle senders that probe many of them.
3. **Sender authentication**: SPF (is this IP allowed to send for the envelope domain), DKIM
   (does the domain's signature over headers and body verify), DMARC (does the visible From
   domain align with a passing SPF or DKIM, and what does the domain owner ask us to do on
   failure). ARC results from trusted forwarders and mailing lists keep legitimate forwarded mail
   from failing.
4. **Content and reputation models** in the delivery pipeline: text and header features,
   URL and domain reputation, sender history, how often our users open or report this sender's
   mail, and per-user signals such as contacts. A cheap model clears most messages; only the
   ambiguous ~10–20% go to heavier models. At ~50 ms of CPU per heavy scoring, running it on all
   700K messages/s would need ~35K cores; the cascade keeps the total near ~10K.
5. **Attachments**: antivirus signatures for all, blocked executable types, and sandbox
   detonation for the small risky fraction (documents with macros, archives).
6. **Feedback**: "report spam" and "not spam" become training labels and update sender
   reputation; models retrain within hours because spammers adapt quickly.

Options for where content filtering runs: inside the SMTP session (allows a 5xx rejection, but
lengthens sessions and couples the edge to model servers) or after acceptance (keeps sessions
short; spam is labeled, never bounced). **Reference choice:** connection, recipient and
authentication decisions in-session, content models after acceptance.

**Outbound abuse** matters as much: one compromised account can send millions of spam messages
and get our sending IPs blocked by other providers, hurting every user. Controls: per-account
daily recipient caps (lower for new accounts), outbound content scoring, anomaly detection on
sudden volume, separate sending IP pools for low-reputation traffic, processing of complaint
reports from other providers, and suspension with re-verification for suspicious accounts.

### Multi-device sync and real-time notifications

A user has the web app open, a phone, and maybe an IMAP client. Each needs to converge on the
same state quickly and cheaply.

Options:
- **Polling** every 30 s: ~150M active clients → 5M requests/s, almost all returning nothing,
  and still up to 30 s of delay.
- **Push the full change payload.** Fast, but pushes get lost, duplicated and reordered across
  connections and push services, so a client can never be sure it is in sync.
- **Push a hint, sync from a change log.** Every mailbox transaction appends a change with the
  next `historySeq` in the same transaction. The push says only "mailbox is now at seq N". The
  client calls `GET /changes?since=<last seq>` and applies the changes in order.

**Reference choice: hint plus change log.** Lost or duplicate pushes do no harm because the
change log is authoritative and ordered, and a reconnecting client catches up with one call. If
the client's seq is older than the 30-day log retention, the API returns 410 and the client
does a full resync of recent threads.

Details:
- **Fan-out to devices.** The notifier consumes `mailbox-changes`, looks up the user's open
  connections in the connection registry and sends the hint over WebSocket (~50M concurrent
  connections, ~500 servers). Phones get a platform push: a visible notification with sender and
  subject for new Inbox mail if the user allows it, otherwise a silent push that triggers a sync.
  IMAP clients get the same signal through IDLE.
- **Coalescing.** A burst of 50 changes in a second becomes one hint per connection.
- **Offline edits.** Clients queue operations (mark read, label, delete) with client operation
  ids. The server applies them idempotently; label changes are set operations, so they
  commute, and for scalar flags the latest server-applied write wins.
- **Latency budget.** Commit → CDC → Kafka → notifier → device takes ~1–2 s typically,
  within the 5 s target.

## Key Points

```keypoints
- id: durable-accept
  title: Durable, idempotent acceptance before acknowledging
  description: >
    Inbound mail is written to replicated storage (blob plus a replicated queue or log) before
    the SMTP 250 reply, because the sender deletes its copy after it. Processing is
    at-least-once with idempotent per-recipient delivery keys, so retries never lose or
    duplicate mail.
  weight: 3
  signals: [message-queue, event-stream]
- id: mailbox-partitioning
  title: Metadata partitioned by mailbox with atomic per-user updates
  description: >
    All queries are scoped to one user, so metadata is partitioned by userId. A delivery or
    label change updates message, thread, label listing, counters and change log together
    (transaction within the shard, or an equivalent idempotent scheme), keeping counts and sync correct.
  weight: 3
  signals: [sharded-db, wide-column-db]
- id: blob-metadata-split
  title: Message bodies and attachments separate from metadata
  description: >
    Large immutable content goes to erasure-coded blob storage with tiering, deduplicated by
    content hash and stored once for multi-recipient mail, while small mutable metadata lives
    in the database.
  weight: 2
  signals: [object-storage]
- id: per-user-search
  title: Search index partitioned by user and updated asynchronously
  description: >
    Search is per mailbox, so the inverted index is partitioned by user rather than by term,
    updated from the change stream within seconds, keeps mutable labels and flags out of the
    text index, and moves cold users' indexes to cheap storage.
  weight: 3
  signals: [search-index]
- id: layered-spam-defense
  title: Layered spam, phishing and malware defense
  description: >
    Cheap connection and reputation checks first, SPF/DKIM/DMARC authentication, then
    ML content and URL classification and attachment scanning, with user feedback as training
    signal; spam is rejected in-session or labeled, never bounced after acceptance.
  weight: 3
  signals: [ml-model]
- id: outbound-delivery
  title: Reliable outbound delivery and sender reputation
  description: >
    External mail goes through queues per destination domain with DKIM signing, retry with
    backoff for days, bounce messages on permanent failure, and per-account limits so
    compromised accounts cannot ruin IP reputation.
  weight: 2
  signals: [message-queue, worker]
- id: sync-and-push
  title: Ordered change log for sync, push only as a hint
  description: >
    Each mailbox has a monotonically increasing change sequence written in the same
    transaction as the change; clients sync with "changes since N", and pushes over WebSocket
    or mobile push only signal that something changed.
  weight: 2
  signals: [notification-service, websocket-server]
- id: threading-labels
  title: Threads and labels modeled per mailbox
  description: >
    Threads are assigned per user from In-Reply-To/References headers with a subject fallback;
    labels are many-to-many with an index sorted by date for fast listing and maintained
    unread counters.
  weight: 2
- id: hot-mailboxes-fanout
  title: Large fan-out and hot mailboxes handled explicitly
  description: >
    Mailing-list expansion is chunked and rate-limited, shared content is stored once, and
    very busy mailboxes use a dedicated lane with group commit and are moved to less loaded
    shards, so one recipient cannot overload a shard.
  weight: 1
```

## Trade-offs and Alternatives

- **Wide-column store (Cassandra, Bigtable, HBase) for metadata.** Higher write throughput
  per dollar and simpler horizontal scaling. Valid if derived rows (label index, counters,
  change log) are kept correct through partition-local batches, idempotent writes and
  periodic recounts.
- **Per-user mailbox files or embedded databases on storage nodes.** The classic IMAP server
  layout; simple and strongly consistent per user. A good fit for a smaller provider or an
  enterprise deployment where custom replication is affordable.
- **Elasticsearch/OpenSearch routed by userId.** The right call up to tens of millions of
  mailboxes or for an enterprise product; build custom per-user segments only when shard
  counts and merge costs hurt.
- **Content filtering inside the SMTP session.** Lets the service reject more spam with a 5xx
  instead of filing it, at the cost of longer sessions and tighter coupling between edge and
  model servers; reasonable for lower-volume or enterprise gateways.
- **Local replicated spool on MTAs instead of a central queue.** Mature MTA software does this
  well; fine if the spool is replicated before 250 (for example to a second host) and spool
  recovery is automated.
- **Separate queue per recipient shard instead of one intake topic.** Re-publishing per-recipient
  delivery tasks keyed by userId gives natural per-mailbox ordering and batching at the cost of
  a second hop.
- **Long polling or server-sent events instead of WebSocket.** Simpler infrastructure for
  one-way hints; equivalent for this use case.
- **Storing each recipient's full copy instead of deduplicating.** Simpler deletion and
  isolation, and avoids reference counting, at a higher storage cost; acceptable for small
  deployments.

## Common Mistakes

- Acknowledging SMTP before the message is durable, or replying 250 and then failing to
  process it with no retry path.
- Partitioning metadata by messageId or time, so listing one user's inbox is a scatter-gather
  across every shard.
- Storing large bodies and attachments in the database row instead of a blob store.
- Building one global search index and filtering by user on every query.
- Ignoring SPF/DKIM/DMARC and treating spam as a single classifier call; or bouncing spam
  after acceptance and creating backscatter.
- Forgetting the outbound side: retries with backoff, bounces, DKIM signing and IP reputation.
- Pushing full message payloads to devices with no ordered change log, so a missed push
  leaves a device permanently out of sync.
- Treating label changes as separate writes, so unread counts drift from the actual messages.

## Follow-up Questions

- **How would you support IMAP clients?** Run an IMAP gateway that maps folders to labels, keeps a per-folder UID sequence derived from the change log (UIDVALIDITY changes only on a rebuild), and translates IDLE to the notifier's hints. Expose SMTP submission on port 587 with authentication through the same Send service.
- **How do you handle a mailing list that sends one message to 2 million of our users?** Accept it once and store the blob once. A fan-out job writes per-recipient metadata in chunks, rate-limited and at a lower priority than person-to-person mail, so it finishes over minutes without delaying normal delivery.
- **A whole region goes offline. What happens to mail?** Intake (blob and queue) and mailbox shards are replicated across three zones before anything is acknowledged, so losing a zone loses nothing. If the whole region is unreachable, senders fall back to our other MX records; other regions accept the mail and hold deliveries for affected mailboxes until their shards return. Mail accepted but not yet delivered in the failed region is delayed, not lost, because it sits on durable multi-zone storage. For a long outage, affected users fail over to the asynchronous cross-region replica, which may be a few seconds behind.
- **How do you implement "undo send"?** Hold outgoing messages in the Send service for the undo window (5–30 s) as a scheduled task before handing them to the queues. Undo cancels the task; after the window it is too late, because external delivery cannot be recalled.
- **How do you delete a user's data completely?** Delete metadata rows, tombstone search entries and force a merge, decrement blob reference counts (blobs with no references left are deleted), and destroy the user's key, so the wrapped blob keys in any backup of that user's metadata can no longer be unwrapped (crypto-shredding).
- **How would you detect a compromised account?** Score logins on device, location and network novelty, and watch for behavior changes such as new forwarding rules, bulk sending to unknown recipients and mass deletions. Respond with step-up verification, temporary send limits and session revocation.
- **How do you show unread counts quickly on every device?** The counts live in `label_counts`, updated in the same transaction as the label change, cached in Redis and invalidated through the change stream. Clients receive new counts with each sync.
