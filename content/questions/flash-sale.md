---
slug: flash-sale
title: "Design a Flash Sale System"
difficulty: medium
category: commerce
tags: [inventory, high-contention, waiting-room, spike-traffic, idempotency, reservations, redis]
summary: Sell a few thousand discounted units to millions of shoppers arriving in the same second, without overselling or taking the store down.
timeLimitMinutes: 45
---

## Problem

Our e-commerce company wants to run flash sales: a limited batch of a popular product, for example a new game console, goes on sale at a steep discount at an announced time. Marketing expects millions of shoppers to be on the page when the countdown reaches zero.

Design the system that runs these sales. Shoppers should be able to try to buy the moment the sale opens, the business cannot sell more units than it has, and the regular store has to keep working during a sale.

## Clarifying Questions

- **How big is the largest sale we must handle?** Plan for 10,000 units of one SKU and about 5 million shoppers on the page at the start time. Smaller sales run many times a day.
- **How many units can one shopper buy?** One unit per account per sale.
- **Does a shopper have to pay immediately?** No. A successful click reserves a unit; the shopper then has 10 minutes to pay, otherwise the unit goes back on sale.
- **What does "fair" mean here?** Roughly first come, first served, with no advantage for bots or scripts. A lottery is not wanted for this version.
- **Can we oversell and cancel the extra orders later?** No. Overselling is a legal and reputational problem. Leaving a unit briefly unsold is acceptable.
- **Do we build checkout, payments and fulfillment?** No. A payment provider integration and an order and fulfillment service exist. You own the sale and the hand-off to them.
- **Must shoppers see the exact remaining stock?** No. A coarse indicator such as "selling fast" or "sold out" is enough.
- **Is this global?** One country, one primary cloud region, shoppers nationwide.

## Functional Requirements

- Operators create a sale: SKU, number of units, sale price, start time, per-user limit, payment window.
- Shoppers see a sale page with a countdown and a coarse status (upcoming, live, sold out).
- When the sale opens, a shopper requests a unit and is told one of: reserved (with a payment deadline), keep waiting, or sold out.
- A shopper with a reservation pays within 10 minutes; the paid order is handed to the existing order service.
- Unpaid reservations expire and their units return to the sale.
- One unit per account per sale; repeated clicks never create a second reservation.
- Shoppers can check the state of their attempt or reservation.
- Catalog browsing, search, cart, shipping and refunds (out of scope).
- Lottery or raffle-style sales (out of scope).

## Non-Functional Requirements

- **No overselling:** active (reserved, paying or paid) reservations never exceed the sale quantity, even across node failures. This needs a linearizable decrement on the inventory.
- **Spike tolerance:** absorb about 1M requests/s at the edge at the start time without cascading failures into the rest of the store.
- **Latency:** sale page p99 < 200 ms (from the CDN); reserve call p99 < 300 ms once admitted; waiting-room status fresh within 2 s.
- **Availability:** 99.99% for the sale path during the event. Under overload the system queues shoppers or answers "sold out"; it does not time out.
- **Durability:** a reservation confirmed to a shopper survives any single node failure.
- **Fairness:** arrival order (randomized among shoppers who arrived before the start), per-account limits, bot traffic filtered at the edge.
- **Isolation:** the sale runs on dedicated, pre-scaled capacity; the regular storefront is unaffected.

## Capacity Estimation

Assumptions for the flagship sale: 5M shoppers, 10,000 units, 10-minute payment window, about 85% of reservations get paid.

**Before the start.** 5M open pages each poll the sale status every 5 s: 5M / 5 s = 1M requests/s. The status must therefore be a CDN object with a 1 s TTL; with ~300 edge locations the origin sees about 300 requests/s.

**Page weight.** 5M × ~500 KB of HTML, JS and images ≈ 2.5 TB, mostly fetched in the last 5 minutes: 2.5 TB / 300 s ≈ 8 GB/s ≈ 65 Gbps. Only a CDN can serve this.

**At the start.** Late arrivals, clicks, retries, extra tabs and bots landing within ~10 s put 500k–1M requests/s on the API edge; plan for **1M requests/s**. At ~1.5 KB per request and response that is ~1.5 GB/s ≈ 12 Gbps. At ~25k requests/s per gateway instance that is ~40 instances, provisioned in advance: autoscaling reacts in minutes, the spike lasts seconds.

