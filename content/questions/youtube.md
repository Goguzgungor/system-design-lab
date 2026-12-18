---
slug: youtube
title: Design YouTube
difficulty: medium
category: media
tags: [video-streaming, transcoding, adaptive-bitrate, object-storage, cdn, resumable-upload, event-streaming, read-heavy]
summary: Upload, transcode and stream video to hundreds of millions of viewers, with adaptive bitrate playback behind a CDN and view counts that scale.
timeLimitMinutes: 45
---

## Problem

Let's design a video sharing platform like YouTube. Creators upload videos from their phones or computers, and viewers watch them on phones, laptops and TVs anywhere in the world.

Focus on the core video experience: getting a video from a creator's device to viewers, and the watch page around it. The platform is very large, so think about what happens at that scale.

## Clarifying Questions

- **How big is the platform?** About 500 million daily active viewers, each starting around 5 videos a day and watching about 5 minutes of each. Creators upload roughly 500 hours of video every minute.
- **Which features are in scope?** Upload, processing, playback, video metadata (title, description, channel, view count) and a channel's video list. Search, recommendations, comments, ads and live streaming are out of scope.
- **How large can an upload be?** Up to 12 hours or 256 GB. The typical upload is about 8 minutes of 1080p from a phone, a few hundred megabytes.
- **Which devices and networks?** Old Android phones on 3G up to 4K TVs on fiber. Playback has to adapt.
- **How soon must a new video be watchable?** Within a few minutes of the upload finishing. Full quality can follow later.
- **How accurate must view counts be?** They can lag a minute or two, but refreshing the page or replaying requests from a script must not inflate them.
- **Do we build the CDN?** No. Assume one exists. You decide what it caches and how the player uses it.
- **Are there private videos?** Public and unlisted are in scope. Nobody should find an unlisted video by guessing its ID.

## Functional Requirements

- Creators upload videos with resumable uploads and set title, description, visibility (public or unlisted) and thumbnail.
- Each upload is validated, transcoded into several resolutions and codecs, given thumbnails, and published once playable; uploaders see its status.
- Viewers play videos with adaptive quality, seeking and fast start on any device.
- The watch page shows metadata and an approximate view count; a channel page lists the channel's videos, newest first.
- Search, recommendations, comments, likes, live streaming, ads and DRM (out of scope).
- Copyright and abuse scanning (out of scope, but the pipeline needs a step where it can plug in).

## Non-Functional Requirements

- **Playback start:** time to first frame p50 < 1 s, p95 < 2 s; rebuffering below 0.5% of watch time.
- **Availability:** 99.99% for playback, 99.9% for uploads and metadata writes. Published videos keep playing while upload or processing is down.
- **Durability:** an acknowledged upload is never lost (11 nines, erasure-coded across zones).
- **Processing latency:** a 10-minute 1080p video has 360p and 720p playable within 5 minutes of upload completion (p95), all renditions within 30 minutes.
- **Consistency:** uploaders read their own metadata writes; viewers see changes within seconds; view counts lag at most about 2 minutes.
- **Scale:** about 2.5B views/day, 35 Tbps peak egress, 5M uploads/day.
- **Cost:** egress and storage dominate, so spend compute to save bytes where the numbers justify it.

## Capacity Estimation

**Views and streams**
- Views: 500M DAU × 5 = 2.5B/day ÷ 86,400 s ≈ 29K view starts/s average, about 60K/s at a 2x peak.
- Watch time: 2.5B × 5 min = 12.5B min/day. Concurrent streams = 12.5B ÷ 1,440 min ≈ 8.7M average, about 17M peak.
- Egress at an average 2 Mbps (phones and TVs mixed): 8.7M × 2 Mbps ≈ 17 Tbps average, about 35 Tbps peak. Only a CDN can serve this; even at a 95% hit ratio about 1.75 Tbps of misses reach the origin side at peak.
- Segment requests: with 4 s segments, 17M ÷ 4 ≈ 4.3M video requests/s at the CDN at peak, twice that with the separate audio track.

**Uploads**
- 500 hours/min × 1,440 = 720K hours/day = 43.2M min/day. At 8 min per video ≈ 5.4M uploads/day ≈ 62/s average, about 125/s peak.
- Originals at about 8 Mbps = 60 MB per minute: 43.2M × 60 MB ≈ 2.6 PB/day, or about 240 Gbps of ingest on average.

