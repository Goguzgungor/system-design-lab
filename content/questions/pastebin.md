---
slug: pastebin
title: Design Pastebin
difficulty: easy
category: fundamentals
tags: [object-storage, expiry, ttl, cdn, abuse-prevention, read-heavy, security]
summary: Store text pastes up to 10 MB behind shareable links, with expiry, burn-after-read, safe serving and abuse controls.
timeLimitMinutes: 35
---

## Problem

We want to build a service where people paste text, such as code, logs or config files, and get a link they can share. Anyone with the link can view the text in the browser or download it raw.

Pastes can be set to expire. Developers rely on it daily, so it must be fast and dependable.

Design the backend.

## Clarifying Questions

- **What scale should we plan for?** About 10 million new pastes per day, each read about 10 times on average.
- **How big can a paste be?** Text only, up to 10 MB. Most are small; the average is about 10 KB.
- **What expiry options exist?** 10 minutes, 1 hour, 1 day, 1 week, 1 month or never; anonymous pastes default to 1 month. There is also burn-after-read: deleted after the first view.
- **Who can see a paste?** Public, unlisted (anyone with the link) or private (owner only). Most are unlisted.
- **Can pastes be edited?** No. Editing creates a new paste.
- **Do users need accounts?** No, but anonymous users get stricter limits.
- **How quickly must expired content disappear?** It must never be viewable after expiry. Physical deletion within 24 hours.
- **Is abuse a concern?** Yes. People post stolen credentials and malware payloads; we need detection and takedown.

## Functional Requirements

- Create a paste (text ≤ 10 MB) with optional title, language, expiry, visibility and burn-after-read; return its URL.
- View a paste (rendered with syntax highlighting in the browser) and fetch it raw.
- Owners list and delete their pastes; anonymous creators delete with a token returned at creation.
- Expired, deleted and burned pastes stop being served immediately and are physically deleted within 24 h.
- Rate limits, automated scanning, user reports and takedown.
- In-place editing, full-text search, comments, binary uploads (out of scope).

## Non-Functional Requirements

- Latency (pastes ≤ 1 MB): raw read p99 < 100 ms from the CDN, < 300 ms on a miss; create p99 < 500 ms.
- Availability: 99.95% for reads, 99.9% for creates.
- Durability: no paste is lost before it expires.
- Expiry correctness: nothing is served after `expires_at`, including from CDN caches.
- Privacy: unlisted IDs are unguessable; private pastes are never publicly cached.
- Consistency: a paste is readable as soon as the create call returns.
- Scale: 10M creates/day, 100M reads/day, 10 MB maximum size.

## Capacity Estimation

**Traffic**
- Creates: 10M / 86,400 ≈ 116/s average; 3× peak ≈ 350/s.
- Reads: 100M/day ≈ 1,160/s average, ≈ 3,500/s peak; viral spikes land on the CDN.

**Content**
- Raw input: 10M × 10 KB = 100 GB/day.
- Assume 60% expire within a month and 40% are kept: long-term growth ≈ 40 GB/day ≈ 14.6 TB/year raw, ≈ 3.7 TB/year after ~4× gzip compression.

**Metadata**
- ~300 B per paste: 10M × 300 B = 3 GB/day written; net of expiry ≈ 1.2 GB/day ≈ 0.45 TB/year. Small enough for one relational primary for years.

**Bandwidth**
- Reads: 1,160/s × 10 KB ≈ 11.6 MB/s (≈ 93 Mbps) average, ≈ 35 MB/s peak before compression. Writes ≈ 1.2 MB/s.
- At a 60% CDN hit ratio the origin serves ≈ 1,400 reads/s at peak, each one metadata read plus one object GET.

**ID space**
- Five years: 10M × 365 × 5 ≈ 18B pastes. With 7 base62 characters (3.5T IDs) a random guess hits a real paste once in ~190 tries; with 10 random characters (62^10 ≈ 8.4 × 10^17, ≈ 59.5 bits), once in ~46M.

## API Design

```http
POST /api/v1/pastes
Authorization: Bearer <token>        # optional
Idempotency-Key: <uuid>
Content-Type: application/json       # CLIs may send text/plain + query params
{ "content": "...", "title": "crash log", "language": "python",
  "expires_in": "1d", "visibility": "unlisted", "burn_after_read": false }
→ 201 { "id": "x7Kp2QmZ9a", "url": "https://paste.example/x7Kp2QmZ9a",
        "raw_url": "https://pastecontent.example/x7Kp2QmZ9a",
        "expires_at": "...", "delete_token": "..." }
→ 413 over 10 MB | 422 blocked content | 429 rate limited

GET    /api/v1/pastes/{id}              # metadata; signed raw URL if private
GET    https://pastecontent.example/{id}  # raw text; 404 unknown, 410 gone
POST   /api/v1/pastes/{id}/reveal       # burn-after-read: returns content once
DELETE /api/v1/pastes/{id}              # owner auth or delete token
GET    /api/v1/me/pastes?cursor=...
POST   /api/v1/pastes/{id}/reports      # abuse report
```

