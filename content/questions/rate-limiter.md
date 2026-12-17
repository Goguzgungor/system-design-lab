---
slug: rate-limiter
title: Design a Distributed Rate Limiter
difficulty: easy
category: infrastructure
tags: [rate-limiting, token-bucket, redis, api-gateway, hot-keys, multi-region]
summary: Cap how often each client may call a public API, enforced across a fleet of gateways in three regions with about a millisecond of overhead.
timeLimitMinutes: 35
---

## Problem

We run a public HTTP API used by hundreds of thousands of customers. Every request enters through a fleet of API gateways in three regions before it reaches our backend services.

Some clients send far more traffic than their plan allows, by mistake (a runaway retry loop) or on purpose (scraping, credential stuffing). Backends overload and well-behaved customers see errors.

Design the rate limiting system every API request passes through, so each customer gets what their plan allows and the excess is rejected.

## Clarifying Questions

- **Client-side or server-side?** Server-side. We own the gateways; clients cannot be trusted to limit themselves.
- **How is a caller identified?** By API key when authenticated, by IP on anonymous endpoints such as login and sign-up.
- **What kinds of limits?** A per-second rate with burst allowance per plan tier, a daily quota, and route-wide caps that protect fragile backends.
- **What scale?** About 400k requests/s on average and 1M at peak across three regions, with roughly 20M distinct callers active per hour.
- **How exact must it be?** A few percent of overshoot is fine. Throttling a customer clearly under the limit is not.
- **What happens to a throttled request?** Reject it immediately with HTTP 429 and say when to retry. No queuing.
- **Global or per-region limits?** Plan limits are global per customer, but nearly all customers are served from one home region.

## Functional Requirements

- Check each request against every rule matching its descriptors (API key, tier, route, IP); it passes only if all allow it.
- Token-bucket rates (sustained rate plus burst) and fixed-window daily quotas; expensive endpoints may cost several tokens.
- Rules per tier and route plus per-customer overrides, changed without a deploy.
- Return limit, remaining and retry-after for headers; rejections get 429 with `Retry-After`.
- Shadow mode: a new rule logs what it would reject without rejecting.
- Network-layer DDoS protection, billing, request queuing (out of scope).

## Non-Functional Requirements

- Latency: the limiter adds at most 1 ms at p50 and 3 ms at p99.
- Availability: the API keeps serving when the limiter or its store fails (fail open after 10 ms by default; strict local fallback for abuse-sensitive routes).
- Accuracy: within ~5% of the limit inside a region; brief overshoot allowed for multi-region customers.
- Consistency: atomic per-key updates within a region; eventual across regions.
- Scale: 1M decisions/s peak, 20M active buckets, ~10k rules, rule changes live within 30 s.

## Capacity Estimation

**Store operations**
- A request needs about 2 store calls: one script for all buckets keyed by its API key (rate and daily quota together), one for an IP or route-wide bucket. Peak: 1M × 2 = 2M calls/s globally.
- The largest region carries ~40%: 800k calls/s.
- A short Lua script sustains roughly 80k calls/s on one Redis core. Planning at 40k/s per primary leaves headroom for spikes and failover: 800k / 40k = 20 primaries, each with a replica.

**Memory**
- A bucket is a key (~40 B), a two-field hash and a TTL: ~150 B with overhead. 20M × 150 B = 3 GB across all regions, ~150 MB per shard. Operations per second size the cluster, not memory.
- A timestamp log for a 1,000 req/min limit would hold up to 1,000 sorted-set entries at ~70 B = 70 KB per key; 1M busy keys need 70 GB.

**Limiter service and events**
- One 8-vCPU instance handles ~50k decisions/s: 1M / 50k = 20 instances; run 40 across regions for redundancy. Network: 1M × 300 B = 300 MB/s fleet-wide.
- Rules: 10k × ~500 B = 5 MB, held in memory on every instance.
- Decision events: all denies (~2% of 400k = 8k/s) plus 1% of allows (4k/s) = 12k/s × 200 B = 2.4 MB/s, ~200 GB/day.

## API Design