**Behind the waiting room.** Only 10,000 shoppers can win. The waiting room admits about 5,000 shoppers/s, so the reserve path sees at most ~5k requests/s (~10k with retries). One Redis primary runs a short Lua script at roughly 100k/s, so one shard per sale has 10–20× headroom. If ~70% of admitted shoppers click buy, the 10,000 units are reserved in about 3 s, and Postgres absorbs ~3.5k reservation inserts/s for those seconds, comfortable for one primary.

**Payments.** 8,500 payments spread over 10 minutes ≈ 15/s on average, perhaps 100/s in the first minute.

**Storage.** A reservation row is ~300 bytes: 3 MB for the flagship sale. Twenty smaller sales a day averaging 2,000 units add 40k reservations/day ≈ 15M/year ≈ 4.4 GB/year of rows. The attempt log (~200 B per click) is 5M × 200 B = 1 GB per flagship sale, kept in the warehouse.

**Memory.** Redis per sale holds a counter, at most 10,000 buyer ids (~0.5 MB) and a few returned slots. The limit is operations per second on one shard, not memory.

## API Design

```http
GET  /sales/{saleId}
  Product, price, start time. Static, CDN-cached for minutes.

GET  /sales/{saleId}/status
  { state: upcoming|live|sold_out, admittedUpTo, stockHint }. CDN-cached, 1 s TTL.

POST /sales/{saleId}/queue
  Joins the waiting room. Returns a signed ticket and a position estimate.
  Called on page load, so shoppers who arrive early already hold a ticket.

POST /sales/{saleId}/admission        { ticket }
  If the ticket's position is under admittedUpTo: returns a purchase token
  (bound to the user, valid ~2 minutes). Otherwise { admitted: false, retryAfterMs }.

POST /sales/{saleId}/reservations
  Headers: Authorization, Purchase-Token, Idempotency-Key
  201 { reservationId, expiresAt } | 409 { reason: sold_out | limit_reached }

GET  /reservations/{reservationId}
  { status: reserved|paying|paid|expired, expiresAt }

POST /reservations/{reservationId}/payment
  Starts payment with the provider; idempotent per reservation.

POST /admin/sales
  Creates a sale; inventory is loaded into Redis shortly before the start.
```

## Data Model

**Postgres (source of truth; primary plus synchronous standby).** The data is small, the invariants map onto unique constraints, and writes scale with units, not shoppers, so one primary is enough.

- `sales`: `sale_id` PK, `sku_id`, `price`, `total_units`, `per_user_limit`, `starts_at`, `payment_window_s`, `state`.
- `reservations`: `reservation_id` PK (ULID), `sale_id`, `slot_no` (0 … total_units − 1), `user_id`, `status` (reserved | paying | paid | expired), `idempotency_key`, `price`, `created_at`, `expires_at`, `payment_ref`.
  - Partial unique index on `(sale_id, slot_no)` where status is reserved, paying or paid: one active holder per unit, so at most `total_units` active reservations can exist.
  - Partial unique index on `(sale_id, user_id)` over the same statuses: the one-per-user limit.
  - Unique `(sale_id, user_id, idempotency_key)`: safe retries.
  - Partial index on `expires_at` where status = reserved: the expiry scan.
- `outbox`: `event_id`, `aggregate_id`, `type`, `payload`, written in the same transaction as each reservation change.

**Redis (the hot gate).** All keys of one sale share the hash tag `{saleId}`, so they live on one shard and a single Lua script can update them atomically:

- `stock:{saleId}`: integer, initialised to `total_units`.
- `buyers:{saleId}`: set of user ids holding an active reservation.
- `returned:{saleId}`: list of slot numbers released by expired reservations.
- `soldout:{saleId}` flag, `admitted:{saleId}` admission watermark and per-key-range join counters.

**Data warehouse:** the attempt log and sale analytics, loaded from Kafka.

## High-Level Design

**Before the sale.** An operator creates the sale in Postgres. Shortly before the start, the Flash Sale Service loads the counter into Redis, and gateways, waiting room and sale service are scaled to the forecast. The sale page and the status object come from the CDN; the Waiting Room Service is the origin for the status object.

