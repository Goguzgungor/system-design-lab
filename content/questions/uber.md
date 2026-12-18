---
slug: uber
title: "Design a Ride-Hailing Service (Uber)"
difficulty: hard
category: location
tags: [geospatial, real-time, matching, surge-pricing, state-machine, websockets, write-heavy, h3]
summary: Match riders with nearby drivers in seconds by ingesting driver locations at 500k/s, indexing them by cell, dispatching safely and pricing surge.
timeLimitMinutes: 60
---

## Problem

Let's design a ride-hailing service like Uber. A rider opens the app, sees cars nearby
and a price, and requests a ride. A nearby driver accepts, picks the rider up and drives
them to the destination. Drivers use a separate app to go online, receive ride requests
and navigate.

The service runs in hundreds of cities around the world. Riders expect a driver to be
found within seconds and want to watch the car approach on the map.

You can assume there is a routing engine that returns road distances and drive times,
and a card payment processor.

## Clarifying Questions

- **What scale should we plan for?** About 20 million trips a day worldwide and up to 1.5 million drivers online at the global peak.
- **Which products are in scope?** Standard single-rider trips. Shared rides, scheduled rides and food delivery are out of scope.
- **How often does the driver app report its location?** Every 4 seconds while online. More often is possible but costs battery and data.
- **Does the driver have to accept a request?** Yes. The driver sees an offer for about 15 seconds and may decline it.
- **How is the price decided?** Upfront: the rider sees a fixed fare, including any surge, before requesting. It changes only if the trip changes materially, such as a new destination.
- **What must never go wrong?** A driver must never be assigned two riders at the same time, and a rider must never pay a price different from the one they confirmed.
- **Payments?** Charge the card on file after the trip through the processor. Driver payouts are out of scope.

## Functional Requirements

- Riders see approximate nearby cars and a pickup ETA, get a fare quote for a destination, request a ride, track the driver, cancel, and pay automatically.
- Drivers go online and offline, stream their location, receive offers, accept or decline, and mark arrival, trip start and trip end.
- The system matches requests to drivers, prices trips including surge, runs the trip lifecycle, computes the final fare and charges it.
- Both parties get live status updates and notifications.
- Ratings, shared and scheduled rides, driver onboarding, payouts, in-app chat and safety tooling (out of scope).

## Non-Functional Requirements

- **Location freshness:** an update is visible to matching within 1 s of arrival (p99). Losing an individual update is acceptable because the next one replaces it.
- **Matching latency:** the first offer goes out within 2 s (p99) of a request; median time to an accepted driver under 15 s when supply is normal.
- **Correctness:** at most one active trip per driver and per rider; no lost trips; the charged fare equals the confirmed quote unless the trip changed.
- **Availability:** 99.99% for requesting and running trips. A failure in one region or city must not spread; trip state survives a region loss with no data loss (RPO ≈ 0).
- **Latency:** rider APIs p99 < 300 ms; quotes p99 < 500 ms because they include a route calculation.
- **Scale:** ~500k location updates/s, ~2.5M concurrent persistent connections, ~700 trip requests/s and ~3.5k quotes/s at peak.

## Capacity Estimation

**Driver locations**
- 1.5M drivers online × 1 update per 4 s = **375k updates/s**; plan for 500k/s for reconnect bursts and growth.
- ~100 B per update (driver id, lat, lng, heading, speed, accuracy, timestamp, sequence): 375k × 100 B ≈ 37.5 MB/s, about 300 Mbit/s of ingress before framing.
- Live state: 1.5M × ~150 B including index overhead ≈ 225 MB. It fits in one machine's memory, so we shard for write throughput, tail latency and blast radius, not for size.

**Connections**
- 1.5M drivers + ~1M riders with the app open or on a trip ≈ 2.5M persistent connections. At ~50k per gateway host that is 50 hosts; run ~100 for headroom and zone loss.

