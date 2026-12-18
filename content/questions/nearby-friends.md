---
slug: nearby-friends
title: "Design Nearby Friends"
difficulty: medium
category: location
tags: [location, pub-sub, websockets, real-time, fan-out, ephemeral-data, privacy]
summary: Show opted-in users which friends are within a few miles right now, with live distance updates as everyone moves.
timeLimitMinutes: 45
---

## Problem

Our social network wants to add a "Nearby Friends" feature. Users who switch it on see a list of friends who are close by right now, with an approximate distance and how long ago each friend's location was updated. The list should keep itself up to date as people move around.

The social app already has around a billion users and an existing friend graph you can call. Design the backend for this feature.

## Clarifying Questions

- **What counts as nearby?** Within 5 miles (8 km). The radius is a fixed product setting for now.
- **Who can see whom?** Only mutual friends, and only when both have the feature turned on. Turning it off, unfriending or blocking must take effect within a few seconds.
- **How fresh must locations be?** The app reports its location every 30 seconds while the feature is open. A friend whose last report is older than 10 minutes drops off the list.
- **What scale should we plan for?** 1B users; 30% have opted in, 100M use the feature daily and 10M are active at the same time at peak. Users have 400 friends on average and at most 5,000.
- **What exactly do users see?** A list of friends with distance and "updated N minutes ago". A map with exact pins and showing nearby non-friends are out of scope.
- **Do we need background tracking?** No. Updates are sent only while the feature is open in the foreground.
- **Do we keep location history?** Yes, for 30 days, for the user's own history and for analytics. It must not slow down the real-time path.

## Functional Requirements

- Users turn location sharing on and off.
- When the feature opens, show friends within 5 miles with distance and last update time.
- Keep the list live: friends appear, move and disappear as the user or the friends move.
- Drop friends who leave the radius or have not reported for 10 minutes.
- Apply opt-out, unfriend and block within seconds.
- Record location history asynchronously.
- Map view with exact positions (out of scope).
- Nearby non-friends (out of scope).
- Background location tracking (out of scope).

## Non-Functional Requirements

- **Latency:** a friend's new location reaches the viewer's screen within 1 s (p99) of the server receiving it; end-to-end staleness is bounded by the 30 s reporting interval.
- **Scale:** 10M concurrent users, ~334K location updates/s, ~7M fan-out deliveries/s at peak.
- **Consistency:** eventual. Losing an occasional update is acceptable because the next one arrives within 30 s. Privacy changes are the exception: once processed, no further location reaches the former viewer.
- **Availability:** 99.9%. The feature is not critical; under partial failure the list may be stale but must never show someone who should be hidden.
- **Durability:** the current location is ephemeral and can be rebuilt from the next report; history is durable but may lose a few points.
- **Privacy:** clients receive rounded distances, never a friend's raw coordinates.
- **Battery and data:** at most one small upload every 30 s; downstream traffic only for friends in range.

## Capacity Estimation

**Update rate**
- 10M concurrent active users at peak, one report every 30 s: 10M / 30 ≈ 334K updates/s.
- Average concurrency ~5M → ~167K updates/s.

**Fan-out**
- 400 friends × 30% opt-in ≈ 120 eligible friends per user.
- Active eligible friends at any moment: random mixing gives 120 × (10M active / 300M opted-in) ≈ 4. Friends share time zones, cities and habits, so plan for ~20.
- Each update reaches ~20 active friends: 334K × 20 ≈ 6.7M deliveries/s at peak.
- Only friends within 5 miles produce a client push; if ~25% of active friends are nearby, ≈ 1.7M pushes/s.

**Subscriptions**
- Each active user subscribes to all ~120 eligible friends' channels (justified in the deep dives): 10M × 120 = 1.2B subscriptions. At ~100 B each ≈ 120 GB across the pub/sub cluster.
- Sessions: 100M DAU × ~5 sessions/day = 500M/day ≈ 5.8K session starts/s, ~17K/s at peak. 17K × 120 ≈ 2M subscribe operations/s, and as many unsubscribes as sessions end.

