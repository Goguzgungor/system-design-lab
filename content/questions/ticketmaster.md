---
slug: ticketmaster
title: Design an Event Ticketing System (Ticketmaster)
difficulty: medium
category: commerce
tags: [seat-holds, ttl, contention, waiting-room, traffic-spikes, idempotency, payments, fairness]
summary: Sell specific seats for concerts and games, hold them while fans pay, and survive on-sales where millions arrive at once for tens of thousands of seats.
timeLimitMinutes: 45
---

## Problem

Design a platform that sells tickets for concerts, sports and theatre. Organizers list
events at venues; fans browse events, pick seats on a seat map and pay.

Most days the traffic is modest. A few times a month a very popular artist goes on sale,
and millions of people show up in the same minute for a few tens of thousands of seats.

The business needs the site to stay up during those moments, to be seen as fair, and
never to sell the same seat twice.

## Clarifying Questions

- **Reserved seating, general admission, or both?** Focus on reserved seating where fans pick specific seats. General admission can be a short extension.
- **How long can a fan keep seats while paying?** Selected seats are held for 10 minutes with a visible countdown, then released if not bought.
- **What peak should we design for?** A stadium tour on-sale: about 3 million fans arriving within 15 minutes for 4 dates of 60,000 seats each. A few of these happen each month, with smaller spikes weekly.
- **Are there purchase limits?** Yes, set by the organizer, typically 4 to 8 tickets per account per event.
- **What does fair mean here?** Fans who are waiting before the sale opens get an equal chance, so refreshing at the exact second gives no advantage. After that it is first come, first served. Bots must not dominate.
- **What is normal volume?** About 300 million tickets a year and 20 million daily active users browsing.
- **Resale, transfers, refunds, dynamic pricing?** Out of scope. Issue the ticket; delivery details are out of scope.
- **How do payments work?** Through an external payment provider. Authorize at checkout and capture once the tickets are issued.

## Functional Requirements

- Browse and search events by artist, venue, city and date.
- Show an event's seat map with live availability and prices per section.
- Select specific seats, or ask for the best available seats in a section and price range, and hold them for 10 minutes.
- Check out: pay and receive tickets. Order creation is idempotent.
- Release holds automatically on expiry or when the fan gives up; enforce per-account limits.
- Run a virtual waiting room for high-demand on-sales and admit fans in a fair order.
- Organizers create events, seat layouts and price levels (simplified).
- Resale, transfers, refunds and dynamic pricing (out of scope).

## Non-Functional Requirements

- **No double sale:** a seat is sold at most once; while a fan holds a seat, nobody else can hold it. Strong consistency on seat state.
- **Survive spikes:** 3 million concurrent visitors and over 200,000 requests/s at the edge, without overloading inventory, the database or the payment provider.
- **Latency:** hold p99 under 200 ms; seat map availability at most 2 s stale; checkout p99 under 2 s excluding the payment provider.
- **Availability:** 99.99% for the waiting room and event pages during on-sales; 99.95% for checkout.
- **Fairness:** queue order is respected and admission tokens cannot be shared or forged.
- **Durability:** confirmed orders are never lost (RPO 0).

## Capacity Estimation

**Normal days**

- 300M tickets/year / 365 ≈ 820,000 tickets/day ≈ 330,000 orders/day at 2.5 tickets each ≈ 4 orders/s, about 40/s at the daily peak.
- Browsing: 20M DAU × 15 requests ≈ 3,500 requests/s, about 10,000/s at peak, mostly cacheable.

**One hot on-sale (4 dates × 60,000 seats)**

- Inventory: 240,000 seats ≈ 96,000 orders at 2.5 tickets each.
- Arrivals: 3M fans in about 15 minutes ≈ 3,300 joins/s on average, with a burst of perhaps 50,000/s at the published start time.
- Queue polling: 3M clients every 15 s ≈ 200,000 requests/s, affordable only if the status response is identical for everyone and edge-cached.
- Without admission control: if 1M fans each load availability every 5 s and try a hold every 20 s, that is 200,000 seat-map requests/s and 50,000 hold attempts/s against 240,000 seats. Almost all holds fail and the payment provider is flooded.
- With admission control: cap active shoppers at 10,000 per date. A session (choose, hold, pay) lasts about 4 minutes, so steady admission is 10,000 / 240 s ≈ 40 fans/s per date, about 170/s in total. At roughly 70% conversion, that is 28 orders/s per date, so each date's 24,000 orders sell in about 15 minutes.
- Load on the core: 40,000 active shoppers × one hold attempt per 30 s ≈ 1,300 holds/s; availability polls every 3 s ≈ 13,000 requests/s served from 1-second snapshots; about 110 payment authorizations/s.