**Trips and quotes**
- 20M trips/day ÷ 86,400 s ≈ 230 requests/s; Friday-night peak ~3× ≈ **700/s**, plus local spikes after events.
- ~5 quotes per completed trip: 100M/day ≈ 1,150/s, ~3.5k/s at peak. Each needs a route.
- Matching asks for road ETAs of ~15 candidates per request: 700 × 15 ≈ 10k ETAs/s, sent as one one-to-many call per request.
- Trip state: ~10 transitions per trip × 700/s ≈ 7k transactional writes/s at peak.
- Kafka location topic: 375k messages/s × ~120 B ≈ 45 MB/s in, ~135 MB/s with three replicas: a modest cluster.

**Rider map**
- ~1M riders on the home screen refresh nearby cars every 5 s: 200k reads/s. These are served from cached per-cell snapshots, never from individual geo queries.

**Storage**
- Trips: 20M × ~3 KB = 60 GB/day ≈ 22 TB/year, ~66 TB with three replicas.
- GPS: ~200k updates/s on average × 86,400 ≈ 17B points/day × ~40 B compressed ≈ 700 GB/day ≈ 250 TB/year. Pickup and on-trip traces are kept long term for fares, disputes and safety; off-trip points expire after 30 days.
- Surge state: ~500k active cells × ~100 B ≈ 50 MB.

## API Design

```http
POST /v1/quotes   {pickup: {lat, lng}, dropoff: {lat, lng}, product: "standard"}
  -> {quote_token, fare: 18.40, currency, surge: 1.4, pickup_eta_s: 240, expires_at}
POST /v1/trips    Idempotency-Key: <uuid>
  {quote_token, payment_method_id}
  -> 202 {trip_id, status: "MATCHING"}
GET  /v1/trips/{tripId}                     status, driver, vehicle, ETA
POST /v1/trips/{tripId}/cancel  {reason}
GET  /v1/nearby?lat=..&lng=..               approximate car positions (cell snapshot)

# driver: one persistent stream (WebSocket or gRPC bidirectional)
STREAM /v1/driver/session
  up:   location {lat, lng, heading, speed, accuracy, ts, seq}
  up:   availability {ONLINE | OFFLINE}
  down: offer {offer_id, trip_id, pickup, est_earnings, expires_in_s: 15}
POST /v1/driver/offers/{offerId}/accept | /decline
POST /v1/trips/{tripId}/events  {type: ARRIVED | STARTED | COMPLETED, ts, lat, lng, client_seq}
```

- The quote token carries fare, surge, route summary and expiry, signed with a server key, so the Trip Service can verify it without a lookup and the rider pays what was shown.
- Trip creation returns `202`: matching is asynchronous and the result arrives over the rider's connection.
- Driver events carry `client_seq`, so a retry over a flaky network is a no-op.

## Data Model

```text
driver live state   in-memory geo index, sharded by geography (soft state)
  driver_id -> lat, lng, cell (H3 res 9), heading, ts, status, product, trip_id, version
  cell -> set of driver_ids, per status and product
  status: OFFLINE | AVAILABLE | OFFERED | EN_ROUTE | ON_TRIP

trips               distributed SQL (Spanner / CockroachDB class), key trip_id
  trip_id, city_id, rider_id, driver_id, status, version, current_offer_id, quote_hash,
  fare_quoted, fare_final, surge, pickup, dropoff,
  requested_at, assigned_at, arrived_at, started_at, completed_at, cancel_reason
trip_events         (trip_id, seq) -> type, actor, ts, location, client_seq
rider_active        rider_id PK -> trip_id      one active trip per rider (deleted at end)
driver_active       driver_id PK -> trip_id     one active trip per driver (deleted at end)
outbox              (id) -> topic, key, payload

surge               Redis: surge:{city}:{cell_r8} -> multiplier, computed_at (TTL 5 min)
gps traces          Cassandra: trip_trace (trip_id, ts), driver_day (driver_id, day, ts)
```

