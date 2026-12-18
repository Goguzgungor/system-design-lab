---
slug: instagram
title: Design Instagram
difficulty: medium
category: social
tags: [media-upload, image-processing, video-transcoding, object-storage, cdn, news-feed, ranking]
summary: Design a photo and short-video sharing app, from resumable upload and media processing to storage tiers, CDN delivery and a ranked feed.
timeLimitMinutes: 45
---

## Problem

Let's design a photo and video sharing app like Instagram. People take a photo or a
short video on their phone, add a caption, and share it with their followers. When
they open the app they scroll through posts from the accounts they follow.

Most usage is on phones, often on mobile networks. The service is global and very
large, and people expect images to appear instantly while they scroll.

Take me through the design, from the moment a user shares a post to the moment their
followers see it.

## Clarifying Questions

- **What kind of media do we support?** Photos and short videos up to 60 seconds, one media item per post. Carousels, Stories, Reels, live video and DMs are out of scope.
- **How big is the system?** Assume 500M daily active users and about 100M new posts per day: 80M photos and 20M videos averaging 30 seconds.
- **Is the feed chronological?** No. The feed shows posts from followed accounts, ranked by predicted interest. Recommended posts from accounts you do not follow are out of scope.
- **How fast must a post become visible?** A photo post should be visible to followers within a few seconds of the upload finishing. A video may take up to a minute before it is playable.
- **Do we keep the original file?** Yes, to re-encode later. Originals are rarely read.
- **Are there private accounts?** Yes. Their media must not be reachable through guessable or permanent URLs.
- **What about content safety?** Media must be checked for known illegal content before it is distributed. Detailed moderation workflows are out of scope.
- **Likes and comments?** Likes with counts are in scope; comments only need a count.

## Functional Requirements

- Upload a photo or short video from a phone, resuming after network drops.
- Create a post with a caption that references uploaded media.
- Process media into the sizes and formats different devices need.
- Follow and unfollow accounts; private accounts approve followers.
- Show a ranked, paginated feed of posts from followed accounts.
- Show a profile grid of a user's posts.
- Like a post and see like counts.
- Delete a post, removing its media from view.
- Search, Explore recommendations, Stories, Reels, DMs, ads (out of scope).

## Non-Functional Requirements

- Feed API latency: p99 under 200 ms server-side, returning media URLs, not bytes.
- Media display: first image of the feed rendered in under 1 s on a 4G phone; CDN p95 time-to-first-byte under 50 ms for cached objects.
- Publish latency: photos visible to followers p99 under 5 s after upload completes; videos playable p99 under 60 s.
- Durability: 99.999999999% (eleven nines) for media and originals; an acknowledged upload is never lost.
- Availability: 99.99% for feed and media reads, 99.9% for uploads (clients retry).
- Consistency: eventual for feeds and counts; the author sees their own post immediately.
- Scale: 500M DAU, 100M uploads/day, petabytes of new media per day.

## Capacity Estimation

**Uploads.** 100M / 86,400 s ≈ 1,160 uploads/s on average, about 3,500/s at peak (3x).

**Upload sizes.** Phones resize and compress before upload. A photo arrives at about
1.5 MB. A 30-second 1080p video at about 5 Mbps arrives at 30 × 5 / 8 ≈ 19 MB; call
it 20 MB.

**Stored bytes per item.** Photos get 4 widths (150, 320, 640, 1080 px) in WebP and
AVIF, about 0.5 MB in total, so ≈ 2 MB with the original. Videos get a 5-rung H.264
ladder (240p to 1080p, about 8.5 Mbps combined): 8.5 × 30 / 8 ≈ 32 MB, so ≈ 50 MB
with the original and thumbnails.

**Storage per day.** Photos 80M × 2 MB = 160 TB. Videos 20M × 50 MB = 1 PB. Total ≈
1.2 PB/day ≈ 430 PB/year of logical data. With 3x replication that is about 1.3 EB of
raw disk per year; with erasure coding at 1.4x overhead it is about 600 PB. Video is
86% of the bytes.