**Rendition storage**
- An H.264 ladder of 144p (0.1 Mbps), 240p (0.25), 360p (0.5), 480p (1), 720p (2.5) and 1080p (4.5) sums to about 9 Mbps, or 67 MB per minute. Many uploads are below 1080p, so assume 50 MB per minute: about 2.2 PB/day. With AV1 for popular videos and 4K where the source has it, about 3 PB/day.
- Total about 5.6 PB/day ≈ 2 EB/year logical, about 2.9 EB/year raw with 1.4x erasure coding. Storage tiering is a requirement, not a later optimization.

**Transcoding compute**
- Assume about 5 core-minutes per minute of input for the H.264 ladder: 43.2M × 5 = 216M core-minutes/day = 3.6M core-hours/day, about 150K cores busy all day, about 300K with peak headroom. Software AV1 costs 5–10x more, so it is applied selectively or on hardware encoders.

**Metadata and events**
- Catalog: assume 1B videos × 2 KB = 2 TB, growing about 11 GB/day. Small enough for sharded MySQL.
- Reads: watch pages, embeds and channel pages ≈ 200K metadata reads/s at peak. The hot set (top 10M videos × 2 KB = 20 GB) fits in a cache.
- View events: about 60K qualified views/s at peak plus a heartbeat every 30 s per stream (17M ÷ 30 ≈ 570K/s). At 200 bytes each that is about 125 MB/s, easy for one Kafka cluster.

## API Design

```http
POST /v1/videos
  {title, description, visibility, sizeBytes, sha256}
  → 201 {videoId, uploadUrl, chunkSize: 16777216}
# Creates the video row (status=UPLOADING) and a resumable session on a nearby upload endpoint.

PUT {uploadUrl}
  Content-Range: bytes 0-16777215/524288000
  → 308 Range: bytes=0-16777215        (200 on the last chunk)
# One chunk; resending it is harmless.

PUT {uploadUrl}
  Content-Range: bytes */524288000
  → 308 Range: bytes=0-201326591
# Asks for the committed offset so the client resumes from the next byte.

PATCH /v1/videos/{videoId}   {title, description, visibility, thumbnailId}

GET /v1/videos/{videoId}
  → {videoId, channel, title, description, viewCount, status, playbackToken,
     manifestUrl: "https://media.cdn.example/v/{videoId}/manifest_v{n}.mpd"}
# manifestUrl (DASH, or master.m3u8 for HLS) only when READY; playbackToken is signed, one per page load.

GET /v1/channels/{channelId}/videos?cursor=...&limit=30

GET https://media.cdn.example/v/{videoId}/720p_h264_{encodeId}.mp4
  Range: bytes=1048576-2097151
# Served by the CDN; the player requests exact segment ranges from the manifest.

POST /v1/views
  {videoId, playbackToken, positionSec, event: "view" | "heartbeat"}
  → 202
```

## Data Model

**videos** (sharded MySQL, e.g. Vitess, sharded by video_id)
- `video_id` (PK): random 64-bit value shown as 11 base64url characters. Random, not sequential, so unlisted videos cannot be enumerated; the insert retries on the rare collision.
- `channel_id`, `title`, `description`, `visibility`, `status` (UPLOADING, PROCESSING, READY, FAILED, BLOCKED), `duration_sec`, `source_object_key`, `source_sha256`
- `manifest_version` (int): the current manifest; bumped whenever renditions are added or replaced.
- `renditions` (JSON: codec, height, bitrate, object key), `thumbnail_key`, `created_at`, `published_at`

**channel_videos** (same cluster, sharded by channel_id)
- PK (`channel_id`, `published_at` DESC, `video_id`): a channel page is one range scan on one shard. The publish step writes it idempotently.

**upload_sessions**: `session_id`, `video_id`, `multipart_upload_id`, `chunk_size`, committed parts with checksums, `expires_at` (7 days). The bytes stay in the object store's multipart upload.

**Processing state** lives in the workflow engine, keyed by video_id plus pipeline version.

**Object storage**
- `originals/{videoId}/source`: standard tier for 30 days, then archive, kept for future re-encodes.
- `media/{videoId}/`: one fragmented MP4 per rendition (`720p_h264_{encodeId}.mp4`, never overwritten), audio tracks, thumbnails, and versioned manifests (`manifest_v{n}.mpd`, `master_v{n}.m3u8`).

**view_counts** (Bigtable or Cassandra, row key video_id): `total_views`, `updated_at`. Written as absolute totals, so rewrites are idempotent. Billions of single-key rows with high write rates and no joins suit a wide-column store.

