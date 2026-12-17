---
slug: stock-exchange
title: Design a Stock Exchange
difficulty: hard
category: commerce
tags: [matching-engine, order-book, low-latency, determinism, replicated-log, market-data, multicast, sharding]
summary: Match buy and sell orders in microseconds with strict price-time priority, never lose an acknowledged order, and publish fair real-time market data.
timeLimitMinutes: 60
---

## Problem

"Let's design a stock exchange. Member firms, meaning brokers and market makers, send us orders to buy and sell listed stocks. We match those orders, tell each side what happened, and publish what is happening in the market to everyone who subscribes.

The exchange runs a normal trading day for thousands of symbols. Some members are high-frequency trading firms that care about every microsecond and will notice if we treat anyone unfairly.

Walk me through the core: how orders come in, how they get matched, how results and market data go out, and what happens when a machine dies in the middle of the trading day."

## Clarifying Questions

- **Who connects to the exchange, and how?** Only member firms, from servers colocated in our data center, over persistent TCP sessions using FIX or a binary order-entry protocol. Retail investors reach us through their brokers; you do not need to design retail accounts.
- **Which order types must we support?** Limit and market orders with time-in-force DAY, IOC (immediate-or-cancel) and FOK (fill-or-kill), plus cancel and cancel/replace. Stop, iceberg and pegged orders can be mentioned but are not required.
- **How big is the market?** About 10,000 symbols. Plan for 1 billion order-entry messages per day (new, cancel, replace) and about 50 million trades. Most orders are cancelled without ever trading.
- **What are the trading hours?** One continuous session of 6.5 hours. Opening and closing auctions exist but are out of scope for the main design.
- **What latency do members expect?** Order-in to acknowledgement-out, measured at our network edge, should be tens of microseconds at the median and well under a millisecond at the tail. Consistent latency matters as much as the median.
- **Do we handle clearing and settlement?** No. We send every trade to an external clearing house and give members drop-copy feeds; settlement happens elsewhere.
- **Are there risk controls we must enforce?** Yes: price collars against fat-finger orders, per-member throttles and exposure limits, a kill switch, and trading halts when prices move too fast.
- **Who consumes market data?** Several hundred professional subscribers want every order book change in real time. A public website and apps need a slower, conflated view and price history.

## Functional Requirements

- Accept new, cancel and cancel/replace orders over member sessions; reject invalid ones with a reason.
- Match orders continuously per symbol with price-time priority; support partial fills; trade at the resting order's price.
- Send execution reports to the owning session: acknowledged, partially filled, filled, cancelled, replaced, rejected.
- Publish a full-depth, order-by-order market data feed (adds, modifies, deletes, trades, trading status) and an aggregated top-of-book feed.
- Enforce pre-trade controls: symbol and session status, price collars, maximum order size and notional, message throttles, member exposure limits, kill switch, cancel-on-disconnect.
- Halt and resume trading per symbol and market-wide.
- Deliver every trade to the clearing house and to members' drop-copy sessions; keep a complete audit trail.
- Serve price history (candles, trades) and a conflated public view.
- Opening and closing auctions (out of scope).
- Clearing, settlement, custody and retail accounts (out of scope).
- Options, futures and multi-leg orders (out of scope).

## Non-Functional Requirements

- **Latency:** order-in to ack-out at the exchange edge: median under 50 µs, p99 under 250 µs, p99.99 under 1 ms. Market data for an execution leaves the exchange within 20 µs of the execution reports.
- **Fairness and ordering:** one total order of events per symbol; strict price-time priority; every subscriber receives the same market data at the same time.
- **Determinism:** the same input sequence always produces exactly the same books, trades and outputs, so state can be rebuilt by replay and audited.
- **Durability:** an acknowledged order or executed trade is never lost; RPO = 0 for any single-machine or single-rack failure.
- **Availability:** 99.99% during trading hours; a matching node failure is absorbed in under one second with no state loss. Loss of the whole data center fails over to a disaster-recovery site within minutes as a declared event.
- **Throughput:** sustain 1 million inbound messages per second across the market and absorb millisecond microbursts above that.
- **Retention:** full order and trade audit trail kept for 7 years.

## Capacity Estimation