**Upload ingress.** Photos 80M × 1.5 MB = 120 TB, videos 20M × 20 MB = 400 TB, so
520 TB/day ≈ 6 GB/s ≈ 48 Gbps on average, about 150 Gbps at peak.

**Feed requests.** 500M DAU × 7 feed loads = 3.5B/day ≈ 40,000/s on average,
120,000/s at peak. With 10 posts per page, hydration reads 400,000 post records/s
on average.

**Media egress.** Assume 100 media impressions per DAU per day: 50B/day ≈ 580,000/s.
A photo at screen size is about 150 KB. A video impression plays about 10 s at
roughly 1.5 Mbps ≈ 2 MB. With 30% of impressions being video, the average is
0.7 × 150 KB + 0.3 × 2 MB ≈ 0.7 MB. 50B × 0.7 MB = 35 PB/day ≈ 400 GB/s ≈ 3.2 Tbps on
average and close to 10 Tbps at peak. Only a CDN can serve this; at a 98% hit ratio
the origin still serves about 8 GB/s.

**Processing compute.** Photos: about 0.5 CPU-seconds each (AVIF encoding dominates),
80M × 0.5 = 40M CPU-s/day ≈ 460 cores. Videos: 20M × 30 s = 600M seconds of video/day;
with a 5-rung ladder at about 1 CPU-second per second of output per rung, that is
3B CPU-s/day ≈ 35,000 cores on average. Video transcoding dominates processing cost
by about 75x.

**Metadata.** A post or media row is about 1 KB: 100M × 2 KB ≈ 200 GB/day ≈ 73 TB/year.
Likes: 5B/day (10 per DAU) ≈ 58,000 writes/s at about 50 B each ≈ 250 GB/day.

**Feed cache.** 500 entries per active user (post ID + author ID, about 32 B with
list overhead) × 500M users ≈ 8 TB, about 16 TB with one replica.

## API Design

```http
POST /v1/uploads
{ "media_type": "video", "size_bytes": 20480000, "sha256": "...", "duration_ms": 30000 }
→ 201 { "upload_id": "u_7f...", "media_id": "m_3c...", "part_urls": ["..."], "expires_at": "..." }
# Photos get one pre-signed PUT URL, videos multipart URLs. Retrying returns the same upload_id.

PUT {pre-signed part URL}          (bytes go straight to object storage)
→ 200 ETag: "..."

POST /v1/uploads/{upload_id}/complete
{ "parts": [ { "n": 1, "etag": "..." }, ... ] }
→ 202 { "media_id": "m_3c...", "status": "processing" }

POST /v1/posts
Idempotency-Key: <UUID>
{ "media_id": "m_3c...", "caption": "...", "location_id": null }
→ 201 { "post_id": "...", "state": "pending_media" | "published" }

GET /v1/feed?cursor={opaque}&limit=10
→ 200 { "items": [ { "post_id", "author", "caption", "like_count",
          "media": { "type": "photo", "preview": "<blurhash>",
                     "variants": [ { "w": 640, "url": "https://cdn.../m_3c/640.avif" }, ... ] } } ],
        "next_cursor": "..." }

GET /v1/users/{user_id}/posts?cursor={post_id}       (profile grid)
PUT | DELETE /v1/posts/{post_id}/like
PUT | DELETE /v1/me/following/{user_id}
DELETE /v1/posts/{post_id}
```

## Data Model