**Raw view events**: Kafka to a data warehouse, partitioned by day, for analytics and fraud reprocessing.

Why the split: metadata is small and relational, media is huge and immutable, counters are high-write single-key values.

## High-Level Design

**Upload path**
1. The client calls `POST /v1/videos` through the API Gateway. The Video Metadata Service creates the row (UPLOADING) and returns a session URL on the Upload Service, a stateless fleet in many regions.
2. The client sends 16 MB chunks directly to that endpoint. The Upload Service checks each chunk's checksum and writes it as one part of a multipart upload in the originals bucket, so any instance can accept the next chunk.
3. On the last chunk it completes the multipart upload, verifies the SHA-256, sets PROCESSING through the Metadata Service and publishes `video.uploaded` to Kafka.

**Processing path**

4. The Processing Orchestrator, a durable workflow engine, starts a workflow whose ID is the video ID plus pipeline version, so a duplicate event cannot start a second run.
5. The workflow validates the file, splits it into keyframe-aligned chunks and enqueues one task per chunk and rendition on a priority queue. Transcode Workers read source chunks from the originals bucket and write encoded chunks to the renditions bucket.
6. Packaging joins chunks into one fragmented MP4 per rendition, writes thumbnails and a new version of the DASH and HLS manifests, and has the Metadata Service set READY. Low renditions publish first; higher ones arrive in a later manifest version.

**Playback path**

7. The watch page calls `GET /v1/videos/{id}`. The Metadata Service reads Redis (read-through) and falls back to sharded MySQL; the view count comes from the counts store, cached 30 s.
8. The player fetches the manifest from the CDN, starts on a low rung, then picks a rendition per segment from throughput and buffer level. CDN misses go through the CDN's shield tier to the renditions bucket.

**View counting path**

9. The player sends a `view` event once playback passes the qualifying threshold, and heartbeats every 30 s. The View Service validates the playback token and appends to Kafka.
10. A Flink job deduplicates by view ID, filters abuse, aggregates per video and writes running totals to the counts store.

```graph
title: YouTube reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Player (web / mobile / TV)
  - id: cdn
    type: cdn
    label: CDN (edge + shield)
    note: immutable media, long TTL
  - id: gateway
    type: api-gateway
    label: API Gateway
  - id: upload
    type: service
    label: Upload Service
    note: resumable, multi-region
  - id: metadata
    type: service
    label: Video Metadata Service
  - id: meta-cache
    type: cache
    label: "Redis: video metadata"
  - id: meta-db
    type: sharded-db
    label: Sharded MySQL (videos, channels)
  - id: originals
    type: object-storage
    label: "Object storage: originals"
  - id: media
    type: object-storage
    label: "Object storage: renditions"
  - id: kafka
    type: event-stream
    label: "Kafka: uploads, views"
  - id: orchestrator
    type: workflow-engine
    label: Processing Orchestrator
  - id: tasks
    type: message-queue
    label: Encode task queue (priority)
  - id: transcoders
    type: worker
    label: Transcode Workers
    note: CPU + hardware encoders
  - id: views
    type: service
    label: View Service
  - id: flink
    type: stream-processor
    label: "Flink: dedupe + aggregate"
  - id: counts
    type: wide-column-db
    label: "Bigtable: view counts"
edges:
  - from: client
    to: gateway
    label: API calls
  - from: client
    to: upload
    label: resumable chunks
  - from: client
    to: cdn
    label: manifests + segments
  - from: cdn
    to: media
    label: cache miss
  - from: gateway
    to: metadata
  - from: gateway
    to: views
  - from: upload
    to: originals
    label: multipart parts
  - from: upload
    to: metadata
    label: status updates
  - from: upload
    to: kafka
    label: video.uploaded
    style: dashed
  - from: metadata
    to: meta-cache
    label: read-through
  - from: metadata
    to: meta-db
  - from: metadata
    to: counts
    label: view count
  - from: kafka
    to: orchestrator
    label: start workflow
    style: dashed
  - from: orchestrator
    to: tasks
    label: chunk x rendition tasks
    style: dashed
  - from: tasks
    to: transcoders
    style: dashed
  - from: transcoders
    to: originals
    label: read source chunks
  - from: transcoders
    to: media
    label: write renditions
  - from: orchestrator
    to: metadata
    label: publish (READY)
  - from: views
    to: kafka
    label: view events
    style: dashed
  - from: kafka
    to: flink
    style: dashed
  - from: flink
    to: counts
    label: running totals
    style: dashed
```

## Deep Dives

