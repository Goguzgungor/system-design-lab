---
slug: dating-app
title: "Design a Dating App (Tinder)"
difficulty: medium
category: location
tags: [geospatial, recommendations, swipes, matching, bloom-filter, wide-column, cdn]
summary: Show nearby people who fit mutual preferences, record billions of swipes a day, and detect mutual likes as matches exactly once.
timeLimitMinutes: 45
---

## Problem

Let's design a swipe-based dating app. A user creates a profile with photos and a few
preferences. The app shows them a stack of nearby people, one card at a time. They swipe
right to like or left to pass.

When two people like each other, it's a match: both are told, and the match shows up in
their list of matches.

Design the backend for profiles, the stack of people to swipe on, swipes, and matches.
The app is popular worldwide.

## Clarifying Questions

- **What scale should we plan for?** About 100 million monthly and 50 million daily active users. An active user swipes about 100 times a day.
- **Who should appear in my stack?** People within my maximum distance (2–160 km) who fit my gender and age preferences, and whose preferences I fit too. Only people who were active in the last week or so.
- **Can someone I passed on show up again?** Not for at least 90 days. Someone I liked does not reappear while that like is active.
- **How fast must a match be reported?** The person whose swipe completes the match sees it immediately. The other person gets a push notification within a few seconds.
- **Is chat in scope?** No. Matched users can chat, but messaging is a separate system. We only need the list of matches.
- **What about premium features such as boosts, super likes, "see who liked you" or changing your location?** Out of scope, but the design should not block them.
- **Any privacy constraints?** Nobody may learn another user's precise location. Show an approximate distance only.

## Functional Requirements

- Create and edit a profile: photos, bio, gender, preferences (genders of interest, age range, maximum distance).
- Report the user's location from the device.
- Serve a deck of candidate profiles near the user that satisfy both users' preferences, excluding anyone already swiped, blocked or inactive.
- Record a like or pass on a candidate.
- Detect a mutual like as a match, tell both users, and list each user's matches.
- Unmatch and block.
- Chat between matches (out of scope)
- Premium features: boosts, super likes, who-liked-you, travel mode (out of scope)
- Photo moderation and fraud detection (out of scope beyond hooks)

## Non-Functional Requirements

- Deck fetch: p99 under 200 ms from a precomputed deck, under 600 ms when built on demand.
- Swipe: p99 under 150 ms, including the match check.
- Match push to the other user: p99 under 5 s.
- Availability: 99.95% for deck and swipe.
- Durability: an acknowledged swipe is never lost. A mutual like always produces exactly one match.
- Consistency: decks and profile changes are eventually consistent within about a minute; a swiped profile does not reappear.
- Scale: ~175K swipes/s and ~7K deck requests/s at peak; ~220 Gbps of photo egress at peak.
- Privacy: precise coordinates are never stored or exposed; displayed distance is rounded.

## Capacity Estimation

**Traffic**
- Swipes: 50M DAU × 100 = 5B/day; 5B / 86,400 ≈ 58K/s average. Evening peaks are ~3× → ~175K/s. Swiping is the dominant write load.
- Likes: ~35% of swipes → 1.75B/day. Matches: ~1.5% of likes → ~26M/day ≈ 300/s average, ~900/s peak.
- Deck requests: 50 cards each, ~4 per user per day → 200M/day ≈ 2,300/s average, ~7,000/s peak. Hydrating 50 cards each means ~350K profile-card reads/s at peak, batched into ~7K multi-gets/s.
- Location reports: ~10 per user per day → 500M/day ≈ 5,800/s average, ~17K/s peak. Only ~20% change the user's ~1 km cell or hourly activity bucket, so index updates are ~1,200/s average, ~3,500/s peak.

