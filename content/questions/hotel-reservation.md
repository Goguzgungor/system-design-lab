---
slug: hotel-reservation
title: Design a Hotel Reservation System
difficulty: medium
category: commerce
tags: [inventory, concurrency, idempotency, transactions, overbooking, caching, payments]
summary: Let guests search and book rooms across thousands of hotels without double booking, while allowing controlled overbooking.
timeLimitMinutes: 45
---

## Problem

We operate a hotel group with a few thousand properties around the world. Design the
reservation system behind our website and mobile apps: guests look for a hotel in a
destination for their dates, compare rooms and prices, and book.

Hotel staff also use the system to say how many rooms of each kind they can sell on
each night and at what price.

The business cares about two things that pull in opposite directions: a guest should
never arrive to find there is no room for them, and a room that could have been sold
should not sit empty.

## Clarifying Questions

- **Are we an aggregator of other companies' hotels, or the system of record for our own?** Our own chain: about 5,000 hotels and 1 million rooms, and we own the inventory. Selling through online travel agencies is out of scope.
- **Does the guest choose a specific room or a kind of room?** A room type, such as "King Deluxe, city view". The hotel assigns the physical room at check-in.
- **How far ahead can guests book, and how long do they stay?** Up to two years ahead. The average stay is 3 nights; the maximum is 30.
- **Is overbooking allowed?** Yes. Revenue management sets an allowance per room type and night, usually up to 10% above physical capacity, to cover no-shows and late cancellations.
- **How do guests pay?** Either pay now, or pay at the hotel with a card guarantee. In both cases the card must be verified before the booking is confirmed.
- **Can one booking contain several rooms?** Several rooms of the same room type, yes. Mixed room types can be separate reservations.
- **What traffic should we plan for?** Roughly 230,000 new reservations a day, with peaks about 10x higher during holiday periods and promotions. Searches outnumber reservations by about 1,000 to 1.
- **What about cancellations and changes?** Free cancellation until a policy deadline. Treat a modification as cancel plus rebook for now.

## Functional Requirements

