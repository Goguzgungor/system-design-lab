---
slug: google-maps
title: "Design Google Maps (Navigation)"
difficulty: hard
category: location
tags: [routing, graph-algorithms, geospatial, real-time, stream-processing, eta, map-tiles, cdn]
summary: Render a world map, compute traffic-aware routes and ETAs on a planet-scale road graph, and guide drivers turn by turn with live rerouting.
timeLimitMinutes: 60
---

## Problem

We want to build a navigation product like Google Maps. A user opens the app and sees
a map around them, types a destination, and gets a route with an estimated arrival time.
When they press Start, the app guides them turn by turn until they arrive.

Routes should reflect what is happening on the roads right now, and if conditions change
during the trip the driver should find out. It has to work for the whole world and for a
very large number of people at once.

Let's focus on driving. How would you design the backend?

## Clarifying Questions

- **Which parts are in scope: map display, search, routing, traffic, navigation?** Map display, routing with ETA, live traffic, and turn-by-turn navigation with rerouting. You need to turn an address into a location, but search ranking, reviews, Street View and business listings are out of scope.
- **What scale should I design for?** About 1 billion monthly users and 200 million daily users, roughly 1 billion route requests a day, and up to 10 million people navigating at the same time at the evening peak.
- **Which travel modes?** Driving only. Walking, cycling and transit can come up later.
- **Where does traffic data come from?** From the phones of users who are navigating and have opted in to share location, plus closure and incident feeds from road authorities and user reports. There are no road sensors.
- **How fresh does traffic need to be?** A jam that forms should affect new routes and the map within one to two minutes.
- **How accurate should the ETA be?** As good as you can make it; aim for most trips arriving within about 10% of the predicted time.
- **Do we own the map data?** Yes. A separate team maintains a base map with road geometry and attributes (speed limits, one-ways, turn restrictions) and publishes edits continuously. You need to turn it into whatever serving formats you need.
- **Offline maps?** Not in the main design; maybe as a follow-up.

## Functional Requirements

- Show a pannable, zoomable world map on mobile and web, with a live traffic overlay.
- Turn an address or place name into coordinates (geocoding) and coordinates into an address (reverse geocoding).
- Compute the fastest driving route for "leave now" or a chosen departure time, with up to two alternatives, each with distance and ETA.
- Respect one-ways, turn restrictions, closures, and user options (avoid tolls, avoid highways).
- Turn-by-turn navigation: maneuver list, voice prompts, progress, and a continuously updated ETA.
- Reroute automatically when the driver leaves the route; offer a faster route when traffic changes.
- Collect anonymized location probes from navigating users to estimate live traffic.
- Walking, cycling and transit routing (out of scope).
- Place search ranking, reviews, Street View (out of scope).
- Offline maps (out of scope).

## Non-Functional Requirements

- Route latency: server-side p99 < 300 ms within a metro area, < 1 s for a cross-continent route.
- Map display: first view rendered in < 1 s on a 4G phone; tile fetch p99 < 100 ms from a CDN edge.
- Traffic freshness: a change in road speed reaches routing weights and the overlay within 2 minutes.
- Availability: 99.99% for routing and tiles. Navigation already in progress keeps working when the backend is degraded or the phone loses signal.
- Consistency: eventual for traffic and map data; each route is computed against one consistent snapshot of graph and weights.
- ETA accuracy: median absolute error below ~10% of trip duration.
- Durability: losing a few seconds of probe data is acceptable; map builds are versioned and reproducible.
- Privacy: location data is used only in aggregate; no individual trace is ever exposed.

## Capacity Estimation

**Routing load**
- Route requests: 1B/day ÷ 86,400 s ≈ 11.6K QPS average; commute peaks ~3× → ~35K QPS.
- Each request runs about 3 searches (best route plus alternatives) → ~105K searches/s at peak.
- Navigation: 10M concurrent drivers, each triggering about one full search every 3 minutes (reroutes, periodic and traffic-triggered "faster route" checks) → 10M ÷ 180 s ≈ 55K searches/s.
- Total ≈ 160K searches/s. At ~5 ms of CPU per search (query, path unpacking, snapping) that is ~800 cores → ~25 servers with 32 cores, ~50 with 2× headroom, spread over regional pools.