**Storage**
- Profiles: 100M × 2 KB = 200 GB in a relational store. Profile edits are rare (tens per second).
- Photos: 100M users × 5 photos × (1 MB original + 0.5 MB of resized variants) ≈ 750 TB in object storage. Uploads: ~2M photos/day × 1.5 MB ≈ 3 TB/day.
- Swipes: ~50 B per row on disk including overhead. Passes kept 90 days: 3.25B/day × 50 B × 90 ≈ 15 TB. Likes kept a year: 1.75B/day × 50 B × 365 ≈ 32 TB. ~47 TB × replication factor 3 ≈ 140 TB.
- Swipe store sizing: 175K writes/s × 3 replicas = 525K replica writes/s; at ~15K writes/s per node that is ~35 nodes, and 140 TB at ~4 TB per node is also ~35. Plan ~40 nodes.
- Candidate index: 100M documents × ~500 B = 50 GB, 150 GB with two replicas.

**Cache**
- Profile cards: 100M × 1 KB = 100 GB of Redis.
- Seen filters: retained swipes are 3.25B × 90 + 1.75B × 365 ≈ 930B rows, so an average user has ~10,000 swiped ids (daily swipers about twice that). A Bloom filter at 1% false positives needs ~9.6 bits per id → ~12 KB per user; 50M DAU × 12 KB ≈ 600 GB of Redis.
- Decks: 200 ids × 8 B = 1.6 KB per user; ~10M users active in any hour → ~16 GB.

**Bandwidth**
- Photos: 5B card views × ~2 photos × ~80 KB = 800 TB/day ≈ 9.3 GB/s ≈ 74 Gbps average, ~220 Gbps peak. That is CDN territory; application servers never serve image bytes.

## API Design

```http
PUT  /v1/me/profile            { name, bio, gender, interested_in, age_min, age_max, max_distance_km }
POST /v1/me/photos/upload-url  → { photo_id, upload_url }   # pre-signed, expires in 10 minutes
POST /v1/me/location           { lat, lng, accuracy_m }     # snapped server-side to a ~1 km cell; rate-limited

GET  /v1/deck?limit=50
→ 200 { cards: [{ user_id, name, age, distance_km, bio, photo_urls[] }] }   # distance rounded, min 1 km

POST /v1/swipes                { target_id, direction: "like" | "pass", client_swipe_id }
→ 200 { matched: true|false, match_id? }   # retry-safe: same swiper/target pair is one row

GET    /v1/matches?cursor=     → { matches: [{ match_id, user, created_at }], next_cursor }
DELETE /v1/matches/{match_id}  # unmatch
POST   /v1/blocks              { target_id }
```

## Data Model

**Postgres** (profiles; small, relational, low write rate, one primary with replicas)
- `users`: `user_id` PK, auth identifiers, name, `birthdate`, `gender`, `interested_in` (bitmask), `age_min`, `age_max`, `max_distance_km`, `bio`, `status` (active, paused, banned, deleted), timestamps.
- `photos`: `photo_id` PK, `user_id` (indexed), `position`, `object_key`, `variants`, `moderation_status`.
- `blocks`: PK (`blocker_id`, `blocked_id`).