- **Metadata in sharded PostgreSQL**, sharded by `user_id` into a few thousand logical
  shards mapped onto physical clusters. The data is relational, small (tens of TB per
  year) and needs secondary indexes.
  - `users(user_id PK, handle, is_private, follower_count, ...)`
  - `posts(post_id PK, author_id, media_id, caption, state, created_at)`, index
    `(author_id, created_at DESC)` for the profile grid. `state` is
    `pending_media | published | deleted`.
  - `media(media_id PK, owner_id, type, status, original_key, renditions JSONB,
    blurhash, width, height, duration_ms)`. `status` is
    `uploading | processing | ready | failed | deleted`; `renditions` lists each
    variant's width, codec, size and object key.
  - `follows(follower_id, followee_id, status, created_at)` stored in both directions,
    one copy sharded by follower and one by followee; `status` covers pending
    requests to private accounts.
- **Post IDs** are 64-bit: 41 bits of milliseconds, 13 bits of logical shard number
  and 10 bits of sequence. The ID sorts by time and tells the router which shard holds
  the row, without a lookup table.
- **Media IDs** are random 128-bit values, so URLs cannot be enumerated and object keys
  spread evenly over storage partitions.
- **Likes** in a wide-column or key-value store: key `(post_id, user_id)` for "did I
  like this", plus a counter per post maintained asynchronously.
- **Object storage** (S3 or equivalent), two buckets with different lifecycle rules:
  `raw/{media_id}/original` and `media/{media_id}/{rendition}.{ext}`, where
  `rendition` is for example `640.avif` or `720p/seg_00004.m4s`. Objects are
  immutable; changing media creates a new `media_id`.
- **Feed inbox** (Redis): `feed:{user_id}` → list of `(post_id, author_id)`, newest
  first, capped at 500.
- **Feed session** (Redis, 30-minute TTL): `fs:{user_id}:{session}` → the ranked list
  for the current scroll session.

## High-Level Design

**1. Upload.** As soon as the user picks a photo or video, before they type the
caption, the app calls `POST /v1/uploads`. The Upload Service writes a `media` row
(`uploading`) and returns pre-signed URLs for the raw bucket: one URL for a photo,
5 MB multipart part URLs for a video. The app sends the bytes directly to object
storage, retrying failed parts. App servers never carry media bytes.

**2. Complete and enqueue.** The app calls `complete`. The Upload Service checks that
the object exists, size and checksum match, sets the row to `processing`, and
enqueues a job on the photo or video queue (separate queues, so a video backlog
never delays photos).

**3. Process.** Processing workers fetch the original and run: decode and validate
(real file type, dimension and duration limits); remove EXIF metadata such as GPS
while applying orientation; send frames to the safety classifiers (hash matching
against known illegal content plus classifiers); create renditions and a blurhash
preview; write the renditions to the media bucket; and report `media ready` to the
Post Service.