**Road graph (in memory)**
- Assume ~400M junction nodes and ~1B directed road segments worldwide after collapsing pure shape points.
- Adjacency arrays at ~16 B per edge (target, base weight, attribute index, speed-profile id) → 16 GB; node coordinates and offsets 400M × 12 B ≈ 5 GB; turn tables and attributes ~3 GB.
- Multilevel overlay: partition data ~2 GB plus ~1 GB of weights per metric; one live metric plus ~10 typical-time metrics → ~11 GB. Live speeds: ~100M segments with traffic × 16 B ≈ 1.6 GB.
- Total ≈ 40 GB. A 128 GB server holds the whole world twice, which allows loading a new version alongside the old one. Route geometry (~5B shape points × 8 B = 40 GB) stays on local SSD, memory-mapped, and is read only for the final polyline.

**Location probes**
- 10M drivers record a fix every second and upload a batch every 5 s → 2M uploads/s carrying 10M fixes/s.
- ~300 B per upload including headers → ~600 MB/s (~5 Gbps) of ingest.
- Raw archive: daily average ~1/3 of peak → 3.3M fixes/s × 32 B × 86,400 ≈ 9 TB/day; 30-day retention ≈ 270 TB, ~90 TB compressed.

**Map tiles**
- 200M DAU × 10 map views × ~20 tiles = 40B tile requests/day → ~460K/s average, ~1.4M/s peak.
- These are fetches that already missed the device cache. At ~20 KB per vector tile, peak egress ≈ 28 GB/s (~225 Gbps), served almost entirely by the CDN. At a 95% CDN hit rate the origin sees ~70K requests/s.
- Vector tiles for z0–z14: Σ4^z ≈ 358M possible tiles; ~70% are ocean or empty and deduplicated → ~100M tiles × ~20 KB ≈ 2 TB per map version. Zooms above 14 are rendered on the device from z14 data.

**Navigation sessions**
- 10M sessions × ~2 KB (route segment ids, progress, last fix) ≈ 20 GB in memory; 2M updates/s.

## API Design

```http
GET  /v1/tiles/{mapVersion}/{z}/{x}/{y}.mvt
     Vector tile. Immutable for a mapVersion; CDN and device cache it for days.

GET  /v1/traffic/{z}/{x}/{y}.mvt?minute=29481920
     Traffic overlay tile; Cache-Control max-age=60. The minute bucket keeps CDN keys aligned.

GET  /v1/geocode?q=221+Main+St&near=40.71,-74.00
     -> [{placeId, name, address, location, entryPoints:[{lat,lng}]}]

GET  /v1/geocode/reverse?lat=40.71&lng=-74.00
     -> {address, placeId?}   Nearest address point or street segment.

POST /v1/routes
     {origin:{lat,lng,heading?}, destination:{placeId|lat,lng},
      departAt?, avoid:["tolls","highways"], alternatives:2}
     -> {routes:[{routeId, polyline, distanceM, etaSec, segmentTimes[],
         maneuvers:[{type, street, atDistanceM, location}]}], metricVersion}

POST /v1/navigation/sessions               {routeId} -> {sessionId}

POST /v1/navigation/sessions/{id}/locations
     {fixes:[{lat,lng,ts,speed,heading,accuracy}], progressM}
     -> {etaSec, updates:[{type:"faster_route"|"closure"|"incident", ...}]}
     Sent every 5 s; the response carries server-side updates.

POST /v1/navigation/sessions/{id}/reroute  {lat,lng,heading,speed} -> {route}
```

Tile URLs carry the map version so tiles never need purging. Routes return per-segment
expected times so the device can show progress and the server can recompute ETA cheaply.
A `routeId` is a signed, compact encoding of the edge sequence and `metricVersion`, so
starting or recreating a session needs no server-side store of the ~3B routes computed a day.

## Data Model

