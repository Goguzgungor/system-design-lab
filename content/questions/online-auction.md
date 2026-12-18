---
slug: online-auction
title: "Design an Online Auction (eBay)"
difficulty: medium
category: commerce
tags: [bidding, concurrency, proxy-bidding, real-time, scheduling, sharding, websockets]
summary: Let millions of buyers bid on timed auctions with proxy bidding, live price updates and auctions that close exactly on time.
timeLimitMinutes: 45
---

## Problem

We want to build an online auction marketplace. Sellers list an item with a starting price and a duration; buyers bid on it, and when time runs out the highest bidder wins and goes on to pay.

Buyers following an item expect to see the price move as others bid, and they want to know when they have been outbid. Many auctions are quiet for days and then get a burst of bids in their final seconds.

Design the bidding system and what it needs around it.

## Clarifying Questions

- **What kind of auction?** Ascending-price auctions with a fixed end time. Bidders enter the most they are willing to pay and the system bids for them in increments (proxy bidding). Sellers may set a hidden reserve price.
- **What scale?** About 50 million active auctions at any time, 7 days long on average, roughly 70 million bids and 2 billion item page views per day.
- **How hot can one auction get?** A popular item can get around 100 bids per second in its last seconds and have 100,000 people watching the page.
- **Does the end time ever move?** No, assume a hard close at the listed time. We can discuss extensions later.
- **Do buyers need live updates?** Yes. Viewers of an item should see a new price within a second or two, and an outbid bidder should get a push notification.
- **Is payment in scope?** Only the hand-off: when an auction ends with a winner, create a checkout in the existing payments system.
- **What about search?** Buyers must find listings by keyword and category and sort by "ending soonest"; ranking quality is not the focus.
- **Can bids be retracted?** Not in this design; accepted bids are binding.

## Functional Requirements

- Sellers create listings: title, description, photos, category, starting price, optional reserve price, start time and duration.
- Buyers view an item: current price, bid count, time left, whether they lead, and bid history with masked bidder names.
- Buyers bid by entering a maximum; the system raises their bid automatically up to that maximum (proxy bidding) using a price-bracket increment table.
- Viewers get live price and bid-count updates; bidders get outbid, winning and result notifications; watchers get "ending soon" reminders.
- Auctions close at their end time; if the reserve is met, the winner is handed to checkout; the seller sees the result.
- Search and browse listings by keyword, category and end time.
- Payments, shipping, seller ratings, Buy It Now and fraud scoring (out of scope).

## Non-Functional Requirements

- **Bid correctness:** bids on one auction are processed in a single total order, with the same outcome as if they ran one at a time. No accepted bid is ever lost (RPO 0 for bids).
- **No late bids:** a bid processed after the end time is rejected, judged by one authoritative clock per auction.
- **Latency:** bid placement p99 < 300 ms; item page p99 < 200 ms; live updates reach viewers within 2 s (p99).
- **Availability:** 99.99% for bidding and item pages; search and notifications may degrade independently.
- **Close timeliness:** winners determined and notified within 10 s of the end time.
- **Scale:** 50M active auctions, ~4k bids/s peak overall, ~100 bids/s on one hot auction, ~70k page views/s peak, 5M concurrent live viewers.

## Capacity Estimation

**Listings.** 50M active ÷ 7 days ≈ 7.1M new listings/day ≈ 83/s (peak ~250/s). At ~4 KB of text and attributes each: 7.1M × 4 KB ≈ 28 GB/day ≈ 10 TB/year.

**Photos.** ~6 photos per listing at ~400 KB across all renditions: 7.1M × 2.4 MB ≈ 17 TB/day ≈ 6 PB/year, in object storage behind a CDN, with old images tiered to colder storage.

**Bids.** 70M/day ÷ 86,400 s ≈ 810 bids/s on average. End times cluster in the evening, so peak ≈ 5× ≈ 4k bids/s. A bid row is ~150 bytes: 70M × 150 B ≈ 10.5 GB/day ≈ 3.8 TB/year before replication.

**Reads.** 2B page views/day ≈ 23k/s on average, ~70k/s at peak. Listing text and photos can be cached for minutes; only a ~200-byte price block changes.