- Search hotels by destination, dates, rooms and guests, with filters (price, stars, amenities). Results show only hotels with a fitting room type free every night, with the lowest price.
- Show a hotel's offers: room types and rate plans with the total price for the stay.
- Reserve one or more rooms of a room type for a date range and return a confirmation code.
- Pay now, or guarantee with a card. A reservation not paid or guaranteed within 15 minutes is released.
- View and cancel reservations; a cancellation returns the rooms to inventory.
- Hotel staff manage room types, sellable rooms per night, overbooking allowances and rates.
- Send confirmation and cancellation emails or SMS.
- Physical room assignment, check-in and housekeeping (out of scope; the hotel's property management system does this).
- Loyalty points, reviews and dynamic pricing (out of scope).

## Non-Functional Requirements

- **No double booking:** reservations for a room type and night never exceed physical rooms plus the configured overbooking allowance. Strong consistency on inventory.
- **Idempotency:** a retried or double-submitted booking never creates two reservations or two charges.
- **Availability:** 99.95% for booking; 99.9% for search, which may degrade rather than fail.
- **Latency:** search p99 under 500 ms; hotel offers p99 under 300 ms; reservation p99 under 1 s, excluding the payment provider.
- **Freshness:** availability in search may lag the truth by up to about 30 seconds (projection lag plus a short result cache). The booking itself always checks the source of truth.
- **Durability:** confirmed reservations are never lost (RPO 0 within a region, RTO under 5 minutes).
- **Scale:** 1 million rooms, a two-year booking horizon, about 30 reservations/s and 27,000 searches/s at peak.

## Capacity Estimation

**Reservations**

- Occupied room-nights per night: 1,000,000 rooms × 70% occupancy = 700,000.
- With a 3-night average stay, about 700,000 / 3 ≈ 233,000 reservations start each day.
- 233,000 / 86,400 s ≈ 2.7 reservations/s on average; peak 10x ≈ 30/s. Cancellations add about 20% more writes.
- Each reservation updates one inventory row per night, about 3 rows: about 100 row updates/s at peak. One relational primary handles thousands of short transactions per second, so the problem is correctness, not write throughput.

**Reads**

- Assume 10% conversion at each step: search → hotel page → booking page → reservation.
- 2.7 reservations/s → 27 booking pages/s → 270 hotel pages/s → 2,700 searches/s average, about 27,000/s at peak.
- The read:write ratio is about 1,000:1, so search must not touch the inventory primary.

**Storage**

- Room types: 5,000 hotels × about 10 types = 50,000.
- Inventory rows: 50,000 × 730 nights ≈ 36.5 million rows × about 60 bytes ≈ 2.2 GB, about 4 GB with indexes.
- Rates: 50,000 room types × 3 rate plans × 730 nights ≈ 110 million rows × about 40 bytes ≈ 4.4 GB.
- Reservations: 233,000/day × 365 ≈ 85 million/year × about 1 KB ≈ 85 GB/year; 7 years of retention for audit is about 600 GB, with old years moved to cold storage.
- All hot data fits in one relational cluster; sharding would be for isolation, not throughput.

**Cache and bandwidth**

- Search projection: one entry per room type per night holding remaining rooms and the lowest nightly price, about 16 bytes packed. 36.5 million × 16 bytes ≈ 600 MB, roughly 1.5 GB with Redis overhead.
- Search responses are about 10 KB compressed (20 hotels). 27,000/s × 10 KB ≈ 270 MB/s, about 2.2 Gbps at peak.

## API Design

```http
GET /v1/search?destination=paris&checkIn=2027-03-10&checkOut=2027-03-13&rooms=1&adults=2&cursor=...
  -> hotels with a fitting room type free every night, lowest total price; served from the projection

GET /v1/hotels/{hotelId}/offers?checkIn=2027-03-10&checkOut=2027-03-13&rooms=1&adults=2
  -> room types x rate plans, nightly prices, total, remaining rooms ("2 left")

POST /v1/quotes
  { hotelId, roomTypeId, ratePlanId, checkIn, checkOut, rooms, adults }
  -> 201 { quoteId, reservationId, totalPrice, currency, expiresAt }
  Locks the price for 30 minutes and pre-issues the reservation id, which is the idempotency key.

POST /v1/reservations
  { reservationId, quoteId, guest: {...}, paymentMethodToken, payNow }
  -> 201 { reservationId, confirmationCode, status: "PENDING_PAYMENT" | "CONFIRMED" }
  -> 200 with the same body when retried with the same reservationId
  -> 409 SOLD_OUT, 410 QUOTE_EXPIRED, 422 if the same id arrives with a different body

GET  /v1/reservations/{reservationId}
GET  /v1/me/reservations?cursor=...
POST /v1/reservations/{reservationId}/cancel      idempotent; returns refund amount

PUT /v1/admin/hotels/{hotelId}/room-types/{roomTypeId}/inventory
  { from, to, totalRooms, overbookLimit }          bulk per-night update by staff
PUT /v1/admin/hotels/{hotelId}/room-types/{roomTypeId}/rates
  { ratePlanId, from, to, price }
```

## Data Model

PostgreSQL holds everything that must be transactional. Inventory and reservations live
in the same database so that reserving rooms and recording the booking is one local ACID
transaction. Every table carries `hotel_id`, so if we ever shard, sharding by `hotel_id`
keeps each booking transaction on one shard.

```text
hotel(hotel_id PK, name, city_id, lat, lng, star_rating, amenities jsonb, timezone)

room_type(room_type_id PK, hotel_id, name, max_occupancy, physical_rooms)

room_type_inventory(
  hotel_id, room_type_id, stay_date,        -- PK (hotel_id, room_type_id, stay_date)
  total_rooms      int,                     -- sellable physical rooms that night
  overbook_limit   int,                     -- extra rooms we may sell, e.g. 10%
  total_reserved   int,                     -- active reservations (pending + confirmed)
  updated_at)

rate(hotel_id, room_type_id, rate_plan_id, stay_date, price_minor, currency)
  PK (hotel_id, room_type_id, rate_plan_id, stay_date)

quote(quote_id PK, reservation_id, hotel_id, room_type_id, rate_plan_id,
      check_in, check_out, rooms, price_snapshot jsonb, expires_at)

reservation(
  reservation_id PK,                        -- issued with the quote; idempotency key
  hotel_id, room_type_id, rate_plan_id, guest_id,
  check_in, check_out, rooms,
  status,               -- PENDING_PAYMENT | CONFIRMED | CANCELLED | EXPIRED | NO_SHOW
  price_snapshot jsonb, -- nightly prices, taxes, currency at booking time
  request_hash, payment_ref, hold_expires_at, created_at, updated_at)
  INDEX (guest_id, check_in), INDEX (hotel_id, check_in)
  PARTIAL INDEX (hold_expires_at) WHERE status = 'PENDING_PAYMENT'

outbox(event_id PK, aggregate_id, event_type, payload jsonb, created_at)
```

A relational database fits: the core operation is an atomic multi-row conditional
update and the hot data set is tens of GB. Redis (search projection) and Elasticsearch
(hotel attributes) are derived from Postgres and can be rebuilt.

## High-Level Design

**Search path.** The client calls the API Gateway (authentication, rate limits). The
Search Service sends the destination and filters to Elasticsearch, which returns
candidate hotels by location, rating and amenities. For each candidate it reads per-night
availability and lowest prices from the Redis availability projection and keeps hotels
where some room type fitting the party has rooms left on every night. Neither step
touches the inventory primary.

**Offers path.** The Hotel & Rate Service builds one hotel's offers from rates and room
types on Postgres replicas. Staff updates to inventory and rates go to the primary.

**Booking path.** `POST /quotes` locks the price and returns a reservation id.
`POST /reservations` goes to the Reservation Service, which runs one transaction on the
Postgres primary: insert the reservation (the primary key makes it idempotent), add the
rooms to `total_reserved` on every night with a conditional update, and write an outbox
event. If any night has no room left, the whole transaction rolls back. The service then
authorizes or charges the card with the payment provider, using the reservation id as
the provider's idempotency key, and moves the reservation to `CONFIRMED`. A Hold Expiry
Sweeper releases reservations stuck in `PENDING_PAYMENT` past their 15-minute hold.

**Asynchronous path.** Debezium reads the write-ahead log (outbox, inventory, rate and
hotel tables) and publishes to Kafka. The Search Projector updates the Redis availability
projection within a second or two and re-indexes hotel attributes in Elasticsearch when
staff change them. The notification service sends confirmations. Postgres streams to replicas in other availability zones;
one synchronous standby gives RPO 0.

```graph
title: Hotel reservation reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Web / Mobile
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: auth, rate limits, routing
  - id: search
    type: service
    label: Search Service
  - id: es
    type: search-index
    label: Elasticsearch (hotels, geo)
  - id: avail-cache
    type: cache
    label: Redis (availability projection)
  - id: hotel
    type: service
    label: Hotel & Rate Service
    note: offers, staff inventory and rates
  - id: reservation
    type: service
    label: Reservation Service
  - id: db
    type: primary-db
    label: Postgres primary (inventory, reservations)
    note: keyed by hotel_id
  - id: replica
    type: read-replica
    label: Postgres replicas + sync standby
  - id: psp
    type: third-party-api
    label: Payment Provider
  - id: expiry
    type: scheduler
    label: Hold Expiry Sweeper
  - id: cdc
    type: cdc
    label: Debezium (outbox, inventory, rates)
  - id: kafka
    type: event-stream
    label: "Kafka: reservation-events"
  - id: projector
    type: worker
    label: Search Projector
  - id: notify
    type: notification-service
    label: Email / SMS Confirmations
edges:
  - from: client
    to: gateway
    label: HTTPS
  - from: gateway
    to: search
  - from: gateway
    to: hotel
  - from: gateway
    to: reservation
  - from: search
    to: es
    label: geo + filters
  - from: search
    to: avail-cache
    label: per-night availability
  - from: hotel
    to: replica
    label: rates, room types
  - from: hotel
    to: db
    label: staff updates
  - from: reservation
    to: db
    label: atomic reserve txn
  - from: reservation
    to: psp
    label: authorize (idempotent)
  - from: expiry
    to: db
    label: release expired holds
  - from: db
    to: replica
    label: replication
    style: dashed
  - from: db
    to: cdc
    label: WAL
    style: dashed
  - from: cdc
    to: kafka
    style: dashed
  - from: kafka
    to: projector
    style: dashed
  - from: projector
    to: avail-cache
    style: dashed
  - from: projector
    to: es
    label: hotel attribute changes
    style: dashed
  - from: kafka
    to: notify
    style: dashed
```

## Deep Dives

### Modeling inventory: room types by night, with overbooking

**Option A: book physical rooms.** Booking means finding one specific room free on every
night of the stay, which assigns rooms too early. Suppose
room 101 is free Monday and Tuesday and room 102 is free Wednesday and Thursday: a
Monday-to-Thursday guest is told "sold out" even though one King room is free every
night. It also cannot express overbooking, because there is no eleventh room to point
at.

**Option B: one counter row per (hotel, room type, night)** with `total_rooms`,
`overbook_limit` and `total_reserved`. A stay is bookable if every night satisfies
`total_reserved + rooms <= total_rooms + overbook_limit`. The hotel assigns physical
rooms at arrival. Counters are exactly enough here. Stays are intervals, and assigning
rooms to guests in check-in order never runs out of rooms as long as no night has more
guests than rooms (interval graphs can be colored with as many colors as the largest
overlap). So per-night counts are a complete availability test, provided assignment
waits until arrival instead of happening at booking time.

**The reference picks B.** It is small (36.5 million rows), fast (one row per night), and
overbooking is just data. Revenue management sets `overbook_limit` per room type and
night from no-show and late-cancellation history: often 5–10% for standard rooms, zero
for suites and group blocks, and lower as the date approaches. If more guests arrive than
there are rooms, the hotel relocates ("walks") a guest to a nearby property at its own
cost; the system supports this by reporting every night where
`total_reserved > total_rooms`.

### Preventing double booking under concurrency

Two guests try to book the last King room on overlapping nights at the same moment. If
the application reads availability and then writes, both pass the check and the room is
sold twice.

**Pessimistic locking.** `SELECT ... FOR UPDATE` on the night rows, ordered by date,
check in the application, update, commit. This is correct but costs an extra round trip
while holding locks, and the code must lock rows in a consistent order to avoid
deadlocks.

**Optimistic concurrency.** Read rows with a version number and update
`WHERE version = :v`, retrying on conflict. This works when conflicts are rare. When
everyone books the same hotel for New Year's Eve, retries pile up.

**Atomic conditional update.** Put the check in the `WHERE` clause and count the rows
updated:

```sql
BEGIN;
INSERT INTO reservation (reservation_id, ..., status, hold_expires_at)
VALUES (:id, ..., 'PENDING_PAYMENT', now() + interval '15 minutes')
ON CONFLICT (reservation_id) DO NOTHING;          -- 0 rows: duplicate, return stored row

UPDATE room_type_inventory
   SET total_reserved = total_reserved + :rooms
 WHERE hotel_id = :h AND room_type_id = :rt
   AND stay_date >= :check_in AND stay_date < :check_out
   AND total_reserved + :rooms <= total_rooms + overbook_limit;
-- updated rows must equal the number of nights, otherwise ROLLBACK -> 409 SOLD_OUT

INSERT INTO outbox (...);
COMMIT;
```

In PostgreSQL under READ COMMITTED, a concurrent `UPDATE` that waits on a row lock
re-checks the `WHERE` clause against the newly committed row before updating it, so the
second booker sees the first one's increment and fails the predicate. There is no lost
update and no application-side read. All nights succeed or the transaction rolls back,
so a sold-out Thursday cannot leave a partial Monday–Wednesday booking behind.

**The reference picks the conditional update.** It needs one round trip and keeps the
invariant in the database. Night rows are usually locked in date order by the
primary-key range scan, but the planner does not guarantee it, so a rare deadlock is
detected by the database and retried. A transaction holds a hot row for about 2–5 ms including
the synchronous commit, so one room-type-night absorbs 200–500 bookings per second,
while a hotel has at most a few hundred rooms of a type to sell. Contention is bounded by
the inventory itself, which is why hotels do not need the queueing machinery of ticket
on-sales, and why a Redis counter in front of the database would only add a second
source of truth.

### Idempotent reservations and the payment flow

A guest taps "Book", the network drops the response and the app retries, or the guest
taps twice: without protection, two reservations and two charges.

**Options for the key.** (1) A client-generated `Idempotency-Key` header stored in a
separate table with the saved response. (2) A reservation id issued by the server with
the quote and used as the reservation's primary key. (3) Deduplication on a natural key
such as guest, hotel and dates. Option 3 is wrong: it blocks legitimate identical
bookings and misses retries where the guest edited a field. **The reference picks
option 2.** The id is a ULID returned by `POST /quotes`. Because the reservation insert
and the inventory increment are in one transaction, a duplicate insert hits the
primary-key conflict before any counter changes. A concurrent duplicate blocks on the
unique index until the first transaction commits, then sees the conflict. The stored
`request_hash` detects the same id arriving with different details (422).

**Payment as a short saga.** Inventory is reserved first (`PENDING_PAYMENT`); charging
first would mean charging for rooms that may be gone. The service then calls the payment
provider with the reservation id as the provider's idempotency key, so a retried call
cannot double-charge, and moves the reservation to `CONFIRMED`. For pay-at-hotel, the
card is tokenized and verified with a zero-amount authorization; a stay months away is
charged later from the stored token, because authorizations expire within days.

**Releasing abandoned holds.** The sweeper runs every 30 seconds:
`SELECT ... WHERE status = 'PENDING_PAYMENT' AND hold_expires_at < now() FOR UPDATE
SKIP LOCKED LIMIT 500`. In the same transaction it marks those reservations `EXPIRED`
and subtracts their rooms from `total_reserved`. Payment confirmation and expiry are
both conditional transitions (`... WHERE status = 'PENDING_PAYMENT'`), so exactly one
wins. If a payment succeeds after its hold expired (a slow provider, or a crashed caller
whose result arrives by provider webhook), the service tries to re-reserve; if the rooms
are gone, it voids or refunds automatically and tells the guest.

**Why inventory and reservations share a database.** Separate Inventory and Reservation
databases turn one local transaction into a saga with compensation and reconciliation;
nothing at 30 writes/s justifies that. The outbox then gives projections and
notifications every committed change without dual writes.

### Availability search, caching and acceptable staleness

The query is: destination, dates and party size → hotels with at least one room type
that fits the party and is free on every night, ranked and priced.

**Query the inventory database directly.** 27,000 searches/s, each checking about 75
hotels × 10 room types × 3 nights, is tens of millions of row reads per second for data
that changes about 100 times per second. Replicas would not keep up.

**Put per-night availability inside the search index** as nested documents. Search
becomes one query, but every booking re-indexes a hotel document, and 36.5 million night
values make the index large and slow to update.

**Two stages: an index for slow-changing attributes, a projection for availability.**
Elasticsearch filters by geo, rating and amenities and returns up to 200 candidates in
relevance order. The Search Service checks them in batches of 50 against Redis until it
has a page of 20 available hotels, usually one or two batches. The key
`avail:{hotelId}:{yyyymm}` is a hash with fields `{roomTypeId}:{day}` holding packed
remaining rooms and lowest price; a pipelined batch of 50 `HMGET`s takes a few
milliseconds. At peak this is about 27,000 × 75 ≈ 2 million `HMGET`s per second. A 30-second result cache for
identical (destination, dates, party) queries absorbs much of it, because holiday peaks
concentrate on a few destinations and dates. The rest is spread over about 10 Redis
primaries with one replica each.

**The reference picks the two-stage design.** The projection follows the change stream
within 1–2 seconds, and staleness is acceptable in both directions. A hotel shown as
available that has just sold out fails at booking with `SOLD_OUT` and the UI offers
alternatives; this is rare because the projection lags by only a second or two. A hotel briefly shown as
sold out loses a few seconds of visibility. The cache never decides a booking. Prices
follow the same rule: search shows the projected lowest price, the quote computes the
exact price from the rate tables and locks it, and the reservation stores a snapshot.

## Key Points

```keypoints
- id: room-type-night-inventory
  title: Inventory as counts per room type and night
  description: >
    Availability is tracked as sold-versus-sellable counts per hotel, room type and night,
    not as bookings of physical rooms, which are assigned at check-in to avoid fragmentation.
  weight: 3
  signals: [sql-db]
- id: atomic-multi-night-reserve
  title: Atomic, race-free reservation of every night
  description: >
    All nights are reserved in one transaction with a conditional update, row locks or an
    equivalent compare-and-set, so two bookers cannot both take the last room and a stay is
    never partially reserved.
  weight: 3
  signals: [sql-db]
- id: idempotent-booking
  title: Idempotent reservation and payment
  description: >
    A reservation id or idempotency key, enforced by a unique constraint in the same
    transaction as the inventory change, makes retries return the original reservation;
    the same key goes to the payment provider so a card is never charged twice.
  weight: 3
- id: overbooking-allowance
  title: Controlled overbooking as configuration
  description: >
    Each room type and night carries an allowance above physical capacity, enforced by the
    same atomic check, with reporting of oversold nights so staff can relocate guests.
  weight: 2
- id: pending-hold-expiry
  title: Inventory held during payment and released on timeout
  description: >
    A pending reservation holds rooms during payment and a background job releases it after
    a timeout; confirmation and expiry are conditional transitions so only one wins.
  weight: 2
  signals: [scheduler, worker]
- id: search-off-the-primary
  title: Search served from a derived, slightly stale availability view
  description: >
    The 1,000:1 read load is served from a cache, projection or index updated
    asynchronously; seconds of staleness are fine because booking re-checks the truth.
  weight: 2
  signals: [cache, search-index, read-replica]
- id: reliable-change-events
  title: Changes published reliably to downstream consumers
  description: >
    Changes reach projections and notifications through a transactional outbox or change
    data capture, not dual writes, so consumers never miss or invent a booking.
  weight: 2
  signals: [cdc, event-stream, message-queue]
- id: right-sized-storage
  title: Right-sized, transaction-local data placement
  description: >
    About 100 row updates per second at peak fit one relational primary; inventory and
    reservations share a database (or a hotel-keyed shard) so booking stays a local
    transaction.
  weight: 1
  signals: [sql-db, sharded-db]
- id: price-snapshot
  title: Quoted price locked and snapshotted
  description: >
    The quoted price is locked briefly and stored on the reservation, so later rate
    changes do not alter what the guest agreed to pay.
  weight: 1
```

## Trade-offs and Alternatives

- **Pessimistic row locks** (`SELECT ... FOR UPDATE` in date order, then update): equally correct; one extra round trip while holding locks.
- **Optimistic concurrency with version columns:** fine at typical hotel contention; it is weaker on hot dates because conflicting writers retry instead of queueing on the row lock.
- **Per-unit booking with a range exclusion constraint** (a PostgreSQL `EXCLUDE` constraint on unit id and stay date range): better when every unit is unique and booked by name, as in vacation rentals, where overbooking does not apply.
- **A key-value or document store with conditional or transactional writes** (one item per room type and night, one transaction across the nights): valid; multi-item transactions have item limits and cost more per write.
- **Separate Inventory and Reservation services with a saga:** valid when different teams own them or inventory is shared by many sales channels; it needs reservation tokens, compensation and reconciliation.
- **An in-memory replicated projection in every search node:** the room-type-night matrix is a few hundred MB and changes about 100 times per second, so each search node can hold it in RAM, fed from the change stream. That removes the Redis hop and scales better at very high search volume.
- **Sharding by hotel from day one:** reasonable if the platform expects many more properties; the numbers here do not require it.
- **Pay-at-hotel only:** a synchronous card verification confirms the booking in one request, so the pending-hold machinery largely disappears.

## Common Mistakes

- Booking against physical room numbers at reservation time, which fragments availability and leaves no way to express overbooking.
- Checking availability and then writing in separate steps without a lock or conditional update, which double-books under concurrency.
- Reserving each night in its own transaction, leaving partial bookings when a later night is sold out.
- No idempotency key, so retries and double taps create duplicate reservations and charges.
- Charging the card before inventory is reserved, or reserving inventory with no expiry when the guest abandons payment.
- Serving search from the inventory primary, or letting the cache decide whether a booking succeeds.
- Putting inventory and reservations in separate databases and not explaining how they stay consistent.
- Over-engineering a low write rate: dozens of shards or distributed locks for 30 bookings per second.

## Follow-up Questions

- **Staff mark rooms out of service for nights that are already fully booked. What happens?** The admin update is allowed even if it leaves the row oversold. The booking predicate then rejects new reservations, and an oversold report lists affected nights and reservations so staff can relocate guests by policy, for example protecting loyalty members first.
- **The same rooms are also sold through online travel agencies. How do you stay in sync?** A channel connector consumes inventory-change events and pushes availability or per-channel allotments to each partner. Partner bookings enter through the same reservation transaction, idempotent on the partner's booking reference; allotments or a small buffer absorb push delays.
- **How would you support extending a stay?** One transaction that conditionally increments the added nights, decrements any removed nights and updates the reservation, with its own idempotency key. If any new night is unavailable, nothing changes.
- **How would you make this multi-region?** Give each hotel a home region that is the single writer for its inventory, so there are no cross-region write conflicts; route booking writes there and serve search from regional projections fed by replicated events. Failover promotes an asynchronous replica (RPO of seconds), or a cross-region consensus database gives RPO 0 at higher write latency.
- **How do you handle a wedding block of 40 rooms?** Reserve the block as one allotment reservation (rooms = 40) with a cutoff date; guests book against it, and the scheduler releases unclaimed rooms at the cutoff.
- **How would you detect counters drifting from reservations?** A nightly job sums rooms of active reservations per room type and night and compares with `total_reserved`. Drift should be zero because both change in one transaction; the job catches bugs and manual edits.
- **Rates change while a guest is on the booking page. What do they pay?** The quoted price, locked for 30 minutes, then a re-quote. The reservation's price snapshot never changes afterwards.
