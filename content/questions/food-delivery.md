---
slug: food-delivery
title: "Design a Food Delivery Platform (DoorDash)"
difficulty: medium
category: location
tags: [marketplace, dispatch, eta, state-machine, geospatial, search, batching, payments]
summary: Three-sided marketplace for customers, restaurants and couriers covering menus and search, order lifecycle, prep-aware ETAs, dispatch and batching.
timeLimitMinutes: 45
---

## Problem

Let's design a food delivery platform like DoorDash. Customers open the app, see
restaurants that can deliver to them, order from a menu and follow the order until it
arrives. Restaurants receive the order and cook it. Independent couriers pick the food
up and bring it to the customer.

We operate in many cities across several countries, and dinner time is by far the
busiest period. Focus on the backend: how the three parties are coordinated, how we
decide who delivers which order, and how we tell the customer when the food will arrive.

You can assume that a card payment processor and a routing service that returns drive
times already exist.

## Clarifying Questions

- **What scale should we design for?** About 5 million orders a day, 15 million daily active customers, 600,000 merchants, and up to 250,000 couriers online at the dinner peak.
- **Do we employ the couriers?** No. Couriers are independent; they receive delivery offers and may accept or decline. Merchants that deliver with their own staff are out of scope.
- **How do restaurants receive orders?** Most use our tablet app; large chains integrate their point-of-sale system through an API. Both must work.
- **Can a courier carry more than one order?** Yes, two or occasionally three, as long as no customer's food is delayed by more than a few minutes.
- **What do we promise about timing?** An ETA range on the store list and at checkout, kept up to date during the order. Late food is the top complaint, so accuracy matters.
- **How do payments work?** We charge the customer for the whole order. Authorize the card at checkout and capture on delivery. Merchant and courier payouts are batch jobs you can skip.
- **Scheduled orders, group orders, grocery?** Leave them out for now; we may come back to scheduled orders.

## Functional Requirements

- Customers see stores that deliver to their address, with fees and an ETA range, and can search by store, cuisine or dish.
- Customers view menus with item options, build a cart, check out and pay.
- Merchants receive new orders in real time, confirm or reject them with a prep-time estimate, mark them ready, and edit menus and item availability.
- The platform assigns each order to a courier, batching orders when it helps; couriers accept or decline offers and confirm pickup and drop-off.
- Customers track order status and the courier's live position and are notified at each milestone.
- Customers or support can cancel an order; refunds follow automatically.
- Ratings and reviews (out of scope).
- Payouts, promotions, grocery, group and scheduled orders (out of scope).

## Non-Functional Requirements

- **Latency:** feed and search p99 < 300 ms; checkout p99 < 1.5 s including card authorization; a new order reaches the merchant device within 5 s (p99); the courier position on the customer map is at most 10 s stale.
- **Availability:** checkout and the order lifecycle 99.99%; discovery 99.95%, degrading to cached results instead of failing.
- **Consistency:** orders and payments strongly consistent: one order per checkout attempt and at most one charge per order. Menus, search and store status are eventually consistent within ~30 s; prices are re-validated at checkout.
- **Durability:** an acknowledged order is never lost (synchronous replication before the response).
- **Scale:** 300 orders/s, ~26k read requests/s and ~40k courier location updates/s at peak. Markets (cities) are independent, so one city's incident stays local.
- **ETA quality:** at least 80% of orders arrive inside the quoted range.

## Capacity Estimation

**Orders**
- 5M orders/day ÷ 86,400 s ≈ 58 orders/s on average.
- Dinner is ~40% of daily volume in about three hours: 2M ÷ 10,800 s ≈ 185/s, and the half-hour peaks inside that window run ~1.5× higher. Design for **300 orders/s**.
- Each order causes ~12 writes over its life (order row, items, ~8 state transitions, assignment, payment records): ~3,600 writes/s at peak. Storage volume, not write rate, is what eventually forces sharding.