- **Trips** need multi-row transactions: accepting a trip updates the trip and inserts `driver_active`, an event and an outbox row atomically. The primary keys of `rider_active` and `driver_active` enforce "one active trip" even if two code paths race. A distributed SQL store does this across partitions with synchronous replication over three zones or regions, which gives RPO ≈ 0. 7k writes/s is a small load for it.
- **Live driver state** is soft. Losing it costs one or two ping intervals while drivers re-report, so it needs no durable replication.
- **GPS traces** are append-only, high volume and read by key (trip or driver-day), which suits a wide-column store. The writer buffers ~30 s of points per driver into one row write, cutting ~200k writes/s to ~25k/s.

## High-Level Design

**Location path.** The driver app keeps one persistent connection to the Connection
Gateway and sends its location every 4 s. The gateway forwards updates in small batches
to the Location Service shard that owns the driver's area. The Location Service drops
out-of-order updates by `seq`, rejects implausible jumps, and updates the in-memory geo
index, moving the driver between H3 cells when the cell changes. It publishes every ping
to Kafka (`driver-locations`, keyed by city) and, when the driver is heading to or
carrying a rider, forwards the position to the rider's connection through the gateway
(a session registry maps user to gateway node). Every 30 s each shard also publishes
per-cell supply counts.

**Quote.** When the rider enters a destination, the Pricing Service asks the Routing /
ETA engine for the route and the pickup ETA, reads the pickup cell's surge multiplier
from Redis, computes the fare, logs a quote event to Kafka and returns a signed quote token.

**Request and match.** The Trip Service verifies the token, creates the trip in
`MATCHING` (idempotent on the request key, guarded by `rider_active`) and hands it to the
Dispatch instance that owns the area. Dispatch queries the geo index around the pickup,
gets road ETAs for the best candidates, reserves the top driver with a compare-and-set
(`AVAILABLE → OFFERED`) and sends the offer down the driver's connection. When the driver
accepts, the Trip Service commits `DRIVER_ASSIGNED` and `driver_active` in one
transaction. A decline or a 15 s timeout releases the driver and Dispatch tries the next one.

**Trip.** Arrival, start and completion are conditional transitions in the Trip Service.
Each writes an outbox row, relayed to Kafka `trip-events`, from which push notifications,
receipts and analytics are produced. On completion the Trip Service settles the final
fare (the quote unless the trip changed) and captures payment asynchronously with the
trip id as the idempotency key.

**Surge and traces.** A Flink job joins per-cell supply with demand (quote and request
events) over sliding windows and writes smoothed multipliers to Redis. Another consumer
writes the location stream to Cassandra as per-trip and per-driver traces.

```graph
title: Ride-hailing reference architecture
direction: LR
nodes:
  - id: rider
    type: client
    label: Rider App
  - id: driver
    type: client
    label: Driver App
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: auth, rate limits
  - id: conn
    type: websocket-server
    label: Connection Gateway (WS)
    note: ~2.5M persistent connections
  - id: location
    type: service
    label: Location Service
    note: sharded by geography
  - id: geo
    type: geo-index
    label: In-memory H3 Driver Index
  - id: kafka
    type: event-stream
    label: "Kafka: locations, trip-events"
  - id: dispatch
    type: service
    label: Dispatch / Matching
    note: one owner per area (lease)
  - id: routing
    type: service
    label: Routing / ETA Engine
  - id: pricing
    type: service
    label: Pricing / Quotes
  - id: surge
    type: stream-processor
    label: "Flink: supply/demand per cell"
  - id: surgecache
    type: cache
    label: "Redis: surge per cell"
  - id: trip
    type: service
    label: Trip Service
    note: state machine + outbox
  - id: tripdb
    type: sharded-db
    label: "Distributed SQL: trips"
  - id: traces
    type: wide-column-db
    label: "Cassandra: GPS traces"
  - id: payment
    type: third-party-api
    label: Payment Processor
  - id: notify
    type: notification-service
    label: Push (APNs / FCM)
edges:
  - from: driver
    to: conn
    label: pings up, offers down
  - from: rider
    to: conn
    label: live driver position
  - from: conn
    to: location
    label: batched pings
  - from: location
    to: geo
    label: update cell
  - from: location
    to: kafka
    label: pings, supply counts
    style: dashed
  - from: location
    to: conn
    label: position to rider
    style: dashed
  - from: rider
    to: gateway
    label: quote, request, cancel
  - from: driver
    to: gateway
    label: accept, trip events
  - from: gateway
    to: pricing
  - from: pricing
    to: routing
    label: route + ETA
  - from: pricing
    to: surgecache
    label: read multiplier
  - from: pricing
    to: kafka
    label: quote events
    style: dashed
  - from: gateway
    to: trip
  - from: trip
    to: tripdb
    label: conditional writes
  - from: trip
    to: dispatch
    label: find driver
  - from: dispatch
    to: geo
    label: ring query, reserve
  - from: dispatch
    to: routing
    label: ETA matrix
  - from: dispatch
    to: conn
    label: offer
  - from: trip
    to: kafka
    label: trip-events (outbox)
    style: dashed
  - from: kafka
    to: surge
    style: dashed
  - from: surge
    to: surgecache
    label: multipliers
    style: dashed
  - from: kafka
    to: traces
    label: trace writer
    style: dashed
  - from: kafka
    to: notify
    label: status pushes
    style: dashed
  - from: kafka
    to: conn
    label: trip status to apps
    style: dashed
  - from: trip
    to: payment
    label: capture fare
    style: dashed
```