## Data Model

**pastes**: PostgreSQL (primary, synchronous standby, read replica), primary key `paste_id`.
- `paste_id` (10 chars), `owner_id` (nullable), `title`, `language`, `size_bytes`, `sha256`, `blob_key` (random UUID), `visibility`, `burn_after_read`, `status` (active | expired | deleted | consumed | removed), `scan_status`, `created_at`, `expires_at` (nullable), `blob_deleted_at`, `delete_token_hash`.
- Indexes: `(owner_id, created_at)`; partial `(expires_at) WHERE status = 'active'` for the sweeper; partial `(paste_id) WHERE status <> 'active' AND blob_deleted_at IS NULL` for cleanup.

**Blobs**: object storage (e.g. S3), key `blob_key`, gzip-compressed, encrypted at rest.

**reports** and **blocked_hashes** (SHA-256 of known-bad content) live in the same database.

Why this split: metadata is small and queried by several keys; content is large, variable and immutable. Object storage is 5–10× cheaper per GB than database storage, streams large bodies and has no item-size cap. Postgres fits the metadata: ≤ 350 writes/s and 0.45 TB/year suit one primary, with secondary indexes, conditional updates for burn-after-read, and row state that drives cleanup.

## High-Level Design

**Create.** The API gateway terminates TLS, authenticates optional tokens, checks per-account or per-IP quotas with the rate limiter, and rejects a declared body over 10 MB. The Paste Service generates a 10-character ID from a cryptographic random source, streams the body while counting bytes, hashing and gzip-compressing, rejects blocklisted hashes, PUTs the blob to S3, then inserts the metadata row in the Postgres primary (a duplicate ID, ~1 in 46M, retries with a new ID). It then publishes `paste.created` to SQS and returns 201.

**Read.** The page is a static app shell on the CDN; the browser fetches metadata from the API and content from `pastecontent.example` via the CDN. On a miss, the Paste Service reads metadata from a replica (falling back to the primary if not found, so a just-created paste works), checks status, visibility and `expires_at`, and streams the gzip bytes unchanged. Public and unlisted responses carry `Cache-Control: public, max-age = min(remaining lifetime, 1 h)`; private and burn-after-read responses carry `no-store`.

**Background.** The Abuse Scanner consumes `paste.created`, checks the blob with detectors and reputation feeds, and can set `status = removed`. The Expiry Sweeper marks due pastes `expired` every minute. The Cleanup Worker deletes blobs and purges CDN URLs for every non-active paste. A nightly reconciliation job deletes blobs older than a day that no row references, so in-flight creates and replica lag never cause a wrong delete.

```graph
title: Pastebin reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Browser / CLI
  - id: cdn
    type: cdn
    label: CDN (app shell + raw content)
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: TLS, auth, 10 MB body cap
  - id: limiter
    type: rate-limiter
    label: Rate Limiter (per IP / account)
  - id: paste-svc
    type: app-server
    label: Paste Service
    note: stateless, streams + gzip
  - id: pg
    type: primary-db
    label: "Postgres primary: pastes"
  - id: replica
    type: read-replica
    label: Postgres read replica
  - id: blobs
    type: object-storage
    label: "S3: paste blobs (gzip)"
  - id: queue
    type: message-queue
    label: "SQS: paste-created"
  - id: scanner
    type: worker
    label: Abuse Scanner
  - id: reputation
    type: third-party-api
    label: Malware / URL reputation feeds
  - id: sweeper
    type: scheduler
    label: Expiry Sweeper (every minute)
  - id: cleanup
    type: worker
    label: Cleanup Worker
  - id: reconcile
    type: batch-processor
    label: Nightly orphan reconciliation
edges:
  - from: client
    to: cdn
    label: view / raw GET
  - from: client
    to: gateway
    label: "API: create, metadata"
  - from: cdn
    to: gateway
    label: cache miss
  - from: gateway
    to: limiter
    label: check quota
  - from: gateway
    to: paste-svc
  - from: paste-svc
    to: blobs
    label: PUT / GET blob
  - from: paste-svc
    to: pg
    label: insert, burn, fallback read
  - from: paste-svc
    to: replica
    label: metadata reads
  - from: pg
    to: replica
    label: replication
    style: dashed
  - from: paste-svc
    to: queue
    label: paste.created
    style: dashed
  - from: queue
    to: scanner
    style: dashed
  - from: scanner
    to: blobs
    label: read content
    style: dashed
  - from: scanner
    to: reputation
    label: lookup
    style: dashed
  - from: scanner
    to: pg
    label: mark removed
    style: dashed
  - from: sweeper
    to: pg
    label: mark expired
    style: dashed
  - from: cleanup
    to: pg
    label: poll pending cleanups
    style: dashed
  - from: cleanup
    to: blobs
    label: delete blob
    style: dashed
  - from: cleanup
    to: cdn
    label: purge URL
    style: dashed
  - from: reconcile
    to: replica
    label: referenced blob keys
    style: dashed
  - from: reconcile
    to: blobs
    label: delete orphans
    style: dashed
```