**Order flow**
- Session length: 6.5 h × 3,600 = 23,400 s.
- Average inbound: 1,000,000,000 / 23,400 ≈ 42,700 messages/s.
- Peak: the open, the close and news events run 10–25× the average, so design for 1,000,000 messages/s sustained (≈ 23× average).
- Trades: 50,000,000 / 23,400 ≈ 2,100/s average; plan for 50,000/s peak.

**Outbound**
- Execution reports: one per inbound message plus two per trade (one for each side) ≈ 1.0 B + 0.1 B = 1.1 B per day.
- Market data: roughly one message per book change plus one per trade ≈ 1.1 B per day. Peak ≈ 1.1 M messages/s × 40 bytes ≈ 44 MB/s ≈ 350 Mbps per feed copy; packed into ~1,400-byte datagrams that is about 31,000 packets/s.
- Fan-out: with multicast each packet is sent once regardless of the ~500 subscribers. Unicast TCP to every subscriber would need 500 × 350 Mbps ≈ 175 Gbps and would serve some subscribers before others.

**Matching shards**
- A single-threaded in-memory engine performs well over 1 M simple book operations per second. Budget 100,000 messages/s per shard to keep 10× headroom for microbursts, replication and output encoding.
- 1,000,000 / 100,000 = 10 shards minimum; deploy 16 so symbols can be placed by measured message rate. That averages ~625 symbols per shard, but the busiest symbols (each up to ~5% of all traffic, ≈ 50,000 messages/s at peak) get shards of their own.
- 16 shards × 3 replicas = 48 matching hosts, plus a mirrored disaster-recovery site.

**Memory**
- Resting orders at peak across the market: ~20 M × 128 bytes (order record plus index entry) ≈ 2.6 GB, so ~160 MB per shard. With pre-allocated pools sized 4×, each engine stays under 1 GB, and the top of each book stays hot in CPU cache.

**Storage**
- Inbound log: 1 B × ~100 bytes ≈ 100 GB/day. Output events: 1.1 B × ~80 bytes ≈ 90 GB/day. Total ≈ 190 GB/day.
- Per year: 190 GB × 252 trading days ≈ 48 TB raw, ≈ 10 TB after ~5× compression; 7-year retention ≈ 70 TB in archival storage.
- Trades in the query store: 50 M × 200 bytes = 10 GB/day ≈ 2.5 TB/year.

**Gateways**
- ~5,000 member sessions. One gateway host handles ~250 sessions and ~100,000 messages/s, so the peak needs 10 hosts by message rate and 20 by session count; deploy 24 so each member can spread sessions over at least two gateways and one host can fail.

## API Design

Order entry is not HTTP. It is a binary protocol over long-lived TCP sessions with session-level sequence numbers (FIX semantics, fixed-layout encoding).

```text
# Order entry (binary over TCP, per-session sequence numbers)
NewOrder      {clOrdId, account, symbolId, side, type: LIMIT|MARKET, price, qty,
               tif: DAY|IOC|FOK, cancelOnDisconnect, stpGroup}
CancelOrder   {clOrdId, origClOrdId, symbolId}
ReplaceOrder  {clOrdId, origClOrdId, symbolId, newPrice, newQty}
MassCancel    {clOrdId, scope: SESSION|MEMBER|SYMBOL}
  -> ExecutionReport {clOrdId, orderId, execType: NEW|PARTIAL_FILL|FILL|CANCELED|REPLACED|REJECTED,
                      lastPx, lastQty, leavesQty, cumQty, tradeId, rejectReason, transactTime}
# clOrdId is unique per member per day; a duplicate returns the existing order state.
# Prices are int64 ticks (fixed point), never floating point.

# Market data (UDP multicast, redundant A and B feeds, every message has a channel sequence number)
AddOrder{seq, symbolId, orderId, side, price, qty}   ModifyOrder{...}   DeleteOrder{...}
Trade{seq, symbolId, tradeId, price, qty, aggressorSide}   TradingStatus{seq, symbolId, state}
# Recovery: TCP retransmit service (by sequence range) and a snapshot channel (full book + seq)

# Non-latency-sensitive HTTP / WebSocket
GET /v1/symbols/{symbol}/book?depth=10                conflated depth
GET /v1/symbols/{symbol}/candles?interval=1m&from=&to=
GET /v1/trades?member={id}&date=YYYY-MM-DD            member back office, from the trade store
WS  /v1/stream?symbols=AAPL,MSFT                      top of book, at most 10 updates/s per symbol
```