**Joining the queue.** Every API call passes the API gateway, which runs WAF rules and bot scoring and consults the rate limiter (per account, device and IP). On page load the client calls the stateless Waiting Room Service, which returns an HMAC-signed ticket with the user id, sale id and a position key: random for shoppers who arrive before the start, so being early by a minute or a millisecond makes no difference, and the arrival time for later arrivals. Nothing is stored per ticket; instances only add their joins to per-key-range counters in Redis every 100 ms, which tell the Admission Controller how far to move the watermark to admit about 5,000 shoppers.

**Admission.** The Admission Controller, one leader-elected process per sale, advances the watermark `admitted` in Redis at a fixed pace (about 5,000 shoppers/s) while units remain, and stops when the counter is zero and no slots have been returned. Clients poll the CDN status object; once their position is under the watermark, the Waiting Room Service exchanges their ticket for a purchase token.

**Reserving.** The Flash Sale Service validates the purchase token and runs one Lua script on Redis: reject if the user is in `buyers`; otherwise pop a slot from `returned`, or, if stock remains, `DECR stock` and use the new value as the slot number; add the user to `buyers`; set `soldout` when the last slot goes; return the slot or "sold out". The service then inserts the reservation and its outbox row into Postgres in one transaction and answers 201 only after the commit. Each instance caches the sold-out flag in memory (refreshed every 100 ms), so after sell-out requests are answered without touching Redis. Every attempt is also published asynchronously to Kafka.

**Paying.** The Checkout Service moves the reservation from `reserved` to `paying` and creates a payment with the external provider, using the reservation id as the idempotency key. The provider's webhook marks it `paid`.

**Expiry and events.** The Expiry Worker scans Postgres every second for `reserved` rows past `expires_at`, marks them `expired`, removes the user from `buyers`, pushes the slot onto `returned` and clears `soldout`, which lets the Admission Controller admit another small wave. An outbox relay publishes reservation events to Kafka `sale-events`. The existing Order and Fulfillment service consumes paid reservations, the Notification Service sends "two minutes left to pay" reminders and outcomes, and the warehouse loads attempts and sale analytics.

```graph
title: Flash sale reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Web / Mobile
  - id: cdn
    type: cdn
    label: "CDN: sale page + status"
    note: status object, 1 s TTL
  - id: gateway
    type: api-gateway
    label: API Gateway + WAF / bot scoring
  - id: ratelimit
    type: rate-limiter
    label: Rate limiter (user / device / IP)
  - id: waiting
    type: service
    label: Waiting Room Service
    note: stateless signed tickets
  - id: admission
    type: scheduler
    label: Admission Controller
    note: leader-elected, one per sale
  - id: sale
    type: app-server
    label: Flash Sale Service
    note: pre-scaled, sold-out flag in memory
  - id: redis
    type: cache
    label: "Redis: stock, buyers, watermark"
  - id: pg
    type: sql-db
    label: "Postgres: sales, reservations"
    note: unique (sale, slot) and (sale, user)
  - id: kafka
    type: event-stream
    label: "Kafka: sale-events"
  - id: expiry
    type: worker
    label: Expiry Worker
  - id: checkout
    type: service
    label: Checkout Service
  - id: psp
    type: third-party-api
    label: Payment Provider
  - id: orders
    type: service
    label: Order & Fulfillment (existing)
  - id: notify
    type: notification-service
    label: Notification Service
  - id: warehouse
    type: data-warehouse
    label: "Warehouse: attempt log"
edges:
  - from: client
    to: cdn
    label: page, status polls
  - from: client
    to: gateway
    label: join, admit, reserve, pay
  - from: cdn
    to: waiting
    label: status origin
  - from: gateway
    to: ratelimit
    label: per user / device / IP
  - from: gateway
    to: waiting
    label: tickets, tokens
  - from: gateway
    to: sale
    label: reserve
  - from: gateway
    to: checkout
    label: pay
  - from: waiting
    to: redis
    label: watermark, join counts
  - from: admission
    to: redis
    label: read stock, set watermark
  - from: sale
    to: redis
    label: "Lua: check + DECR"
  - from: sale
    to: pg
    label: insert reservation
  - from: sale
    to: kafka
    label: attempt log
    style: dashed
  - from: checkout
    to: pg
    label: reserved → paying → paid
  - from: checkout
    to: psp
    label: charge (idempotent)
  - from: psp
    to: checkout
    label: webhook
    style: dashed
  - from: expiry
    to: pg
    label: expire unpaid
    style: dashed
  - from: expiry
    to: redis
    label: return slot
    style: dashed
  - from: pg
    to: kafka
    label: outbox relay
    style: dashed
  - from: kafka
    to: orders
    label: paid reservations
    style: dashed
  - from: kafka
    to: notify
    label: reminders, outcomes
    style: dashed
  - from: kafka
    to: warehouse
    label: attempts, analytics
    style: dashed
```