**Storage**

- Seats: about 100,000 events on sale at once × 5,000 seats ≈ 500M seat rows × 50 bytes ≈ 25 GB, about 50 GB with indexes.
- Tickets: 300M/year × about 300 bytes ≈ 90 GB/year; orders 120M/year × about 500 bytes ≈ 60 GB/year.
- Hold store: even 250,000 concurrent holds × about 100 bytes ≈ 25 MB. Queue state for a 3M-fan on-sale ≈ 300 MB.
- Availability snapshot: 60,000 seats as a bitmap = 7.5 KB, about 2–3 KB compressed.

## API Design

```http
GET  /v1/events?q=...&city=...&from=...             search; cacheable
GET  /v1/events/{eventId}                           event page; CDN-cached
GET  /v1/events/{eventId}/layout                    static seat layout (~300 KB); CDN-cached for days
GET  /v1/events/{eventId}/availability              ~3 KB bitmap + section counts + version; cached 1 s

POST /v1/queue/{eventId}/join                       -> { queueToken }   signed: eventId, userId, position (lobby: random score)
GET  /v1/queue/{eventId}/status                     -> { nowServing, lobbyCutoff, soldOut, admitRate }  identical for all; edge-cached 2 s
POST /v1/queue/{eventId}/admit   { queueToken }     -> { admissionToken }  only if position <= nowServing or score <= lobbyCutoff

POST /v1/events/{eventId}/holds                     requires admissionToken during high-demand sales
  { seatIds: ["104-F-12", "104-F-13"] }  or  { sectionId, quantity, priceLevelId }   (best available)
  -> 201 { holdId, seatIds, expiresAt }  |  409 { unavailableSeatIds }
DELETE /v1/holds/{holdId}                           release early

POST /v1/orders          Idempotency-Key: <uuid>
  { holdId, paymentMethodToken }
  -> 201 { orderId, status: "CONFIRMED", tickets: [...] }
  -> 409 HOLD_EXPIRED | 402 PAYMENT_DECLINED | 200 same body on retry with the same key
GET  /v1/orders/{orderId}
```

## Data Model

**PostgreSQL, sharded by `event_id`, each shard with a synchronous standby.** Orders and sold seats need ACID transactions and
are the source of truth. Sharding by event keeps every checkout transaction on one shard
and lets a scheduled hot on-sale be placed on a dedicated shard ahead of time.

```text
event(event_id PK, venue_id, name, starts_at, on_sale_at, high_demand, per_account_limit)
seat(event_id, seat_id, section_id, row_label, seat_number, price_level_id,
     status AVAILABLE|SOLD, order_id)                PK (event_id, seat_id)
price_level(event_id, price_level_id, amount_minor, currency)
orders(order_id PK, event_id, user_id, idempotency_key, hold_id,
       status PENDING|CONFIRMED|FAILED, amount_minor, psp_payment_id, created_at)
       UNIQUE (user_id, idempotency_key)
ticket(ticket_id PK, order_id, event_id, seat_id, barcode_secret)  UNIQUE (event_id, seat_id)
user_event_quota(event_id, user_id, tickets_bought)  PK (event_id, user_id)
outbox(id PK, aggregate_id, type, payload, created_at)
```

Holds are deliberately **not** stored in Postgres.

**Redis Cluster hold store.** Keys use a hash tag per event section, so all keys a hold
touches live in one slot and a Lua script can update them atomically (a hold stays
within one section).

```text
seats:{e42:s104}          hash  seatId -> "H|<holdId>|<expiresAtMs>"  or  "S" (sold); absent = available
hold:{e42:s104}:<holdId>  hash  userId, seatIds, expiresAt     TTL = hold TTL + 5 min
avail:{e42}               string  compressed availability bitmap + version, rebuilt every second
```

**Redis queue store** (separate cluster): per event a position counter, a lobby sorted
set, the `nowServing` watermark, and the set of active admitted sessions. Event
metadata for search lives in Elasticsearch.

## High-Level Design

All traffic enters through the CDN and its firewall, which serves pages, layouts, queue
status and availability snapshots from cache and applies bot scoring and per-IP limits.

**Browse.** Cache misses go through the API Gateway to the Event Catalog Service
(Elasticsearch for search, Postgres for event details).