## Data Model

**In-memory order book (one per symbol, inside the matching engine)**
- `PriceLevel`: price (int64 ticks), total quantity, order count, head and tail of an intrusive doubly-linked FIFO of orders.
- Each side is an array of price levels indexed by tick offset from the lower edge of the price band, plus a cached index of the best level.
- `Order`: orderId (int64, derived from shard id and log index), memberId, sessionId, clOrdId, side, price, originalQty, leavesQty, flags, prev/next pointers inside its level.
- `orderIndex`: open-addressing hash map orderId → order record, for O(1) cancel and replace. `clOrdIndex`: (memberId, clOrdId) → orderId, for duplicate detection.
- Per-shard risk state: each member's used exposure and the slice of its limit allocated to this shard; kill-switch flags.

**Replicated input log (per shard, append-only segment files on local NVMe)**
- Record: log index (the sequence number), term, leader timestamp, gateway id, session id, message type, payload, CRC. Engine snapshots are stored with the log index they include.

**Relational store (PostgreSQL)**
- `symbols`(symbol_id PK, ticker, tick_size, lot_size, reference_price, band_pct, shard_id, status).
- `members`(member_id PK, status), `member_limits`(member_id PK, max_order_qty, max_order_notional, gross_exposure_limit), `sessions`(session_id PK, member_id, gateway_id, cancel_on_disconnect).
- `trades`(trade_date, trade_id, symbol_id, price, qty, buy_order_id, sell_order_id, buy_member_id, sell_member_id, log_index): PK (trade_date, trade_id), partitioned by trade_date, indexed by (buy_member_id, trade_date) and (sell_member_id, trade_date).
- Reference data and limits are edited before the session and loaded into gateways and engines at start of day. Intraday changes enter a shard as sequenced admin commands, so every replica sees them at the same point.

**Analytics and audit**
- Candles and trade ticks in a time-series database keyed by (symbol, interval, bucket start).
- Every inbound and outbound event in a columnar warehouse partitioned by trade date and symbol, for surveillance and regulatory queries. Raw log files are archived byte-for-byte to object storage so any day can be replayed.

Why these stores: the book must live in process memory, because any external store adds network round trips that break the microsecond budget. Durability comes from the replicated log, not from a database. Relational and analytical stores are fed asynchronously and never sit on the order path.

## High-Level Design

**Order path.**
1. A member's colocated server sends `NewOrder` to an order gateway over its TCP session. The gateway authenticates the session, checks session sequence numbers, decodes the message and runs stateless checks: symbol open, price on a valid tick and inside the collar, size within member maxima, session throttle. It routes the order to the shard that owns the symbol, using the symbol-to-shard map loaded at start of day.
2. The shard leader (the sequencer) appends the message to the shard's input log, stamping it with the next log index and a timestamp, and replicates it to two followers. Once a majority (leader plus one follower) holds it, the entry is committed.
3. Every replica's matching engine applies committed entries in log order. It runs the stateful checks (duplicate clOrdId, member exposure slice, kill-switch state), then matches the order against the opposite side of the book. All replicas compute identical results; only the leader emits them.
4. The leader sends execution reports through the gateways to the owning sessions, and hands book events to the market data publisher on the same host through a shared-memory ring buffer.
5. The publisher encodes book changes and trades into sequenced UDP multicast packets on two redundant feeds (A and B). Subscribers apply them in sequence order to maintain their own copy of each book.

**Post-trade path (asynchronous).** Output events are shipped to a Kafka topic off the hot path. Consumers send trades to the clearing house and drop-copy sessions, write trades to PostgreSQL, build candles in a time-series database, load every event into the audit warehouse, and run surveillance. Surveillance can issue halts or kill-switch commands, which enter the shard as sequenced admin messages like any other input. At end of day the log files are copied to object storage.

**Read paths.** Professional subscribers read the multicast feed directly. The public WebSocket and REST tier subscribes to the same feed, keeps books in memory, serves conflated top-of-book updates, and reads price history from the time-series database. Nothing on the read side can slow down the matching engine.