- **Road graph snapshot** (binary, object storage; loaded into RAM). Nodes {nodeId, lat, lng}; edges {edgeId, from, to, lengthM, roadClass, flags (toll, one-way, ferry, private), profileId}; turn tables per node. Stored as compressed sparse row arrays: route search does millions of relaxations per second per core and needs contiguous arrays, not database lookups.
- **Overlay**: per level, cell id for every node, boundary vertices per cell, and a weight matrix per cell per metric. Built per map version; weights rebuilt on every traffic update.
- **Historical speed profiles**: a full week of 15-minute buckets is 7 × 96 = 672 values; at one byte each for 1B edges that would be 672 GB. Instead the batch job clusters profiles into ~50K shared shapes and each edge stores a profileId plus a scale factor.
- **Live segment speeds** (in-memory key-value store, replicated): key edgeId → {speedKph, confidence, sampleCount, updatedAt, closed}. Written every 30 s by the traffic pipeline; routing servers pull deltas.
- **Incidents** (document store): {incidentId, edgeIds[], type, source, startsAt, endsAt, confidence}.
- **Navigation sessions** (Redis, TTL 2 h after the last update): sessionId → {tripToken, routeId, remaining edgeIds, progressM, lastFix, etaSec, lastSearchAt}. Losing one only means the next reroute starts from scratch.
- **Places** (search index): {placeId, names[], address components, location, entryPoints[], popularity}, with a geo field for distance bias.
- **Probe archive** (data warehouse, partitioned by day and region): matched traversals {tripToken, edgeId, enterTs, exitTs} plus a limited window of raw fixes.
- **Tiles** (object storage): key `{mapVersion}/{z}/{x}/{y}`, content-addressed underneath so unchanged tiles are not stored twice across versions.

## High-Level Design

**Map display.** The client computes which z/x/y tiles cover the viewport and fetches them
from the CDN. On a miss the CDN reads the tile from object storage, where the batch pipeline
wrote it. Tiles are vector data styled and rendered on the device. The traffic overlay is a
separate tile layer that the traffic pipeline rewrites every minute and the CDN caches for
60 seconds, so base tiles keep their long cache lifetime.

**Finding the destination.** The client calls the Search & Geocoding service through the API
gateway. It queries the places index with a location bias and returns candidates with
coordinates and entry points (the spot on the road where a car should arrive).

**Route request.** The API gateway sends the request to the Routing service. Every routing
server holds the whole world graph, the overlay and the current traffic metric in RAM. It
snaps origin and destination to the nearest routable edges using an in-memory spatial grid
(respecting heading at the origin), runs a multilevel overlay query on the current metric,
derives alternatives, and evaluates each candidate's ETA along the route. The ETA model
corrects those estimates and picks the order. The response holds polylines, maneuvers and
per-segment times.

**Navigation.** The device does turn-by-turn guidance locally. Every 5 seconds it uploads a
batch of GPS fixes to the Navigation Session service, which updates the session in Redis,
publishes the fixes to Kafka for traffic estimation, recomputes the remaining-route ETA, and
replies with any updates. When the remaining route slows down noticeably, it asks the Routing
service for a better route. When the device detects it is off the route, it calls the session's
reroute endpoint, and the Navigation service gets a new route from the Routing service.

**Traffic pipeline.** A Flink job consumes `location-probes`, map-matches each trace to road
segments, aggregates speeds per segment over short windows, and writes live speeds to the
speed store every 30 seconds, plus new traffic overlay tiles to object storage. Closure and
incident feeds write closure flags into the same store. Routing servers pull speed deltas
every minute and recompute overlay weights; closures are pushed to them immediately.

**Offline pipeline.** Matched traversals go to the data warehouse. A daily Spark job builds
historical speed profiles and retrains the ETA model; map edits trigger graph builds and tile
generation. Outputs are versioned snapshots in object storage that routing servers and the
CDN origin pick up blue/green.