```http
POST /v1/ratelimit/check          (gateway → limiter; gRPC in practice)
{ "descriptors": [ {"api_key": "k_8f2", "tier": "pro", "route": "POST /v1/messages"},
                   {"ip": "203.0.113.7"} ],
  "cost": 1 }
→ { "decision": "deny", "rule_id": "pro-msg-rate", "limit": 100,
    "remaining": 0, "retry_after_ms": 400 }

HTTP/1.1 429 Too Many Requests    (gateway → client)
Retry-After: 1
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 0

PUT /v1/rules/{rule_id}           create or update a rule (versioned, audited)
GET /v1/usage/{api_key}           current buckets, for the customer dashboard
```

Allowed responses carry the same headers so clients can pace themselves.

## Data Model

**Rules: PostgreSQL.** Small, rarely edited, needs transactions and an audit trail.

| Field | Notes |
|---|---|
| rule_id (PK) | e.g. pro-msg-rate |
| match, scope | descriptor pattern (tier=pro, route=POST /v1/messages); per_key, per_ip or global |
| algorithm, limits | token_bucket 100/s burst 200, or fixed_window 1M/day |
| mode, fail_mode | enforce or shadow; open or local_strict |
| version, updated_by | change history |

Per-customer overrides and the rebalancer's regional shares, `(api_key, region) → share`, live in the same database.

**Buckets: Redis Cluster per region.** Disposable in-memory state with sub-millisecond atomic updates.
- Token bucket: `rl:{k_8f2}:pro-msg-rate` → hash `{tokens, ts_ms}`, TTL twice the full-refill time, so idle callers cost nothing.
- Daily quota: `q:{k_8f2}:pro-daily:20261218` → integer, TTL 25 h.
- The `{k_8f2}` hash tag puts a customer's buckets in one slot, so one script updates them together.

**Decision events: Kafka `rl-decisions`,** partitioned by API key.

## High-Level Design

**Request path.** Client → L7 load balancer → API gateway, which authenticates the key, resolves the tier and builds descriptors. The gateway calls the Rate Limit Service (RLS) in its zone over gRPC with a 10 ms timeout. The RLS matches descriptors against rules in memory, groups buckets by hash tag, and runs one Lua script per group on the regional Redis Cluster, in parallel. Each script reads Redis time, refills, checks and decrements atomically, and returns the tightest remaining count. On allow the gateway forwards to the backend; on deny it returns 429. Shadow-rule denies are only logged.

The RLS also keeps a local deny cache: once a bucket is empty until time t, checks needing it are denied from memory until t, so a client hammering while over its limit costs no Redis calls.

**Rules path.** The Rules API writes Postgres and bumps a version. RLS instances poll the version every 10 s and pull a full snapshot on change; if the Rules API is down they keep the last one.

**Async path.** The RLS publishes decision events to Kafka off the request path. Consumers feed alerts (deny rate per rule, limiter latency, fail-open count), usage analytics, and a quota rebalancer that writes regional shares for multi-region customers.

```graph
title: Distributed rate limiter (one region shown)
direction: LR
nodes:
  - id: client
    type: client
    label: API clients
  - id: lb
    type: load-balancer
    label: L7 load balancer
  - id: gw
    type: api-gateway
    label: API gateway fleet
    note: auth, builds descriptors
  - id: rls
    type: rate-limiter
    label: Rate Limit Service (gRPC)
    note: rules + deny cache in memory
  - id: redis
    type: cache
    label: "Redis Cluster: buckets"
    note: 20 primaries + replicas
  - id: backend
    type: service
    label: Backend services
  - id: rules-api
    type: app-server
    label: Rules API
  - id: rules-db
    type: sql-db
    label: "Postgres: rules, overrides, shares"
  - id: kafka
    type: event-stream
    label: "Kafka: rl-decisions"
  - id: rebalancer
    type: worker
    label: Quota rebalancer
    note: regional shares, every 60 s
  - id: metrics
    type: monitoring
    label: Metrics and alerts
  - id: analytics
    type: data-warehouse
    label: Usage analytics
edges:
  - from: client
    to: lb
    label: HTTPS
  - from: lb
    to: gw
  - from: gw
    to: rls
    label: check, 10 ms timeout
  - from: rls
    to: redis
    label: Lua script per hash tag
  - from: gw
    to: backend
    label: allowed requests
  - from: rules-api
    to: rules-db
  - from: rules-api
    to: rls
    label: rule snapshots, 10 s poll
    style: dashed
  - from: rls
    to: kafka
    label: decision events
    style: dashed
  - from: kafka
    to: metrics
    style: dashed
  - from: kafka
    to: analytics
    style: dashed
  - from: kafka
    to: rebalancer
    style: dashed
  - from: rebalancer
    to: rules-db
    label: regional shares
    style: dashed
```