```graph
title: Stock exchange reference architecture
direction: LR
nodes:
  - id: brokers
    type: client
    label: Member trading systems
    note: colocated, FIX / binary TCP
  - id: gateway
    type: app-server
    label: Order Gateways
    note: session, throttle, collar checks
  - id: refdata
    type: sql-db
    label: "Postgres: ref data & limits"
  - id: sequencer
    type: service
    label: Shard Sequencer (leader)
    note: assigns log index + timestamp
  - id: log
    type: event-stream
    label: Replicated input log
    note: 3 replicas per shard, quorum
  - id: engine
    type: service
    label: Matching Engines (16 shards)
    note: 1 thread per shard, in-memory
  - id: mdpub
    type: service
    label: Market Data Publisher
    note: sequenced A/B feeds, snapshots
  - id: subscribers
    type: client
    label: Market data subscribers
  - id: public
    type: websocket-server
    label: Public WS / REST feed
    note: conflated top of book
  - id: kafka
    type: event-stream
    label: "Kafka: exchange-events"
  - id: clearing
    type: third-party-api
    label: Clearing house
  - id: tradedb
    type: sql-db
    label: "Postgres: trades"
  - id: candles
    type: time-series-db
    label: Candles & tick history
  - id: warehouse
    type: data-warehouse
    label: Audit warehouse
  - id: archive
    type: object-storage
    label: Log archive
  - id: surveillance
    type: stream-processor
    label: Surveillance & halts
edges:
  - from: brokers
    to: gateway
    label: orders, cancels
  - from: gateway
    to: sequencer
    label: validated, routed by symbol
  - from: refdata
    to: gateway
    label: start-of-day load
    style: dashed
  - from: refdata
    to: engine
    label: start-of-day load
    style: dashed
  - from: sequencer
    to: log
    label: append + replicate
  - from: log
    to: engine
    label: committed, in order
  - from: engine
    to: gateway
    label: execution reports
  - from: engine
    to: mdpub
    label: book events (ring buffer)
  - from: mdpub
    to: subscribers
    label: UDP multicast
  - from: mdpub
    to: public
    label: feed
  - from: engine
    to: kafka
    label: output events
    style: dashed
  - from: kafka
    to: clearing
    label: trade feed
    style: dashed
  - from: kafka
    to: tradedb
    style: dashed
  - from: kafka
    to: candles
    style: dashed
  - from: kafka
    to: warehouse
    style: dashed
  - from: kafka
    to: surveillance
    style: dashed
  - from: surveillance
    to: sequencer
    label: halt / kill switch
    style: dashed
  - from: log
    to: archive
    label: end-of-day copy
    style: dashed
  - from: candles
    to: public
    label: history
```

## Deep Dives

### Order book and matching engine internals

The engine must match in microseconds, honor price-time priority exactly, and give the same result every time.

Concurrency options:
- **Database-backed matching:** orders in SQL tables, matched with locking queries ordered by price and time. Each order costs milliseconds of round trips and lock waits; a symbol tops out at hundreds to low thousands of orders per second. Acceptable for a small internal crossing system, far too slow here.
- **Multi-threaded matching on a shared, locked book:** when two threads race for the same price level, whoever wins the lock gets priority, not whoever arrived first, and results differ between runs. Lock contention also adds latency jitter.
- **One thread per shard (chosen):** a single thread owns every book on its shard and processes the sequenced input one message at a time. No locks, no contention, fully deterministic. Parallelism comes from running many shards, because books for different symbols are independent.

A symbol cannot be split across threads, so the hottest symbol's message rate is the hard ceiling: ~50,000 messages/s at peak against a single-thread capacity above 1 M/s is a 20× margin.

Book structure options:
- **Balanced tree or skip list of price levels:** handles any price range; O(log L) to add a level; pointer chasing causes cache misses.
- **Array of levels indexed by tick offset (chosen):** orders outside the collar are rejected anyway, so the valid range is bounded. A $100 stock with a $0.01 tick and a ±10% collar spans $90–$110, or 2,000 levels per side; at 32 bytes per level that is 64 KB per side, which fits in L2 cache. Any level is reached in O(1); finding the next best level after one empties is a short scan because books are dense near the best price. When the reference price moves, the array is re-centered by a sequenced admin message. Instruments with very wide ranges or sub-penny ticks fall back to a tree.
- Each level is an intrusive doubly-linked FIFO, so append, remove-from-middle (cancel) and pop-front (fill) are all O(1); the orderId hash map makes cancel O(1) without searching.