## Deep Dives

### Location ingestion and the geospatial index

**Transport.** An HTTP request per update works with keep-alive, but every request
carries headers and auth, and the server cannot push offers down the same channel. A
persistent connection (WebSocket, or a gRPC bidirectional stream; QUIC helps on lossy
mobile networks because the connection survives IP changes) authenticates once, costs
~100 B per update, and carries offers and rider updates downstream. The reference uses
persistent connections. When a gateway host dies, its 25–50k clients reconnect with
jittered exponential backoff (1 s up to 30 s) and the gateway admits new connections at
a limited rate, so a failure does not become a reconnect storm.

**Write semantics.** Latest wins. Each update carries a device timestamp and a sequence
number, and older ones are discarded. Individual pings are not acknowledged or retried:
the next ping is the retry. Only the in-memory index update is on the synchronous path;
the Kafka publish is batched and asynchronous. Updates implying more than ~200 km/h or
with accuracy worse than ~100 m are flagged instead of indexed; snapping points to roads
happens downstream, for traces and fares.

**Index options.**
- **Relational table with a B-tree on lat/lng or a PostGIS GiST index:** every ping rewrites index entries and WAL; at 375k updates/s the churn is far beyond a primary. Fine below ~1k updates/s.
- **Redis GEO** (a sorted set keyed by a 52-bit geohash): `GEOADD` is O(log n) and `GEOSEARCH` does radius queries; one shard handles ~100k operations/s. Simple and proven; geohash cells are rectangles that distort with latitude, and edge cases need neighbor-cell checks.
- **Quadtree:** adapts cell size to density, but moving points cause constant splits and merges, which complicates concurrency.
- **H3 hexagonal cells in an in-memory hash map** (cell → set of drivers): an update only touches the cell sets when the driver changes cell. At resolution 9 (edge ~174 m, ~0.1 km²) a car at 40 km/h crosses a cell roughly every 30 s, so most pings only overwrite coordinates. All six neighbors of a hexagon are equidistant, so a ring of cells approximates a circle, and the hierarchy gives free aggregation for surge (res 8) and shard boundaries (res 5).

The reference uses the H3 index; Redis GEO sharded by city is an equally valid choice.

**Query.** For a pickup, take its res-9 cell and the k-ring with k = 5: 3·5·6 + 1 = 91
cells ≈ 9.6 km², roughly a 1.75 km radius. Collect `AVAILABLE` drivers of the requested
product. If fewer than ~10, expand to k = 10 (331 cells ≈ 35 km², ~3.3 km radius), up to
a maximum pickup ETA. Then pre-rank by straight-line distance, keep ~15, and ask the
routing engine for road ETAs in one call. Straight-line ranking alone is wrong: a driver
400 m away across a river or a divided highway can be 12 minutes away.