**OpenSearch candidate index**, one index per geo shard. Document: `user_id`, `location`
(geo point at the centre of the user's ~1 km cell), `gender`, `interested_in`,
`birth_year`, `pref_age_min`, `pref_age_max`, `max_distance_km`, `last_active_hour`,
`status`, ranking features (recent like rate, profile completeness, account age).

**Cassandra** (high write throughput, partitioned by user, TTL support)
- `swipes_by_swiper`: partition `swiper_id`, clustering `swipee_id` → `direction`, `created_at`. TTL 90 days for passes, 365 days for likes. One row per pair, so a retried swipe overwrites itself.
- `matches`: partition `pair_id` = (smaller user id, larger user id) → `match_id` (time-ordered), `created_at`, `status`, `notified`. Created with a lightweight transaction (`IF NOT EXISTS`).
- `matches_by_user`: partition `user_id`, clustering `match_id` DESC → `other_user_id`, `status`. Newest matches first.
- `unnotified_matches`: partition minute bucket, clustering `match_id`; the safety net for lost `match-created` events.

**Redis**
- `card:{user_id}`: rendered profile card (~1 KB).
- `seen:{user_id}`: Bloom filter of swiped and blocked ids; expires 7 days after last use and is rebuilt from Cassandra on a miss.
- `deck:{user_id}`: list of up to 200 ranked candidate ids, TTL 1 hour.
- `presence:{user_id}`: coarse cell and last-active time.

## High-Level Design

**Profiles and location.** Clients upload photos straight to object storage with
pre-signed URLs. An image pipeline (not shown) makes resized variants and runs
moderation, and clients load photos through the CDN. The Profile Service writes profile
fields to Postgres and refreshes the profile card in Redis. A location report is snapped
to a ~1 km cell; precise coordinates are discarded. When a user's cell, preferences,
status or hourly activity bucket changes, the service publishes to Kafka
`profile-updates`. The Index Updater bulk-writes those changes into the geo-sharded
OpenSearch index, moving a document between shard indexes when the user crosses a
shard boundary.

**Deck.** `GET /deck` reaches the Deck Service, which takes the next 50 ids from
`deck:{user}`, drops any the user has since swiped (Bloom filter check), hydrates the
cards with one multi-get on the profile-card cache, removes paused, banned or blocked
users, and returns. When fewer than 100 ids remain, it rebuilds the deck in the
background; if the deck is empty, it builds one inline. A build queries the one to three
geo shards that intersect the user's search circle with the mutual-preference filters
(~1,000 candidates), removes seen ids with the Bloom filter, scores the rest with the
ranking model, and stores the top 200 in Redis.

**Swipe and match.** `POST /swipes` reaches the Swipe Service. It writes the swipe to
Cassandra at `LOCAL_QUORUM` and adds the target to the swiper's Bloom filter. For a
like, it then reads the reverse row (target → swiper) at `LOCAL_QUORUM`. If the target
already liked the swiper, it inserts the match with `IF NOT EXISTS`. The winner of that
insert writes both `matches_by_user` rows and publishes `match-created` to Kafka. The
response tells the client whether a match happened. Every swipe is also published to
Kafka `swipes` for analytics and model training.

**Notifications.** The Notification Service consumes `match-created`, sends a push via
APNs or FCM to the other user, and deduplicates by `match_id`.

```graph
title: Dating app reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: iOS / Android
  - id: cdn
    type: cdn
    label: CDN (profile photos)
  - id: photos
    type: object-storage
    label: "Object storage: photos"
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: auth, rate limits
  - id: profile
    type: service
    label: Profile & Location Service
  - id: profile-db
    type: sql-db
    label: "Postgres: users, photos, blocks"
  - id: card-cache
    type: cache
    label: "Redis: profile cards, presence"
  - id: kafka
    type: event-stream
    label: "Kafka: profile-updates, swipes, matches"
  - id: indexer
    type: worker
    label: Index Updater
  - id: search
    type: search-index
    label: "OpenSearch: geo-sharded candidates"
  - id: deck
    type: service
    label: Deck Service
    note: builds and serves decks
  - id: ranker
    type: ml-model
    label: Mutual-like ranking model
  - id: deck-cache
    type: cache
    label: "Redis: decks + seen Bloom filters"
  - id: swipe
    type: service
    label: Swipe Service
    note: write swipe, check reverse like
  - id: cassandra
    type: wide-column-db
    label: "Cassandra: swipes, matches"
  - id: notify
    type: notification-service
    label: Notification Service
    note: APNs / FCM push
edges:
  - from: client
    to: cdn
    label: photo GETs
  - from: cdn
    to: photos
    label: origin fetch
  - from: client
    to: gateway
    label: HTTPS
  - from: gateway
    to: profile
    label: profile, location
  - from: gateway
    to: deck
    label: GET /deck
  - from: gateway
    to: swipe
    label: swipes, match list
  - from: profile
    to: profile-db
  - from: profile
    to: photos
    label: pre-signed uploads
  - from: profile
    to: card-cache
  - from: profile
    to: kafka
    label: profile-updates
    style: dashed
  - from: kafka
    to: indexer
    style: dashed
  - from: indexer
    to: search
    label: bulk upserts
    style: dashed
  - from: deck
    to: search
    label: geo + mutual filters
  - from: deck
    to: ranker
    label: score ~1,000
  - from: deck
    to: deck-cache
  - from: deck
    to: card-cache
    label: hydrate 50 cards
  - from: deck
    to: cassandra
    label: rebuild seen filter
    style: dashed
  - from: swipe
    to: cassandra
    label: write, read reverse
  - from: swipe
    to: deck-cache
    label: add to seen filter
  - from: swipe
    to: kafka
    label: swipes, match-created
    style: dashed
  - from: kafka
    to: notify
    label: match-created
    style: dashed
  - from: notify
    to: client
    label: push
    style: dashed
```

## Deep Dives

### Finding candidates: geo-sharded retrieval with mutual filters

The query is not just "people near me". It is: within my maximum distance, gender in my
interests and my gender in theirs, age in my range and my age in theirs, active recently,
not paused or banned. The two-sided part is what candidates most often miss.

Options:
1. **Geohash column in a relational table.** `WHERE cell IN (...)` plus filters. Fine at
   small scale, but every deck build scans everyone in the covering cells, and the cells
   for a 160 km radius contain millions of users in a big metro area.
2. **Search engine sharded by user id.** Geo and filter queries are native, but hashing by
   user id spreads each neighborhood across every shard, so each query fans out to all
   of them. At 7K builds/s and 50 shards that is 350K shard queries per second, mostly
   returning nothing.
3. **Search engine sharded by geography.** Partition the world into S2 cells grouped
   into ~50 shards of roughly equal population (~2M users each): a big city is a few small
   shards, and a sparse region is one large shard. A deck build queries only the shards
   intersecting the search circle, usually one to three.

The reference uses option 3. Shard boundaries are recomputed offline as populations shift;
a user who crosses a boundary is deleted from the old shard index and inserted into the
new one by the Index Updater. The query sorts by a cheap function of distance and
last-active time and returns ~1,000 candidates for ranking.

Ranking is the second stage. The model estimates the probability that the viewer likes the
candidate and the probability that the candidate likes the viewer, and orders by their
product, because a one-sided like produces no match. Without exposure control, the most
popular profiles appear in every deck and receive far more likes than they can answer.
The ranker therefore discounts candidates who already had many impressions today and gives
new accounts a bounded exploration boost.

### Detecting a match exactly once

A and B like each other within the same few milliseconds. If each request checks for the
other's like before that like is visible, neither creates the match, and a real match is
lost. If both see each other, two matches and two notifications can be created.

Options:
1. **Synchronous check with quorum reads and an idempotent create.** Each request writes
   its own like at `LOCAL_QUORUM` and then reads the reverse like at `LOCAL_QUORUM`. Each write
   finishes before its own read starts. For both reads to miss, A's read would have to come
   before B's write finished and B's read before A's write finished, which is impossible.
   So at least one request sees the match. If both do, `INSERT ... IF NOT EXISTS` on
   `pair_id` picks a single winner, and only the winner writes the per-user rows and emits
   the event.
2. **Serialize per pair through a log.** Publish likes to Kafka keyed by `pair_id`; one
   consumer sees both likes of a pair in order, so check-then-create is race-free. No
   consensus write is needed, but the match arrives asynchronously, so the swiper does not
   see it in the swipe response.
3. **Atomic script in Redis.** Store likes under a key hashed by `pair_id` and run
   "set my like, test theirs" as one atomic script. Very fast, but Redis is not the durable
   record; a failover can lose acknowledged likes.
4. **Ship a "this person already liked you" flag inside the deck.** The client can show the
   match instantly with no server round trip, but a modified client can read who liked the
   user, which leaks a premium feature and private signal.

The reference uses option 1. It gives the instant "It's a match" response and costs one
lightweight transaction per match, about 900/s at peak, not per swipe. The quorum
argument relies on both users being homed in the same region, which `LOCAL_QUORUM`
covers. For the rare pair homed in different regions, the service uses cross-region
`QUORUM`.

The winner's event publish can fail after the match row is written. The winner therefore
also writes the match id into a minute-bucketed `unnotified_matches` table; a sweeper reads
only recent buckets and re-publishes entries whose `notified` flag is still false after a
minute (no full-table scan), and the Notification Service deduplicates by `match_id`. The match is already in both users'
lists, so a delayed push never loses the match itself.

### Never showing the same person twice

Each deck build must exclude everyone the viewer has already swiped, typically thousands
of ids.

- **Check each candidate in the swipe table.** 1,000 point reads per build × 7K builds/s =
  7M reads/s. Too expensive.
- **Load the viewer's whole swipe partition.** One read per build, but ~10,000 rows each,
  so ~70M rows/s at peak. Still heavy, and worse for heavy swipers.
- **Bloom filter per user.** ~12 KB fetched per build (~84 MB/s at peak). There are no
  false negatives, so a swiped person never reappears. The ~1% false positives hide an
  occasional unseen profile, which users never notice.
- **Exact compressed set (roaring bitmap of user ids).** No false positives, ~25–35 KB
  for 10,000 sparse ids. A valid alternative if hiding profiles by mistake is unacceptable.

The reference uses the Bloom filter in Redis. The Swipe Service adds to it synchronously,
and the Deck Service checks it at build time and again when serving, so a profile swiped on
another device within the hour is dropped. Bloom filters cannot delete entries, so the filter is rebuilt
from `swipes_by_swiper` weekly or when it grows past its sized capacity; the rebuild drops
passes that have expired through TTL. Cassandra stays the source of
truth if Redis loses the filter.

### Location updates, privacy, and index write load

Precise distance is an attack surface. If the app shows "0.8 km away" computed from exact
coordinates, an attacker can spoof their own location from three points and trilaterate
the target to within meters. Defenses:
- Snap every report to the centre of a ~1 km cell before storing it. Precise coordinates
  never leave the request handler.
- Compute displayed distance between cell centres and round to whole kilometres, with a
  minimum of "1 km away".
- Rate-limit location changes and flag impossible jumps. This limits rapid spoofed
  probing and catches location spoofing.

Snapping also reduces write load. Devices report on app open and on significant movement,
~17K reports/s at peak, but the index only changes when the user's cell changes or the
hourly activity bucket rolls over. That is ~3,500 updates/s, which the Index Updater sends
as one-second bulk batches per shard. Last-active time is kept in Redis and written to the
index at most once an hour per user. The deck cache is invalidated when a user moves more
than a few cells, so a traveler does not keep swiping on their home city.

## Key Points

```keypoints
- id: geo-candidate-retrieval
  title: Geospatial retrieval with two-sided preference filters
  description: >
    Finds candidates with a geospatial index (geohash/S2 cells, geo-aware search
    engine) and filters on both users' preferences (gender, age, distance) plus
    activity, without scanning all users or fanning out to every shard.
  weight: 3
  signals: [geo-index, search-index]
- id: match-race
  title: Mutual likes become exactly one match despite races
  description: >
    Handles two users liking each other at the same moment: quorum write-then-read,
    per-pair serialization, or an atomic operation guarantees the match is detected,
    and an idempotent create keyed by the user pair prevents duplicates.
  weight: 3
- id: swipe-write-scale
  title: Durable storage for ~100K+ swipes per second
  description: >
    Estimates billions of swipes per day and stores them in a horizontally scalable
    store partitioned by user, with expiry of old swipes and point lookups for the
    reverse like.
  weight: 3
  signals: [wide-column-db, kv-store, sharded-db]
- id: seen-filter
  title: Already-swiped profiles are excluded efficiently
  description: >
    Uses a per-user Bloom filter, compressed bitmap, or similar structure so a
    deck build does not issue one lookup per candidate, and explains the false-positive
    trade-off.
  weight: 2
  signals: [cache, kv-store]
- id: precomputed-decks
  title: Decks are prepared ahead of swiping
  description: >
    Builds a ranked batch of candidates ahead of time, refills it in the background,
    and hydrates cards in bulk so swiping never waits on retrieval and ranking.
  weight: 2
  signals: [cache, worker, kv-store]
- id: two-sided-ranking
  title: Ranking optimizes mutual interest and fair exposure
  description: >
    Orders candidates by the likelihood of a mutual like rather than one-sided
    attractiveness, and limits over-exposure of popular profiles while giving new
    users some exposure.
  weight: 2
  signals: [ml-model]
- id: async-match-notification
  title: Match notifications are asynchronous and reliable
  description: >
    Match events go through a log or queue to a notification service that pushes to
    the other user, with retries and deduplication by match id, outside the swipe
    request path.
  weight: 2
  signals: [notification-service, event-stream, message-queue]
- id: photo-delivery
  title: Photos stored in object storage and served through a CDN
  description: >
    Direct uploads to object storage, resized variants, and CDN delivery for tens to
    hundreds of Gbps of image egress; application servers never stream image bytes.
  weight: 2
  signals: [object-storage, cdn]
- id: location-privacy
  title: Location privacy and controlled index updates
  description: >
    Coarsens stored location and rounds displayed distance to defeat trilateration,
    and updates the index only on meaningful movement instead of on every location
    report.
  weight: 2
```

## Trade-offs and Alternatives

- **In-memory or Redis geo index per region instead of a search engine.** Better when the
  filters are few and fixed: candidates are fetched by cell and filtered in the
  application. Cheaper and faster, but each new filter or ranking feature needs custom code.
- **Search index sharded by user id with scatter-gather.** Simpler to operate and fine at
  a few hundred deck builds per second; it wastes capacity at this scale.
- **Per-pair serialization through Kafka for matches.** Avoids lightweight transactions and
  cross-region quorum subtleties. Good when the product can show the match a second later
  via push or an in-app event.
- **Sharded MySQL or Postgres (for example with Vitess or Citus) for swipes.** A composite
  primary key (swiper, swipee) and a reverse lookup work well; pick it when the team runs
  relational databases and can shard by swiper id. TTL-based cleanup becomes a batch job.
- **DynamoDB or another managed key-value store for swipes.** Same access pattern (partition
  by swiper, sort by swipee), native TTL, and conditional writes for the match record.
- **Exact seen set (roaring bitmap or Redis set).** Use it if a hidden profile from a
  false positive is unacceptable; it costs two to three times the memory.
- **Offline batch recommendations (nightly per-user candidate lists).** Much cheaper for
  ranking, but stale for anyone who travels or changes preferences. Often combined with an
  online refresh for active users.

## Common Mistakes

- Filtering only on the viewer's preferences and ignoring whether the viewer fits the candidate's.
- Scanning all users or scatter-gathering every shard for each deck build instead of using a geospatial index scoped to the search circle.
- Checking for the reverse like without handling the simultaneous-like race, or creating duplicate matches and double notifications.
- Underestimating swipe volume: 5B swipes/day is ~175K writes/s at peak and decides the storage choice.
- Querying the swipe table once per candidate to exclude seen profiles.
- Exposing precise distance or storing precise coordinates, which allows trilateration.
- Serving or resizing photos on application servers instead of object storage plus a CDN.
- Sending push notifications synchronously inside the swipe request.

## Follow-up Questions

- **How would you implement "see who liked you"?** Add a `likes_by_target` table partitioned by (target, month) so popular users do not create unbounded partitions, write it in the Swipe Service next to the swipe row, and keep a counter per user for the badge.
- **How would travel mode (choosing another city) work?** Store a chosen search location separately from the real one, index the user under the chosen cell, and build the deck from it. Rate-limit changes and route swipes for cross-region pairs with cross-region quorum.
- **How do you stop bots that like everyone?** Daily like limits, rate limits at the gateway, and signals such as a near-100% like ratio or swiping faster than photos can load. Flagged accounts are downranked or removed from the index.
- **What happens when a user deletes their account?** Mark the account deleted, remove the document from the index synchronously, and drop the user at deck-serving time through the status check. Then purge photos, profile, swipes and matches asynchronously within the legal deadline.
- **A user has swiped through everyone nearby. Now what?** Return an explicit "no one new" state and suggest a wider distance or age range. Optionally recycle passes older than 90 days, and never re-show likes.
- **How would you add super likes and boosts?** A super like notifies the target and places the sender near the top of the target's deck by writing into a priority slot of `deck:{target}`. A boost is a time-limited score multiplier stored in the index and applied by the ranker.
- **How do you train and evaluate the ranking model?** Join impressions and swipes from the `swipes` stream in the warehouse, train on whether a mutual like followed, and A/B test on matches and conversations started per user, not on raw like rate.