**Hot-state cache.** Price, bid count, end time and masked leader for all active auctions: 50M × 200 B = 10 GB. Adding listing documents for the 5M most-viewed items (5M × 4 KB = 20 GB) gives ~30 GB, a small Redis cluster.

**One hot auction.** A bid is one transaction: lock the auction row, insert the bid, update the state, commit with a synchronous standby. That holds the row lock for ~3–5 ms, so one auction sustains ~200–300 bids/s, 2–3× the 100 bids/s target.

**Live updates.** 5M WebSocket connections at ~50k per node ≈ 100 nodes. Unthrottled, a hot auction with 100k viewers and 100 bids/s means 10M messages/s; coalescing to at most 2 updates/s per auction cuts that to 200k messages/s, ~2k/s per node.

**Closes.** 7.1M auctions end per day ≈ 82/s; with evening clustering, ~800/s in the peak minutes.

**Sharding.** Write rates are modest; size drives sharding. Active listings plus 90 days of ended ones (50M + 640M listings × 4 KB ≈ 2.8 TB) plus 90 days of bids (~1 TB) is ~4 TB of hot data: 16 shards of ~250 GB, each a primary with a synchronous standby, behind 1,024 logical partitions so shards can be split and rebalanced later. Older auctions move to an archive store.

## API Design

```http
POST /listings
  Seller creates an auction; returns listingId and pre-signed photo upload URLs.

GET  /listings/{listingId}
  Listing details plus { currentPrice, bidCount, endsAt, leaderMasked, reserveMet, youLead }.

GET  /listings/{listingId}/bids?cursor=
  Bid history, newest first, bidder names masked.

POST /listings/{listingId}/bids
  Headers: Authorization, Idempotency-Key
  Body: { maxAmount: "125.00", currency: "USD" }
  200 { status: leading | outbid, currentPrice, yourMax, bidCount }
  409 { reason: auction_ended | below_minimum | seller_cannot_bid }
  "outbid" means the bid was recorded but an existing higher maximum beat it at once.

POST /listings/{listingId}/watch
GET  /search?q=&category=&sort=ending_soon&cursor=
GET  /users/me/bids?status=active|won|lost

WS   /live
  Client sends { subscribe: [listingId, ...] };
  server pushes { listingId, currentPrice, bidCount, endsAt, seq }.
```

## Data Model

**Sharded Postgres, partitioned by `listing_id`.** A listing, its auction state and all its bids live on one shard, so a bid is a single-shard ACID transaction. Transactions and constraints matter here (money, ordering), and the write rate fits a handful of relational shards.

- `listings`: `listing_id` PK (64-bit time-ordered id), `seller_id`, `title`, `description`, `category_id`, `photo_keys[]`, `start_price`, `reserve_price` (hidden), `currency`, `starts_at`, `ends_at`, `status` (scheduled | active | ended_sold | ended_unsold | cancelled). Index `(status, ends_at)` for the closer.
- `auction_state` (one row per listing): `listing_id` PK, `current_price`, `leader_id`, `leader_max` (never exposed), `bid_count`, `ends_at`, `version`.
- `bids`: PK `(listing_id, bid_seq)`, `bidder_id`, `max_amount`, `price_after`, `outcome` (leading | outbid | raised_max), `processed_at`, `idempotency_key`; unique `(listing_id, bidder_id, idempotency_key)`.
- `outbox`: `BidPlaced`, `Outbid`, `EndingSoon` and `AuctionEnded` events, written in the same transaction as the change.

**Redis:** `state:{listingId}` snapshot (price, bid count, end time, masked leader, `version`) and cached listing documents.

**Cassandra (wide-column):** `watchers_by_listing` (partition `listing_id`), `watchlist_by_user` and `bids_by_user` (partition `user_id`). These are per-user and fan-out access patterns that would need scatter-gather on shards keyed by listing.

**OpenSearch:** listing documents (title, category, price, `ends_at`) for search and "ending soon" sorting.

**Object storage:** original photos and renditions, served through the CDN.

## High-Level Design

**Listing.** The seller's client calls the Listing Service through the API gateway (authentication, per-user rate limits). The service writes the listing and an initial `auction_state` row to the listing's shard and returns pre-signed URLs, so photos upload straight to object storage. Watch requests and "my bids" reads go from the Listing Service to Cassandra.