```graph
title: Navigation platform reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Mobile / Web app
    note: guidance + off-route detection
  - id: cdn
    type: cdn
    label: "CDN: map + traffic tiles"
  - id: gw
    type: api-gateway
    label: API Gateway
  - id: search
    type: service
    label: Search & Geocoding
  - id: places
    type: search-index
    label: Places / address index
  - id: routing
    type: service
    label: Routing Service
    note: world graph + overlay in RAM
  - id: eta
    type: ml-model
    label: ETA Model
  - id: nav
    type: service
    label: Navigation Session Service
  - id: sessions
    type: cache
    label: "Redis: nav sessions"
  - id: probes
    type: event-stream
    label: "Kafka: location-probes"
  - id: traffic
    type: stream-processor
    label: "Flink: map matching + speeds"
  - id: speeds
    type: kv-store
    label: Live segment speeds
  - id: feeds
    type: third-party-api
    label: Closure / incident feeds
  - id: warehouse
    type: data-warehouse
    label: Trip + probe history
  - id: build
    type: batch-processor
    label: "Spark: graph, tiles, profiles, ETA training"
  - id: store
    type: object-storage
    label: "Object store: tiles + graph snapshots"
edges:
  - from: client
    to: cdn
    label: tiles
  - from: cdn
    to: store
    label: cache miss
  - from: client
    to: gw
    label: search, route, nav
  - from: gw
    to: search
  - from: search
    to: places
  - from: gw
    to: routing
    label: route requests
  - from: routing
    to: eta
    label: score candidates
  - from: gw
    to: nav
    label: location batches
  - from: nav
    to: sessions
  - from: nav
    to: routing
    label: reroute, faster-route check
  - from: nav
    to: probes
    label: probe fixes
    style: dashed
  - from: probes
    to: traffic
    style: dashed
  - from: traffic
    to: speeds
    label: speeds every 30 s
    style: dashed
  - from: feeds
    to: speeds
    label: closures
    style: dashed
  - from: speeds
    to: routing
    label: delta pull every 60 s
    style: dashed
  - from: traffic
    to: store
    label: traffic tiles
    style: dashed
  - from: traffic
    to: warehouse
    label: matched traversals
    style: dashed
  - from: warehouse
    to: build
    label: daily
    style: dashed
  - from: build
    to: store
    label: versioned snapshots
    style: dashed
  - from: build
    to: eta
    label: retrained model
    style: dashed
  - from: store
    to: routing
    label: load graph
    style: dashed
```

## Deep Dives

### Answering route queries in milliseconds on a planet-scale graph

The road graph is too big for textbook search. A bidirectional Dijkstra across a continent
settles tens of millions of nodes, which costs seconds of CPU per query; at 160K searches/s
that is hopeless. The options:

- **A* with landmarks (ALT).** Precompute distances to ~16 landmarks and use the triangle
  inequality as a lower bound. A 10–30× speed-up, and weights can change freely as long as
  the bounds use free-flow times. Long routes still settle hundreds of thousands of nodes.
- **Contraction hierarchies (CH).** Rank nodes by importance, contract them in order and add
  shortcut edges; a query only searches "upward" and settles a few hundred nodes in well
  under a millisecond. The hierarchy is tied to one set of weights, though: when traffic
  changes, the shortcuts are wrong, and rebuilding a continent takes minutes.
- **Multilevel overlay (customizable route planning).** Partition the graph once per map
  version into cells with few boundary nodes, at ~4 nested levels (cells of roughly 2^8 up
  to 2^20 nodes). For each cell, precompute shortest distances between its boundary nodes;
  that step, called customization, is the only part that depends on weights. It runs bottom-up,
  in parallel per cell, and can be limited to cells whose edges changed. A query runs
  bidirectional Dijkstra on the original graph only inside the source and target cells and
  jumps across the overlay elsewhere, settling a few thousand nodes in ~1–5 ms.

**Reference choice: multilevel overlay.** The traffic requirement (new speeds in routes
within 2 minutes) rules out structures that take minutes to rebuild, and the query cost
fits the CPU budget. Customizable CH is an equally valid choice with faster queries and a
somewhat more involved customization step. Each routing server customizes locally from the
shared speed delta; customization is deterministic, so all replicas converge on the same
`metricVersion`, which the response reports.

Supporting details:
- **Turns.** Turn restrictions and costs (left turns across traffic, U-turns) live in per-node
  turn tables that the search consults, which is far smaller than an edge-expanded graph.
- **Future departures.** A full time-dependent search is expensive. Cluster the 168
  hour-of-week slots into ~10 typical patterns (weekday morning peak, night, weekend
  midday, ...) and keep one pre-customized metric for each. Search with the matching metric,
  then evaluate the chosen routes exactly with time-dependent profiles to get the ETA.