**High-demand on-sale.** Events flagged `high_demand` send fans to the Virtual Waiting
Room. A fan joins, receives a signed queue token with a position, and polls a status
document that is the same for everyone. When the admission controller moves `nowServing`
past the fan's position, the fan exchanges the queue token for a short-lived admission
token. The gateway requires that token on hold and order calls for the event.

**Choosing seats.** The client draws the seat layout from the CDN and overlays the
availability bitmap, refreshed every 2–3 s. The Seat Map Projector rebuilds that bitmap
once per second from the hold store.

**Holding.** The Seat Inventory Service runs a Lua script on the section's hash that
holds all requested seats or none, with a 10-minute expiry.

**Checkout.** The Booking Service checks the idempotency key, checks and extends the
hold, checks the account limit, authorizes payment, then runs one Postgres transaction:
a conditional update of the seat rows from `AVAILABLE` to `SOLD`, ticket rows, the order
set to `CONFIRMED`, and an outbox event. After commit it captures the payment and marks
the seats sold in Redis.

**Asynchronous.** Debezium publishes outbox rows to Kafka. Consumers issue and deliver
tickets, and the projector marks sold seats in the hold store again, idempotently. That
second write repairs any marks the Booking Service failed to write.

```graph
title: Ticketing reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Web / Mobile
  - id: cdn
    type: cdn
    label: CDN + WAF
    note: pages, layouts, queue status, bitmaps
  - id: waiting-room
    type: service
    label: Virtual Waiting Room
    note: queue tokens, admission control
  - id: queue-store
    type: cache
    label: "Redis: queue + admitted sessions"
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: admission token check, rate limits
  - id: catalog
    type: service
    label: Event Catalog Service
  - id: es
    type: search-index
    label: Elasticsearch (events)
  - id: seat
    type: service
    label: Seat Inventory Service
    note: seat map, holds, best available
  - id: hold-store
    type: kv-store
    label: "Redis Cluster: holds, sold marks"
  - id: booking
    type: service
    label: Booking Service
    note: orders, idempotency, limits
  - id: db
    type: sharded-db
    label: Postgres sharded by event_id
    note: seats, orders, tickets
  - id: psp
    type: third-party-api
    label: Payment Provider
  - id: projector
    type: worker
    label: Seat Map Projector
    note: sold marks, 1 s bitmaps
  - id: cdc
    type: cdc
    label: Debezium outbox relay
  - id: kafka
    type: event-stream
    label: "Kafka: order-events"
  - id: tickets
    type: notification-service
    label: Ticket Issuance + Delivery
edges:
  - from: client
    to: cdn
    label: all traffic
  - from: cdn
    to: waiting-room
    label: join / status (2 s cache)
  - from: waiting-room
    to: queue-store
  - from: gateway
    to: queue-store
    label: one active session check
  - from: cdn
    to: gateway
    label: API calls
  - from: gateway
    to: catalog
  - from: catalog
    to: es
  - from: catalog
    to: db
    label: event details
  - from: gateway
    to: seat
    label: availability, holds
  - from: seat
    to: hold-store
    label: Lua hold, 10 min TTL
  - from: gateway
    to: booking
    label: checkout
  - from: booking
    to: hold-store
    label: verify + extend hold
  - from: booking
    to: psp
    label: authorize / capture
  - from: booking
    to: db
    label: conditional seat sale
  - from: projector
    to: hold-store
    label: rebuild bitmap, mark sold
    style: dashed
  - from: db
    to: cdc
    label: outbox
    style: dashed
  - from: cdc
    to: kafka
    style: dashed
  - from: kafka
    to: projector
    label: seats sold
    style: dashed
  - from: kafka
    to: tickets
    style: dashed
```

## Deep Dives

### Seat holds that expire on their own

A hold must be exclusive, cover several seats at once (all or nothing), and disappear
without anyone cleaning up when the fan walks away.

**Option A: hold columns on the seat row.** Add `hold_id` and `hold_expires_at` to
`seat` and hold with
`UPDATE seat SET hold_id = :h, hold_expires_at = now() + interval '10 minutes'
WHERE event_id = :e AND seat_id IN (...) AND status = 'AVAILABLE'
AND (hold_expires_at IS NULL OR hold_expires_at < now())`,
then require the row count to equal the number of seats. There is a single source of
truth, and expiry is checked lazily in the predicate. The costs: every hold and every
abandoned hold is a durable write, and the once-per-second availability snapshot becomes
a scan of the seat table.