## Deep Dives

### Choosing the algorithm

- **Fixed window counter.** `INCR` per window with a TTL: one integer, one atomic command. A client can spend the full limit at 11:59:59 and again at 12:00:00, doubling the rate across the boundary.
- **Sliding window log.** Sorted set of timestamps: exact, but memory grows with the limit (70 GB above) and each request writes and trims.
- **Sliding window counter.** Estimate `current + previous × overlap fraction` from two counters. No boundary spike; small error from assuming the previous window was evenly spread.
- **Token bucket.** Capacity B refills at rate r; a request takes `cost` tokens. Two fields per key, and bursts are explicit, matching how plans are sold ("100/s, bursts to 200"). GCRA is equivalent with one timestamp per key.
- **Leaky bucket queue.** Smooths output to a constant rate but adds the queueing delay we ruled out.

The reference uses token buckets for rates and fixed windows for daily quotas, where the calendar boundary is the intended meaning. A sliding log is kept for tiny security limits such as 5 logins per 15 minutes.

### Atomic updates on a shared store

Every RLS instance in a region may touch the same bucket at once. A naive GET-compute-SET lets two of them read "1 token left" and both allow. `INCR` is atomic but only fits fixed windows. `WATCH`/`MULTI` retries on conflict and degrades worst on hot keys. A relational row lock is correct but far too slow for 2M updates/s of disposable state. A Lua script runs atomically on its shard in one round trip; **the reference uses it**:

```text
now = TIME()                                -- Redis server clock
refill each token bucket: tokens = min(burst, tokens + (now - ts) × rate)
if a bucket has tokens < cost, or a quota has count + cost > limit:
    return deny, retry_after = (cost - tokens) / rate, or time to quota reset
else: apply cost to every bucket, write back, set TTLs, return allow
```

Checking all buckets before writing any means a request denied by its quota does not also burn rate tokens. Redis time, not each instance's clock, keeps skew from creating or destroying tokens; scripts replicate their effects, so reading the clock inside is safe. The key and IP calls hit different slots, so a deny from one can waste a token in the other; that errs strict and is acceptable.

### Hot keys

A key lives on one shard served by one thread. One enterprise key at 100k req/s, or a route-wide cap at 200k req/s, exceeds that core (~80k scripts/s).

- **Sub-buckets.** Split the key into N parts with limit/N each, picked at random. Spreads load, but at low traffic a caller can hit an empty part while others hold tokens.
- **Token leasing.** An RLS instance takes a block of tokens in one call and spends it from memory for up to 1 s, sized to ~100 ms of its own traffic for that key. A 100k req/s key spread over a region's 16 instances is ~6k req/s each: ~600-token leases, ten per second per instance, so ~160 Redis calls/s instead of 100k. Leased tokens are already deducted, so it never overshoots; at most ~100 ms of tokens per instance are stranded.

The reference leases for keys with limits above 1,000 req/s and for route-wide caps, uses the exact script below that, and applies the deny cache everywhere.

### Failures and multiple regions

**Limiter or store down.** The gateway waits at most 10 ms, then fails open for most rules and alerts: seconds without enforcement beat an API outage. `local_strict` rules (login, SMS codes, sign-up) fall back to an in-memory bucket per gateway with limit divided by instance count. A failed Redis primary is replaced by its replica within seconds; async replication may lose the last few hundred milliseconds of decrements, a small overshoot. Meanwhile the RLS circuit-breaks that shard and enforces local buckets for its keys.

**Global limits.** A synchronous global counter adds a 70–150 ms cross-region trip to every request. Giving each region the full limit lets a three-region customer use 3×. The reference enforces locally against a regional share. A customer seen in one region in the last hour gets 100% there; other regions grant a 10% floor until the next rebalance. Every 60 s the rebalancer splits multi-region customers' limits by observed traffic, keeping the floor. Overshoot is at most the floors for about one interval.

## Key Points