- **Alternatives.** Run the search again with the best route's edges penalized, or use
  via-node selection, and keep candidates that overlap less than ~70% with the best route,
  are at most ~30% longer, and contain no obvious detours.
- **Replication over sharding.** At ~40 GB the world fits on one 128 GB server, so every
  server is a full replica and no query crosses a shard. Pools sit per geography for latency
  and are sized independently. If the graph outgrew one machine (truck profiles,
  many vehicle types), shard by region and stitch cross-region routes through the top
  overlay level.

### Turning location probes into live traffic

Traffic is estimated from 10M fixes/s of noisy GPS. The pipeline:

1. **Ingest.** The Navigation service publishes upload batches to `location-probes` keyed by
   trip token, so one trace stays ordered on one partition. 600 MB/s at ~10 MB/s per
   partition needs ~60 partitions; use 256 for headroom and parallel consumers. Retention is
   24 hours; the warehouse keeps history.
2. **Map matching (keyed by trip).** Raw fixes are off by 5–20 m and jump near tall buildings.
   A hidden Markov model scores candidate segments within ~50 m of each fix and penalizes
   transitions whose road distance differs from the straight-line distance, and the Viterbi
   algorithm runs over a short sliding window per trace. Snapping each point to the nearest
   road fails on parallel roads, frontage roads and overpasses. When a vehicle leaves a
   segment, the job emits a traversal {edgeId, enterTs, exitTs}.
3. **Aggregation (re-keyed by edge).** Per directed segment, a sliding window (~5 minutes,
   emitted every 30 s) computes a robust speed (median or trimmed mean) and a confidence based
   on sample count and age. Filters drop vehicles parked or stopping for deliveries, pedestrians,
   and buses at stops.
4. **Publish.** A segment gets a live speed only with at least ~3 distinct trips in the window,
   which protects privacy and limits noise. Otherwise routing uses the historical profile. The
   blend weight grows with sample count and decays with age.

Two subtleties interviewers like to probe:
- **Jams produce no traversals.** A car stuck on a segment never exits it, so a jam would look
  like silence. The matcher also emits partial observations for vehicles that have been on one
  segment longer than expected, so slowdowns appear within a minute.
- **Asymmetric reaction.** React quickly to slowdowns (short window) and slowly to recoveries,
  because sending drivers into a jam is worse than missing a recovery for one more minute.

Freshness budget: upload ≤ 5 s, Kafka and matching ~5 s, window emission every 30 s, routing
pull every 60 s, customization ~10 s → worst case ~110 s, typically about a minute.

Options considered: matching on the device and uploading traversals saves bandwidth and helps
privacy, but the device's map version can differ from the server's and the device is
untrusted. Batch aggregation every few minutes is simpler but misses the freshness target.
**Reference choice: server-side streaming matching**, with spoofing defenses (authenticated
devices, per-device rate limits, speed and position plausibility checks, requiring several
distinct trips before a segment is marked slow) and privacy controls (rotating trip tokens
not linked to the account, dropping the first and last few hundred meters of every trip,
30-day raw retention).

### Predicting accurate ETAs

The route search needs additive edge weights, but a good ETA needs more than a sum of edge
times. The reference splits the work:

- **Time-dependent base estimate.** Walk the route in order and use the speed expected at the
  time the car reaches each segment: the live speed for segments reached in the next ~15
  minutes (jams persist), the historical profile for the arrival slot beyond ~45 minutes, and a
  blend in between. Add turn and intersection delays. This is linear in route length and costs
  microseconds.
- **Learned correction.** A model predicts the residual between the base estimate and actual
  travel time from features such as base ETA by road class, share of the route with live data,
  current-versus-typical congestion, time of day and week, weather, known events, region, and
  the counts of signals and left turns. It trains daily on completed trips from the warehouse
  and is judged by median error and by the share of trips within 10%.

Options: a pure sum of edge times is simple and explainable but systematically wrong at
intersections, in queues and on arterial roads with signals. An end-to-end model over the
segment sequence (for example a graph neural network over route supersegments) can be the
most accurate where data is dense, but it is harder to serve and debug and needs a fallback
anyway. **Reference choice: base sum plus learned residual.** Search stays fast and additive,
the model fixes the systematic errors, and when the model is unavailable the base estimate is
still reasonable.