**Option B: an in-memory hold store with atomic scripts.** Holds live in a Redis hash
per section. A Lua script runs atomically on one shard:

```text
HOLD(KEYS = seats:{e42:s104}, hold:{e42:s104}:<holdId>; ARGV = holdId, userId, ttlMs, seatIds...)
  now = server time (redis TIME)
  for each seat: v = HGET seats seat
     if v == "S" -> conflict
     if v is "H|other|exp" and exp > now -> conflict
  if any conflict -> return the conflicting seatIds          (nothing written)
  for each seat: HSET seats seat "H|holdId|now+ttl"
  HSET hold userId, seatIds, now+ttl ; PEXPIRE hold ttl + 300000
```

Expiry is lazy: an expired entry counts as free the next time anyone looks, so no timer
sits on the critical path. The projector deletes stale entries in the background with a
compare-and-delete. Redis runs thousands of these short scripts per second per shard,
and sections spread over shards.

**Option C: a single-writer engine per event.** One process owns an event's seat map in
memory and applies hold and sale commands from a log in order. There are no locks and
throughput is very high, but failover needs log replay and snapshots, and it is more to
build.

**The reference picks B, with Postgres as the final arbiter.** Holds are short-lived
and very frequent, and they feed the availability bitmap, which suits memory. A hold is
a promise, not a sale. Redis replicates asynchronously, so a failover can lose the last
few milliseconds of holds and let two fans hold the same seat. The checkout transaction
still updates `seat` only `WHERE status = 'AVAILABLE'`, and `ticket` has
`UNIQUE (event_id, seat_id)`, so only one sale can succeed. The other fan gets a clear
error and their authorization is voided. After a failover, sold marks are rebuilt from
Postgres. Option A is a reasonable choice when traffic is moderate.

### The virtual waiting room

Autoscaling cannot fix an on-sale: demand is 10–100 times the number of seats, so extra
servers only let more people fail at the same seats. Plain rate limiting rejects at
random, which is unfair, and rejected clients retry. The system needs admission control:
let a measured number of fans shop and keep everyone else waiting cheaply.

**Joining.** Joining requires login, so each account gets one place, and suspicious
sessions get a CAPTCHA or device check at the edge. Fans who join before `on_sale_at`
enter a lobby with a random score in a sorted set. At the start time, lobby ranks become
positions 1..N, so arriving early has no advantage over arriving at the last second.
Later arrivals get `N + INCR(counter)`. The fan receives a queue token signed with HMAC
that holds event, user and position (for lobby fans, the random score, because ranks
exist only after the start), so the server does not look anything up per poll.

**Polling.** Every client polls the same document:
`{ nowServing, lobbyCutoff, soldOut, admitRate }`. The edge caches it for 2 s, and each
client works out its own place and wait time from its token:
`(position − nowServing) / admitRate`. While admission is inside the lobby, the
controller also publishes `lobbyCutoff`, the score at rank `nowServing` (one `ZRANGE`
per second); a lobby fan is admitted once its score is at or below it. 3 million clients
polling every 15 s generate 200,000 requests/s at the edge but only a few requests per
second per edge location at the origin.

**Admitting.** Every second the admission controller compares active shoppers with the
target (10,000 per date) and advances `nowServing` by the difference. A shopper is active
from admission until checkout, a 15-minute token expiry, or 2 minutes without a
heartbeat. The controller also watches hold latency, database commit latency and payment
provider errors and slows admission when they degrade. When unsold and unheld inventory
reaches zero it stops; if holds expire it resumes; when seats are sold out it sets
`soldOut` so the queue drains immediately.

**Admission token.** It is signed, lasts 15 minutes (renewed while the fan holds seats),
and is bound to user, event and device session. The gateway verifies the signature locally and checks a small Redis set
so a token works from only one session at a time. Without the token, hold and order
calls redirect to the queue. Per-account limits are enforced again at checkout in
`user_event_quota`, so extra sessions or accounts cannot buy past the limit.

**The reference picks** this token-based queue: waiting costs almost nothing beyond the
edge, and fairness is explicit.

### Showing live availability without melting the core

Each of 40,000 active shoppers refreshes the seat map every few seconds, and everyone
looks at the same few sections.

**Compute availability per request:** 13,000 requests/s, each reading 60,000 seats,
although every shopper sees the same answer.