**Browse traffic**
- 15M DAU × 2 sessions × 15 requests (feed, store pages, menus, search) = 450M requests/day ≈ 5,200/s average, ~26k/s at a 5× peak.
- ~20 KB of JSON per response → ~520 MB/s peak egress, excluding photos, which a CDN serves.

**Courier locations**
- At peak ~150k couriers are on a delivery and ping every 5 s (30k/s); ~100k are idle and ping every 15 s (~6.7k/s): **~37k writes/s**, round to 40k.
- Latest-position state: 250k × ~200 B ≈ 50 MB. It fits in memory on one node; we shard by market for isolation and headroom, not size.

**Live tracking**
- Open orders at peak ≈ 300/s × 2,700 s (45 min) ≈ 810k. If half have the app open, that is ~400k long-lived connections, and one position push every 5 s to each is ~80k messages/s with a fan-out of one.

**Storage**
- Orders: 5M × ~4 KB (header, item snapshots, event history) = 20 GB/day ≈ 7.3 TB/year, ~22 TB with three replicas.
- Menus: 600k stores × 150 items × 1.5 KB ≈ 135 GB. One relational cluster holds it; the search index is similar per replica.
- Photos: at most 600k × 150 × 3 sizes × 100 KB ≈ 27 TB in object storage.
- Location history: ~15k pings/s on average × 86,400 ≈ 1.3B points/day × 50 B ≈ 65 GB/day ≈ 24 TB/year. Keep 90 days hot (~6 TB) for disputes; archive the rest for model training.

**Cache**
- Feed candidates per delivery cell: ~2M populated cells × ~2 KB (top 200 store ids) ≈ 4 GB.
- Hot menus: ~20% of 135 GB ≈ 27 GB. Both fit in a small Redis cluster.

## API Design

```http
GET  /v1/feed?lat=..&lng=..&cursor=..
     -> stores deliverable here, ranked: id, name, fee, eta_range, rating, open
GET  /v1/search?q=ramen&lat=..&lng=..
     -> deliverable stores and matching dishes
GET  /v1/stores/{storeId}/menu          (ETag = menu version)

POST /v1/quotes   {store_id, items, address_id}
     -> {quote_id, subtotal, fees, total, eta_range, expires_at}
POST /v1/orders   Idempotency-Key: <uuid>
     {quote_id, items, address_id, tip, payment_method_id}
     -> 201 {order_id, status: "PLACED", total, eta_range}
GET  /v1/orders/{orderId}               status timeline, courier position
POST /v1/orders/{orderId}/cancel
WS   /v1/stream                          order status and courier position pushes

# merchant
WS    /v1/merchant/stream                new orders, cancellations
POST  /v1/merchant/orders/{orderId}/confirm   {prep_minutes}
POST  /v1/merchant/orders/{orderId}/reject    {reason}
POST  /v1/merchant/orders/{orderId}/ready
PATCH /v1/merchant/items/{itemId}       {available: false}

# courier
POST /v1/courier/locations   [{lat, lng, speed, heading, ts}, ...]   batched
POST /v1/courier/offers/{offerId}/accept | /decline
POST /v1/courier/deliveries/{deliveryId}/events
     {type: ARRIVED_AT_STORE | PICKED_UP | DELIVERED, ts, proof_photo_key}
```

- The quote fixes the fees and prices the customer saw; the order call re-validates them against the menu source of truth.
- `Idempotency-Key` has a unique index on `(customer_id, key)`, so a retried checkout returns the existing order.
- Courier pings are batched; losing one is harmless because the next replaces it.

## Data Model