## Deep Dives

### Never overselling: where the decrement happens

Thousands of requests per second compete for one counter. Reading stock and then writing the new value in application code oversells, because two requests read the same value. The decrement must be one atomic step:

- **Conditional update in the database.** `UPDATE inventory SET remaining = remaining - 1 WHERE sale_id = $1 AND remaining > 0`, then check the affected row count. Correct and simple, but every request locks the same row until commit. With a synchronous commit of 1–2 ms, the row sustains roughly 500–1,000 updates/s; beyond that, lock queues and connection pools collapse. It works only behind something that caps the flow to that rate.
- **Atomic gate in memory, then a durable write.** A single-threaded Redis shard executes check-and-decrement atomically at ~100k/s, and only winners continue to the database, so database writes are bounded by the number of units. The weakness: Redis replication is asynchronous, so a failover can lose the last few decrements and the new primary would hand those units out again.
- **Serialize through a log.** Every request goes onto a Kafka partition for the sale; one consumer decrements an in-memory counter in order, and clients poll for their outcome. Strict ordering without locks, but every losing request still costs a durable message and every shopper waits for a round trip through the log.

The reference uses the in-memory gate with a database backstop. The Lua script hands out *slot numbers*, not just yes or no: `DECR` on a counter that starts at 10,000 returns each value from 9,999 down to 0 exactly once, and expired slots are re-issued from the `returned` list. The reservation insert carries the slot, and the partial unique index on `(sale_id, slot_no)` makes it impossible for Postgres to hold more than 10,000 active reservations, whatever Redis does. After a failover, a re-issued slot fails the insert with a unique violation, and the shopper gets "try again" instead of a duplicate unit. Running `WAIT 1` after the script narrows the loss window but cannot close it, which is why the constraint is still needed.

A reconciler job in the Expiry Worker rebuilds Redis from Postgres after any failover: free slots are those in 0 … 9,999 without an active reservation, so it pauses admission, sets the counter to 0, loads the free slots into `returned` and rebuilds `buyers`. Run every minute during the sale, the same comparison recovers slots leaked by an instance that crashed between the Redis step and the insert. The worst case is a few units unsold for a minute, which the requirements accept.

### Surviving the spike: the funnel and the waiting room

99.8% of shoppers will not get a unit, so their requests must be answered as cheaply and as early as possible. Each layer removes load before the next:

| Layer | Load it sees | What it removes |
|---|---|---|
| CDN | ~1M polls/s plus page assets | page loads and status polls |
| Gateway WAF, bot scoring, rate limiter | up to ~1M requests/s | bots, scripted bursts, excess requests per account |
| Waiting room | joins and admission checks, stateless | everyone above the admission rate |
| Sold-out flag in service memory | ≤ ~10k requests/s | all requests after sell-out |
| Redis Lua script | ≤ ~10k scripts/s | losers while stock remains |
| Postgres | ~10,000 inserts in total | nothing; only winners arrive |

Options for controlling the flood itself:

- **Rate limiting only.** Excess requests get 429. Cheap, but arbitrary: whoever's retry lands in a free moment wins, which rewards scripts that retry fastest and creates retry storms.
- **A persistent FIFO queue.** Every click is written to a queue with an exact position. Ordering is precise, but writing millions of entries in seconds to a central queue recreates the hot spot, and positions need a central counter.
- **Signed tickets plus a watermark (reference).** Joining costs one HMAC signature, polling is a CDN hit, and the only shared state is one number per sale. Randomizing pre-start positions removes the incentive to fire requests at the exact millisecond.

The Admission Controller admits about 1.3–1.5× the remaining stock, because some admitted shoppers never click buy, never faster than backend capacity. It stops at sell-out and admits another small wave when expired reservations return units, so waiting shoppers see "sold out, units may return" instead of an error. Tickets and purchase tokens are bound to the user and sale, so sharing them gains nothing. Bot defence beyond the WAF: verified, aged accounts, device fingerprinting, and challenges at join time, minutes before the start and off the critical second.

### The hot inventory key at larger scale