**Sharding by geography, not driver id.** Matching queries are geographic; with a
driver-id hash every query would fan out to every shard. Shards own cities, and
megacities are split by res-5 parent cells (~250 km²). The largest city, ~60k drivers
online, generates 15k updates/s, which one process handles easily. A pickup near a shard
edge also queries the neighboring shard; the CAS on the driver's entry in its owning
shard decides if two areas want the same driver. Each shard has a
standby fed the same stream; even a cold restart is full again after one ping interval,
since every online driver re-reports within 4 s. Entries older than 20 s are excluded
from matching, and after 60 s without a ping the driver is marked offline.

**Nearby cars for riders.** 200k reads/s must not become 200k geo queries. Every ~3 s
each shard publishes a snapshot per res-8 cell with a few approximate positions; the
API serves the rider's cell and its neighbors from cache. Unassigned drivers' exact
positions are never exposed.

### Matching and dispatch without double-booking

**Single owner per area.** Each city, or megacity sub-region, is owned by exactly one
Dispatch instance at a time through a lease in a coordination service (etcd or
ZooKeeper). The lease's fencing token is attached to every reservation, so a paused old
owner cannot act after losing the lease. Requests are routed to the owner by area.

**Ranking.** Score = pickup ETA (dominant) plus small terms: heading already toward the
pickup, the driver's predicted acceptance probability, and time since the driver's last
trip for fairness. Drivers finishing a trip within ~3 minutes near the pickup are also
candidates; often they beat an idle driver further away.

**Greedy versus batched.** Two riders request in the same second. Driver D1 is 2 min from
R1 and 4 min from R2; D2 is 4 min from R1 and 9 min from R2.
- **Greedy** handles R1 first: R1 gets D1 (2 min) and R2 gets D2 (9 min), 11 min in total with a 9 min worst case.
- **Batched** matching assigns R1 to D2 (4 min) and R2 to D1 (4 min), 8 min in total with a 4 min worst case.

The reference collects requests for ~1 s in dense areas, builds a cost matrix of
requests × candidate drivers and solves it with the Hungarian algorithm or min-cost flow.
A busy area's window holds tens of requests and a few hundred drivers, which solves in
milliseconds. Sparse areas dispatch immediately, since a window would hold one request.

**Offer protocol.**
1. Reserve: compare-and-set the driver's status `AVAILABLE → OFFERED` with an offer id and a 15 s expiry, and record that id as the trip's `current_offer_id`. If the CAS fails, the driver's state changed (went offline, reserved for an overlapping request); use the next candidate.
2. Send the offer down the driver's connection, falling back to a push notification.
3. Accept: the Trip Service runs `UPDATE trips SET status='DRIVER_ASSIGNED', driver_id=?, version=version+1 WHERE trip_id=? AND status='MATCHING' AND current_offer_id=?` and inserts `driver_active` in the same transaction. If the rider cancelled or the offer expired and was replaced, zero rows change and the driver sees "no longer available"; if the driver already has an active trip, the `driver_active` insert fails and the transaction aborts.
4. Decline or timeout: release the driver with a short cooldown for this request and offer the next candidate. After ~2 minutes without an accept the trip becomes `NO_DRIVERS_FOUND`.

Offering to several drivers at once and taking the first accept is faster, but most
recipients lose the race, which frustrates them and rewards fast tapping over
proximity. The reference offers sequentially and allows two parallel offers in areas
with low acceptance rates.

### Trip state machine and consistency

```text
MATCHING -> DRIVER_ASSIGNED -> DRIVER_ARRIVED -> IN_PROGRESS -> COMPLETED -> PAID
MATCHING -> NO_DRIVERS_FOUND
MATCHING | DRIVER_ASSIGNED | DRIVER_ARRIVED -> CANCELLED_BY_RIDER
DRIVER_ASSIGNED | DRIVER_ARRIVED -> MATCHING          (driver cancels: re-dispatch)
DRIVER_ARRIVED -> CANCELLED_NO_SHOW                    (rider absent 5 min, fee)
```