```text
orders            sharded Postgres, key order_id
  order_id (64-bit, time-ordered, embeds shard bits of customer_id)
  customer_id, store_id, market_id, status, delivery_status, version
  subtotal, fees, tip, total, currency, payment_intent_id
  quoted_eta_min, quoted_eta_max, predicted_ready_at, created_at, updated_at
order_items       (order_id, line_no) -> item_id, name_snapshot, unit_price_snapshot,
                  qty, options_json
order_events      (order_id, seq) -> from_status, to_status, actor, ts, payload
deliveries        delivery_id -> order_ids[] (a batch), courier_id, current_offer_id,
                  status, version
outbox            (id) -> topic, key, payload, created_at     same transaction as the change
idempotency_keys  (customer_id, key) unique -> order_id

stores, menus     Postgres per region (~135 GB)
  stores: store_id, market_id, location, zone_polygon, hours, status, prep_baseline
  items:  item_id, store_id, menu_id, name, price, options_json, available, photo_key

search docs       OpenSearch, one doc per store
  name, cuisines, popular_dishes[], rating, price_band, served_cells[] (H3 res 8)

courier live      Redis per market
  courier:{id} hash -> lat, lng, ts, status, active_delivery_ids, vehicle
  GEO set idle:{market}; entries with no ping for 60 s are treated as offline

location history  Cassandra, key (courier_id, day), clustering ts
```

- **Orders** need multi-row transactions (order + items + event + outbox) and conditional updates, so they are relational. Embedding the customer's shard bits in `order_id` keeps order history on one shard while lookups by id still route directly. A store's active orders come from a per-store Redis view built from events.
- **Menus** are relational (items, option groups, hours) and small; the search index and menu cache are derived from them through change data capture.
- **Courier state** is overwritten every few seconds, so it lives in memory; history goes to a write-optimized wide-column store.

## High-Level Design

**Browse.** The app sends the delivery address; the Discovery Service converts it to an H3 resolution-8 cell (~0.74 km²). It loads the candidate store list for that cell from cache, or from the search index with a `served_cells` term filter, attaches the current ETA range per store (from cached prep estimates and travel times) and re-ranks for the customer. Search adds a text query on the same filter. Menus come from the Merchant & Menu Service, cached by version; photos come from object storage behind a CDN (omitted from the diagram).

**Checkout.** The Order Service re-validates items, prices and store status against the Menu Service, writes the order in state `PENDING_PAYMENT`, authorizes the card with the payment processor (idempotency key = order id), then commits `PLACED` together with an outbox row. An outbox relay publishes `order.placed` to Kafka, keyed by market.

**Merchant.** The Realtime Gateway consumes order events and pushes the order to the merchant tablet or POS integration. The merchant confirms with a prep time; the Order Service records `CONFIRMED` and publishes it.

**Dispatch.** The Dispatch Service for the market consumes confirmed orders, asks the ETA service for a predicted ready time and travel times, and starts looking for a courier just in time. Every 20 s it runs a matching round over due deliveries and nearby couriers from the geo store, considers batches, sends offers through the Realtime Gateway and, on acceptance, records the assignment through the Order Service with a conditional update.

**Courier and tracking.** Courier pings go to the Courier Location Service, which overwrites the latest position in the per-market Redis geo store and publishes the ping to Kafka. The Realtime Gateway forwards positions for active orders to the watching customer; an archiver writes history to Cassandra (omitted). Pickup and drop-off events go through the Order Service; `DELIVERED` triggers payment capture.