Matching an incoming buy limit order at price P for quantity Q:
1. While Q > 0 and the best ask ≤ P: take the oldest order at the best ask, trade min(Q, its leavesQty) at the resting order's price, emit a trade and two execution reports, reduce both quantities, remove the resting order if it is filled, and move to the next level when a level empties.
2. If Q > 0 remains: a DAY order rests at the tail of level P; an IOC remainder is cancelled. A FOK order is checked before step 1 and rejected unless the full quantity is available at P or better.
3. Market orders sweep levels but stop at a protection price (for example 5% from the reference price), so a thin book cannot fill them at absurd prices.

Hot-path rules: no heap allocation (records come from pre-allocated pools), no system calls, no logging on the matching thread (events go to a ring buffer read by another thread), no wall-clock reads.

### Sequencing, durability and failover

The goal is to never lose an acknowledged order, recover in under a second, and stay deterministic. The key idea is to replicate inputs, not state: if the engine is a deterministic state machine, the ordered input log is the state, and any node that applies the same log holds the same books.

Options:
- **Write each order to a database before matching:** durable, but adds milliseconds and makes the database the bottleneck.
- **Primary/backup with synchronous replication:** the primary sends each message to one hot backup, waits for its acknowledgement, then processes. One network round trip, but deciding when the backup may take over needs an external arbiter; without one, a network partition can produce two primaries.
- **Consensus-replicated log with three replicas per shard (chosen):** the leader appends and replicates; an entry is committed when two of three replicas hold it; every replica applies committed entries to its own engine. Leader election is built in, so there is no split brain, and one replica can fail without pausing commits.

Commit cost: inside one data center with kernel-bypass networking, a round trip to a follower takes about 5–10 µs, and the leader waits only for the faster follower. Replicas sit in separate racks on separate power. "Committed" means in memory on two machines; each replica writes the log to NVMe asynchronously within about a millisecond. Losing acknowledged data would need two racks to fail inside that millisecond. A venue whose risk policy forbids that window fsyncs before acknowledging, at roughly 10–30 µs per batch.

Determinism rules:
- The leader's timestamp is part of the log entry; engines never read their own clocks.
- Order and trade ids derive from the shard id and log index (plus a fill counter within the entry), not from local counters.
- No randomness, no dependence on hash-map iteration order or thread timing.
- A new engine build must reproduce a previous day's outputs bit for bit from the archived log before release, and is deployed between sessions.

Snapshots: a follower snapshots its engine state (under 1 GB) every few minutes, tagged with the last log index it includes, so the leader never pauses. A replacement node loads the latest snapshot and replays the log tail at several million messages per second, catching up in seconds.

Failover:
1. Followers stop seeing heartbeats (sent every ~10 ms) and elect a new leader after a 100–200 ms timeout.
2. The new leader has already applied every committed entry, so its books are current. It resumes output from the first output sequence number the gateways have not confirmed; gateways drop duplicates by output sequence number.
3. Messages the old leader received but never committed were never acknowledged. Brokers resend them with the same clOrdId; the engine's (member, clOrdId) index turns a true duplicate into a status reply, so a resend can never create a second order.
4. The market data feed continues with the same sequence numbers, because outputs are a deterministic function of the log.

Total interruption stays under 500 ms, and no committed order is lost.

### Market data distribution

Every subscriber must see every book change, in order, as fast as possible, and nobody may get it earlier than anyone else.

Options:
- **TCP or WebSocket connection per subscriber from the publisher:** per-connection send loops, slow consumers fill buffers and either stall the sender or must be dropped, and subscriber 500 gets data after subscriber 1. Unfair, and ~175 Gbps at peak.
- **A message broker such as Kafka for the live feed:** durable and easy to consume, but adds milliseconds and gives no simultaneous delivery. Right for post-trade, wrong for the live feed.
- **UDP multicast with sequence numbers and recovery services (chosen):** the switches copy each packet to every subscriber port at once, so cost does not grow with subscribers and delivery is simultaneous.