With admission at 5k/s, one Redis shard per sale is plenty. For a 1M-unit sale, or a sale without a waiting room, one key becomes the ceiling: one thread, roughly 100k scripts/s.

- **Bucketed stock.** Split the units into, say, 32 buckets on different shards (hash tags `{saleId:b07}`), each with its own counter and disjoint slot range. A shopper goes to bucket `hash(user_id) mod 32` and, if it is empty, tries a few others before getting "sold out". Throughput scales with the bucket count; the last units sell slightly out of arrival order, and the Postgres unique index still enforces the per-user limit across buckets.
- **Per-instance leases.** Each service instance claims batches of, say, 50 slots and hands them out from memory. This removes almost all Redis traffic, but strands units on slow or crashed instances and still needs a shared per-user check.

The reference keeps one shard per sale and switches to buckets only when a sale's planned admission rate exceeds about a third of one shard's capacity.

### Reservation lifecycle: expiry, payment races and idempotency

States: `reserved → paying → paid`, `reserved → expired`, and `paying → expired` when a payment fails or times out.

Options for expiry: Redis key TTLs with keyspace notifications are precise but fire-and-forget, so a disconnected subscriber loses them and the unit never returns; a delayed message per reservation is durable but duplicates state that must stay in step with payments; the reference scans Postgres, where a partial index on `expires_at` makes a once-per-second scan trivial and restart-safe.

The race that matters is a shopper paying at 9:59 while the worker expires at 10:00. Both sides use conditional transitions: Checkout runs `UPDATE ... SET status = 'paying' WHERE id = $1 AND status = 'reserved' AND expires_at > now()`, and the worker runs `UPDATE ... SET status = 'expired' WHERE status = 'reserved' AND expires_at < now()`. At most one can succeed. A `paying` row gets a hard deadline five minutes after `expires_at`; past it, the worker asks the provider for the payment's status before expiring the row. If a success webhook arrives for an already expired reservation, Checkout issues an automatic refund.

Idempotency covers each hop. A retried reserve call fails the script's buyer check, so the service finds the existing row by the unique idempotency key and returns the same reservation. The payment uses the reservation id as the provider's idempotency key, so a double submit never charges twice, and webhooks are de-duplicated by event id. Slots are returned after the expiry commit; if the worker dies in between, the reconciler returns them. Returning a slot twice is safe: the second holder's insert fails on the unique index.

## Key Points

```keypoints
- id: atomic-inventory-decrement
  title: Atomic, capped inventory decrement that cannot oversell
  description: >
    Stock is taken with an atomic check-and-decrement (in-memory script, conditional
    update or a single serialized consumer), never read-then-write, and a durable store
    enforces the hard cap so a cache failover cannot cause overselling.
  weight: 3
  signals: [cache, sql-db, kv-store]
- id: early-load-shedding
  title: Shed the spike before it reaches the inventory
  description: >
    Static page and status come from a CDN, bots and excess requests are filtered at the
    edge, and requests after sell-out are rejected from a cached flag, so the inventory
    store sees a small fraction of the ~1M requests/s.
  weight: 3
  signals: [cdn, rate-limiter, api-gateway]
- id: reserve-then-pay
  title: Reservation with timeout and stock release
  description: >
    A click reserves a unit with a payment deadline; unpaid reservations expire through a
    durable mechanism and their units return to the pool, and the payment-versus-expiry
    race is resolved with conditional state transitions.
  weight: 3
  signals: [worker, scheduler]
- id: admission-control
  title: Paced admission through a waiting room or queue
  description: >
    A virtual waiting room or request queue turns the burst into a paced flow sized to
    remaining stock and backend capacity, defines a fair order, and replaces blind retries
    with cheap polling.
  weight: 2
  signals: [message-queue]
- id: idempotency-and-limits
  title: Idempotent requests and per-user limits
  description: >
    Retries and double clicks return the original result, one active reservation per user
    is enforced atomically and backed by a unique constraint, and payments use an
    idempotency key so nobody is charged twice.
  weight: 2
- id: isolation-and-prescaling
  title: Isolated, pre-scaled sale capacity
  description: >
    The sale path runs on dedicated instances and stores provisioned before the start,
    because autoscaling is too slow for a spike that peaks within seconds, so the regular
    store keeps working.
  weight: 2
- id: hot-key-ceiling
  title: Awareness of the single hot inventory key
  description: >
    Recognizes that one counter is a throughput ceiling and either bounds the load on it
    (admission pacing) or splits it (stock buckets, per-instance leases) for larger sales.
  weight: 2
- id: bot-mitigation
  title: Bot mitigation and fair ordering
  description: >
    Per-account, device and IP limits, verified accounts, tokens bound to the user, and an
    ordering rule (randomized early arrivals or strict FIFO) keep scripts from taking the
    stock.
  weight: 2
  signals: [rate-limiter, api-gateway]
- id: async-downstream
  title: Asynchronous hand-off to orders, notifications and analytics
  description: >
    Reservation and payment outcomes are published as events (outbox or CDC) so
    fulfilment, notifications and analytics stay off the critical path.
  weight: 1
  signals: [event-stream, message-queue, notification-service]
```