**Push updates over WebSocket or server-sent events.** Staleness is lower, but you need
a fan-out tier holding tens of thousands of connections per event and a diff protocol.

**Snapshot plus CDN, which the reference picks.** The static layout (seat coordinates,
sections, price levels, about 300 KB) is cached at the CDN for days. Availability is a
separate bitmap of 7.5 KB, about 2–3 KB compressed, with one bit per seat (held or sold
versus free) plus per-section counts. The projector rebuilds it once per second per hot
event and the CDN caches it for 1 s, so the origin serves a few requests per second per
edge location no matter how many fans watch. One to two seconds of staleness is
acceptable because the hold script is the real check: a stale seat fails the hold with a
409, and the client marks it taken and suggests neighbours.

**Contention on the best seats.** Everyone clicks the front rows, so many hold attempts
fail. **Best available** lets the fan choose section, quantity and price level, and the
Seat Inventory Service picks adjacent free seats inside the same Lua call, trying the
next block if one is taken, so a request fails only when the section has no suitable
block left. The hottest on-sales can default to best available.
Venue rules such as "do not leave a single empty seat between holds" are checked in the
same script.

### Checkout: hold, pay and sell exactly once

1. **Idempotency.** `POST /orders` carries an `Idempotency-Key`. The order insert is
   unique on `(user_id, idempotency_key)`, so a retry returns the stored order instead of
   charging again. The order id is also the payment provider's idempotency key.
2. **Verify and extend the hold.** A Lua call checks that every seat is still
   `H|holdId|exp` with `exp > now` and extends it once by 5 minutes so it does not
   lapse during a normal payment. If the hold has already lapsed, the result is
   `409 HOLD_EXPIRED` before any money moves.
3. **Limit.** Conditionally increment `user_event_quota` within the per-account limit,
   and release it if the sale fails.
4. **Authorize, then sell, then capture.** Authorize the card first, so seats are never
   sold without funds. Then one transaction on the event's shard:
   `UPDATE seat SET status = 'SOLD', order_id = :o WHERE event_id = :e AND seat_id IN
   (...) AND status = 'AVAILABLE'`. The row count must equal the number of seats. Insert
   tickets, set the order to `CONFIRMED`, write the outbox row, and commit. Then capture.
   If the row count is short (the rare Redis failover case), roll back, void the
   authorization, and return the error.
5. **Crash recovery.** An order stuck in `PENDING` after a crash between authorization
   and commit is picked up by a reconciler. It asks the payment provider for the outcome
   by idempotency key and either finishes the sale, if the seats are still available, or
   voids the authorization.

Selling before payment needs a release path when the card fails; capturing before the
sale needs refunds when seats are gone. Authorize, sell, then capture turns both failures
into a free void. At about 28 orders/s per event the database load is trivial.

## Key Points

```keypoints
- id: seat-holds-with-expiry
  title: Exclusive, all-or-nothing seat holds that expire automatically
  description: >
    Selected seats are held atomically (all or none) for a fixed time such as 10 minutes
    using a TTL or lazy expiry, so abandoned holds free themselves without a cleanup job on
    the critical path.
  weight: 3
  signals: [kv-store, cache]
- id: no-double-sale
  title: Durable final check prevents double selling
  description: >
    The sale commits through a conditional update or unique constraint in a durable
    source of truth; holds are advisory, so even a lost or duplicated hold cannot sell a
    seat twice.
  weight: 3
  signals: [sql-db, sharded-db]
- id: waiting-room-admission
  title: Virtual waiting room with controlled admission
  description: >
    Demand spikes far above seat count are absorbed by a queue that admits fans at a rate
    the inventory, database and payment provider can handle, with signed admission tokens
    enforced on purchase APIs.
  weight: 3
  signals: [rate-limiter, message-queue]
- id: cheap-queue-polling
  title: Queue status that is cheap to serve to millions
  description: >
    Queue position lives in a signed token and status is one shared, cacheable value such
    as a now-serving watermark (or a push channel), so millions of waiting clients do not
    each hit the origin.
  weight: 2
  signals: [cdn]
- id: static-dynamic-seat-map
  title: Static layout and small, briefly cached availability snapshot
  description: >
    The seat layout is cached at the edge, while live availability is a compact snapshot
    refreshed about every second and shared by all viewers; the hold itself is the real
    check.
  weight: 2
  signals: [cdn, cache]
- id: idempotent-checkout
  title: Idempotent checkout that handles the hold and payment race
  description: >
    Orders use an idempotency key, the hold is verified and extended before charging,
    payment is authorized before the sale and captured after, and authorizations are voided
    when the sale cannot complete.
  weight: 2
  signals: [third-party-api]
- id: fairness-and-bots
  title: Fairness and abuse controls
  description: >
    Randomized order for fans waiting before the start, one place per account, bot checks
    at the edge, tokens bound to one session, and per-account limits enforced at
    checkout.
  weight: 2
  signals: [rate-limiter]
- id: partition-by-event
  title: Partition inventory by event
  description: >
    Seat state, holds and orders are partitioned by event (and section), so a hot on-sale
    is isolated, transactions stay on one partition, and scheduled on-sales can be given
    dedicated capacity in advance.
  weight: 1
  signals: [sharded-db]
- id: async-fulfilment
  title: Asynchronous ticket issuance and side effects
  description: >
    Ticket generation, delivery, analytics and availability updates are driven by events
    published reliably after commit, keeping the checkout path short.
  weight: 1
  signals: [event-stream, message-queue, cdc, notification-service]
```