Multicast is unreliable, so the design adds:
- **Sequence numbers** on every message per channel; a subscriber that sees 1001 right after 999 knows it missed 1000.
- **A and B feeds:** identical packets over two independent network paths. Subscribers take whichever copy arrives first; losing both copies is rare.
- **Retransmission service:** keeps the last few minutes of packets in memory and returns a requested sequence range over TCP, rate-limited per subscriber so one recovering client cannot overload it.
- **Snapshot channel:** periodically publishes each symbol's full book tagged with the channel sequence number at which it is valid. A late joiner subscribes to the incremental feed, buffers it, loads a snapshot, then applies buffered messages with higher sequence numbers.
- **Channel partitioning:** symbols are spread over, say, 32 multicast groups, so a subscriber that trades a few symbols does not process the whole market.

Feed products: the order-by-order feed for professionals; aggregated depth and top-of-book feeds derived from it; and the public WebSocket tier, which conflates updates to about 10 per second per symbol. Conflation sends a slow client the latest state instead of a backlog, which protects the servers and is fine for humans.

Fairness on the way in matters as much: gateways run on identical hardware and software, colocated members get equal-length cables, and priority is decided only by the shard's log order, never by which gateway a message passed through.

### Pre-trade risk and market integrity

Bad orders and runaway algorithms must be stopped before they trade, without adding a global bottleneck.

Checks split by the state they need:
- **Stateless, in the gateway:** valid symbol and tick, price inside the collar around the reference price (for example ±10%), quantity and notional below per-member maxima, session throttle (for example 5,000 messages/s per session, token bucket). These scale out with the gateways and stop garbage before it reaches a sequencer.
- **Stateful, in the engine:** duplicate clOrdId, kill-switch state and member exposure (notional of open orders plus executions). These live in the deterministic state machine so they survive failover and replay exactly.

The hard part is a member exposure limit spanning all shards, since a member trades symbols on every shard. Options:
- **Central risk service visited by every order:** exact and simple, but adds a hop and a single serialization point for the whole market.
- **Post-trade checks only:** no latency cost, but a runaway algorithm can do enormous damage within seconds.
- **Allocate each member's limit across shards (chosen):** each shard holds a slice and checks it locally in O(1). A credit allocator outside the hot path watches usage and moves unused headroom from idle shards to busy ones: it sends a sequenced decrease to the source shard and, once that is applied, a sequenced increase to the target shard, so the sum of slices never exceeds the limit. A member whose slice runs out sees rejects on that shard until headroom moves, which fails safe.

Market integrity controls:
- **Price bands and pauses:** each symbol has a dynamic band around a rolling reference price. Orders that would trade outside it are rejected or rest at the band; if the price sits at the band for a set time, the engine pauses the symbol and later reopens it.
- **Market-wide circuit breakers:** when a broad index falls past set thresholds, an admin command halts every shard.
- **Kill switch:** the member or the exchange can block a member's sessions and cancel all its orders with one sequenced command.
- **Cancel-on-disconnect:** when a session drops, the gateway submits a mass cancel for that session's flagged orders.
- **Self-trade prevention:** orders with the same STP group cannot trade with each other; the engine cancels the newer, the older or both, as configured.

### Achieving microsecond latency

Approximate median budget, order in to ack out:
- NIC to gateway decode and checks: 3 µs.
- Gateway to shard leader: 3 µs.
- Replication to the faster follower and back: 10 µs.
- Matching and output encoding: 2 µs.
- Leader to gateway to NIC: 5 µs.
- Total ≈ 23 µs, leaving room under the 50 µs median target for queueing during bursts.

Techniques that make it possible:
- **Kernel-bypass networking** for gateways, replication and market data, so packets move between NIC and user space without system calls or interrupts. FPGA gateways can shave the first hop further.
- **Single-writer pipelines:** each stage (decode, sequence, match, publish) is one thread pinned to an isolated core, busy-spinning on lock-free single-producer/single-consumer ring buffers, with NUMA-local memory.
- **Binary fixed-layout messages** read in place, instead of text FIX or JSON.
- **No garbage-collection pauses:** C++ or Rust, or a JVM written to allocate nothing on the hot path and warmed up before the open.
- **Natural batching:** when messages queue during a burst, the replication stage ships everything waiting in the ring in one packet, so throughput rises with load while latency stays flat.
- **Measurement:** NIC hardware timestamps with PTP-synchronized clocks and per-shard latency histograms to p99.99. Members notice the tail, not the mean.