```graph
title: Food delivery reference architecture
direction: LR
nodes:
  - id: customer
    type: client
    label: Customer App
  - id: merchant
    type: client
    label: Merchant Tablet / POS
  - id: courier
    type: client
    label: Courier App
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: auth, rate limits, routing
  - id: discovery
    type: service
    label: Discovery & Search Service
  - id: search
    type: search-index
    label: "OpenSearch: stores + dishes"
  - id: cache
    type: cache
    label: "Redis: cell feeds, menus, store status"
  - id: menu
    type: service
    label: Merchant & Menu Service
  - id: menudb
    type: sql-db
    label: "Postgres: stores, menus"
  - id: order
    type: service
    label: Order Service
    note: owns the order state machine
  - id: orderdb
    type: sharded-db
    label: "Sharded Postgres: orders"
  - id: payment
    type: third-party-api
    label: Payment Processor
  - id: kafka
    type: event-stream
    label: "Kafka: order-events, pings"
  - id: dispatch
    type: service
    label: Dispatch & Batching
    note: one leader per market
  - id: eta
    type: ml-model
    label: ETA Service (prep + travel)
  - id: location
    type: service
    label: Courier Location Service
  - id: geo
    type: geo-index
    label: "Redis Geo: courier state"
  - id: realtime
    type: websocket-server
    label: Realtime Gateway (WS + push)
edges:
  - from: customer
    to: gateway
    label: HTTPS
  - from: merchant
    to: gateway
    label: confirm, ready, menu edits
  - from: courier
    to: gateway
    label: pings, accept, pickup
  - from: gateway
    to: discovery
    label: feed, search
  - from: discovery
    to: search
    label: cell filter + text
  - from: discovery
    to: eta
    label: cached ETA per store
  - from: discovery
    to: cache
    label: feed per cell, store status
  - from: gateway
    to: menu
  - from: menu
    to: cache
    label: menu by version
  - from: menu
    to: menudb
  - from: menudb
    to: search
    label: CDC to indexer
    style: dashed
  - from: gateway
    to: order
    label: checkout, status
  - from: order
    to: menu
    label: re-validate prices
  - from: order
    to: orderdb
    label: txn + outbox
  - from: order
    to: payment
    label: authorize, capture
  - from: orderdb
    to: kafka
    label: outbox relay
    style: dashed
  - from: kafka
    to: dispatch
    label: order confirmed
    style: dashed
  - from: dispatch
    to: eta
    label: ready time, travel
  - from: dispatch
    to: geo
    label: nearby couriers
  - from: dispatch
    to: order
    label: record assignment
  - from: dispatch
    to: realtime
    label: offers
  - from: gateway
    to: location
    label: pings
  - from: location
    to: geo
    label: latest position
  - from: location
    to: kafka
    label: ping stream
    style: dashed
  - from: kafka
    to: realtime
    label: status, positions
    style: dashed
  - from: realtime
    to: customer
    label: live tracking
  - from: realtime
    to: merchant
    label: new orders
  - from: realtime
    to: courier
    label: offers
```

## Deep Dives

### Order lifecycle across three parties

An order has two tracks that run in parallel: the kitchen track and the courier track.
Modeling them as one linear status loses information (the courier can be at the store
before the food is ready), so the order row carries `status` and `delivery_status`.

```text
status:          PENDING_PAYMENT -> PLACED -> CONFIRMED -> READY -> PICKED_UP -> DELIVERED
                                       \-> REJECTED / CANCELLED (void or refund)
delivery_status: UNASSIGNED -> OFFERED -> ASSIGNED -> AT_STORE -> PICKED_UP -> DELIVERED
```

Every transition is a conditional update in one transaction with an event row and an
outbox row: `UPDATE orders SET status='CONFIRMED', version=version+1 WHERE order_id=?
AND status='PLACED' AND version=?`. A retried request that finds the order already in
the target state returns success, which makes every endpoint idempotent. A courier's
`PICKED_UP` also implies `READY`, because many merchants never press the ready button.

Timers drive the unhappy paths: no merchant confirmation after 3 minutes escalates to an
automated phone call; after 8 minutes the order is cancelled, the authorization is voided
and the store is paused so the feed stops showing it. If no courier accepts within a
market-specific limit, dispatch widens the search and raises the offer pay.

Payment ordering matters. The order row is committed in `PENDING_PAYMENT` before the
processor is called with `order_id` as the idempotency key. If the service crashes after
the authorization but before `PLACED` commits, a reconciler finds stale `PENDING_PAYMENT`
rows, asks the processor about that key, and either completes or voids. We authorize at
checkout and capture on delivery because the final amount can change (substitutions,
tip edits, partial refunds).