## Deep Dives

### Where content lives, size limits and write ordering

- **In the database row:** one read per view and one transactional write, but 10 MB values exceed key-value item limits and bloat relational replication, backups and buffer caches.
- **Object storage plus a metadata row:** cheap, durable, streams large bodies; costs an extra request per uncached read and a two-step write.
- **Hybrid:** pastes under ~8 KB stored in the row. Saves the object GET for most pastes but doubles the paths for reading, scanning and deletion.

**Reference choice:** everything in object storage; the CDN hides the extra GET for most reads, and one path keeps scanning, cleanup and serving uniform.

The blob is written first, then the row, so a crash in between leaves an unreferenced blob (removed nightly), never a row pointing at nothing. The blob key is a random UUID, not the paste ID, so an ID collision cannot overwrite another paste's content.

Size is enforced twice: the gateway rejects a declared `Content-Length` over 10 MB, and the service counts bytes while streaming, because chunked uploads declare no length. Blobs are stored gzipped and served with `Content-Encoding: gzip`, so the origin never recompresses.

### Expiry, burn-after-read and cleanup

Two separate problems: never *serve* an expired paste, and *delete* it within 24 h. Every read checks `expires_at > now()` (else 410) and CDN max-age never exceeds the remaining lifetime, so correctness never depends on cleanup.

For deletion:
- **Database TTL** (key-value stores) is free but often deletes only "within days", missing the 24 h target; blobs still need a trigger.
- **Object storage lifecycle rules** on expiry-class prefixes (`1d/`, `1w/`) need no code but cover only fixed classes, not deletes, burns or takedowns.
- **Sweeper plus cleanup state machine** (reference). Every minute the sweeper marks due rows `expired` in batches of 1,000 via the partial index. Deletes, burns and takedowns set their own statuses. The Cleanup Worker polls non-active rows whose blob still exists, deletes the blob, purges the CDN URL and sets `blob_deleted_at`. Each step is idempotent, so a crash just repeats work. Tombstone rows answer 410 for 30 days, then are deleted.

One mechanism covers every removal reason within minutes, with no dual write between database and queue: the row is the work item. Load: ~6M expiries/day ≈ 70/s.

**Burn-after-read** needs exactly one winner: `UPDATE ... SET status = 'consumed' WHERE paste_id = $1 AND status = 'active' RETURNING blob_key` on the primary. Content is released only by `POST /reveal` after a click, because chat apps and mail scanners prefetch links with GET and would burn the paste before the recipient sees it.

### Unguessable IDs and safe, cacheable reads

In a URL shortener, shortness is the goal; here an unlisted paste is protected only by the secrecy of its ID. Seven characters would let a scraper find a paste every ~190 guesses; ten cryptographically random characters push that to one in ~46M, and IPs with high 404 rates are throttled. Random IDs need no allocator; the primary key catches the rare collision.

Pastes are immutable, so the CDN caches each paste URL with max-age capped at the remaining lifetime; an origin shield collapses concurrent misses for a viral paste into one origin fetch. Private pastes use 5-minute signed URLs and `no-store`.

Raw content comes from a separate, cookie-less domain as `text/plain; charset=utf-8` with `X-Content-Type-Options: nosniff` and a sandboxing Content-Security-Policy, so a paste containing HTML or JavaScript cannot execute in the main site's origin and steal sessions. The viewer inserts text through the highlighter, never as HTML.

### Abuse controls

- **At the edge:** token buckets per account and IP (anonymous: ~20 pastes/hour), CAPTCHA above thresholds, 404-rate limits against ID scanning.
- **Synchronous and cheap (< 5 ms):** size cap and an exact SHA-256 blocklist of content already taken down, which stops reposts of the same dump.
- **Asynchronous:** credential-dump and secret detectors, malware signatures, URL reputation lookups and a classifier; outcomes are removal, quarantine behind an interstitial, or human review. Scanning 10 MB takes seconds, too slow for creates, so exposure equals scanner lag, targeted under a minute.
- **Reports:** several reports from distinct users quarantine a paste pending review.
- **Takedown:** `status = removed` blocks the origin at once; the Cleanup Worker purges the CDN within seconds. Rows still `scan_status = pending` after 5 minutes (lost message) are re-enqueued.

## Key Points