**Pub/sub cluster**
- Budget ~100K deliveries/s per Redis node at ~50% CPU, leaving room for subscription churn: 6.7M / 100K ≈ 67 primaries. Provision ~100 primaries, each with one replica.

**Location cache**
- Entries exist only for users who reported in the last 10 minutes: ~15M × ~100 B (key, coordinates, accuracy, timestamp, overhead) ≈ 1.5 GB.
- Load: 334K writes/s plus 17K session starts/s × 120 keys ≈ 2M key reads/s (batched with MGET). Throughput, not memory, sets the size: ~20 shards with replicas.

**WebSocket tier**
- 10M connections at ~100K per host = 100 hosts. Each receives ~67K pub/sub messages/s and computes as many distances; a haversine computation costs ~100 ns, so CPU goes to network I/O, not math.
- Provision ~150 hosts to absorb a zone failure and rolling deploys.

**Location history**
- 167K updates/s × 86,400 s ≈ 14.4B points/day × ~40 B (user id, timestamp, coordinates, accuracy) ≈ 580 GB/day.
- 30-day retention ≈ 17 TB; with replication factor 3 ≈ 52 TB.

**Bandwidth**
- Uploads: 334K × ~100 B ≈ 33 MB/s. Pushes: 1.7M × ~60 B ≈ 100 MB/s. Bytes are small; the cost driver is the number of messages.

## API Design

One WebSocket per active client carries location reports and live updates.

```text
# Client -> server
INIT       {lat, lng, accuracy_m}
           -> NEARBY_LIST {friends: [{friend_id, distance_mi, updated_at}]}
LOCATION   {lat, lng, accuracy_m, ts}          # every 30 s while the feature is open

# Server -> client
FRIEND_UPDATE  {friend_id, distance_mi, updated_at}             # rounded to 0.1 mi
FRIEND_GONE    {friend_id, reason: out_of_range | inactive | removed}
```

```http
GET  /v1/nearby/settings
PUT  /v1/nearby/settings        {enabled, audience: all_friends | custom_list, friend_ids?}
```