## Key Points

```keypoints
- id: single-threaded-deterministic-matching
  title: Deterministic in-memory matching per symbol partition
  description: >
    Each symbol's book is owned by exactly one thread that processes orders one at a time with
    price-time priority, in memory, with O(1) add, cancel and fill (price levels, FIFO queues and
    an order-id index). Scale comes from partitioning symbols across engines, not from
    concurrency inside a book or a database on the order path.
  weight: 3
- id: sequenced-replicated-input-log
  title: Total order of inputs, made durable before acknowledgement
  description: >
    Every inbound message gets a sequence number and is persisted or replicated to other machines
    before it is acknowledged; because the engine is deterministic, replaying the log rebuilds the
    exact state, and the log doubles as the audit trail.
  weight: 3
  signals: [event-stream]
- id: fast-failover-no-loss
  title: Hot standbys and failover without losing acknowledged orders
  description: >
    Standby engines apply the same sequenced input and hold identical books, so a failure is
    absorbed in under a second; leadership is decided by consensus or an arbiter to avoid split
    brain, snapshots bound recovery time, and duplicate outputs are filtered by sequence number.
  weight: 3
  signals: [coordination]
- id: fair-market-data-fanout
  title: Fair, sequenced market data with gap recovery
  description: >
    Book changes and trades are sent once to all subscribers at the same time (multicast or an
    equivalent), with sequence numbers, redundant paths, retransmission and snapshots for late
    joiners; slow consumers can never back-pressure the engine, and public consumers get a
    conflated view.
  weight: 3
- id: idempotent-order-entry
  title: Idempotent order entry and session recovery
  description: >
    Client order ids are unique per member per day and checked inside the engine, session
    sequence numbers allow gap fill after reconnect, and execution reports can be replayed from
    the output stream, so retries never create duplicate orders. Prices are fixed-point integers.
  weight: 2
- id: pre-trade-risk-controls
  title: Pre-trade risk and market integrity controls
  description: >
    Stateless checks (collars, size, throttles) at the edge; stateful exposure and kill-switch
    state inside the deterministic pipeline; cross-shard limits enforced without a global
    bottleneck; price bands, halts and cancel-on-disconnect.
  weight: 2
  signals: [rate-limiter]
- id: async-post-trade
  title: Post-trade processing decoupled from matching
  description: >
    Clearing feeds, trade storage, candles, surveillance and the audit archive consume the
    engine's output asynchronously from a durable stream, so none of them can add latency or
    failure modes to matching.
  weight: 2
  signals: [event-stream, message-queue, data-warehouse]
- id: symbol-partitioning-hot-symbols
  title: Symbol partitioning sized for the hottest symbol
  description: >
    Shards are assigned by measured message rate, and the busiest symbols get dedicated capacity
    because one symbol cannot be split; the single-thread ceiling is checked against the hottest
    symbol's peak rate.
  weight: 2
- id: low-latency-engineering
  title: A latency budget and the techniques that meet it
  description: >
    A per-hop microsecond budget met with colocation, binary protocols, kernel-bypass networking,
    pinned single-writer threads with lock-free queues, no allocation or GC on the hot path, and
    tail-latency measurement.
  weight: 2
```

## Trade-offs and Alternatives

- **Primary/backup with an external arbiter instead of three-replica consensus.** One synchronous hop to a hot backup, with a coordination service or dedicated arbiter deciding failover. Slightly lower latency and fewer machines; a sound choice when the team can operate the arbiter carefully, and common in established venues.
- **One global sequencer for all symbols.** A single totally ordered stream feeding all engines makes cross-symbol features easy: multi-leg orders, exact market-wide risk, halts at one precise point. One core can sequence a few million messages per second, which is enough for many venues. Per-shard logs are better when traffic exceeds that or when shard failures should stay isolated.
- **A durable log such as Kafka as the sequencer, for a millisecond-latency venue.** A crypto exchange or internal crossing engine with millisecond targets can partition a topic by symbol, run one engine per partition, and snapshot state with the consumed offset. Easier to run on commodity cloud infrastructure, at 2–10 ms latency and with weaker fairness guarantees.
- **Tree-based or sorted-list books instead of tick-indexed arrays.** Better for instruments with huge price ranges or very fine ticks; a little slower because of cache misses.
- **Pro-rata allocation instead of FIFO within a price level,** used in some futures markets to reward size over speed. The engine structure stays the same.
- **Frequent batch auctions** that match every few milliseconds at one uniform price, instead of continuous matching. Valid when the goal is to reduce the value of being microseconds faster.
- **A deliberate small inbound delay ("speed bump")**, used by some venues to protect resting orders from latency arbitrage.
- **TCP market data through a fan-out proxy tier** where multicast is unavailable (for example in a cloud network) or subscribers are few; fairness is approximated by sending from the proxies in randomized order.
- **fsync before acknowledgement** instead of memory-only quorum commit, when policy forbids any window of correlated loss; costs tens of microseconds.