Serving: ~3 candidates per route request (~105K scorings/s at peak) plus navigation
re-scoring every ~2 minutes per session (10M ÷ 120 s ≈ 85K/s) ≈ 190K scorings/s. A
gradient-boosted model scores a route in well under a millisecond on CPU (~40 cores in total),
so it can run inside the routing pool; a larger model would sit behind its own model servers
with a 20 ms budget. Between model calls, the Navigation service updates the remaining-route
ETA from the per-segment times plus speed deltas on every upload, and smooths the displayed
ETA so it does not change by a minute every refresh.

### Serving map tiles at 1.4M requests per second

The world is cut into a Web Mercator quadtree: zoom z has 4^z tiles addressed z/x/y. Two
formats:

- **Raster tiles** (256 px images). Simple clients, but every zoom level up to z18+ would need
  pre-rendering (Σ4^z to z18 ≈ 9 × 10^10 tiles, impossible), so higher zooms render on demand
  and are cached. Each style, language and screen density multiplies the tile count, and
  rotation or tilt looks poor.
- **Vector tiles** (geometry plus attributes in protobuf, ~10–30 KB). Pre-generate z0–z14
  (~100M non-empty tiles, ~2 TB); the device renders with the GPU, over-zooms to z20, rotates
  and tilts smoothly, and applies style, language and dark mode locally from one tile set.

**Reference choice: vector tiles**, because one pre-generated set serves every style and
language and the CDN only caches one copy. The batch pipeline generalizes per zoom: drop minor
roads and small buildings at low zoom, simplify lines, merge polygons, and keep each tile under
a size cap.

Caching and updates:
- URLs include `mapVersion`, so tiles are immutable and cached for days by the CDN and the
  device (a ~200 MB on-device LRU absorbs most panning around familiar places).
- A daily build regenerates only tiles whose bounds intersect changed features, plus their
  ancestors; object storage is content-addressed, so a new version costs only the changed tiles.
- A new version changes every URL and refills the CDN. Roll the version out to clients
  gradually over an hour so the refill is spread out; the hot set is only a few million tiles
  around cities.
- Traffic is a separate layer, not baked into base tiles. Traffic tiles carry only
  {segment reference, congestion level} drawn over base geometry, start at z8 or so, are
  rewritten every minute only where something changed, and use a 60-second TTL.

### Navigation sessions, rerouting and faster-route offers

**Guidance runs on the device.** The route contains the polyline, maneuvers and per-segment
times. The phone matches GPS against the route, announces maneuvers, estimates position in
tunnels with dead reckoning, and keeps going if the network or backend fails. If the server
had to drive each maneuver, one dead zone would break navigation.

**Off-route detection** also runs on the device: more than ~40 m from the route for 3
consecutive fixes, or heading opposite to the route. The reroute request includes position,
heading and speed so the new route starts in the direction of travel instead of asking for a
U-turn. Target: new route on screen in < 1 s.

**Server-initiated checks** are the expensive part. A full search for each of 10M sessions
every minute would be 167K searches/s on top of normal load. Instead:
1. On each upload, recompute the remaining-route ETA from live speeds, which is a few hundred
   lookups and no search.
2. Run a full search from the current position only when that ETA worsens by more than ~3
   minutes or 5%, when a closure hits the remaining route, or every ~5 minutes otherwise. This
   averages about one search per session every 3 minutes (~55K/s).
3. Offer the alternative only if it saves at least max(2 minutes, 10%), so the suggestion does
   not flip back and forth.