**Viewing.** Photos and static assets come from the CDN, with object storage as its origin. The item page calls the Listing Service, which reads listing text and the price snapshot from Redis (falling back to the shard) and serves search queries from OpenSearch. The page then opens a WebSocket to the Live Update Gateway and subscribes to the item.

**Bidding.** The Bid Service receives `POST /bids` and first checks the Redis snapshot. An auction's price only rises, so a stale snapshot can only understate it: a bid below the cached minimum next bid is certainly too low and is rejected without touching the database. Otherwise the service opens a transaction on the listing's shard: `SELECT ... FOR UPDATE` on `auction_state`, check status and end time against the database clock, apply the proxy-bidding rules, insert the bid, update the state, write an outbox event, commit (synchronously replicated), and reply.

**Propagation.** An outbox relay (CDC on each shard) publishes events to Kafka `auction-events`, partitioned by `listing_id` so each auction's events stay ordered. Consumers refresh the Redis snapshot (ignoring events whose `version` is older than the cached one), push updates through the Live Update Gateway, send outbid and won notifications through the Notification Service, maintain `bids_by_user` in Cassandra, update OpenSearch in batches, and pass `AuctionEnded` to Checkout.

**Closing.** Auction Closer workers, one leader per shard, query `status = 'active' AND ends_at <= now()` every second and close each due auction in its own transaction: lock `auction_state`, set the status to sold or unsold based on the reserve, write `AuctionEnded` to the outbox. The same workers flip scheduled listings to active at `starts_at` and emit `EndingSoon` events one hour and again ten minutes before the end; the Notification Service looks up watchers in Cassandra.

```graph
title: Online auction reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Web / Mobile
  - id: cdn
    type: cdn
    label: "CDN: photos, static assets"
  - id: gateway
    type: api-gateway
    label: API Gateway (auth, rate limits)
  - id: listing
    type: service
    label: Listing Service
  - id: bid
    type: service
    label: Bid Service (proxy bidding)
    note: row-locked bid transaction
  - id: redis
    type: cache
    label: "Redis: price snapshots, listings"
  - id: shards
    type: sharded-db
    label: Postgres shards by listing_id
    note: listings, auction_state, bids
  - id: photos
    type: object-storage
    label: "Object storage: photos"
  - id: kafka
    type: event-stream
    label: "Kafka: auction-events"
    note: partitioned by listing_id
  - id: closer
    type: scheduler
    label: Auction Closer (per shard)
  - id: live
    type: websocket-server
    label: Live Update Gateway
    note: coalesce to 2 updates/s
  - id: notify
    type: notification-service
    label: Notification Service
  - id: cassandra
    type: wide-column-db
    label: "Cassandra: watchers, bids by user"
  - id: search
    type: search-index
    label: "OpenSearch: listings"
  - id: checkout
    type: service
    label: Checkout (existing)
edges:
  - from: client
    to: cdn
    label: photos, static
  - from: client
    to: gateway
    label: HTTPS
  - from: client
    to: live
    label: WebSocket subscribe
  - from: client
    to: photos
    label: pre-signed upload
  - from: cdn
    to: photos
    label: origin
  - from: gateway
    to: listing
  - from: gateway
    to: bid
  - from: listing
    to: redis
    label: listing + price
  - from: listing
    to: shards
    label: create, read
  - from: listing
    to: search
    label: search queries
  - from: listing
    to: cassandra
    label: watch lists, my bids
  - from: bid
    to: redis
    label: minimum-bid pre-check
  - from: bid
    to: shards
    label: bid transaction
  - from: closer
    to: shards
    label: close due auctions
  - from: shards
    to: kafka
    label: outbox relay (CDC)
    style: dashed
  - from: kafka
    to: redis
    label: snapshot refresh
    style: dashed
  - from: kafka
    to: live
    label: price updates
    style: dashed
  - from: kafka
    to: notify
    label: outbid, won, ending soon
    style: dashed
  - from: kafka
    to: cassandra
    label: bids by user
    style: dashed
  - from: kafka
    to: search
    label: batched index updates
    style: dashed
  - from: kafka
    to: checkout
    label: AuctionEnded
    style: dashed
  - from: notify
    to: cassandra
    label: watcher lookup
```

## Deep Dives