Turning sharing off through the settings API takes effect on the live connection as well (the server stops publishing and removes the user from friends' lists).

## Data Model

**Latest location: Redis (in-memory, TTL).** `loc:{user_id}` → {lat, lng, accuracy_m, ts}, expiring after 10 minutes. Only the latest value matters, it changes every 30 s, and losing it costs one reporting interval, so a durable database would add cost without benefit. The presence of the key doubles as the "active" signal.

**Channels: Redis sharded pub/sub.** One channel per user, `ch:{user_id}`. Messages are `{user_id, lat, lng, ts}` or `{user_id, type: removed}`. Channels have no storage; a channel with no subscribers costs nothing.

**Sharing settings: Postgres (one primary with read replicas).**

```text
nearby_settings  (user_id PK, enabled, audience, updated_at)          -- 300M rows, ~50 B each ≈ 15 GB
nearby_audience  (user_id, friend_id) PK                              -- only for custom lists
```

Settings change rarely and need read-your-writes for the user changing them; 15 GB fits one primary. Filtering 400 friends on every `INIT` (~7M checks/s at peak) cannot hit the database, so the Friend Service caches settings and each user's computed eligible list, invalidated by the privacy events below.

**Friendships: existing social graph store** (for example sharded MySQL with a cache), read through the Friend Service. This feature never writes to it.

**Location history: Cassandra.**

```text
location_history
  PRIMARY KEY ((user_id, day), ts)
  lat, lng, accuracy_m                     -- default TTL 30 days
```

Append-only, write-heavy, queried per user and time range, with expiry handled by TTL. A daily partition holds at most 2,880 points (one per 30 s), so partitions stay small.

**WebSocket server memory, per connection:** the user's own location, a map friend_id → (lat, lng, ts) for active friends, the set of friends currently shown, and the subscribed channel list: a few KB per user, a few hundred MB per host of 100K users.

## High-Level Design

**Opening the feature.**
1. The client opens a WebSocket through the load balancer to any WebSocket server and sends `INIT` with its location.
2. The server asks the Friend Service for the eligible list: mutual friends who share with this user (~120 ids; cached).
3. It reads those friends' entries from the location cache in one batched MGET. Present keys are active friends; it computes distances and returns `NEARBY_LIST` with those within 5 miles.
4. It subscribes to `ch:{friend_id}` for every eligible friend on the pub/sub cluster. A server holds one subscription per channel no matter how many of its local users need it.
5. It then handles the `INIT` location as a regular update, so friends already watching see the user appear at once.

**Location update (write path).** Every 30 s the client sends `LOCATION`. The server keeps it in connection memory, writes `loc:{user_id}` with a fresh TTL, publishes it on `ch:{user_id}`, and produces it to Kafka for the history writer, off the critical path. Because the user moved, it also recomputes distances to the friend locations it already holds and pushes any friend entering or leaving the radius.

**Fan-out (read path).** The pub/sub cluster delivers the message to every WebSocket server subscribed to `ch:{user_id}`. For each local subscriber, the server updates the friend's stored location, computes the distance from the subscriber's own location and pushes `FRIEND_UPDATE` if the friend is in range, `FRIEND_GONE` if the friend just left it, or nothing. A sweep every minute drops friends whose last report is older than 10 minutes.

**Privacy changes.** The settings API and the Friend Service emit opt-out, audience, unfriend and block events to a Kafka topic; each event names the users involved. Every WebSocket server consumes it (a few thousand events/s at most) and acts on events about users it hosts: unsubscribe, remove the friend from memory and push `FRIEND_GONE`. The Friend Service consumes it too, to invalidate cached eligible lists. On opt-out, the user's own server also stops publishing, deletes `loc:{user_id}` and publishes `removed` on the user's channel so every viewer updates immediately. Opt-ins and new friendships only widen visibility, so they are not urgent: viewers pick them up at their next `INIT` or at a periodic refresh of the eligible list every few minutes.

**History.** A History Writer consumes the location topic and writes batches to Cassandra.

```graph
title: Nearby friends reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Mobile App
  - id: lb
    type: load-balancer
    label: Load Balancer
  - id: ws
    type: websocket-server
    label: WebSocket Servers
    note: stateful, distance checks
  - id: api
    type: app-server
    label: Settings API
  - id: settingsdb
    type: sql-db
    label: "Postgres: sharing settings"
  - id: friends
    type: service
    label: Friend Service
    note: eligible friends, cached
  - id: graphstore
    type: sharded-db
    label: "Social graph store (friendships)"
  - id: loccache
    type: cache
    label: "Redis: latest location (TTL 10 min)"
  - id: pubsub
    type: message-queue
    label: "Redis sharded pub/sub: ch:{user_id}"
    note: ~100 primaries
  - id: kafka
    type: event-stream
    label: "Kafka: locations, privacy events"
  - id: writer
    type: worker
    label: History Writer
  - id: history
    type: wide-column-db
    label: "Cassandra: location history (30 d)"
edges:
  - from: client
    to: lb
    label: WebSocket + HTTPS
  - from: lb
    to: ws
  - from: lb
    to: api
    label: settings
  - from: api
    to: settingsdb
  - from: api
    to: kafka
    label: opt-out / audience events
    style: dashed
  - from: ws
    to: friends
    label: eligible friends on INIT
  - from: friends
    to: graphstore
  - from: friends
    to: settingsdb
    label: sharing filter
  - from: friends
    to: kafka
    label: unfriend / block events
    style: dashed
  - from: kafka
    to: friends
    label: cache invalidation
    style: dashed
  - from: ws
    to: loccache
    label: SET with TTL, MGET on INIT
  - from: ws
    to: pubsub
    label: publish own location
  - from: pubsub
    to: ws
    label: friends' updates
    style: dashed
  - from: ws
    to: kafka
    label: location records
    style: dashed
  - from: kafka
    to: ws
    label: privacy events
    style: dashed
  - from: kafka
    to: writer
    style: dashed
  - from: writer
    to: history
    label: batched writes
```

## Deep Dives

### Propagating updates: per-user channels, polling or a geo grid

The core question is how a location report reaches the friends who care.

- **Pull on every report.** When a client reports, the server MGETs all ~120 eligible friends from the location cache and returns those in range. It is stateless and needs no pub/sub tier. The cost is 334K × 120 ≈ 40M key reads/s at peak, mostly for friends who are not active, and a friend's move appears only at the viewer's next report, so staleness approaches 60 s.
- **Push through per-user channels (reference).** The reporter publishes once; only servers hosting active friends receive it. That is ~6.7M deliveries/s, about 6× less work, inactive friends cost nothing on the hot path, and updates land within a second.
- **Geospatial grid.** Users write their position into a geohash cell, and viewers query their cell and its neighbours, then filter by friendship. For a friends-only feature this scans strangers: a 5-mile radius in a dense city holds tens of thousands of active users, of whom a handful are friends.

The reference pushes through per-user channels. Its fan-out is naturally bounded by the 5,000-friend cap: even the most connected user has at most ~1,500 opted-in friends, and a publish is delivered once per subscribed WebSocket server (at most ~150), so there are no celebrity hot keys. The grid is the right design for "people nearby", the wrong one for "friends nearby".

Why a pub/sub broker rather than a log such as Kafka? Hundreds of millions of per-user topics are impossible, and partitioning by hash would force each WebSocket server to read most partitions to find the few users it cares about. The workload needs cheap, ephemeral, in-memory channels with at-most-once delivery, which is acceptable because every update is superseded within 30 s.

### Scaling the pub/sub tier

The broker must handle ~6.7M deliveries/s, ~2M subscribe operations/s and ~1.2B subscriptions (~120 GB).

- **Redis Cluster sharded pub/sub (reference).** A channel maps to a hash slot, `SPUBLISH` and `SSUBSCRIBE` stay inside that slot's shard, and replicas provide failover. Classic Redis Cluster `PUBLISH` broadcasts every message over the cluster bus to all nodes, so it stops scaling at exactly this kind of volume; sharded pub/sub exists to fix that.
- **Standalone Redis nodes behind a consistent-hash ring.** The ring is stored in a coordination service (etcd or ZooKeeper) that WebSocket servers watch. Equally valid, with more custom code for membership and failover.
- **A different broker** (NATS, or an in-house actor-based service). Viable when the team already runs one.

The tier is stateful, so it is not autoscaled minute by minute: it is provisioned for peak and resized off-peak. When a slot moves or a primary fails over, its subscribers receive an unsubscribe or connection error and resubscribe; a channel misses at most one or two updates, which the next report repairs.

Subscription strategy is the main lever on cost. The reference subscribes to all ~120 eligible friends, active or not, because that makes a friend who comes online visible immediately: their first publish already has subscribers. The alternative subscribes only to the ~20 active friends, cutting subscriptions and churn about 6×, but a newly active user must then announce itself on each active friend's control channel so that their servers subscribe back, adding a protocol and a race to reason about. Two cheaper optimisations apply either way: keep a server's subscriptions for ~2 minutes after a disconnect, since mobile clients often reconnect quickly, and share one subscription per channel across all local users of a server.

### Stateful WebSocket servers and the in-range set

Each connection holds the user's own location, the latest location of each active friend and the set of friends currently on screen. Two events trigger recomputation: a friend's message arrives, or the user's own report arrives. In the second case the server rechecks ~20 held locations locally, with no remote calls.

- **Hysteresis.** GPS error is 10–50 m outdoors and worse indoors, so a friend near the boundary would flap in and out. Friends enter the list at ≤ 5.0 miles and leave only beyond 5.2 miles; reports with accuracy worse than ~1 km update the timestamp but never add someone to the list.
- **Distance.** Haversine (great-circle) distance; at 5 miles an equirectangular approximation is equally accurate. Distances are rounded to 0.1 mile before leaving the server.
- **Ordering.** Each message carries the reporter's timestamp, and older messages are ignored, which matters right after a resubscribe or broker failover.
- **Losing a server.** Nothing on a WebSocket server is authoritative. After a crash or during a deploy, clients reconnect with jitter to any server and `INIT` rebuilds state from the Friend Service and location cache in well under a second. Draining a 100K-connection host over a minute adds ~1.7K INITs/s, ~200K cache keys/s, which the cache absorbs.

Because state is rebuilt on reconnect, the load balancer needs no stickiness beyond the connection itself and can use least-connections.

### Freshness, battery and location history

The 30 s interval is a trade-off between freshness, battery and server cost; fan-out cost scales linearly with report frequency. Two refinements keep the trade-off favourable:

- **Suppress stationary publishes.** If the user has moved less than ~100 m since the last publish, the server refreshes the cache TTL but publishes only every 2 minutes. People at home or at work barely move, so this can remove roughly half of all deliveries; friends see a distance that is still correct to within 100 m.
- **Respect the radio.** Reports ride the existing socket, batch with other traffic, and stop when the app is backgrounded; the friend then ages out naturally after 10 minutes.

History is kept off the real-time path. The WebSocket server produces each report to Kafka asynchronously; a slow or failed history store delays history, not the feature. The History Writer batches by partition into Cassandra with a 30-day TTL. User deletion requests remove the user's partitions, and analytics exports read from Kafka or snapshots rather than the serving table.

## Key Points

```keypoints
- id: persistent-connection
  title: Persistent bidirectional connection for live updates
  description: >
    Clients keep a long-lived connection (WebSocket or similar) that carries their own
    reports up and friends' updates down, instead of polling, so updates arrive within a
    second.
  weight: 3
  signals: [websocket-server]
- id: targeted-fan-out
  title: Fan out each update only to the friends who can use it
  description: >
    Each report is delivered to the servers of active, eligible friends (per-user pub/sub
    channels or an equivalent routing layer), so inactive friends and strangers cost
    nothing, rather than scanning all users near a point.
  weight: 3
  signals: [message-queue, event-stream]
- id: ephemeral-latest-location
  title: Latest location kept in memory with a TTL
  description: >
    Only the newest location per user matters; it lives in an in-memory store with an
    expiry that also marks the user as active. No durable database on the hot path.
  weight: 3
  signals: [cache, kv-store]
- id: fan-out-capacity-math
  title: Sizing from update rate times active friends
  description: >
    Concurrent users divided by the reporting interval gives updates per second (~334K),
    and multiplying by active friends (~20) gives deliveries (~6.7M/s), which sizes the
    broker, the connection tier and the cache.
  weight: 2
- id: server-side-distance
  title: Server-side distance filtering with hysteresis and privacy
  description: >
    The server computes distances against the viewer's latest location, pushes only
    friends entering, moving within or leaving the radius, smooths GPS jitter with a
    margin, and sends rounded distances rather than coordinates.
  weight: 2
- id: scaling-pubsub
  title: Scaling and failure handling of the stateful fan-out tier
  description: >
    Channels are sharded (hash slots or a consistent-hash ring); resizing and failover
    cause resubscription, and lost updates self-heal at the next report.
  weight: 2
  signals: [coordination]
- id: privacy-propagation
  title: Opt-out, unfriend and block take effect within seconds
  description: >
    Privacy changes are pushed as events to the servers holding affected connections,
    which unsubscribe and remove the friend immediately instead of waiting for a TTL.
  weight: 2
  signals: [event-stream, message-queue]
- id: history-off-hot-path
  title: Location history written asynchronously
  description: >
    History goes through a queue to a write-optimised store with retention, so the
    real-time path never waits on durable writes.
  weight: 1
  signals: [wide-column-db, time-series-db]
- id: staleness-and-battery
  title: Staleness rules and battery-aware reporting
  description: >
    Friends without a report for 10 minutes drop off, reporting stops in the background,
    and stationary users publish less often.
  weight: 1
```

## Trade-offs and Alternatives

- **Pull instead of push.** Each report returns friends' latest locations from the cache (or the client polls every 30 s). Stateless HTTP servers and no broker, at the cost of more cache reads and up to ~60 s staleness. A good choice at smaller scale, or as the first version.
- **Registry-based routing instead of a broker.** Keep a session registry of user → WebSocket server and have the reporter's server send directly to the servers of its active friends, as a chat system does. Removes the pub/sub tier but needs a registry lookup per active friend per update.
- **Consistent-hash ring of standalone Redis nodes, or NATS,** instead of Redis sharded pub/sub. Same channel-per-user model with different operational trade-offs.
- **Subscribe only to active friends.** About 6× fewer subscriptions and less churn, in exchange for an announce-and-subscribe protocol when a friend becomes active.
- **Geohash cells or a geospatial index** (Redis GEO, PostGIS, S2 cells). The better design if the feature expands to nearby non-friends, or for small deployments where scanning nearby users and filtering by friendship is cheap enough.
- **A key-value store with TTL** (for example DynamoDB) for latest locations. Works if reads check the timestamp, since TTL deletion there is lazy.
- **MQTT** instead of WebSocket as the mobile transport.

## Common Mistakes

- Writing every report to a relational table and running radius queries against it.
- Building a geospatial index of all users and filtering by friendship, which scans strangers for a friends-only feature.
- Skipping the fan-out math, or assuming every friend is online and sizing for 400 deliveries per update.
- Treating current location as durable, strongly consistent data, or writing history synchronously in the request path.
- Proposing a Kafka topic per user, or classic Redis Cluster pub/sub that broadcasts every message to every node.
- Sending friends' raw coordinates to clients instead of rounded distances.
- Letting privacy changes wait for a TTL to expire, or forgetting to remove inactive friends.
- No hysteresis at the radius boundary, so friends flicker in and out.

## Follow-up Questions

- **How would you show nearby people who are not friends?** Switch to geographic channels: each user publishes to the channel of their geohash cell (precision 5, roughly 5 km × 5 km at the equator and narrower toward the poles) and subscribes to every cell that intersects their 5-mile circle, typically a few dozen, then filters by exact distance. Density varies widely, so busy city cells need finer precision, sampling or a cap on results.
- **How does this work across regions?** Clients connect to the region nearest to where they are, and friends within 5 miles are almost always served by the same region, so pub/sub never needs to cross regions. Users near a regional boundary can be routed by a geographic partition map rather than pure latency.
- **What happens when a pub/sub primary fails?** A replica is promoted within seconds, the affected WebSocket servers get errors and resubscribe, and updates published in between are lost. Each affected friend is at most one report late; no state needs recovery.
- **How do you handle a user with 5,000 friends?** At ~30% opt-in that is ~1,500 channels to subscribe and keys to read at `INIT`, done in pipelined batches. Their channel reaches at most ~150 servers (fewer than 1,500 viewers) once every 30 s, a few deliveries per second, so there is no hot-key problem.
- **How would you add a map view safely?** Send coarse coordinates snapped to a grid (for example 500 m) instead of exact positions, keep raw coordinates server-side, and rate-limit distance queries so a user cannot locate a friend by moving around and watching the distance change.
- **How would you cut infrastructure cost by half?** Suppress stationary publishes, subscribe only to active friends, lengthen the interval for users who have not looked at the screen recently, and keep subscriptions through brief disconnects to reduce churn.
- **How do you make sure an unfriended person stops seeing the user immediately?** The unfriend event reaches the viewer's server through the privacy topic, which unsubscribes and pushes `FRIEND_GONE`. As a second line of defence, servers refresh each connection's eligible list periodically and discard messages from channels that are no longer eligible.