Closures are rare and urgent, so the Navigation service keeps an index edgeId → sessionIds only
for edges that just closed (built by scanning sessions' remaining edges when a closure arrives)
and flags those sessions at once.

**Transport.** Updates ride on the response to the next location upload, so latency is at most
~5 s, servers stay stateless behind the load balancer, and nobody maintains 10M long-lived
connections over flaky mobile networks. A WebSocket or gRPC stream is the alternative when
sub-second push matters. Session state lives in Redis (20 GB, ~2M writes/s, ~32 primaries);
if a session is lost, the next upload recreates it from the routeId.

## Key Points

```keypoints
- id: routing-speedup
  title: Preprocessed speed-up technique instead of plain Dijkstra
  description: >
    Plain or bidirectional Dijkstra on a continental graph settles tens of millions of nodes
    per query and cannot meet latency targets at ~160K searches/s. The design uses
    preprocessing (multilevel overlay, contraction hierarchies, landmark-based A*, or a
    road-class hierarchy of routing tiles) so a query touches few nodes and runs in
    milliseconds, on a graph held in RAM as compact arrays or cached tiles rather than
    queried from a database.
  weight: 3
- id: live-traffic-in-weights
  title: Live traffic reaches route weights within minutes
  description: >
    Edge weights blend live speeds with historical profiles, and the routing structure is
    cheap to update (overlay customization, customizable CH, or A* with bounds that stay
    valid) about once a minute, instead of a full rebuild that takes far longer.
  weight: 3
- id: probe-traffic-pipeline
  title: Streaming pipeline turns location probes into segment speeds
  description: >
    Batched GPS uploads from navigating devices flow through a partitioned log, are
    map-matched to directed road segments per trace, then aggregated per segment over short
    windows with outlier filtering and minimum sample counts, publishing speeds every 30-60 s.
  weight: 3
  signals: [event-stream, stream-processor]
- id: tiles-via-cdn
  title: Pre-generated, versioned tiles served from the edge
  description: >
    The map is a z/x/y tile pyramid (vector tiles preferred) built offline, stored in object
    storage and served through a CDN with long TTLs and versioned URLs; the fast-changing
    traffic overlay is a separate layer with a short TTL.
  weight: 3
  signals: [cdn, object-storage]
- id: eta-prediction
  title: Time-dependent ETA with a learned correction
  description: >
    ETA sums per-segment times using live speeds for the near part of the route and
    historical time-of-day profiles further ahead, adds turn and intersection costs, and
    corrects the result with a model trained on completed trips.
  weight: 2
  signals: [ml-model, data-warehouse]
- id: device-guidance-rerouting
  title: Device-side guidance; server reroutes and faster-route offers
  description: >
    The device holds the route and runs turn-by-turn guidance and off-route detection
    locally, so navigation survives dead zones. The server computes reroutes and, on traffic
    change or periodically, checks for faster routes, offering one only above a savings threshold.
  weight: 2
- id: versioned-offline-builds
  title: Versioned offline builds of graph, tiles and profiles
  description: >
    A batch pipeline turns map edits and probe history into graph snapshots, tiles and
    historical speed profiles; servers load new versions blue/green and each route is
    computed against one consistent snapshot.
  weight: 2
  signals: [batch-processor]
- id: geocoding-snapping
  title: Geocoding and snapping to the routable graph
  description: >
    Addresses and places resolve to coordinates through a search index, and origins and
    destinations snap to the nearest routable edge (respecting heading and entry points)
    through a spatial index.
  weight: 1
  signals: [search-index, geo-index]
- id: graceful-degradation
  title: Graceful degradation when traffic or backend fails
  description: >
    If the traffic pipeline lags, routing falls back to historical profiles; if the backend
    is unreachable, navigation continues on the device with the downloaded route.
  weight: 1
- id: probe-privacy-abuse
  title: Privacy and anti-spoofing for probe data
  description: >
    Probes use rotating trip tokens, trimmed trip ends, limited raw retention and minimum
    distinct-trip thresholds; authenticated devices, rate limits and plausibility checks blunt
    fake-traffic attacks.
  weight: 1
```

## Trade-offs and Alternatives

- **Contraction hierarchies rebuilt periodically.** Fastest queries and a simple query
  algorithm. Better when traffic updates every 10–15 minutes are acceptable, or as the
  engine for the static typical-time metrics while the overlay handles live traffic.
- **Customizable contraction hierarchies.** A metric-independent order plus fast
  re-customization meets the freshness target with faster queries than the overlay; equally
  valid as the reference choice.
- **Hierarchical routing tiles loaded on demand** (the common textbook answer). The graph
  is cut into geographic tiles at about three road-class levels (local streets, arterials,
  highways) kept in object storage; routing servers cache hot tiles in memory and search
  detailed tiles near the endpoints and highway tiles in between. Servers need only part of
  the world, but the hierarchy is a heuristic (it can miss shortcuts through minor roads)
  and cold tile loads add latency. Valid if hot tiles stay in RAM and the candidate explains
  how live traffic updates tile weights.
- **A* or ALT directly on live weights.** No preprocessing per metric and very simple
  updates. Fine for a single metro area or a smaller service, too slow for continental routes
  at this volume.
- **Regional sharding of the graph.** Required if the graph does not fit on one server
  (several vehicle profiles, trucks with height and weight limits); cross-region routes go
  through a top-level overlay of border nodes.
- **WebSocket or gRPC streaming for navigation.** Lower per-message overhead and true
  server push; better when sub-second updates matter (ride-hailing dispatch, fleet tracking).
  Costs stateful connection management.
- **On-device map matching.** Uploads traversals instead of raw fixes: less bandwidth and
  better privacy, at the cost of trusting clients and keeping device map data in sync.
- **Raster tiles rendered on demand.** Reasonable for static map images, very old clients,
  or a small service where client rendering is not worth building.
- **End-to-end learned ETA.** A sequence or graph neural model over route segments can beat
  base-plus-residual where data is dense; keep the base estimate as a fallback.
- **Buying traffic data from a provider.** The right call without a large user base to
  crowdsource probes; the rest of the design is unchanged.

## Common Mistakes

- Running Dijkstra or A* per request against a graph database or SQL tables; the graph must
  be preprocessed and live in memory as arrays.
- Precomputing a contraction hierarchy once and never explaining how live traffic changes
  the weights it was built on.
- Treating tiles as dynamic API responses, or baking traffic into base tiles, which destroys
  cache hit rates.
- Averaging raw GPS speeds per geohash cell instead of map-matching to directed segments;
  this mixes both directions, parallel roads and overpasses.
- Ignoring the probe volume (10M fixes/s) or sending every fix as its own request.
- Computing ETA as distance divided by speed limit, or using live speeds for the whole route
  even when the end is an hour away.
- Making the server drive turn-by-turn guidance, so a tunnel or dead zone stops navigation.
- Re-running a full route search for every navigating user every few seconds.

## Follow-up Questions

- **How would you support offline navigation?** Let users download a region package: vector tiles up to z14, a contraction hierarchy for that region's graph (a large metro area is a few hundred MB), historical profiles and a compact geocoding index. The device routes locally with historical speeds and switches to server routes with live traffic when it is online.
- **How do you avoid sending every driver onto the same alternate road?** Live traffic is a feedback loop, but it lags by a minute or more. Track how many active routes plan to use each segment in the next few minutes and add a small load penalty when choosing among near-equal alternatives, so suggestions spread across several roads.
- **Police close a highway. How quickly do drivers react?** The closure feed or a cluster of user reports sets the closed flag in the speed store. Closures are pushed to routing servers at once instead of waiting for the minute pull, and re-customizing only the affected cells takes milliseconds, so reroutes avoid the closed road. The Navigation service flags affected sessions through the closure index, and they get a reroute on their next upload, within ~5–10 s.
- **How do you validate a new graph build before rollout?** Run automated checks for connectivity (no new disconnected islands), golden routes with known answers, and an ETA comparison against the previous version on replayed real requests. Then canary one region's pool and watch reroute rates and ETA error before a full blue/green switch.
- **How would you add public transit?** Transit is timetable-driven, so it needs a different algorithm: a round-based or connection-scan search over scheduled trips from transit agencies' feeds, with walking legs from the pedestrian graph and real-time vehicle delays applied to the schedule. It runs as its own service sharing geocoding and tiles.
- **How do you plan an ETA for next Tuesday at 8 a.m.?** Ignore live traffic. Search with the typical-time metric for that slot, evaluate the route with time-dependent historical profiles, and show a range (for example 35–50 minutes) because uncertainty is larger.
- **What if the traffic pipeline stops?** Routing servers keep the last metric and, as live speeds age past ~10 minutes, blend back to historical profiles automatically. Alerts fire on pipeline lag, and the response signals reduced traffic confidence to the client.