Options for coordination:
- **Choreography** (each service reacts to the others' events, no owner): loosely coupled, but timeouts and compensations are spread across services and nobody can answer "why is this order stuck?".
- **Central state machine in the Order Service** with an outbox and durable timers (a timers table polled by a scheduler): explicit, debuggable, needs no extra platform.
- **Workflow engine** (Temporal, Step Functions): durable timers, retries and compensation built in; a strong choice that adds a platform dependency.

The reference uses the central state machine; every other service consumes its events.

### ETA with prep time and when to dispatch

The delivery ETA is a sum of legs, and the first leg is the kitchen, not the road:

```text
ETA = confirm_delay + max(prep_remaining, offer_delay + courier_to_store)
      + pickup_handoff + store_to_customer + dropoff_handoff
```

Worked example: confirmed at 18:00 with a predicted p50 prep of 16 min, so ready at
18:16. The best courier is 7 min from the store. Dispatch starts offering at
18:16 − 7 − 1 (expected acceptance time) − 2 (buffer) = 18:06. The courier arrives at
18:14, picks up at 18:17, drives 11 min and needs 3 min to park and hand off: delivered
at 18:31. At checkout the customer saw "30–40 min": roughly the p10 and p90 of a
right-skewed predicted total (p50 ≈ 32 min), so ~80% of orders land inside, matching the
ETA target. A late order hurts far more than a wide range.

**Prep-time model.** Merchant-entered prep times are biased, so a model predicts the
distribution from the store's history by hour and weekday, order size and item types,
the store's current open orders (kitchen load) and recent pickup waits. A gradient-boosted
model trained daily on logged actuals is enough; it outputs quantiles, not a point.

**Travel time.** The routing service gives drive times with live traffic; learned
per-address handoff times cover parking and apartment buildings.

**Feed ETAs at scale.** Exact routing for every (store, cell) pair would be 600k stores ×
~150 served cells = 90M pairs; refreshing them every 10 minutes means 150k routing calls/s.
The feed instead combines a per-store prep estimate refreshed every minute with a
distance-band travel estimate per market; exact routing runs only at quote and dispatch.

**When to dispatch** is the decision that most separates this problem from ride-hailing:
- **On confirmation:** simple, but with a 15 min prep and a 6 min drive the courier waits ~9 min. Over 5M orders/day that is 750k courier-hours of idle time a day, paid for through lower acceptance or higher pay.
- **On "ready":** no courier waiting, but the food sits for the whole courier drive, and ready signals are unreliable.
- **Just in time:** start offering at predicted ready time minus expected travel, acceptance time and a small buffer, and re-plan when the prediction changes. This is the reference choice; it trades a small risk of food waiting against a large saving in courier time.

### Matching couriers and batching orders

Each market has one Dispatch leader (lease from a coordination service, Kafka partitions
keyed by market), so there is exactly one writer of assignments per city and no
cross-market contention. Every 20 s the leader runs a round:

1. **Due deliveries:** confirmed orders whose just-in-time start falls in this round, plus ones whose offers expired.
2. **Candidates:** couriers within ~15 min drive of the store from the Redis geo set (`GEOSEARCH` within ~5 km, then travel times from the ETA service), including busy couriers who will finish nearby soon or are already heading to the same store.
3. **Batches:** pairs of deliveries from the same store, or stores within ~1 km with ready times within ~5 min and drop-offs in the same direction. A batch is kept only if every order's extra delay is under ~6 min and the food's time in the bag stays under ~25 min. Valid batches become single "super-deliveries".
4. **Scoring:** cost = predicted lateness against the quote + courier idle and travel time + food waiting time, adjusted by the courier's predicted acceptance probability.
5. **Assignment:** solve a min-cost bipartite matching over the sparse candidate graph.

Sizing: if the largest market has 10% of peak volume, that is 30 orders/s, ~600 due
deliveries per 20 s round. With ~30 candidate couriers each, the graph has ~18k edges;
min-cost flow on that solves in tens of milliseconds, far inside the round.

Offers have a 40 s expiry. The courier's status moves `idle → offered` with an atomic
compare-and-set in Redis so no courier holds two live offers. An accept is recorded with
`UPDATE deliveries SET courier_id=? WHERE delivery_id=? AND courier_id IS NULL AND
current_offer_id=?`; expiry clears the offer id, so a late accept fails cleanly. Declines and timeouts return the delivery to the next
round with that courier excluded.

### Discovery, deliverability and menu freshness

**Which stores can deliver here?** A delivery zone is a drive-time polygon, not a circle:
rivers and highways matter. Options:
- **Point-in-polygon at query time** (a `geo_shape` filter in the search index, or PostGIS `ST_Contains`): always exact, but geometry work on every request at 26k/s.
- **Precomputed cells:** when a zone changes, fill it with H3 resolution-8 cells (~150 per store) and store them as `served_cells` on the store document. The request becomes an exact term filter on the customer's cell, and results cache per cell.

The reference precomputes cells. Zones change rarely, cell edge error (~460 m) is
acceptable, and caching by cell gives a high hit rate in dense areas. Personalization
then re-ranks the cached top 200 per request.

**Store status** (open, paused, busy) changes often, so it is a small per-store key read
at request time, not part of the cached list. A store whose tablet stops sending
heartbeats is paused within a minute.

**Menus.** Postgres is the source of truth. Edits flow through CDC to an indexer that
updates search documents and invalidates the cached menu document within seconds. Item
availability ("sold out") is a separate small hash per store, so marking an item
unavailable is a single write and does not rebuild the menu. Checkout never trusts the
cached menu: the Order Service re-reads price and availability from the source of truth
and returns `409 Conflict` with the updated cart if anything changed since the quote.

## Key Points

```keypoints
- id: order-state-machine
  title: Explicit order state machine across customer, merchant and courier
  description: >
    The order has a defined lifecycle with parallel kitchen and courier tracks,
    conditional (versioned) transitions, timeouts for unconfirmed orders, and
    cancellation and refund paths. One component owns the state.
  weight: 3
- id: idempotent-checkout-payment
  title: Idempotent checkout and authorize-then-capture payment
  description: >
    Retried checkouts never create duplicate orders or charges (idempotency key,
    payment call keyed by order id, reconciliation of half-finished payments). The
    card is authorized at checkout and captured on delivery when the final amount is known.
  weight: 3
- id: eta-includes-prep
  title: ETA built from prep time plus travel legs
  description: >
    Delivery time is predicted as kitchen prep (learned per store and load) plus
    courier-to-store, handoff and store-to-customer legs, quoted as a range and
    updated as milestones happen.
  weight: 3
  signals: [ml-model]
- id: dispatch-timing-batching
  title: Prep-aware dispatch, matching and batching
  description: >
    Couriers are dispatched so they arrive when food is ready, not at order time;
    assignment considers many orders and couriers together per market and can batch
    orders when the added delay is bounded.
  weight: 3
  signals: [geo-index]
- id: no-double-assignment
  title: No double assignment of couriers or deliveries
  description: >
    A single writer per market and atomic conditional updates ensure one courier per
    delivery and one live offer per courier; late accepts fail cleanly.
  weight: 2
- id: courier-location-state
  title: Courier positions as fast, ephemeral state
  description: >
    Latest courier positions live in an in-memory geospatial store partitioned by market;
    history goes to cheap append-friendly storage for disputes and model training.
  weight: 2
  signals: [geo-index, cache, kv-store]
- id: geo-aware-discovery
  title: Deliverability-aware discovery and search
  description: >
    The feed and search return only stores whose delivery zone covers the address
    (precomputed cells or polygon queries), combined with text search and cached per area.
  weight: 2
  signals: [search-index]
- id: menu-consistency
  title: Menu source of truth with fast propagation and checkout validation
  description: >
    Menus and availability propagate to search and caches asynchronously, while checkout
    re-validates prices and availability against the source of truth.
  weight: 2
  signals: [cdc]
- id: event-driven-realtime
  title: Event-driven decoupling and real-time pushes to all three apps
  description: >
    State changes are published reliably (outbox or equivalent) so dispatch, notifications
    and tracking react asynchronously; merchants, couriers and customers get pushed updates.
  weight: 2
  signals: [event-stream, websocket-server, message-queue]
```

## Trade-offs and Alternatives

- **Workflow engine for the order lifecycle** (Temporal, Step Functions) instead of a hand-written state machine with an outbox and timers table. Better when the flow has many long waits and compensations or more variants (scheduled, group, alcohol with ID check).
- **Greedy dispatch at confirmation time** instead of periodic optimization rounds. Valid for small markets or an MVP; simpler and lower latency to first offer, at the cost of courier idle time and fewer batches.
- **Polygon queries at request time** (`geo_shape` in the search index, PostGIS) instead of precomputed cells. Better when zones change frequently (dynamic zones that shrink when couriers are scarce) or traffic is modest.
- **Single Postgres primary with read replicas** instead of sharding. At ~3,600 writes/s it is workable for years; sharding by order id is driven by multi-terabyte growth, backup time and regional isolation. A distributed SQL database is equally valid.
- **DynamoDB or Cassandra for orders**, with per-order conditional writes and the table's change stream in place of an outbox. Valid because each transition touches one order; secondary views (by customer, by store) become derived tables.
- **Polling order status** every 10–15 s plus push notifications instead of WebSockets. Acceptable for status; live map movement looks worse and the request count is higher.

## Common Mistakes

- Treating it as ride-hailing: dispatching a courier the moment an order is placed, so couriers wait at restaurants for most of the prep time.
- Computing the ETA as drive time only, ignoring prep time, merchant confirmation and handoff, or quoting a single optimistic number.
- Charging the card without idempotency, or capturing at checkout and then issuing refunds for every rejection and change.
- Trusting cached menu prices and availability at checkout.
- Using a straight-line radius around the customer instead of each store's delivery zone.
- Calling merchant, dispatch and notification synchronously inside checkout, so one slow dependency fails the order.
- Ignoring the merchant side: offline tablets and unconfirmed orders need timeouts and escalation.
- Spending the interview on location ingestion; 40k updates/s is modest here, and dispatch timing is the harder problem.

## Follow-up Questions

- **How would you add scheduled orders?** Store the order with a target delivery time and validate store hours. A durable timer releases it to the merchant at target − predicted prep − travel − buffer, and dispatch treats it like a normal order from then on. Authorize the card close to release time, since authorizations expire.
- **The merchant tablet is offline when an order arrives. What happens?** Heartbeats detect it within a minute and pause the store. Orders already placed escalate to an automated call, then cancellation with a voided authorization.
- **A customer says the food never arrived. How do you decide?** Use the courier's location history around the drop-off time, the drop-off photo and the event timestamps, all stored with the order; a disputes workflow reads them and issues a refund or credit.
- **Dinner rush, too few couriers. What levers do you have?** Raise courier pay in that market, allow larger batches, shrink delivery zones by dropping outer cells, raise delivery fees, quote longer ETAs honestly and, as a last resort, throttle orders per store.
- **How do you prevent a courier from being assigned two conflicting deliveries?** One dispatch leader per market with fencing tokens, an atomic idle-to-offered transition on the courier, and a conditional update on the delivery when it is accepted.
- **How would you measure and improve ETA accuracy?** Log prediction and actual for every leg, track the share delivered inside the range and the p90 lateness by market, retrain the prep model on fresh data, and update the customer's ETA when a milestone is late.
- **How do you scale to a new country?** Markets are independent: a new region gets its own menu database, dispatch leaders and Redis, and orders stay in-region for data residency.