- Each transition is a conditional update on `(status, version)` plus an event and an outbox row in one transaction; a transition from the wrong state is rejected.
- Only the assigned driver may mark arrival, start and completion. A driver cancellation returns the trip to `MATCHING` and deletes `driver_active`, so the rider does not have to request again.
- Cancellation fees are decided inside the transaction from stored timestamps, for example a rider cancelling more than 2 minutes after assignment.
- Duplicate events with the same `client_seq` are no-ops; an event for a state already passed returns the current state.
- Durable timers drive timeouts: `MATCHING` for 2 minutes becomes `NO_DRIVERS_FOUND`; `DRIVER_ARRIVED` for 5 minutes lets the driver cancel with a no-show fee.

**Drivers go offline mid-trip.** In tunnels and dead zones the driver app keeps the trip
state locally, records events with device timestamps and positions, and replays them in
order on reconnect. The server never cancels an `IN_PROGRESS` trip because pings stop;
the fare uses the reconstructed route.

**Store options.**
- **Distributed SQL** (Spanner or CockroachDB class): ACID transactions across partitions, synchronous replication across zones or regions. Cross-region commits cost ~50–100 ms, acceptable for 7k writes/s that are not on the location hot path. Reference choice.
- **Sharded MySQL or Postgres by trip id:** proven and cheaper, but trip, `rider_active` and `driver_active` rows land on different shards, so one-trip-per-driver must be enforced by the dispatch owner plus a saga, and asynchronous cross-region replication loses recent writes on region failure.
- **Cassandra lightweight transactions:** per-partition compare-and-set (Paxos, ~4 round trips) is enough for this write rate, but there are no multi-partition transactions.

**Final fare.** The Trip Service compares the quoted route with the map-matched trace.
If the destination changed or distance or duration exceeded the quote by more than ~25%,
it recomputes from metered rates; otherwise the quote stands. Capture is asynchronous
and keyed by trip id; the trip is `COMPLETED` regardless and becomes `PAID` when capture
succeeds, with retries and a fallback card on failure.

### Surge pricing and price locking

Surge raises the price where demand outruns supply, which shifts some demand in time
and pulls drivers toward the area. Two requirements: react within minutes, and charge
exactly the price the rider confirmed.

**Inputs per res-8 cell (~0.74 km²):** supply = available drivers plus drivers finishing
a trip within ~5 minutes, from the 30 s per-cell counts the geo shards publish (much
cheaper than counting 375k raw pings/s); demand = quote events (intent) and trip requests;
plus pickup ETAs and the share of requests that found no driver.

**Options.**
- **On request:** count drivers and recent requests around each pickup. Always fresh, but every quote pays for an aggregation, and riders a block apart can see prices that differ seconds apart.
- **Periodic batch** every few minutes: simple, but too slow when a concert ends and demand jumps within 2–3 minutes.
- **Streaming (reference):** a Flink job keyed by cell computes demand/supply over 2-minute windows sliding every 30 s, smooths across the cell's first ring (7 cells ≈ 5 km²) to avoid price cliffs at hexagon edges, limits the change per update (e.g. ±0.3×), applies city caps and emergency caps, and writes to Redis with a 5-minute TTL.

Sizing: ~500k active cells × one update per 30 s ≈ 17k Redis writes/s, and the job's
state is a few counters per cell. If the pipeline stalls, multipliers expire to 1.0
rather than freezing a stale surge.

**Price locking.** The quote token is an HMAC over `{quote_id, rider_id, pickup, dropoff,
product, fare, surge, expires_at}`. The Trip Service verifies signature and expiry
without a database read; an expired token makes the app re-quote and show the new price.
The rider pays what they confirmed even if surge moves between quote and request. Quotes
and outcomes go to the warehouse to tune the pricing curve.