```keypoints
- id: content-metadata-split
  title: Content in blob storage, metadata in a database
  description: >
    Large, variable-size, immutable content goes to object storage; small metadata
    (owner, expiry, status, pointer) goes to a database, justified by size and cost.
  weight: 3
  signals: [object-storage]
- id: size-limit-enforcement
  title: Size limits enforced on declared and actual bytes
  description: >
    Oversized uploads are rejected from the declared length and again while
    streaming, since declared lengths can be absent or wrong.
  weight: 2
  signals: [api-gateway]
- id: expiry-checked-on-read
  title: Expiry enforced at read time, including caches
  description: >
    Every read checks expiry and cache lifetimes are capped at the remaining paste
    lifetime, so correctness does not depend on cleanup.
  weight: 3
- id: reliable-cleanup
  title: Reliable physical deletion of expired and removed pastes
  description: >
    Metadata and blobs are deleted within a bounded time by idempotent steps (sweeper,
    TTL plus change stream, or lifecycle rules); orphan blobs are reconciled.
  weight: 3
  signals: [worker, scheduler, batch-processor]
- id: unguessable-ids
  title: Unguessable paste IDs
  description: >
    Unlisted pastes rely on ID secrecy, so IDs are long and random (about 60 bits),
    sized from the paste count; collisions are caught on insert.
  weight: 3
- id: edge-caching-immutable-content
  title: Edge caching of immutable pastes
  description: >
    Public and unlisted pastes are cached (CDN or origin cache) with purge on removal; private
    and burn-after-read pastes are never publicly cached.
  weight: 2
  signals: [cdn, cache]
- id: abuse-controls
  title: Abuse detection and takedown
  description: >
    Rate limits, cheap synchronous checks, asynchronous scanning, user reports and
    a takedown path that also clears caches.
  weight: 2
  signals: [rate-limiter, worker, message-queue]
- id: safe-raw-serving
  title: User content cannot run as code on the main site
  description: >
    Raw pastes are served as plain text with nosniff from an isolated domain; the
    viewer never renders paste content as HTML.
  weight: 2
- id: burn-after-read-atomicity
  title: Burn-after-read is atomic and prefetch-safe
  description: >
    A conditional update lets exactly one reader win, and content needs an explicit
    action so link previews do not consume it.
  weight: 1
```

## Trade-offs and Alternatives

- **Key-value store for metadata** (DynamoDB, Cassandra) with native TTL and a change stream feeding cleanup: better at much larger scale; keep a sweeper if TTL lag exceeds the deletion target.
- **Hybrid inline storage** of small pastes in the metadata row: fewer object GETs and lower miss latency, at the cost of two code paths.
- **Lifecycle rules by expiry-class prefix** as the main deletion path: least code when removals are only fixed expiry classes.
- **Content-addressed deduplication** (key = SHA-256, reference counts): saves storage on repeated pastes, but complicates deletion and can reveal that someone else uploaded the same content.
- **Key-generation service** handing out pre-generated random IDs: no insert collisions, one more service to run.
- **Presigned GET redirects** instead of streaming through the service: offloads the origin, but unique URLs defeat CDN caching; good for private pastes.

## Common Mistakes

- Storing multi-megabyte paste bodies in database rows or in Redis.
- Enforcing expiry only by deleting data, so TTL lag or a CDN copy serves expired content.
- CDN max-age longer than the remaining lifetime, or no purge on delete and takedown.
- Short or sequential IDs for unlisted pastes, making them enumerable.
- Serving raw pastes as HTML on the main domain (stored XSS).
- Trusting `Content-Length` alone for the size limit.
- Writing the row before the blob, or never reconciling orphan blobs.
- Burn-after-read as read-then-delete, or released on GET so link previews burn it.

## Follow-up Questions

- **How would you add versioned editing?** A `paste_versions` table `(paste_id, version, blob_key)`; each edit uploads a new blob. Versioned URLs cache for the paste's lifetime; the "latest" URL gets a short max-age and a purge on edit.
- **A paste hits a news site and gets 50K reads/s. What happens?** The CDN serves it; the origin shield turns misses into about one origin fetch per max-age window.
- **How would you add search over public pastes?** Index public pastes asynchronously after scanning; never index unlisted or private ones. The Cleanup Worker also unindexes removed pastes.
- **What if pastes up to 1 GB were allowed?** Multipart presigned uploads straight to object storage, a finalize call that verifies size and hash, scanning before the paste becomes visible, and a truncated preview with range requests in the viewer.
- **The Cleanup Worker was down for a day. What is the impact?** Nothing expired is served, since reads and CDN max-age enforce expiry; only storage and the 24 h deletion target suffer. At ~500 deletions/s, net of ~70/s new expiries, the 6M-row backlog drains in about four hours. Alert on the oldest pending cleanup.