### Resumable uploads of very large files

A 256 GB upload over mobile will be interrupted. Options:

1. **One HTTP POST through the API tier.** Any drop restarts from zero, app servers buffer huge bodies, and an hour-long request pins a connection. Only fine for small files.
2. **Pre-signed multipart upload straight to object storage.** No video bytes cross our servers, which is cheap. But client logic is tied to one storage provider, validation and quota checks happen only after the fact, and signed URLs for thousands of parts must be issued and refreshed.
3. **A resumable protocol on a thin Upload Service (the reference).** The client sends `Content-Range` chunks to one session URL and, after a failure, asks for the committed offset. Each chunk streams into one multipart part, so the service never holds the file.

Details that matter:
- **The server picks the chunk size.** Object stores need parts of at least about 5 MB and allow about 10,000 parts. 16 MB × 10,000 = 160 GB, so larger files get 32 MB chunks; clients on poor networks get 8 MB so a failure loses less. One chunk maps to one part, so nothing is buffered.
- **Integrity.** Each chunk's CRC32C is checked before the part is accepted, and the whole-file SHA-256 at completion. A resent chunk overwrites the same part with the same bytes, so retries are idempotent.
- **Cleanup.** Sessions expire after 7 days; a lifecycle rule aborts incomplete multipart uploads.

Option 3 wins because it gives one protocol for every client, checks data as it arrives and enforces quotas up front.

### Transcoding pipeline: parallel, idempotent, prioritized

Encoding a 2-hour 4K video into about 8 renditions on one machine takes hours, and a crash near the end wastes all of it. Options:

1. **One task per video.** Latency grows with length and a retry repeats everything.
2. **One task per rendition.** Still serial in time; the 1080p encode of a long film sets the latency.
3. **Chunk × rendition in parallel (the reference).** The source is cut at keyframes into chunks of about 30 s. A 10-minute video becomes 20 chunks × 6 renditions = 120 parallel tasks, so wall-clock time is about one chunk's encode plus split and packaging.

Making chunks and adaptive streaming work together:
- Every rendition uses closed GOPs with a keyframe every 2 s at identical timestamps, so segment boundaries line up and the player can switch renditions at any boundary without a glitch.
- Chunk boundaries fall on GOP boundaries, so encoded chunks concatenate without re-encoding. Per-chunk rate control costs a little quality against a whole-file two-pass encode; the parallelism is worth it.

Workflow mechanics:
- DAG: validate → split → encode (fan-out) → verify → package → thumbnails → content-policy hook → publish.
- Each task writes to a deterministic key (`work/{videoId}/{encodeId}/{rendition}/{chunk}`), so retries and duplicate runs overwrite the same object.
- Workers lease tasks with heartbeats; an expired lease hands the task out again. After 3 failures on one chunk the video goes to FAILED with a reason the creator can see.
- Priorities: 360p and 720p of new uploads first, then 1080p and 4K; AV1 and catalog re-encodes run lowest, on spare capacity. Worker pools scale on queue depth.
- Verification checks duration, frame count and audio/video sync against the source before publishing.
- The status update and the Kafka event are two writes, so a sweeper re-emits `video.uploaded` for videos stuck in PROCESSING with no workflow.

Codec policy:
- Every video gets H.264 with AAC audio, because every device decodes it.
- AV1 uses roughly 30–50% fewer bits at equal quality but costs several times more to encode. A video with 1M views × 5 min × 2 Mbps generates about 75 TB of egress; a 30% saving is about 22 TB for a one-time encode of a few core-hours. For a video watched 20 times it is wasted compute. So AV1 starts when a video crosses a view threshold, or immediately for channels whose uploads reliably draw large audiences, and ships in a new manifest version.

### Adaptive bitrate streaming and a CDN-friendly media layout

Progressive download of one MP4 cannot adapt to the network. HLS and DASH cut each rendition into segments and let the player choose per segment. The real choice is how segments are stored:

- **Separate segment files.** Universally supported, but a 10-minute video with 7 tracks and 4 s segments is about 1,000 objects, about 5 billion new objects a day, which loads object-store metadata and per-request costs.
- **One fragmented MP4 per rendition, addressed by byte range (the reference).** The manifest (HLS `EXT-X-BYTERANGE`, or DASH SegmentBase with an in-file index) gives each segment's byte range, so a video is about 7 objects. Players request exact segment ranges, so identical URL and range pairs repeat across viewers and cache like separate objects. The same CMAF files serve HLS and DASH, so nothing is stored twice.