### Concurrent bids on one auction

Two bidders submitting at the same moment must not both become the leader, and neither bid may be lost. The proxy-bidding computation reads the leader's hidden maximum and writes a new price, so the whole read-compute-write must be one critical section per auction.

- **Optimistic concurrency.** Read the state with its `version`, compute, then `UPDATE ... WHERE version = $v`, retrying on conflict. Ideal for the quiet majority of auctions. At 100 bids/s on one row a large share of attempts conflict (a 3–5 ms read-compute-write window sees another bid 25–40% of the time), retries multiply the load, and tail latency grows exactly in the final seconds that matter.
- **Pessimistic row lock in a single-shard transaction (reference).** `SELECT ... FOR UPDATE` on `auction_state` queues bidders at the database. Each transaction holds the lock for ~3–5 ms, giving 200–300 bids/s per auction with predictable latency and durability from the synchronous standby. The transaction must stay short: no calls to other services while holding the lock; the proxy computation is pure arithmetic on the locked row, and can run in a stored procedure to save a round trip.
- **Single writer per auction.** Route every bid for a listing to one owner, such as a consumer of a Kafka partition keyed by `listing_id` or an actor with a replicated log. The owner keeps state in memory and handles thousands of bids per second per auction. The cost is request-reply over an asynchronous log, ownership hand-off on failure, and a durable log write before every acknowledgement.

The reference takes the row lock, which meets 100 bids/s with headroom using the database the system already needs. Two measures keep pressure off the lock. The Redis pre-check rejects bids below the cached minimum; because prices only rise, it never rejects a valid bid, and the database re-checks whatever passes. A per-user limit per auction (e.g. 5 bids per 10 s) stops scripted bursts. Each bid carries an `Idempotency-Key`; a mobile retry after a timeout finds the stored bid through the unique index and gets the original outcome instead of a duplicate bid and duplicate notifications.

### Proxy bidding and increments

The auction row holds the current price `P`, the leader `L` and the leader's hidden maximum `X`. The increment `inc(p)` comes from a price-bracket table, for example:

| Current price | Increment |
|---|---|
| under $5 | $0.25 |
| $5 – $24.99 | $0.50 |
| $25 – $99.99 | $1.00 |
| $100 – $249.99 | $2.50 |
| $250 – $999.99 | $10.00 |
| $1,000 and above | $25.00 |

For a new maximum `M` from bidder `B`, inside the locked transaction:

1. Reject if the auction is not active, the end time has passed, or `B` is the seller.
2. If there is no leader yet: `M` must be at least the start price; `B` leads and `P` stays at the start price.
3. If `B` is already the leader: raise `X` to `M`; the price does not move.
4. Otherwise `M` must be at least `P + inc(P)`.
5. If `M > X`: `B` leads, `P = min(M, X + inc(X))`, and the old leader is outbid.
6. If `M ≤ X`: the leader keeps the lead and `P = min(X, M + inc(M))`; `B` is outbid at once. A tie goes to the earlier bid.
7. Reserve: if the leader's maximum reaches the reserve while `P` is below it, `P` jumps to the reserve.

Example: `P` = $50, A leads with `X` = $80. B bids $70: A stays ahead and `P` = min(80, 71) = $71. C bids $100: C leads and `P` = min(100, 81) = $81; A gets an outbid notification.