### Hot spots, region failure and degradation

**Hot spots.** When 40,000 people leave a stadium, ~5k requests can arrive within 15
minutes in a handful of cells. Surge spreads the demand over time. Venues and airports
use designated pickup zones with a first-come queue instead of proximity matching.
Batched matching gets more efficient as density rises. Splitting megacities by res-5
parents keeps one venue from sharing a dispatch owner with the whole city, and per-rider
rate limits on quotes stop refresh storms.

**Region failure.** Each city is homed in a region. The trip store replicates
synchronously, so no trip is lost. Everything else is rebuilt: DNS steers clients to the
standby region, drivers reconnect with jittered backoff, and the geo index refills
within one or two ping intervals after reconnecting. Dispatch leases move once they
expire (~10 s), and the new owner reloads `MATCHING` trips from the trip store.
In-flight offers are lost; a late accept fails its conditional update and the driver
gets the next offer. The apps keep the active trip id, status and version locally and
re-sync.

**Degradation.** If the routing engine is slow, ETAs fall back to straight-line distance
× a per-city speed factor. If the surge pipeline stalls, multipliers decay to 1.0. If
Kafka lags, matching is unaffected because it reads the index directly; only traces,
surge and notifications fall behind.

## Key Points

```keypoints
- id: high-rate-location-ingestion
  title: Location ingestion at hundreds of thousands of writes per second
  description: >
    Driver pings arrive over persistent connections (or lightweight requests),
    are applied latest-wins to in-memory state without per-ping durability, and
    are streamed asynchronously to downstream consumers.
  weight: 3
  signals: [websocket-server, event-stream]
- id: geospatial-index
  title: Cell-based or geo-set index for nearby-driver queries
  description: >
    Nearby drivers are found through a spatial index (H3, geohash, S2, geo sets) with
    ring or radius expansion, partitioned by geography; not a relational table scanned
    or rewritten on every ping.
  weight: 3
  signals: [geo-index, kv-store]
- id: eta-based-matching
  title: Matching on road ETA with an explicit dispatch policy
  description: >
    Candidates are ranked by road-network ETA rather than straight-line distance, and
    the design states whether it assigns greedily or in short batching windows and why.
  weight: 2
- id: no-double-booking
  title: No driver assigned to two riders
  description: >
    Driver reservation uses an atomic compare-and-set or single-owner-per-area with
    fencing; assignment is a conditional transactional update, and one-active-trip
    constraints hold for drivers and riders.
  weight: 3
  signals: [coordination]
- id: trip-state-machine
  title: Trip lifecycle as a state machine with idempotent transitions
  description: >
    Explicit states, valid transitions only, versioned conditional writes, idempotent
    client events, timeouts, cancellation and re-dispatch, tolerance of drivers
    temporarily offline, stored in a strongly consistent durable store.
  weight: 3
- id: surge-pricing
  title: Surge computed per area from streaming supply and demand
  description: >
    Supply and demand are aggregated per cell over short windows, smoothed in space and
    time, capped, and cached for the pricing path.
  weight: 2
  signals: [stream-processor]
- id: price-lock
  title: The confirmed price is the charged price
  description: >
    Quotes are locked (signed token or stored quote with expiry) so surge changes
    between quote and request do not change the fare.
  weight: 2
- id: realtime-updates
  title: Real-time offers and tracking pushed to apps
  description: >
    Offers, driver position and trip status are pushed over open connections, with
    mobile push notifications as fallback, instead of tight polling.
  weight: 2
  signals: [websocket-server, notification-service]
- id: partitioning-and-failover
  title: Geographic partitioning, soft-state rebuild and graceful degradation
  description: >
    Cities or regions are isolated; live location state is rebuilt from fresh pings
    after a failure while trip state is replicated durably; dependencies degrade to
    simpler fallbacks.
  weight: 2
- id: trace-storage
  title: GPS traces stored for fares and disputes
  description: >
    Location history is written asynchronously to an append-friendly store keyed by trip
    and driver, used to verify fares, resolve disputes and train traffic models.
  weight: 1
  signals: [wide-column-db, time-series-db]
```