Segment duration: 2 s segments start and adapt faster but double the request count; 6 s segments are efficient but react slowly. The reference uses 4 s segments of two 2 s GOPs.

Player ABR logic:
- **Throughput-based** picks the highest rung below measured bandwidth times a safety factor; noisy measurements make it oscillate.
- **Buffer-based** picks the rung from buffer occupancy; stable but slow to ramp up.
- **Hybrid (the reference):** throughput estimates during startup, buffer-based once more than about 10 s is buffered; step up only after sustained headroom, step down immediately when the buffer drains.

Fast start: the watch-page response holds the manifest URL and can inline the starting rendition's segment index, so the player fetches the init segment and first 360p segment with no extra round trip, then steps up. Audio is a separate track, so video switches never refetch audio.

Caching rules:
- Rendition files are never overwritten (a re-encode gets a new `encodeId`) and manifests are versioned, so all media is served `Cache-Control: public, max-age=31536000, immutable`. A new rung or AV1 encode writes a new manifest version that references the existing files plus the new ones, so cached segments stay valid and no CDN purge is ever needed.
- Only the metadata response naming the current manifest is short-lived (30–60 s).
- Popularity is Zipf-like: a few percent of videos carry most watch time and hit at the edge, while the long tail mostly misses. The CDN's shield tier collapses concurrent misses so a viral video does not stampede the bucket.
- Unlisted videos rely on the unguessable ID. Private videos (out of scope) would need short-lived signed URLs checked at the edge, with the token excluded from the cache key.

### Counting views at 60K/s without hot rows

Options:

1. **`UPDATE videos SET views = views + 1` per view.** 60K writes/s on the metadata database, a viral video turns one row into the hottest lock in the system, and nothing deduplicates. Rejected.
2. **Redis `INCR` per view.** Fast, but a viral video is one hot key on one shard, increments are not idempotent (a retry counts twice) and durability depends on Redis persistence. Workable at small scale.
3. **Event log plus stream aggregation (the reference).** Each view is an event with a unique view ID; a stream processor deduplicates and aggregates, and storage gets one write per video per window.

Pipeline details:
- **What counts.** One `view` event per playback session once watch time passes a threshold (for example 30 s). It carries the signed `playbackToken` issued with the watch page, whose ID serves as the view ID, so calls without a real page load fail validation.
- **Partitioning.** Kafka partitions by hash of the view ID, not the video ID, so a viral video spreads across all partitions.
- **Deduplication.** Flink keys by view ID and keeps seen IDs for 24 h in state with a TTL, so retries and replays are no-ops. Per-device and per-IP caps on counted views per video stop refresh loops.
- **Two-stage aggregation.** Stage one keys by (video ID, random salt 0–15) and sums per 10 s window; stage two keys by video ID and adds the partial sums to a running total. A video getting 5K views/s yields 16 partial sums per window, not 50K increments.
- **Idempotent sink.** The job writes the absolute total (`views = N`), never an increment. After a checkpoint restore and replay it recomputes the same totals and overwrites with identical values: an exactly-once effect without distributed transactions.
- **Read side.** The Metadata Service caches `view_counts` for 30 s, so displayed counts lag about a minute.
- **Correction.** A daily warehouse job runs heavier fraud detection on raw events and publishes per-video adjustments that the stream job folds in. A count can occasionally drop when spam views are removed.

## Key Points