Two consequences for the design. The leader's maximum is a secret: it lives only in the locked row and the bid table, never in the Redis snapshot, events or API responses. And one bid can change two parties' state, so a single transaction may produce two notifications (the outbid previous leader and the new bidder's confirmation).

### Closing auctions on time

Two separate concerns: correctness (no bid accepted after the end) and timeliness (winner within 10 s), at up to ~800 closes/s with many auctions ending in the same second.

Correctness comes from the bid transaction itself, not from the closer. After taking the row lock, the transaction compares `ends_at` with the database clock read at that moment (`clock_timestamp()`, not the transaction's start time, because the bid may have waited for the lock). The close transaction takes the same lock, so a bid and the close are strictly ordered: either the bid commits first and counts, or it sees the ended status. Application-server clocks never decide. The published rule is that the time a bid is processed decides, not the time the user clicked.

Options for timeliness:

- **Indexed scan per shard (reference).** Each closer leader runs `WHERE status = 'active' AND ends_at <= now() ORDER BY ends_at LIMIT 500` every second. Peak 800 closes/s across 16 shards is ~50 per shard per second, which is trivial. State stays in the database, so restarts and failovers lose nothing.
- **Timer queue.** A Redis sorted set scored by `ends_at`, or a delayed-message queue, fires each close precisely. It is cheap, but duplicates state that must follow listing edits and cancellations, and an in-memory timer store can lose entries.
- **Durable workflow per auction.** A workflow engine timer per auction is elegant when the post-close flow is long (payment reminders, second-chance offers), but 50M concurrent workflows is a heavy footprint for a timer.

Closing is idempotent because the close transaction requires `status = 'active'`; a duplicate closer after a leader change does nothing. `AuctionEnded` leaves through the outbox at least once, and Checkout de-duplicates on `listing_id`. Sniping is limited by proxy bidding: a last-second bid only wins against bidders who did not enter their true maximum.

### Live price updates to many viewers

- **Short polling.** Clients poll a price endpoint every 2 s. With a 1 s CDN TTL per listing this works, but 5M viewers generate 2.5M requests/s, mostly unchanged answers, and updates arrive up to 3 s late.
- **Server-Sent Events.** One-way server push over HTTP; simple and a good fit, since updates flow only to the client.
- **WebSockets (reference; SSE is equally valid).** A persistent connection that also carries per-user messages such as "you were outbid" while the page is open.

Fan-out: each Live Update Gateway node holds ~50k connections and a local map from `listing_id` to its connections. Every node consumes the whole `auction-events` topic, which at 4k events/s × ~300 bytes is only ~1.2 MB/s, and drops events for listings none of its clients watch. That avoids a routing registry and its consistency problems; a registry (or pub/sub channel per listing) becomes worthwhile only if the event rate grows by orders of magnitude. Each node coalesces per listing, sending at most one update every 500 ms with the latest state, and `seq` lets clients discard out-of-order messages. On reconnect the client re-fetches the price block and resubscribes; missed intermediate prices do not matter because only the latest one is shown. The countdown runs on the client from `endsAt` and a server-time offset measured at page load, so the server never pushes ticks.

## Key Points

```keypoints
- id: serialized-bids-per-auction
  title: Bids on one auction are serialized atomically
  description: >
    Concurrent bids on the same item cannot both win or overwrite each other: a row
    lock, conditional update or single writer per auction orders them, with the
    proxy-bid computation inside that critical section.
  weight: 3
  signals: [sharded-db, sql-db]
- id: on-time-close
  title: Auctions close on time with no late bids
  description: >
    The end-time check is part of the bid's atomic step using one authoritative clock,
    and a durable, idempotent mechanism (indexed scan, timer queue or workflow) finalizes
    hundreds of auctions per second and hands winners to checkout.
  weight: 3
  signals: [scheduler, worker, workflow-engine]
- id: live-update-fanout
  title: Real-time price updates with bounded fan-out
  description: >
    Viewers get pushed or short-polled updates within about 2 s, coalesced per auction so
    a hot item with 100k viewers does not generate millions of messages per second.
  weight: 3
  signals: [websocket-server, event-stream, message-queue]
- id: proxy-bidding-rules
  title: Correct proxy bidding and increments
  description: >
    Bidders submit a hidden maximum; the price becomes one increment above the
    second-highest maximum, capped at the leader's maximum, ties go to the earlier bid,
    the reserve is honoured, and the maximum is never exposed.
  weight: 2
- id: durable-idempotent-bids
  title: Durable, idempotent bid acceptance
  description: >
    A bid is acknowledged only after a replicated commit, and a retry with the same
    idempotency key returns the original outcome instead of placing another bid.
  weight: 2
- id: partition-by-listing
  title: Data partitioned by listing
  description: >
    Listing, auction state and bids share a partition key, so a bid is a single-partition
    transaction; partitions scale storage and writes without cross-shard coordination.
  weight: 2
  signals: [sharded-db]
- id: read-path-caching
  title: Cached read path for item pages
  description: >
    Listing content and a price snapshot are cached and photos come from object storage
    via a CDN, so ~70k page views/s stay off the bid database; since prices only rise, a
    stale cache can safely pre-reject bids that are too low.
  weight: 2
  signals: [cache, cdn, object-storage]
- id: event-driven-side-effects
  title: Reliable events for notifications, search and checkout
  description: >
    Bid and close events leave the transaction through an outbox or CDC into a log, and
    consumers send notifications, update search and per-user views, and create checkouts
    with de-duplication.
  weight: 2
  signals: [event-stream, cdc, message-queue, notification-service]
- id: listing-search
  title: Searchable listings with ending-soon sorting
  description: >
    A search index fed asynchronously supports keyword, category and end-time sorting,
    with prices refreshed in batches rather than on every bid.
  weight: 1
  signals: [search-index]
```

## Trade-offs and Alternatives

- **Single writer per auction.** An actor or a log partition that owns each auction and processes bids in memory is better when one item takes thousands of bids per second, as in live-stream or charity auctions. It needs a durable log write before acknowledging and a clean ownership hand-off.
- **Optimistic concurrency with retries.** Version-checked updates are fine when contention is low; with a pre-check and a small retry budget they handle typical auctions, but degrade on the hottest items.
- **Distributed SQL.** Spanner, CockroachDB or YugabyteDB instead of manually sharded Postgres give automatic resharding and failover, at a few milliseconds more commit latency; per-row serialization works the same way.
- **Key-value store with conditional writes.** A DynamoDB-style item per auction updated with a condition on price, version and end time is valid; bids go in a separate table and the proxy logic becomes read, compute, conditional write.
- **Pub/sub routing for live updates** (a channel per listing, e.g. Redis pub/sub or NATS): gateway nodes subscribe only to listings their clients watch instead of reading the whole stream; better when the event rate is far higher than ~4k/s.
- **SSE or CDN-cached short polling** instead of WebSockets, when a slightly higher delay is acceptable and long-lived connections are unwanted.
- **Timer queue or workflow engine for closing**, instead of scanning, especially when the post-close process grows into a multi-day workflow.
- **Soft close.** Extending the end time when a bid arrives in the last minutes is a valid product choice that reduces sniping; the end time becomes mutable and travels in events.

## Common Mistakes

- Reading the current price, comparing and writing without a lock or condition, so two bidders both "win".
- Enforcing the end time with app-server clocks or a once-a-minute cron, so late bids are accepted or rejected inconsistently.
- Treating Redis as the authority for bids, accepting them before a durable, serialized write.
- Exposing the leader's maximum in the API, the cache snapshot or the event stream.
- Partitioning bids by bidder or by time, which turns every bid into a cross-shard transaction.
- Sending every bid to every viewer with no coalescing, or pushing countdown ticks from the server.
- Updating the search index synchronously on every bid.

## Follow-up Questions

- **How would you add a soft close that extends the auction by 2 minutes when a bid arrives in the last 2 minutes?** In the bid transaction, if `ends_at - now < 2 min`, set `ends_at = now + 2 min` (with a cap on total extension). The event carries the new `endsAt`, clients update their countdown, and the closer's query picks up the new time automatically.
- **A charity auction expects 5,000 bids/s in its final minute. What changes?** Route that listing to a dedicated single-writer bid engine with a replicated log, tighten per-user rate limits, keep the cache pre-check at the edge, and consider a soft close to spread the burst.
- **A shard primary fails seconds before several auctions end. What happens?** The synchronous standby is promoted within ~10–30 s with no lost bids; bids during the gap get a retryable error. Policy: auctions whose shard was unavailable in their last minutes are extended by the outage length, and bidders are notified.
- **How do you detect shill bidding?** A stream job over bid events looks for links between seller and bidder (shared device, address, payment instrument) and bidders who bid almost only on one seller's items; suspects go to review, off the bid path.
- **The winner never pays. What then?** Checkout runs a payment deadline (for example 4 days); after it, the seller can offer the item to the runner-up at their maximum, which is available from the bid table.
- **How do you build "My bids" across thousands of auctions quickly?** Read `bids_by_user` from Cassandra, populated from events, and fetch current prices for active auctions from the Redis snapshots in one batch.
- **How do you keep search results' prices fresh?** Index updates are batched per listing every 30–60 s; the item page always shows the authoritative price, and "ending soon" sorts on `ends_at`, which rarely changes.