**4. Publish.** Meanwhile the user submits the caption and `POST /v1/posts` creates the
post in `pending_media`. When the media is ready, the Post Service flips media and post
to `ready`/`published` in one transaction (both rows live on the owner's shard) and
emits `post-published` to Kafka. The author sees the post in their own grid at once,
with a processing badge until it is ready.

**5. Fan-out.** Feed fan-out workers consume `post-published`, read the author's
followers in pages, and add the post ID to each recently active follower's
`feed:{user_id}` inbox. Accounts with more than a few hundred thousand followers are
not fanned out; their recent posts are pulled at read time.

**6. Feed read.** `GET /v1/feed` reaches the Feed Service, which collects candidates
from the inbox and from followed large accounts' recent posts (cached per author), removes seen,
deleted and blocked items, scores them with the ranking models, stores the ranked list
in a feed session and returns the first 10 items, hydrated from the metadata cache.
Each item carries several CDN URLs for different widths, or a video manifest URL.

**7. Media read.** The app picks the variant that fits its screen and network and
fetches it from the CDN. Objects are immutable, so the edge caches them for a year;
misses go through a regional shield to the media bucket.

```graph
title: Media pipeline and feed
direction: LR
nodes:
  - id: client
    type: client
    label: Mobile app
  - id: gateway
    type: api-gateway
    label: API Gateway
  - id: upload-svc
    type: service
    label: Upload Service
  - id: raw-bucket
    type: object-storage
    label: "S3: raw uploads"
    note: originals, cold after 30 days
  - id: media-queue
    type: message-queue
    label: "SQS: media jobs (photo / video)"
  - id: workers
    type: worker
    label: Image / Video Processing Workers
  - id: safety
    type: ml-model
    label: Safety Classifiers
  - id: media-bucket
    type: object-storage
    label: "S3: processed renditions"
  - id: cdn
    type: cdn
    label: CDN (edge + regional shield)
  - id: post-svc
    type: service
    label: Post Service
  - id: meta-db
    type: sharded-db
    label: Sharded Postgres (users, posts, media, follows)
  - id: meta-cache
    type: cache
    label: Memcached (posts, users)
  - id: kafka
    type: event-stream
    label: "Kafka: post-published"
  - id: fanout
    type: worker
    label: Feed Fan-out Workers
  - id: feed-cache
    type: cache
    label: Redis (feed inboxes, sessions)
  - id: feed-svc
    type: service
    label: Feed Service
  - id: ranker
    type: ml-model
    label: Feed Ranking Models
  - id: likes-store
    type: wide-column-db
    label: Cassandra (likes, counts)
edges:
  - from: client
    to: gateway
    label: API calls
  - from: client
    to: raw-bucket
    label: upload parts (pre-signed)
  - from: client
    to: cdn
    label: media GET
  - from: cdn
    to: media-bucket
    label: origin fetch
  - from: gateway
    to: upload-svc
    label: create / complete
  - from: upload-svc
    to: meta-db
    label: media row
  - from: upload-svc
    to: media-queue
    label: enqueue job
    style: dashed
  - from: media-queue
    to: workers
    style: dashed
  - from: workers
    to: raw-bucket
    label: read original
  - from: workers
    to: safety
    label: scan
  - from: workers
    to: media-bucket
    label: write renditions
  - from: workers
    to: post-svc
    label: media ready
    style: dashed
  - from: gateway
    to: post-svc
    label: create post / like
  - from: post-svc
    to: meta-db
  - from: post-svc
    to: likes-store
    label: like rows, counts
  - from: post-svc
    to: kafka
    label: post-published
    style: dashed
  - from: kafka
    to: fanout
    style: dashed
  - from: fanout
    to: meta-db
    label: follower pages
  - from: fanout
    to: feed-cache
    label: push post IDs
  - from: gateway
    to: feed-svc
    label: GET /feed
  - from: feed-svc
    to: feed-cache
    label: candidates + session
  - from: feed-svc
    to: ranker
    label: score
  - from: feed-svc
    to: meta-cache
    label: hydrate
  - from: meta-cache
    to: meta-db
    label: on miss
```

## Deep Dives

### Getting bytes from a phone into storage

**Option A: upload through the API servers.** Simple, and bytes can be validated as
they arrive. But mobile uplinks are slow: 3,500 uploads/s at about 2 s per photo and
20 s per video (≈ 6 s on average) means about 20,000 open connections on servers sized
for short API calls, and internal bandwidth doubles.

**Option B: single pre-signed PUT to object storage.** The server signs a URL valid
for, say, 15 minutes for one key and size; the client uploads directly. App servers
only handle two small calls. A failed 20 MB upload on a train restarts from zero.

**Option C: resumable, chunked upload.** The file is split into parts (5 MB for
multipart object storage, or offset-based chunks with a resumable upload protocol).
Each part is retried on its own, and the client can ask which parts arrived after a
reconnect.

The reference uses B for photos (1.5 MB usually finishes in one try) and C via
multipart pre-signed URLs for videos.

Four details make it robust:

- **Pre-upload.** Upload starts when media is selected, so it overlaps with caption
  editing, and the post usually publishes in about the time processing takes.
- **Idempotency.** Upload sessions are keyed by client session and content hash, so
  retrying `POST /v1/uploads` resumes the same session. `POST /v1/posts` carries an
  idempotency key so a retried request does not create two posts.
- **Trust nothing from the client.** The pre-signed URL or upload policy fixes the
  key, maximum size and expiry. The worker detects the real format from the file
  header, and decoders run sandboxed with pixel limits against decompression bombs.
- **Garbage collection.** A lifecycle rule aborts incomplete multipart uploads, and a
  sweeper deletes raw objects whose media was not attached to a post within 24 hours.

### The media processing pipeline

**Precompute vs on-the-fly images.** Lazily, an image service behind the CDN resizes
on the first request for a size and the CDN caches the result: any size works and
nothing unused is stored, but the first view is slow and a new post from a large
account causes a CPU spike. Precomputing a fixed set costs only about 460 cores and
0.5 MB per photo. The reference precomputes 4 widths in AVIF and WebP,
and keeps an on-the-fly resizer only for rare sizes, reading from the 1080 px
rendition.

**Video.** The worker splits the source at keyframes into segments of about 4 s and
fans out one task per segment per rung: a 30 s video at 5 rungs is about 40 parallel
tasks, so wall-clock time is a few seconds rather than a few minutes. A final step
packages HLS/DASH manifests. To meet the 60 s target the post publishes as soon as the
360p and 720p rungs exist; the others follow and are added to the manifest.

**Popularity-based encoding.** AV1 saves roughly 30–50% bandwidth over H.264 at equal
quality but costs many times more CPU to encode. A small share of videos gets most
views, so every video gets H.264 and a background job re-encodes to AV1 only when a
video passes a view threshold: most of the saving for a fraction of the cost.

**Orchestration.** A workflow engine (Temporal, Step Functions) gives retries,
timeouts and visibility. The reference uses queues and idempotent workers instead,
because the photo path is short and runs 80M times a day. Each step is keyed by
`(media_id, step)` and writes to deterministic object keys, so a retry overwrites
instead of duplicating. After 3 failures a job goes to a dead-letter queue and the
media becomes `failed`. Workers autoscale on queue depth; video workers can use spot
capacity because a lost task is simply retried.

**Safety and privacy.** EXIF removal and the known-content hash check run before any
rendition is written to the public bucket, so nothing unchecked ever reaches the CDN.
Slower classifiers can run after publishing and take content down if needed.

### Storage tiers, durability and the CDN

**Durability and cost.** At about 430 PB of new data per year, the redundancy scheme
sets the hardware bill. Three-way replication is simple and fast to repair but triples
storage. Erasure coding (for example 10 data + 4 parity fragments across availability
zones) survives 4 lost fragments at 1.4x overhead. Managed object storage does this
internally; a self-built store would pack small photos into large append-only volume
files to avoid per-file metadata overhead.

**Tiering.** Views fall sharply after the first few days. Lifecycle rules keep
renditions in the standard tier for 30 days and then move them to an
infrequent-access tier. Originals are read only for re-encoding, so they move to an
archive tier after 30 days. Originals are about 45% of stored bytes, so tiering them
alone cuts a large share of the storage bill.

**CDN.** Media URLs contain the immutable `media_id` and rendition, so responses carry
`Cache-Control: public, max-age=31536000, immutable` and never need invalidation for
updates. The target hit ratio is 98%+, reached with tiered caching: edge PoPs miss to a
regional shield, which misses to the bucket, so one viral post causes one origin
fetch per region instead of one per PoP. Posts from accounts with millions of
followers can be pre-warmed into the shields as soon as they publish.

**Private accounts.** Media IDs are random 128-bit values, so URLs cannot be guessed.
For private accounts the feed returns CDN URLs signed with a short expiry (a few
hours); the edge checks the signature, and the signature is left out of the cache key
so all followers share one cached object. A leaked URL works until it expires; that
is the accepted trade-off against checking authorization on every image request.

**Deletes.** The post and media rows are marked deleted at once, so the API stops
returning URLs. Signed URLs expire on their own; for public media the service sends a
CDN purge for the `media_id` prefix. Bytes are deleted after a retention window
(e.g. 30 days, longer under legal hold).

### Building the ranked feed

Fan-out is the usual hybrid: push post IDs into follower inboxes for normal accounts,
pull recent posts from very large accounts at read time. Volume is moderate: 100M
posts × about 150 active followers ≈ 15B inserts/day ≈ 175,000/s, so the threshold can
sit at a few hundred thousand followers.

What differs is ranking. A feed request runs in stages within the 200 ms budget:

1. **Candidates** (about 20 ms): up to 500 IDs from the inbox plus recent posts from
   followed large accounts.
2. **Filtering**: drop posts already seen (a per-user seen set), deleted posts,
   blocked authors and media that is not `ready`.
3. **First-pass ranking** (about 30 ms): a cheap model scores all candidates and keeps
   the top 100.
4. **Second-pass ranking** (about 60 ms): a larger model predicts likes, comments,
   saves and view time for those 100 and combines them into one score.
5. **Rules**: diversity (no more than two posts in a row from one author, mix of photo
   and video) and making sure fresh posts from close connections appear.

The ranked list is stored as the feed session and the cursor points into it;
re-ranking per page would reorder posts and show duplicates. Pull-to-refresh or 30
minutes starts a new session.

If ranking is slow or down, the Feed Service serves the inbox in time order: less
relevant, but available.

Each item includes the blurhash preview and variant URLs. The client draws the
placeholder at once, downloads the right variant, and prefetches the next images and
the first segments of upcoming videos while the user scrolls. This, more than any
server-side gain, makes images seem instant.

## Key Points

```keypoints
- id: direct-media-upload
  title: Media bytes bypass the application servers
  description: >
    Clients upload directly to object storage (or a dedicated upload edge) with
    short-lived scoped URLs, so slow mobile uploads do not tie up API servers.
  weight: 3
  signals: [object-storage]
- id: async-media-processing
  title: Asynchronous processing pipeline produces renditions
  description: >
    Uploads trigger queued jobs that validate, strip metadata, scan and create
    multiple image sizes and a video bitrate ladder; workers are idempotent, retried
    and autoscaled, and the post is published only when its media is ready.
  weight: 3
  signals: [message-queue, worker, workflow-engine]
- id: cdn-delivery
  title: CDN delivery with cacheable, device-appropriate media
  description: >
    A CDN serves media under immutable URLs with long cache lifetimes and tiered
    caching; clients pick a rendition (or stream adaptive bitrate video) suited to
    their screen and network.
  weight: 3
  signals: [cdn]
- id: feed-fanout
  title: Feed generation that copes with very large accounts
  description: >
    Feeds hold post IDs, not media. Post IDs are pushed into follower inboxes for
    normal accounts and pulled at read time for very large accounts (or another
    scheme whose read and write cost is justified with numbers).
  weight: 3
  signals: [worker, cache, event-stream, kv-store, message-queue]
- id: metadata-blob-separation
  title: Metadata and media bytes stored separately, sized with numbers
  description: >
    Small relational metadata lives in a sharded database while media lives in object
    storage; the estimate shows media at petabytes per day, dominated by video, and
    metadata at tens of terabytes per year.
  weight: 2
  signals: [object-storage, sharded-db]
- id: resumable-idempotent-upload
  title: Resumable and idempotent uploads
  description: >
    Large files upload in parts that can be retried individually; repeated upload or
    post requests do not create duplicates; abandoned uploads are cleaned up.
  weight: 2
- id: storage-cost-durability
  title: Durability and storage cost managed explicitly
  description: >
    Erasure coding or replication is chosen with its overhead in mind, and lifecycle
    tiers move cold renditions and rarely read originals to cheaper storage.
  weight: 2
  signals: [object-storage]
- id: ranked-feed-pagination
  title: Ranked feed with stable pagination and a fallback
  description: >
    Candidates are filtered and ranked by a model, the ranked result is kept per
    session so pages do not reorder, and the feed falls back to time order if ranking
    is unavailable.
  weight: 2
  signals: [ml-model]
- id: media-safety-privacy
  title: Safety and privacy of media
  description: >
    Location metadata is stripped, known illegal content is blocked before
    distribution, and private accounts' media is protected with unguessable IDs and
    expiring signed URLs.
  weight: 1
  signals: [ml-model]
```

## Trade-offs and Alternatives

- **On-the-fly image resizing at the edge instead of precomputed renditions.** Valid
  when there are many display sizes or a large back catalogue that would be expensive
  to re-process; pair it with an origin shield.
- **Workflow engine instead of queues and workers.** Better when the pipeline has many
  steps, human review or long waits (for example moderation appeals); costs more per
  execution and adds a dependency.
- **A dedicated upload fleet that receives and streams bytes** instead of pre-signed
  URLs. Valid when bytes must be inspected in flight or storage cannot issue scoped
  credentials, as long as it is sized for long connections and separate from the API.
- **Wide-column store (Cassandra) for posts and follows** instead of sharded
  PostgreSQL. Fine at this volume, especially for multi-region writes, at the cost of
  joins and secondary indexes.
- **Pull-only feed with ranking.** Gather candidates at read time from followed
  accounts' recent posts. Works when users follow few accounts; at hundreds of follows
  read cost and tail latency grow.
- **Chronological feed.** If time order is wanted, the inbox is the feed and ranking
  disappears; the media design is unchanged.

## Common Mistakes

- Sending image and video bytes through the API servers or storing them in the
  database as blobs.
- Treating media as one file: no renditions, so phones download full-size images, or
  no adaptive bitrate streaming for video.
- Doing processing synchronously in the upload request, or publishing a post whose
  media is not yet processed and scanned.
- Ignoring that video dominates storage, egress and compute, and sizing everything as
  if posts were photos.
- Adding a CDN without saying what makes media cacheable (immutable URLs, long TTLs)
  or how private media and deletes work with it.
- No plan for retries: duplicate posts on flaky networks, uploads that restart from
  zero, and abandoned uploads that are never cleaned up.
- Spending the whole interview on the feed and never designing the media path.

## Follow-up Questions

- **A post from an account with 300M followers goes viral. What breaks first?** Not the media: edges cache it and the shield collapses misses. The pressure points are the post's metadata cache key and its like counter: use short-TTL local caches, replicate the hot key, and aggregate like increments in a stream processor.
- **How would you support Stories that disappear after 24 hours?** Same upload and processing path, a 24-hour visibility window, a lifecycle rule that deletes renditions after retention, and a separate Story tray built by fan-out or pulled at read time.
- **How do you add a new image format later?** Backfill from originals in the archive tier, most-viewed media first, writing new renditions under new keys; the API offers the new variant only to clients that support it.
- **How do you prevent hotlinking or scraping of private media?** Short-lived signed URLs tied to the viewer session, rate limits on the feed and media APIs, and unguessable media IDs; a leaked URL is valid only until it expires.
- **How would you make uploads work well on poor networks?** Nearby upload endpoints, smaller parts, device compression tuned to network quality, background upload that survives the app closing, and resuming from the last confirmed part.
- **How do you count likes at 58,000 writes per second?** Write each like as a row keyed by post and user (for the "liked" state and idempotency), and maintain counts asynchronously: a stream processor aggregates per post per second and updates the counter, so counts lag by seconds.
- **How do you serve users in multiple regions?** Media is written in the uploader's region and replicated asynchronously; the CDN is global. Metadata has a home region per user with replicas elsewhere, and feeds are built in the reader's region.