```keypoints
- id: resumable-chunked-upload
  title: Resumable chunked uploads into durable blob storage
  description: >
    Large files are uploaded in checksummed chunks that resume from the last committed
    offset, and the bytes land in object storage rather than in app servers or a database.
  weight: 2
  signals: [object-storage]
- id: async-processing-pipeline
  title: Asynchronous, retryable processing pipeline
  description: >
    Upload completion triggers processing through a queue or workflow engine; tasks are
    idempotent with retries and leases, and each video moves through explicit states so
    nothing is visible before it is playable.
  weight: 3
  signals: [message-queue, workflow-engine, worker, event-stream]
- id: parallel-transcoding
  title: Parallel transcoding into a rendition ladder
  description: >
    The source is split into chunks encoded in parallel into several resolutions and
    bitrates, with keyframes aligned across renditions and low renditions published
    first to meet the time-to-playable target.
  weight: 2
  signals: [worker]
- id: adaptive-bitrate-streaming
  title: Adaptive bitrate streaming
  description: >
    Video is delivered as short segments described by a manifest (HLS or DASH), and the
    player picks a rendition per segment from throughput and buffer level for fast start
    and few stalls.
  weight: 3
- id: cdn-delivery
  title: Edge delivery of immutable, cacheable media
  description: >
    Tens of Tbps of egress can only come from a CDN; media files are immutable and
    manifests versioned, so everything caches with long TTLs and never needs purging.
  weight: 3
  signals: [cdn]
- id: metadata-separate-from-media
  title: Metadata separate from media bytes, with caching
  description: >
    Small, relational video and channel metadata lives in a scalable database behind a
    cache for the read-heavy watch page, while petabytes of media live in object storage.
  weight: 3
  signals: [cache, sql-db, sharded-db, object-storage]
- id: scalable-view-counts
  title: View counting without hot-row writes
  description: >
    View events go through a log or stream, are deduplicated by a unique view id,
    aggregated in a way that copes with hot videos, and written in batches; displayed
    counts are approximate and slightly delayed.
  weight: 2
  signals: [event-stream, stream-processor]
- id: cost-aware-codecs-and-storage
  title: Cost-aware codecs and storage tiering
  description: >
    Expensive codecs are applied where watch time pays for them, and originals and
    long-tail renditions move to cheaper tiers, because egress and storage dominate cost.
  weight: 1
```

## Trade-offs and Alternatives

- **Pre-signed multipart uploads straight to object storage** instead of an Upload Service: fewer servers in the data path and lower cost; good on a single cloud when validation can wait until completion.
- **A managed transcoding service** instead of a worker fleet: right at smaller scale, where engineering time costs more than per-minute fees.
- **Whole-file encoding without chunking:** valid for short-form video under about 3 minutes.
- **Separate segment files instead of byte ranges:** simpler with some players and CDNs; fine when object-store request and metadata costs are not a concern.
- **Just-in-time packaging:** store fragmented MP4 renditions once and generate HLS and DASH output in an origin packager on request; saves storage when many formats or DRM schemes are needed.
- **Other metadata stores:** distributed SQL (Spanner, CockroachDB) removes manual resharding; Cassandra or DynamoDB work if channel listings are a separate table partitioned by channel.
- **Sharded Redis counters flushed periodically:** simpler view counting when fraud resistance and exact replay behavior matter less.
- **An in-house CDN with caches inside ISP networks:** at tens of Tbps it cuts transit cost and latency; a commercial CDN, or several behind DNS-based selection, fits smaller scale.

## Common Mistakes

- Uploading the whole file in one request through API servers, or storing video bytes in a database.
- Transcoding synchronously in the upload request, or with no retry and idempotency story.
- Serving video from origin servers, or adding a CDN without the egress math that makes it mandatory.
- A single resolution, or several renditions with unaligned keyframes so the player cannot switch cleanly.
- Manifests at a fixed URL with a long TTL, so viewers get stale manifests after renditions change.
- Incrementing a counter row on every view: hot-row contention and no protection against duplicates.
- Sequential, guessable video IDs that expose unlisted videos.
- Ignoring storage growth (about 2 EB a year) and keeping every rendition hot forever.

## Follow-up Questions

- **How would you add live streaming?** Ingest RTMP or SRT at regional servers and transcode in real time, one encoder per rendition per stream, since a live feed cannot be split into future chunks. Publish 1–2 s segments or LL-HLS partial segments and keep the manifest on a short TTL because it changes every segment; latency lands around 3–10 s.
- **A creator with 50M subscribers publishes a video. What breaks?** Its metadata becomes a hot key, so Metadata Service instances keep it in an in-process cache with a short TTL. CDN edges see simultaneous misses on the same segments, absorbed by request collapsing at edge and shield, optionally with the first segments pushed to large PoPs at publish time. Salted aggregation already handles the view spike.
- **How do you cut storage cost?** Archive originals after 30 days, drop 4K and AV1 renditions of videos unwatched for a year (regenerate on demand), and use erasure coding instead of 3x replication.
- **How would you add copyright detection?** Fingerprint audio and video in parallel with transcoding, match against a reference fingerprint index, and gate publishing on the result (block, restrict by region, allow). New reference content is matched against published videos in a batch job.
- **How do you re-encode the catalog with a new codec?** A low-priority batch workflow ordered by watch time: the top few percent of videos carry most egress, so encode those first on spare capacity, publish each in a new manifest version, and stop where savings no longer cover compute.
- **How do you resume playback across devices?** Heartbeats carry the position. Store (user, video) → position in a key-value store with last-writer-wins, written at most every 30 s and read when the watch page loads.