```keypoints
- id: algorithm-choice
  title: Algorithm matched to the limit semantics
  description: >
    Picks token bucket (or the equivalent GCRA, a leaky bucket used as a meter) or
    sliding window counter for rates and explains why
    (explicit bursts, constant memory per key); knows the fixed-window boundary
    spike and the memory cost of a timestamp log.
  weight: 3
- id: atomic-shared-counters
  title: Shared state updated atomically
  description: >
    Counters live in a shared store or with a single owner per key, and
    read-modify-write is atomic (server-side script, atomic increment, single-threaded
    owner), so concurrent instances cannot all grant the last token.
  weight: 3
  signals: [cache, kv-store]
- id: latency-and-fail-mode
  title: Millisecond overhead and an explicit failure mode
  description: >
    About a millisecond per check with a tight timeout, and explicit behavior when the
    limiter is down: fail open by default, stricter local fallback for abuse-sensitive
    endpoints.
  weight: 3
- id: enforcement-point
  title: Server-side enforcement before expensive work
  description: >
    Enforced at the gateway or edge before backends do work, keyed by a trusted
    identity (API key, user, IP for anonymous traffic) and optionally route.
  weight: 2
  signals: [api-gateway, rate-limiter]
- id: hot-key-handling
  title: Scaling the counter store and hot keys
  description: >
    Partitions buckets by caller across shards with sizing arithmetic, and handles a
    very hot key with local token batches, sub-counters or a deny cache.
  weight: 2
- id: client-feedback
  title: Clear throttling response
  description: >
    429 with Retry-After and limit/remaining headers so clients back off instead of
    retrying immediately.
  weight: 2
- id: dynamic-rules
  title: Rules managed outside the code
  description: >
    Tiers, routes and overrides live in a config store, cached in limiter memory,
    changed without a deploy, with shadow mode for new rules.
  weight: 2
  signals: [sql-db]
- id: multi-region-limits
  title: Global limits without cross-region calls
  description: >
    Enforces per region and reconciles asynchronously (shares or usage sync),
    accepting bounded overshoot instead of a synchronous global counter.
  weight: 1
```

## Trade-offs and Alternatives

- **Library in the gateway** calling Redis directly saves a hop (~0.3 ms). Better with a single gateway stack.
- **Sticky in-memory limiters.** Consistent hashing sends each key to one limiter node holding its buckets in memory, no shared store. Exact and fast; node changes reset some buckets.
- **Purely local limits** (limit divided by instance count). No dependency; accurate only when traffic per client is spread evenly.
- **Sliding window counter** instead of token bucket, when limits are stated per minute or hour.
- **Off-the-shelf enforcement** (cloud gateway or WAF rate rules, Envoy with a global rate limit service) when its matching and accuracy suffice.
- **Independent per-region limits** when customers are pinned to a region or limits are sold per region.
- **Queue and shape instead of reject** for internal async work (emails, webhooks) where delay is fine and dropping is not.

## Common Mistakes

- Non-atomic read-then-write, so concurrent instances all grant the last token.
- A sliding log for every caller without the memory arithmetic.
- No decision on fail open versus closed; the limiter becomes a single point of failure for the API.
- A synchronous cross-region counter adding ~100 ms per request.
- Limiting only by IP: NAT hides many users behind one address; IPv6 lets one attacker rotate through millions.
- Using each server's clock, so skew creates or loses tokens.
- Ignoring hot keys until one customer saturates a shard.
- 429 without `Retry-After`, inviting synchronized retry storms.

## Follow-up Questions

- **How do you limit by cost known only after the response, such as LLM tokens?** Charge an estimate up front, settle the difference on completion, and let the bucket go negative.
- **How do you roll out a new rule safely?** Shadow mode first, compare would-be denies per customer, then enforce for a small share of keys before all.
- **How would you cap concurrent in-flight requests?** Increment on start, decrement on finish, with each slot a lease expiring after the request timeout so crashed gateways do not leak slots.
- **A customer says they were throttled under their limit. How do you investigate?** Decision events show which rule denied and where; usual causes are regional shares, the daily quota, or a shared IP rule.
- **Does this stop DDoS?** Only application-level abuse by identifiable callers. Volumetric attacks must be absorbed earlier at the CDN or scrubbing edge.
- **What if a region's Redis Cluster is lost entirely?** Buckets restart full, giving one extra burst; daily quotas are rebuilt from gateway access logs, since decision events sample allows.
