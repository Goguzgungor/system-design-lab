---
slug: twitter
title: Design Twitter / X
difficulty: medium
category: social
tags: [fan-out, news-feed, timelines, celebrities, caching, social-graph, read-heavy, snowflake-ids]
summary: Build the home timeline for a microblogging service with hundreds of millions of users, where some accounts have over 100 million followers.
timeLimitMinutes: 45
---

## Problem

We want to build a microblogging service similar to Twitter / X. Users publish short
text posts, follow other users, and open the app to see what the people they follow
have been posting.

The product is very popular. Some people follow a few dozen accounts, some follow
thousands, and a small number of accounts are followed by a large part of the user
base.

Walk me through how you would design the core of this system. Focus on what happens
when somebody posts and what happens when somebody opens the app.

## Clarifying Questions

- **Which features are in scope?** Posting, following, the home timeline (posts from accounts you follow) and the user timeline (one account's posts). Likes and replies exist but only need counts. Search, trends, DMs, ads and notifications are out of scope.
- **Is the home timeline chronological or ranked?** Design the reverse-chronological timeline first. If there is time we can talk about a ranked "For You" timeline.
- **How big is the system?** Assume about 600M monthly and 300M daily active users, and about 500M new posts per day including replies and reposts.
- **What does the follower distribution look like?** Very skewed. The average account has about 200 followers and the median has far fewer, but the largest accounts have more than 100M. Following is capped at 5,000 accounts per user.
- **How fresh does the home timeline have to be?** A new post should normally show up for followers within a few seconds. For the very largest accounts a short extra delay is acceptable, but the author must see their own post immediately.
- **Do posts include media?** Posts can attach images and videos. Assume a separate media service handles upload and processing and gives you media IDs; you only reference them.
- **Can posts be edited or deleted?** Deletes are in scope and should disappear from timelines within seconds. Edits are out of scope.

## Functional Requirements

- Publish a post of up to 280 characters, optionally with media IDs, as a reply or a quote of another post.
- Delete one's own post.
- Follow and unfollow accounts.
- Read the home timeline: posts from followed accounts, newest first, paginated 20 at a time.
- Read a user timeline: one account's posts, newest first.
- Like and repost, with approximate counts shown on each post.
- Ranked "For You" timeline, search, trends, notifications, DMs (out of scope).

## Non-Functional Requirements

- Home timeline latency: p50 under 50 ms and p99 under 200 ms at the service, excluding media download.
- Publish latency: p99 under 500 ms to acknowledge the post.
- Fan-out freshness: p99 under 5 s for normal accounts, under 60 s for the largest accounts.
- Availability: 99.99% for timeline reads, 99.95% for posting. Reads favour availability over consistency; a slightly stale timeline is better than an error.
- Durability: an acknowledged post is never lost (replicated to at least 2 of 3 replicas before ack).
- Consistency: eventual for other users' timelines; read-your-own-writes for the author.
- Scale: 300M DAU, 500M posts per day, read-heavy (each timeline read touches 20 posts).

## Capacity Estimation

Assumptions: 300M DAU, 500M posts per day, each DAU loads the home timeline 10 times a
day, 20 posts per page, average fan-out 200 followers, peak factor 3x average.

**Write QPS.** 500M / 86,400 s ≈ 5,800 posts/s average, about 17,000/s at peak. Big
live events can produce short bursts near 10x average (≈ 60,000/s), so the posting
path and the fan-out queue must absorb bursts.

**Read QPS.** 300M × 10 = 3B timeline requests per day ≈ 35,000/s average, about
100,000/s at peak. Each response hydrates 20 posts, so the post cache serves
700,000 lookups/s on average and about 2M/s at peak.

**Fan-out cost if every post is pushed.** 500M × 200 = 100B timeline inserts per day
≈ 1.2M inserts/s on average, 3.5M/s at peak. One post from an account with 100M
followers alone is 100M inserts; at 1M spare inserts/s that is 100 s of the whole
pipeline. This is the number that forces a hybrid design. If accounts above 100k
followers are excluded from push (about 40% of follower-weighted fan-out) and we
only push to followers active in the last 30 days (about half), the push volume
drops to 100B × 0.6 × 0.5 ≈ 30B inserts/day ≈ 350,000/s average and about 1M/s at
peak.

**Timeline cache.** Keep the newest 800 entries for users active in the last 7 days
(≈ 400M users). An entry is post ID + author ID = 16 bytes, about 32 bytes with
Redis list overhead. 400M × 800 × 32 B ≈ 10 TB; with one replica, about 20 TB of
RAM, or roughly 200 nodes with 100 GB usable each.

**Post storage.** Text averages around 100 bytes, but with IDs, timestamps, entity
metadata and index overhead budget 1 KB per post: 500M × 1 KB = 500 GB/day ≈ 180 TB/year,
≈ 550 TB/year with 3 replicas. Media is separate: if 10% of posts carry 1 MB of media,
that is 50 TB/day ≈ 18 PB/year in object storage, served through a CDN.

**Post cache.** Most reads hit posts from the last 2–3 days: 3 × 500 GB ≈ 1.5 TB of
hot post objects, which fits in a memcached tier of a few dozen nodes.

**Social graph.** 600M users × 200 follows ≈ 120B edges. Stored twice (followers and
following) at about 40 bytes per row with overhead: 120B × 2 × 40 B ≈ 10 TB.

**Egress.** A timeline page is about 20 posts × 2 KB of JSON with embedded user data
= 40 KB. At 100,000 requests/s that is 4 GB/s (≈ 32 Gbps), not counting media from the CDN.

## API Design

```http
POST /v1/posts
Idempotency-Key: <client-generated UUID>
{ "text": "...", "media_ids": ["m_91..."], "reply_to": null, "quote_of": null }
→ 201 { "post_id": "1869...", "created_at": "..." }
# The idempotency key is kept for 24 h so mobile retries do not create duplicate posts.

DELETE /v1/posts/{post_id}
# Writes a tombstone; timelines filter it at read time.

GET /v1/timelines/home?cursor={post_id}&limit=20
→ 200 { "posts": [ ...hydrated posts with author and counts... ], "next_cursor": "1868..." }
# The cursor is the last post ID returned (exclusive). Never an offset.

GET /v1/users/{user_id}/posts?cursor={post_id}&limit=20
# User timeline, served from the per-author index.

PUT    /v1/me/following/{user_id}
DELETE /v1/me/following/{user_id}
# Idempotent follow / unfollow.

PUT    /v1/posts/{post_id}/like
DELETE /v1/posts/{post_id}/like
```

## Data Model

- **posts** (wide-column store, e.g. Cassandra): partition key `post_id`. Fields:
  `author_id`, `text`, `media_ids`, `reply_to`, `quote_of`, `created_at`, `deleted`.
  Single-key lookups at very high read volume and linear write scaling are what the
  store must do well; there are no cross-row transactions.
- **user_posts** (same store): partition key `author_id`, clustering key `post_id`
  descending, value is the post ID only. Serves user timelines, the pull side of the
  hybrid timeline and timeline rebuilds. Very active authors get a time bucket in the
  partition key (`author_id, month`) to keep partitions bounded.
- **followers / following** (sharded MySQL or another sharded relational store):
  `followers(followee_id, follower_id, created_at)` sharded by `followee_id`, and
  `following(follower_id, followee_id, created_at)` sharded by `follower_id`. Both
  directions are stored because fan-out needs "who follows X" and timeline rebuilds
  need "whom does Y follow". A graph database is not needed: every query is one hop.
- **users** (relational): `user_id`, handle, profile, `follower_count`,
  `is_high_fanout` flag, `last_active_at`.
- **home timeline** (Redis): key `tl:{user_id}` → list of `(post_id, author_id)`,
  newest first, trimmed to 800 entries. A cache, not the source of truth.
- **high-fanout recent posts** (Redis, replicated): key `hf:{author_id}` → the last
  ~100 post IDs of each account above the fan-out threshold.
- **counters** (Redis with periodic persistence to the wide-column store): like, repost
  and reply counts per `post_id`.
- **IDs**: 64-bit time-ordered Snowflake-style IDs for posts, so sorting by ID is
  sorting by time.

## High-Level Design

**Write path.** The client sends `POST /v1/posts` through the API gateway, which
authenticates and rate-limits. The Post Service checks the idempotency key, gets a
64-bit ID from the ID generator, writes the post row and the `user_posts` entry to
the wide-column store (quorum write), pushes the ID onto the author's own
`tl:{author_id}` list so the author sees it immediately (read-your-own-writes), and
appends a `post-created` event to Kafka, partitioned by `author_id`. It then returns
201. Everything after this point is asynchronous.

**Fan-out.** Fan-out workers consume `post-created`. For a normal author they page
through the follower list from the Social Graph Service in batches of about 5,000,
drop followers not active in the last 30 days, and for each remaining follower run a
pipelined `LPUSH` + `LTRIM 0 799` on `tl:{follower_id}`. Followers whose timeline
key is absent are skipped; their timeline is rebuilt when they return. If the author
is flagged high-fanout, the worker does not touch follower timelines at all; it only
pushes the post ID to `hf:{author_id}`. Deletes travel the same topic so workers can
drop the post from the high-fanout cache.

**Read path.** `GET /v1/timelines/home` goes to the Timeline Service, which in parallel:
(1) reads `tl:{user_id}` from Redis; (2) gets the list of high-fanout accounts this
user follows from the Social Graph Service (cached per user); and (3) fetches recent
IDs for those accounts from the high-fanout cache. It merges the lists by post ID,
which is also time order, takes the 20 newest below the cursor, and hydrates them
with a multi-get to the memcached post cache (misses fall through to the post store),
plus user objects and counters. Deleted posts, unfollowed and blocked authors are
filtered at this step. Paging past the 800 cached entries falls back to pulling from
`user_posts`, which is rare.

**Cold timelines.** If `tl:{user_id}` is missing (the user was inactive or the cache
lost the key), the Timeline Service rebuilds it: it reads the following list, fetches
the newest post IDs from each followed normal author's `user_posts` partition in parallel,
merges them, writes the result to Redis and serves the request.

**Media.** Clients upload media to object storage through the media service with
pre-signed URLs and attach the returned IDs to the post. Media is read through the
CDN and never passes through the timeline path.

```graph
title: Home timeline with hybrid fan-out
direction: LR
nodes:
  - id: client
    type: client
    label: Web / Mobile
  - id: cdn
    type: cdn
    label: CDN (media)
  - id: media-store
    type: object-storage
    label: Object storage (media)
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: auth, rate limits
  - id: post-svc
    type: service
    label: Post Service
  - id: id-gen
    type: id-generator
    label: Snowflake ID Generator
  - id: post-store
    type: wide-column-db
    label: Cassandra (posts, user_posts)
  - id: post-cache
    type: cache
    label: Memcached (post objects)
  - id: kafka
    type: event-stream
    label: "Kafka: post-created"
  - id: fanout
    type: worker
    label: Fan-out Workers
  - id: graph-svc
    type: service
    label: Social Graph Service
  - id: graph-db
    type: sharded-db
    label: Sharded MySQL (follows)
  - id: tl-cache
    type: cache
    label: Redis (home timelines)
    note: 800 IDs per active user
  - id: hf-cache
    type: cache
    label: Redis (high-fanout recent posts)
  - id: tl-svc
    type: service
    label: Timeline Service
edges:
  - from: client
    to: gateway
    label: HTTPS
  - from: client
    to: cdn
    label: media GET
  - from: cdn
    to: media-store
    label: origin fetch
  - from: client
    to: media-store
    label: upload (pre-signed)
  - from: gateway
    to: post-svc
    label: POST /posts
  - from: gateway
    to: tl-svc
    label: GET /timelines/home
  - from: post-svc
    to: id-gen
    label: new ID
  - from: post-svc
    to: post-store
    label: write post
  - from: post-svc
    to: tl-cache
    label: author's own timeline
  - from: post-svc
    to: kafka
    label: post-created
    style: dashed
  - from: kafka
    to: fanout
    style: dashed
  - from: fanout
    to: graph-svc
    label: follower pages
  - from: graph-svc
    to: graph-db
  - from: fanout
    to: tl-cache
    label: LPUSH + LTRIM
  - from: fanout
    to: hf-cache
    label: high-fanout authors
  - from: tl-svc
    to: tl-cache
    label: read ID list
  - from: tl-svc
    to: graph-svc
    label: followed big accounts
  - from: tl-svc
    to: hf-cache
    label: pull + merge
  - from: tl-svc
    to: post-cache
    label: hydrate (multi-get)
  - from: post-cache
    to: post-store
    label: on miss
  - from: tl-svc
    to: post-store
    label: cold rebuild
```

## Deep Dives

### Push, pull or hybrid fan-out

**Fan-out on read (pull).** Nothing happens at write time beyond storing the post.
At read time the service fetches recent posts from every followed account and merges
them. Writes are trivial and deletes are instant, but reads are expensive: at
100,000 timeline requests/s and 200 followees each, that is 20M partition reads/s, and
each request waits for its slowest shard, so p99 latency suffers badly.

**Fan-out on write (push).** At write time the post ID is inserted into every
follower's precomputed timeline. Reads become one cache read plus hydration, which
easily meets 200 ms p99. The cost is write amplification (1.2M inserts/s average from
the estimate above), wasted work for followers who never log in, and the
large-account problem: a 100M-follower post takes minutes to deliver and delays
everyone queued behind it.

**Hybrid.** Push for accounts below a follower threshold, pull for accounts above it,
merge at read time. Only a tiny fraction of accounts is above the threshold, so the
pull side adds a handful of reads per request against a small, hot, fully cached data
set, while the push side no longer has unbounded jobs.

The reference design uses the hybrid with a threshold of about 100k followers. The
largest push job is then about 120k inserts (the hysteresis bound below), about 0.1 s
of a 1M/s pipeline, and the per-request pull cost stays small because a typical user follows
tens of such accounts, not thousands. Two extra rules keep it cheap: push only to
followers active in the last 30 days, and use hysteresis on the flag (become
high-fanout at 120k followers, return to push below 80k) so accounts near the line do
not flip back and forth. During a switch, the merge dedupes by post ID, so posts that
were pushed earlier and are also pulled appear once.

Fan-out jobs are split into follower batches so a 90k-follower account is processed
by many workers in parallel, and Kafka partitioning by author keeps one author's posts
and deletes in order. Consumer lag is the freshness SLO: alert when p99 lag exceeds
5 s, and add workers or shed by delaying fan-out to less recently active followers
first.

### Large accounts and hot keys

The hybrid removes the write-side problem, but large accounts create read-side hot
spots too.

- **Hot post objects.** A post from a 100M-follower account can appear in a large
  share of the 100,000 timeline reads/s at peak. All those reads hash to one memcached
  key on one node. Options: replicate known-hot keys under several suffixed keys and
  pick one at random, or put a small in-process cache with a 1–5 s TTL in every
  Timeline Service host. The reference uses the in-process cache for posts from
  high-fanout authors (the set is small and known in advance) and suffix replication
  for keys that the cache tier detects as hot at runtime.
- **The high-fanout cache itself.** `hf:{author_id}` for about 100k accounts × 100 IDs
  × 16 B is roughly 160 MB, small enough to replicate to every cache replica or even
  every Timeline Service host, so these reads never concentrate on one node.
- **Hot counters.** Likes on a viral post can arrive at tens of thousands per second.
  Increments go through a stream processor that aggregates them every second and writes
  the total, so the count lags by a few seconds, which the requirements allow.
- **Huge follower lists.** The 100M-row follower list of a large account is never read
  on the request path, so its size does not matter to the timeline.

### Timeline cache storage, loss and rebuild

**Option A: Redis lists of IDs as a cache, rebuilt from the source of truth.** Fast
and simple. Losing a shard (primary and replica) loses timelines, which must be rebuilt.

**Option B: durable timelines in the wide-column store** (partition `user_id`,
clustering `post_id`). Survives failures without rebuilds, but every fan-out insert
becomes a replicated disk write (30B per day), compaction load is high, and most of
those rows are never read.

The reference picks A, because a timeline is derived data that can always be
recomputed from `following` + `user_posts`. A rebuild for one user is about 200
parallel partition reads plus a merge, about 50–100 ms, which is acceptable for an
occasional cold start. The dangerous case is a mass rebuild after losing a cache
node: thousands of users per second hitting the post store at once. Mitigations are
one replica per shard so a single node failure does not lose data, request
coalescing so concurrent requests for one user trigger one rebuild, a global rebuild
rate limit, and a degraded mode that serves a pull-only timeline from the newest
posts of the 50 most-interacted-with followees until the rebuild finishes.

Storing only IDs (16 bytes) instead of post bodies keeps the cache at about 10 TB
instead of hundreds of TB and means a post's content lives in exactly one place.

**Deletes, unfollows and blocks** are not propagated into timelines. Scrubbing a post
from 100k timelines would cost as much as the original fan-out. Instead, the read path
filters: hydration returns a tombstone for deleted posts, and the service checks each
author against the viewer's following and block sets (cached per user). Stale entries
age out as the list is trimmed. A delete is therefore visible within the post-cache
invalidation time, typically under a second.

### Time-ordered IDs and pagination

The timeline merges IDs from up to three sources, so IDs must sort by time without
extra lookups, and they must be generated at 60,000/s bursts without a central
bottleneck.

- **Database auto-increment.** Ordered, but a single sequence is a write bottleneck
  and does not work across shards.
- **Random UUIDv4.** No coordination, but not sortable, and 16 bytes doubles the
  post ID in every timeline entry.
- **UUIDv7.** Time-ordered, no coordination, but still 16 bytes.
- **Snowflake-style 64-bit IDs.** 41 bits of milliseconds (about 69 years), 10 bits of
  worker ID (1,024 workers) and 12 bits of sequence (4,096 IDs per millisecond per
  worker). Generated locally, sortable, 8 bytes.

The reference uses Snowflake-style IDs. Worker IDs are leased from a coordination
service such as ZooKeeper or etcd so no two generators share one, and a generator
refuses to issue IDs if its clock moves backwards. IDs are only roughly ordered
across workers (clock skew of a few milliseconds), which is fine for a timeline.

Pagination uses the last returned post ID as an exclusive cursor ("give me 20 posts
older than X"), never an offset. New posts arriving at the head do not shift pages,
the same cursor works across the Redis list, the high-fanout cache and `user_posts`,
and "load newer" is the same query in the other direction.

## Key Points

```keypoints
- id: hybrid-fanout
  title: Hybrid fan-out instead of pure push or pure pull
  description: >
    Precompute timelines on write for normal accounts so reads are cheap, but merge
    posts from accounts with very large followings at read time, because pushing a
    post to 100M followers is too slow and expensive. The candidate shows the
    trade-off with numbers.
  weight: 3
  signals: [worker, cache, kv-store]
- id: async-fanout
  title: Acknowledge the post before fan-out, deliver asynchronously
  description: >
    The write path persists the post durably and returns; distribution to followers
    runs from a durable log or queue with retries, ordering per author, and
    consumer lag as the freshness metric.
  weight: 3
  signals: [event-stream, message-queue, worker]
- id: precomputed-timeline-cache
  title: Bounded, in-memory per-user timelines of post IDs
  description: >
    Each active user's home timeline is a capped list of post IDs (hundreds of
    entries) in a fast store, usually memory, sized with arithmetic (users × entries
    × bytes), kept only for recently active users, with post bodies stored once.
  weight: 3
  signals: [cache, kv-store]
- id: capacity-math
  title: Capacity estimate that drives the design
  description: >
    Estimates post and timeline QPS, the fan-out multiplication (posts × average
    followers) and the effect of skewed follower counts, and uses them to justify
    the fan-out choice and cache size.
  weight: 2
- id: hydration-read-path
  title: Read path merges, paginates by cursor and hydrates in bulk
  description: >
    Timeline reads merge the sources by time, page with a stable cursor rather than
    an offset, and hydrate post and user objects with batched cache lookups instead
    of per-post database queries.
  weight: 2
  signals: [cache]
- id: sortable-ids
  title: Time-sortable unique IDs without a central bottleneck
  description: >
    Post IDs are generated in a distributed way and sort by creation time (for
    example Snowflake-style 64-bit IDs), which enables merging and cursor
    pagination; clock and worker-ID issues are addressed.
  weight: 2
  signals: [id-generator]
- id: partitioned-storage
  title: Storage partitioned for the access patterns
  description: >
    Posts are partitioned by post ID, a per-author index serves user timelines and
    pulls, and the follow graph is stored in both directions so both "followers of
    X" and "accounts Y follows" are single-partition reads.
  weight: 2
  signals: [wide-column-db, sharded-db, kv-store]
- id: lazy-consistency
  title: Deletes, unfollows and blocks filtered at read time
  description: >
    Timeline entries are not scrubbed on delete or unfollow; the read path filters
    them, and the author sees their own post immediately (read-your-own-writes).
  weight: 2
- id: hot-keys-and-rebuild
  title: Hot keys and cache loss handled
  description: >
    Viral posts and counters are protected from single-node hot spots (local caches,
    key replication, aggregated counters), and lost or cold timelines are rebuilt from
    the source of truth with throttling to avoid a thundering herd.
  weight: 1
  signals: [cache, stream-processor]
```

## Trade-offs and Alternatives

- **Pure fan-out on read with aggressive caching.** Valid at smaller scale (tens of
  millions of users) or when most users follow few accounts: no write amplification,
  instant deletes, simple. It loses at this scale because of 20M partition reads/s
  and tail latency.
- **Pure fan-out on write with special handling only for delivery speed.** Acceptable
  if the follower distribution has no extreme accounts, for example an enterprise
  social network capped at a few thousand followers.
- **Durable timelines in a wide-column store instead of Redis.** Better when rebuilds
  are very expensive (users follow many thousands of accounts) or memory is the
  constraint; costs more disk writes and compaction.
- **Lower threshold (around 10k followers) for the pull side.** Reduces fan-out writes
  further at the cost of more read-time merging. Reasonable when write capacity is the
  bottleneck.
- **Ranked timeline built from candidates.** A "For You" timeline uses the same
  precomputed and pulled posts as candidates, then ranks them with a model. It
  replaces strict time order but keeps the fan-out design.
- **Graph database for the follow graph.** Works, but all hot queries are one hop, so
  a sharded relational or key-value store is simpler. It helps more for "who to follow".
- **Message queue (SQS, RabbitMQ) instead of a log for fan-out jobs.** Fine for
  delivery; a log adds replay and per-author ordering, which helps with rebuilds
  and with keeping deletes behind their creates.

## Common Mistakes

- Choosing pure push without doing the math on accounts with 100M followers, or
  choosing pure pull without considering read fan-in and tail latency.
- Storing full post bodies in every follower's timeline, which multiplies storage by
  the follower count and makes deletes and edits impossible to apply.
- Doing fan-out synchronously in the request, so posting latency grows with follower
  count.
- Offset-based pagination on a timeline that changes every second, which produces
  duplicates and gaps.
- Treating the timeline cache as the source of truth with no rebuild path, or
  rebuilding everything at once after a cache failure.
- Keeping precomputed timelines for every registered user, including the many who
  never log in.
- Forgetting read-your-own-writes: the author posts and does not see the post.

## Follow-up Questions

- **How would you build the ranked "For You" timeline?** Gather candidates from the precomputed timeline, high-fanout accounts and out-of-network sources (accounts similar users engage with), filter, score them with a lightweight model then a heavier one, and cache the ranked page per session so pagination is stable.
- **A celebrity with 150M followers posts during a live event. What happens?** Nothing is pushed: the post goes to the high-fanout cache and is merged at read time. The read side sees a hot key, absorbed by in-process caches on Timeline Service hosts and replicated cache keys; likes are aggregated before being written.
- **How do you handle a user who follows 5,000 accounts?** Push still works because each followed author pushes independently. The pull side is capped: if they follow many high-fanout accounts, fetch only the most recent posts per account and merge with a heap. Rebuilds for such users read the most interacted-with followees first.
- **How do you make a delete disappear quickly?** Tombstone the post, invalidate it in the post cache and the in-process caches via an event, and remove it from the high-fanout cache. Timelines filter tombstones at read time, so there is nothing to scrub.
- **How would you add notifications for mentions and replies?** Another consumer of the same Kafka topic extracts mentions and replies and sends them to a notification service; it is independent of timeline fan-out so a backlog in one does not delay the other.
- **How do you serve users in several regions?** Each region has its own timeline caches and fan-out workers. Posts and graph changes are replicated across regions through the event log, and each region fans out locally. Writes go to the author's home region, so a post may appear a little later in distant regions.
- **What do you monitor?** Fan-out consumer lag (freshness), timeline p99 latency, Redis hit rate and rebuild rate, hot-key detection on the post cache, and the share of requests served in degraded pull-only mode.