## Trade-offs and Alternatives

- **Redis GEO sharded by city** instead of a custom H3 index. Fewer custom parts and radius queries out of the box; a strong default unless you need hierarchical cell aggregation.
- **In-memory quadtree per area, rebuilt every ~10–15 s** from a hash map of latest
  positions. Valid: queries read slightly stale cells and re-check each candidate's
  current position in the map, which avoids per-ping splits and merges.
- **Geohash or S2 cells** instead of H3. Both index well; S2 has precise containment and hierarchy, geohash maps neatly onto key ranges. Choice of cell system matters less than sharding by geography.
- **HTTP posts for location plus push notifications for offers** instead of persistent connections. Simpler infrastructure; more overhead per update and slower, less reliable offers.
- **Greedy immediate dispatch** instead of batching windows. Better for sparse markets and an MVP; batching pays off in dense areas at peak.
- **Parallel offers** to several drivers. Reasonable where acceptance rates are low and time to match matters more than driver experience.
- **Sharded MySQL/Postgres with sagas, or Cassandra lightweight transactions**, instead of distributed SQL for trips. Valid if one-trip-per-driver is enforced by the single dispatch owner and region-loss RPO is relaxed or covered by semi-synchronous replication.
- **Workflow engine** (Cadence, Temporal) for the trip lifecycle. Durable timers and retries come built in; the extra hop is acceptable at ~7k transitions/s.
- **Per-trip dynamic pricing from a model** instead of an explicit per-cell multiplier. It needs the same supply and demand stream and the same quote lock.
- **Periodic batch surge** every 1–2 minutes from snapshots. Acceptable in smaller markets where demand does not spike in minutes.

## Common Mistakes

- Writing every ping to a relational database and finding drivers with lat/lng range queries.
- Sharding the live index by driver id, so every nearby query fans out to all shards.
- Ranking candidates by straight-line distance instead of road ETA.
- No reservation step, so the same driver is offered or assigned to two riders; or a database lock held for the whole 15 s offer.
- Treating location like durable data (acknowledged, strongly consistent writes), or treating trip state as eventually consistent.
- Polling every second for offers and trip status instead of pushing.
- Computing surge at charge time, so the rider pays a different price than the one shown.
- Ignoring mobile realities: reconnect storms, drivers offline mid-trip, GPS noise.

## Follow-up Questions

- **How would you add shared rides?** Matching becomes inserting a new rider's pickup and drop-off into routes already in progress, subject to detour limits for existing riders. Solve it per batching window with insertion heuristics over vehicles whose route passes near the new pickup.
- **How do airport pickups work?** A geofenced waiting lot with a first-in, first-out queue per product; drivers join when they enter the lot, requests go to the head of the queue rather than the nearest driver, and leaving the lot drops the driver from the queue.
- **How do you handle GPS spoofing and noise?** Smooth with a Kalman filter and map matching; reject impossible speeds; detect mock-location apps and compare GPS with network-based positions; flag trips whose traces diverge from routing estimates for review.
- **The Dispatch owner for a city crashes. What happens?** Its lease expires in ~10 s and a standby takes over with a higher fencing token, reloads `MATCHING` trips from the trip store and reads driver states from the geo index. Reservations made by the old owner expire with their offers, and late accepts fail their conditional update.
- **How does the routing engine produce accurate ETAs?** A road graph with per-segment speeds learned from GPS traces and live traffic, preprocessed (for example with contraction hierarchies) so a query takes milliseconds, plus a model that corrects the estimate for pickups, time of day and events.
- **How would you support scheduled rides?** Store the request with a pickup time and lock the quote then; a durable timer starts matching ~10–15 minutes before, optionally pre-assigning a driver who commits in advance.
- **How do you protect driver and rider location privacy?** Show riders approximate positions of unassigned drivers, give each party the other's exact position only during an active trip, and expire off-trip location history after 30 days.