## Trade-offs and Alternatives

- **Holds in the database** (hold columns on the seat row, lazy expiry in the predicate): one source of truth and simpler operations; a good fit when the waiting room caps traffic at about a thousand holds per second per event.
- **Per-seat Redis keys** (`SET NX` with a TTL): native expiry instead of lazy checks; valid if a multi-seat hold is made all-or-nothing (one script, or releasing partial locks) and the sale still has a durable check.
- **Single-writer, log-driven inventory engine per event:** sequential processing without locks and deterministic replay. Better at extreme hold rates or when many sales channels share the inventory; harder failover.
- **Registration and lottery instead of a live queue:** fans register days ahead and randomly selected fans get time-boxed access codes. Better when demand is 50 times supply or more, and stronger against bots; less immediate for fans.
- **Push-based queue and seat-map updates** (WebSocket or server-sent events): lower latency and fewer requests, at the cost of a connection-holding fan-out tier.
- **A managed edge waiting-room product:** valid; the origin must still verify admission tokens, or fans can bypass the queue.
- **Best available only** for the hottest on-sales: removes seat-level contention at the cost of fan choice.
- **General admission or standing areas:** a counter per price level with a conditional decrement and count-based holds, instead of per-seat state.

## Common Mistakes

- Holding seats by writing a status to the database with no expiry, or relying on a cleanup job that runs every few minutes, so abandoned seats stay locked.
- Treating a Redis lock or hold as the source of truth for the sale, with no durable conditional check at purchase.
- Letting the whole spike reach inventory and payments and hoping autoscaling absorbs it.
- Using rate limiting as the only spike defense: random rejection is unfair and retries amplify load.
- Computing each fan's seat map or queue position on the origin for every request.
- Holding seats one at a time, so a fan ends up with 2 of 4 adjacent seats.
- Charging before checking the hold is still valid, or selling before payment is authorized with no void or release path.
- No idempotency on order creation, so a retry charges twice.

## Follow-up Questions

- **How would you support general admission?** Keep one counter per price level. A hold is a count reservation with an expiry, made by a conditional decrement in Redis or Postgres; the sale is a conditional decrement of the durable counter. No seat map is needed.
- **The Redis primary holding a hot event's holds fails mid on-sale. What happens?** A replica is promoted within seconds. Holds written in the last moments may be lost, so two fans may hold the same seat, but the conditional seat update lets only one buy it, and the other's authorization is voided. Sold marks are rebuilt from Postgres. `WAIT` after hold writes would shrink the loss window at some latency cost.
- **How do you stop one person from using many accounts?** Phone verification before joining, card and device limits at checkout, bot scoring at the edge, and cancelling orders flagged after the sale.
- **The payment provider slows down during an on-sale. What do you do?** The admission controller sees rising latency and admits fewer fans. Holds for in-flight payments are extended, and a circuit breaker can fail over to a secondary provider. Orders in doubt are settled by the reconciler using idempotency keys.
- **How do you tell 3 million queued fans that the event sold out?** The projector sees no free seats, the controller sets `soldOut` in the shared status document, and the next poll (at most a few seconds) shows it. Expired holds can reopen the sale briefly; the controller resumes admission, and the flag clears.
- **How do you handle several hot on-sales at the same time?** Everything is partitioned by event: queue keys, hold-store slots and database shards. Because on-sales are scheduled, capacity is pre-scaled, caches warmed and hot events placed on separate shards in advance.