## Trade-offs and Alternatives

- **Database-only conditional update.** A single `UPDATE ... WHERE remaining > 0` with no Redis is a valid design for small sales (hundreds of units, tens of thousands of shoppers) or when a waiting room caps the reserve rate below about 1k/s. It is simpler: one store, nothing to reconcile.
- **Queue-first ordering.** All admitted requests go onto a Kafka or RabbitMQ partition per sale; a consumer decrements and creates reservations; clients poll for the result. Better when strict arrival order matters more than latency, or when the number of winners is so large that synchronous inserts become the bottleneck.
- **Async order creation after the Redis gate.** Reply "reserved, confirming" and write to the database from a queue. Lower latency at very high winner counts, at the cost of a window in which a reservation exists only in Redis and the queue.
- **Lottery or raffle.** A registration window followed by a random draw removes the spike entirely and is fairer when demand exceeds supply 100× or more; right when the business accepts the product change.
- **Managed edge waiting room.** Buying a CDN's waiting room product instead of building one is reasonable for most companies; the rest of the design is unchanged.
- **Key-value store with conditional writes.** DynamoDB-style conditional decrements can replace Redis plus Postgres, but one partition key accepts only about 1,000 writes/s, so the stock must be split into buckets from the start.
- **Push instead of polling.** WebSockets or SSE notify admitted shoppers instantly; valid, but 5M open connections cost far more than CDN-cached polls.

## Common Mistakes

- Checking stock with a read and then writing it back, or expecting `SELECT ... FOR UPDATE` on one row to carry a million requests per second.
- Treating Redis as the only record of sold units, with no durable cap and no reconciliation, so a failover oversells.
- Relying on autoscaling for a spike that peaks seconds after the start.
- Answering overload with bare 429s and no retry guidance, which causes retry storms and rewards bots.
- Forgetting reservation expiry, or expiring reservations without handling the payment that completes at the deadline.
- No idempotency on reserve or payment, so double clicks create two reservations or two charges.
- Sharing the main store's database or cache with the sale, so the sale takes the store down.

## Follow-up Questions

- **What happens if the Redis primary fails mid-sale?** The replica is promoted within seconds and may have lost the last few decrements. Re-issued slots fail on the Postgres unique index, so nothing is oversold, and admission pauses while the reconciler rebuilds Redis from Postgres.
- **How would you allow up to 3 units per user?** Replace the buyer set with a hash of user → count, checked and incremented in the same script, and give each unit its own slot. In Postgres, keep a per-user purchase row with `quantity <= 3` and update it in the same transaction as the reservation.
- **How do you prepare for the event?** Load test a synthetic sale at 1.5× the forecast, pre-warm the CDN and load balancers, rehearse a Redis failover, freeze deploys, and keep a kill switch that holds everyone in the waiting room.
- **How do you stop one person using 500 accounts?** Require account age and a verified phone to join, fingerprint devices and payment instruments, limit per card and shipping address at checkout, and cancel orders linked to detected rings after the sale.
- **How would you show remaining stock?** The Admission Controller writes a rounded stock hint to Redis once per second, and the CDN-served status object carries it; never an exact live count.
- **What if the payment provider is down during the sale?** Pause the payment clock for the whole sale by extending `expires_at` on active reservations, show a "payment delayed" message, and fail over to a secondary provider if one is integrated.
- **How would this work across several regions?** Keep the inventory gate and database in one home region, because one authoritative counter is what prevents overselling; serve pages, status and tickets from the edge everywhere. Splitting stock per region strands units where demand is lower.