## Common Mistakes

- Putting a database, cache or distributed lock on the order path ("insert the order into Postgres, then match"), which costs milliseconds and makes the database the bottleneck.
- Matching one symbol on several threads, or load-balancing a symbol's orders round-robin across engines, which breaks price-time priority and determinism.
- Using floating-point prices; rounding produces wrong trades and books that disagree between replicas.
- Acknowledging an order before it is durable or replicated, or replicating asynchronously, and then losing orders on failover.
- Sending market data over per-client TCP or WebSocket from the engine, so one slow subscriber delays everyone and fairness is lost.
- Designing a stateless REST service behind a load balancer with autoscaling; the core is a stateful single-writer system that scales by partitioning.
- Ignoring in-flight orders, duplicate outputs and resent messages during failover.
- Making clearing, history or analytics synchronous steps of a trade.

## Follow-up Questions

- **How would you add opening and closing auctions?** During the call period orders accumulate without matching, and the engine publishes the indicative price and imbalance. At auction time a sequenced command triggers the uncross: pick the single price that maximizes executable volume (ties broken by smallest imbalance, then closeness to the reference price), execute everything at that price in priority order, then switch the symbol to continuous trading. It is a new state in the same deterministic engine.
- **One symbol suddenly carries 30% of all messages. What happens?** A symbol cannot be split across threads, so it needs a dedicated shard; at ~300,000 messages/s it is still under the single-thread ceiling. Placement is decided before the open from recent rates and known events such as IPOs and index rebalances, because moving a symbol intraday needs a pause. Per-session throttles stop one firm from monopolizing it, and if demand still exceeds capacity, queueing raises latency but never breaks ordering.
- **How do you support stop orders?** Keep them in a per-symbol trigger book ordered by stop price. After each trade the engine releases the stops crossed by the last trade price, in a fixed order (stop price, then arrival), as market or limit orders. Because triggering happens inside the state machine, replicas stay identical.
- **How do you survive the loss of the whole data center?** A disaster-recovery site tens of kilometers away receives each shard's log asynchronously, about a millisecond behind. Failover is a declared event: halt trading, let members reconcile open orders against the recovery site's state using execution reports and drop copies, then reopen. Synchronous replication to that site would add the inter-site round trip to every order, which the latency target rules out.
- **How do you test a change to the matching engine?** Replay archived production logs through the new build and compare every output bit for bit; each difference must be explained by the intended change. Add property tests (the book is never crossed after processing, quantities are conserved) and deterministic simulation of failovers and packet loss.
- **A member says an order filled at a bad price. How do you investigate?** Find the order's log index, load the nearest snapshot, replay to that point and inspect the exact book; the log makes the investigation reproducible. Clearly erroneous trades can be broken by a sequenced administrative message and published as trade-break notices.
- **How do you handle a gateway crash?** The member reconnects to another gateway; session sequence numbers tell both sides what was missed, and the gateway reads that session's execution reports from the output stream and resends them. Orders flagged cancel-on-disconnect cannot rely on the dead gateway, so a gateway-health monitor submits a sequenced mass cancel for all of its sessions as soon as its heartbeats stop.
- **Could this run in a public cloud?** The deterministic single-writer engine and replicated log carry over unchanged. Without multicast you need a fan-out proxy tier, and network jitter grows to tens or hundreds of microseconds, so placement groups in one zone matter. Guaranteeing fairness gets harder, which matters a lot for regulated equity venues and less for crypto or internal venues.
