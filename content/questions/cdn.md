---
slug: cdn
title: Design a Content Delivery Network
difficulty: hard
category: infrastructure
tags: [cdn, edge, anycast, dns, caching, tiered-cache, invalidation, tls, networking, multi-tenant]
summary: Build a global multi-tenant CDN with PoP placement, anycast and DNS routing, tiered caching and origin shields, cache keys, fast purge and edge TLS.
timeLimitMinutes: 60
---

## Problem

We want to build our own content delivery network and sell it to other companies, the way commercial CDNs do. A customer points a hostname at us; we serve their website assets, images, downloads and video segments from servers close to their users, and go to the customer's origin only when we have to.

Design the CDN itself: how a user's request reaches one of our servers, what happens there, how content is cached and kept fresh, and how customers control it. We can buy hardware, rack space and connectivity wherever we want.

## Clarifying Questions

- **How much traffic?** Plan for 50 Tbps of egress and 20 million requests per second at peak, about half of that on average.
- **How many customers?** About 50,000 accounts with 1 million hostnames in total. Many are SaaS platforms whose own customers bring custom domains.
- **What content?** Mostly cacheable: web assets, images, software downloads, on-demand and live video segments. Some customers also send uncacheable API traffic that we only proxy.
- **Where are the users?** Everywhere, weighted toward North America, Europe and Asia. Cache hits should feel local: under about 30 ms to first byte in the metros we serve.
- **How fast must purges be?** Customers deploy many times a day and news sites fix headlines in minutes. A purge should take effect everywhere within a few seconds, by URL, by tag and by path prefix.
- **What about HTTPS?** Everything is HTTPS, with HTTP/2 and HTTP/3. We issue and renew certificates for customer hostnames automatically. Some customers upload their own certificates and do not want their private keys spread around.
- **Which security features are in scope?** Absorbing basic DDoS attacks is expected. WAF, bot management and edge compute are out of scope.
- **Do customers need logs?** Yes, per-hostname logs and metrics within a few minutes. Billing is per GB delivered.

## Functional Requirements

- Customers create a property: hostnames, origin servers, cache rules (TTLs, cache key, bypass rules) and certificate mode. Changes take effect globally within a minute.
- Route each user request to a nearby, healthy PoP with spare capacity.
- Serve cached content according to HTTP caching semantics (Cache-Control, ETag revalidation, Vary, range requests) and fetch misses through a cache hierarchy from the origin.
- Purge by URL, by tag (a cache-tag header set by the origin), by prefix, or everything for a property, and report when the purge is complete.
- Terminate TLS for customer hostnames over HTTP/1.1, HTTP/2 and HTTP/3; connect to origins over TLS.
- Proxy uncacheable requests to the origin over pooled connections.
- Near-real-time logs, analytics and usage-based billing.
- WAF, bot management, edge compute, image transformation (out of scope).

## Non-Functional Requirements

- **Availability:** 99.99% per property. Losing a server is invisible; losing a whole PoP moves its traffic within seconds (anycast) or about a minute (DNS).
- **Latency:** cache-hit TTFB p95 < 30 ms in served metros, which is mostly network RTT. On a miss, CDN processing adds < 10 ms beyond network transit through the tiers to the origin.
- **Offload:** byte hit ratio ≥ 95% for cacheable content; ≥ 98% of requests never reach the origin for well-configured properties.
- **Freshness:** nothing is served past its TTL unless the customer allows stale serving; purge p99 < 5 s globally.
- **Control plane:** config changes reach every PoP within 60 s (p99). If the control plane is down, the data plane keeps serving on the last good config.
- **Security:** strict tenant isolation in the cache; private keys never stored unencrypted on edge disks; certificates renewed automatically well before expiry.
- **Headroom:** handle 50 Tbps and 20M req/s at peak while losing the largest PoP in a region, plus attack traffic several times normal load.

## Capacity Estimation

**Traffic**
- Requests: 10M req/s average × 86,400 s ≈ 860B requests/day.
- Egress: 25 Tbps average ≈ 3.1 TB/s ≈ 270 PB/day delivered.
- Average response: 50 Tbps ÷ 20M req/s = 2.5 Mb ≈ 300 KB. The mix is bimodal: most requests are small assets and API calls, while most bytes are video segments and downloads.

**Edge servers**
- One edge server (2 × 100 GbE, 64+ cores, kernel or NIC TLS offload) sustains about 40 Gbps of mixed HTTPS traffic. With small objects, CPU spent on TLS and HTTP is the limit, not the NIC.
- At a 50% peak utilization target, leaving room for failover and attacks: 50 Tbps ÷ 20 Gbps ≈ 2,500 servers. Request rate: 20M ÷ 2,500 ≈ 8K req/s per server, which is comfortable.
- Across about 250 PoPs: big metros run 50–100 servers, small PoPs 4–8. About 20 of the largest PoPs also act as shields and carry extra storage.

**Cache storage**
- Per server: 512 GB RAM (about 400 GB for hot objects) and 8 × 7.68 TB NVMe ≈ 60 TB.
- Objects are sharded across a PoP's servers rather than copied to each, so a 10-server PoP holds about 600 TB and an 80-server metro PoP about 5 PB.
- Index memory: at a 100 KB average stored object, 60 TB is about 600M objects × about 100 B of index ≈ 60 GB of RAM per server.
- If about 5% of delivered bytes are distinct each day, the unique daily working set is about 13 PB. Edges keep each region's popular head; shields with about 10 PB each keep the long tail.

**Origin load**
- Edge hit ratio about 90% by requests, shield hit ratio about 80% of what reaches it: origins see 10% × 20% = 2% of requests, about 400K req/s at peak across all customers, instead of 2M req/s with no shield.
- An object requested once a day in each of 250 PoPs costs 250 origin fetches without a shield and 1 with one.

**Control plane and logs**
- Config: about 200K properties × 10 KB compiled ≈ 2 GB, held in memory on every server and updated with deltas.
- Certificates: 1M × about 4 KB chains ≈ 4 GB; keys are loaded lazily on first use.
- Purges: bursts of about 2K purge requests/s from deploy pipelines. Each must reach 250 PoPs, so 500K PoP deliveries/s, batched into a few hundred messages per PoP per second.
- Logs: 10M req/s × 400 B ≈ 4 GB/s ≈ 350 TB/day raw, about 35 TB/day compressed 10x.

## API Design

```http
# Control plane (customers)
PUT /v1/properties/{propertyId}
  {hostnames: ["static.shop.com"],
   origins: [{host: "origin.shop.com", port: 443}],
   cacheRules: [{match: "/assets/*", ttl: "365d", cacheKey: {query: "none"}},
                {match: "/api/*", bypass: true}],
   shield: "auto", tls: {mode: "managed"}}
  → 200 {version: 43, status: "deploying"}
# Validated and compiled into an immutable version; rollback = activate an older version.

POST /v1/purge
  {propertyId, type: "url" | "tag" | "prefix" | "all", values: [...],
   mode: "invalidate" | "delete"}
  → 202 {purgeId}
# invalidate = mark stale and revalidate with the origin; delete = refetch in full.

GET /v1/purge/{purgeId}
  → {status: "done", popsAcked: 250, popsTotal: 250, elapsedMs: 1840}

POST /v1/properties/{propertyId}/certificates
  {mode: "managed"} | {mode: "uploaded", certPem, keyPem} | {mode: "keyless", keyServer}

GET /v1/properties/{propertyId}/analytics?from=...&to=...&groupBy=status,pop

# Data plane
GET https://static.shop.com/app.9f3c.js
  → 200, Age: 3412, Cache-Status: edge; hit
# Edge to shield: same request plus internal headers (cache key, original fetch time, request ID).
```

## Data Model

**Control plane (Postgres, the source of truth)**
- `properties(property_id PK, account_id, active_version, updated_at)`
- `property_versions(property_id, version, config JSONB, created_by, created_at)`, PK (property_id, version). Rows are immutable.
- `hostnames(hostname PK, property_id, verified_at)`. The primary key stops two tenants from claiming one hostname, and a DNS TXT record proves ownership before activation.
- `certificates(cert_id PK, property_id, hostnames[], not_after, key_ref, mode)`, indexed on `not_after` for the renewal scheduler.
- Relational: small (GBs), linked data that needs constraints and transactions, and never read on the request path.

**Key store**: `key_ref` → private key encrypted under a key-encryption key held in an HSM-backed KMS, plus the public certificate chain.

**Distribution log (Kafka, mirrored to every region)**
- `config`: (property_id, version, compiled snapshot), log-compacted per property so a new server can rebuild the full state.
- `purges`: (property_id, type, value, mode, purged_at), partitioned by property_id so one property's purges stay ordered. Each PoP tracks its applied offset per partition.

**Edge server state (local to each server)**
- Config: hostname → compiled property config, in memory.
- Cache index, in memory: 128-bit hash of the cache key → {location in RAM or on disk, size, stored_at, expires_at, ETag or Last-Modified, tags}. A primary-key entry per URL lists its variants.
- Invalidation rules, in memory: (property_id, scope, value, purged_at), kept until the property's maximum TTL has passed.
- Object bodies: append-only log segments on NVMe, written sequentially and evicted a segment at a time. This avoids filesystem overhead and keeps SSD write amplification low.

**Routing state**: PoP inventory (announced prefixes, capacity, health, load) and a mapping table from client network (resolver IP or EDNS client subnet) to a ranked PoP list, rebuilt from latency measurements every few minutes and pushed to every DNS server.

**Logs**: edge → log pipeline (Kafka) → ClickHouse, partitioned by day and property, for analytics and billing.

## High-Level Design

The **data plane** is about 250 PoPs, each with border routers (BGP to transit providers and exchange peers), L4 load balancers, and edge servers that do TLS, HTTP and caching; every server is both a front end and a cache shard. About 20 large PoPs also serve as shields. The **control plane** holds the customer API, Postgres, the certificate manager, the key store and the Kafka distribution log. **Steering and observability** turn health and latency data into routing decisions.

**Cache hit**
1. The user resolves `static.shop.com`, which the customer has CNAMEd to `shop.cdn.example`. Our authoritative DNS (itself anycast) answers with an anycast address chosen for the resolver's network.
2. The user's TCP or QUIC packets reach the PoP that BGP considers closest. Routers spread flows with ECMP to L4 load balancers, which pick an edge server by consistent hashing on the flow (on the connection ID for QUIC) and remember the choice, so adding or removing servers does not break existing connections.
3. The edge server terminates TLS with the certificate matching the SNI, maps the Host header to the property's compiled config and computes the cache key.
4. Rendezvous hashing over the PoP's servers picks the key's owner. If that is this server it reads RAM or NVMe; otherwise it fetches from the owner across the PoP network, which adds about 0.1 ms. The hit is served with `Age` and `Cache-Status` headers.

**Cache miss**

5. The owner collapses concurrent requests for the key into one upstream fetch and sends it to the property's shield PoP over a persistent TLS connection.
6. The shield checks its own cache, collapses again, and on a miss fetches from the customer origin over a warm connection pool, validating the origin's certificate.
7. The response streams back through shield and edge to the user while both caches store it. Nobody waits for the whole body to arrive. Uncacheable responses pass through without being stored.

**Control path**

8. The control-plane API validates and compiles a config change, stores it as an immutable version in Postgres and publishes it to Kafka. An agent in each PoP pulls the new version, verifies it and swaps it in atomically on every server. Rollout is staged, canary PoPs first.
9. Purges are appended to the Kafka purge log. PoP agents apply them on shields first, then edges, and acknowledge offsets; the API reports completion once every PoP has acknowledged.
10. The certificate manager issues and renews certificates over ACME, wraps private keys with HSM-held keys, records certificates in Postgres and stores the wrapped keys in the key store. Edges fetch a hostname's certificate and wrapped key the first time they see its SNI and keep them in memory.

**Steering and observability**

11. Edges report health and load, and monitoring also collects real-user latency measurements. The steering controller turns them into DNS mapping tables and BGP actions, for example withdrawing an anycast prefix from a failing or overloaded PoP.
12. Access logs stream through the log pipeline into ClickHouse for customer analytics and billing.

```graph
title: CDN reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: End users
  - id: dns
    type: dns
    label: Authoritative GeoDNS (anycast)
  - id: pop-lb
    type: load-balancer
    label: PoP L4 LB (anycast VIP)
    note: ECMP + consistent hashing
  - id: edge
    type: cdn
    label: "Edge servers: TLS + HTTP"
  - id: edge-cache
    type: cache
    label: "Edge cache: RAM + NVMe"
    note: sharded across PoP servers
  - id: shield
    type: cdn
    label: Shield PoP (tier 2)
  - id: origin
    type: third-party-api
    label: Customer origin
  - id: control-api
    type: service
    label: Control-plane API
  - id: config-db
    type: sql-db
    label: "Postgres: properties, certs"
  - id: kafka
    type: event-stream
    label: "Kafka: config + purge log"
  - id: cert-mgr
    type: service
    label: Certificate manager (ACME)
  - id: keystore
    type: kv-store
    label: Key store (HSM-wrapped keys)
  - id: steering
    type: service
    label: Traffic steering controller
  - id: monitoring
    type: monitoring
    label: Health checks + RUM
  - id: logs
    type: logging
    label: Log pipeline
  - id: analytics
    type: data-warehouse
    label: "ClickHouse: analytics, billing"
edges:
  - from: client
    to: dns
    label: resolve CNAME
  - from: client
    to: pop-lb
    label: HTTPS / QUIC
  - from: pop-lb
    to: edge
  - from: edge
    to: edge-cache
    label: lookup / fill
  - from: edge
    to: shield
    label: miss (collapsed)
  - from: shield
    to: origin
    label: miss, pooled TLS
  - from: edge
    to: keystore
    label: cert + key by SNI
  - from: control-api
    to: config-db
  - from: control-api
    to: kafka
    label: config, purges
    style: dashed
  - from: control-api
    to: cert-mgr
    label: issue / renew
  - from: cert-mgr
    to: config-db
    label: cert records
  - from: cert-mgr
    to: keystore
    label: wrapped keys
  - from: kafka
    to: shield
    label: purges first
    style: dashed
  - from: kafka
    to: edge
    label: config + purge agents
    style: dashed
  - from: edge
    to: monitoring
    label: health, load
    style: dashed
  - from: monitoring
    to: steering
    style: dashed
  - from: steering
    to: dns
    label: PoP rankings
    style: dashed
  - from: steering
    to: pop-lb
    label: BGP announce / withdraw
    style: dashed
  - from: edge
    to: logs
    label: access logs
    style: dashed
  - from: logs
    to: analytics
    style: dashed
```

## Deep Dives

### Request routing: anycast, DNS steering, or both

1. **DNS steering to unicast PoP addresses.** Authoritative DNS picks a PoP per query from the resolver's location (or the EDNS client subnet when the resolver sends one), a latency map and PoP load, and returns that PoP's addresses with a 20–60 s TTL.
   - Pros: precise per-PoP load control that can weigh capacity and cost; draining a PoP is easy.
   - Cons: the decision is made for the resolver, not the user, so a public resolver without client subnet support can send users to a distant PoP. Failover waits for the TTL, and some resolvers and clients hold records longer. Each PoP's unicast addresses are directly exposed to attacks.
2. **Anycast.** Every PoP announces the same prefixes over BGP, and the internet delivers each packet to the "closest" announcement.
   - Pros: no dependence on where the resolver is. Failover is a route withdrawal that converges in seconds to about a minute. A volumetric attack is split across every PoP announcing the prefix.
   - Cons: BGP picks routes by policy and AS-path length, not latency, so a peering arrangement can send users to a far PoP. Load control is coarse (withdraw a prefix, prepend the AS path, tag routes with BGP communities). A route change in the middle of a connection can move a long TCP flow to a PoP that has no state for it; this is rare and harmless for short requests.
3. **Hybrid (the reference).** All PoPs announce a global anycast prefix, and each region's PoPs also announce a regional anycast prefix. DNS normally returns the global address. When a region runs hot, the steering controller has DNS hand some client networks another region's prefix, and it withdraws a single PoP's announcements to take that PoP out within seconds.

Anycast gives fast failover and spreads attacks out at no extra cost; DNS adds the load awareness anycast lacks. The authoritative DNS servers are anycast too, so DNS is not a single point of failure.

The feedback loop matters as much as the mechanism. Real-user measurements (sampled page loads timing requests to several PoPs) and synthetic probes rebuild the mapping every few minutes; networks that BGP sends to the wrong PoP get fixed with BGP communities or new peering. Before maintenance a PoP's routes are prepended, then withdrawn, so existing connections finish.

### PoP placement, sizing and load inside a PoP

**Placement.** PoPs go where user networks interconnect: the main internet exchanges in each large metro, where we can peer settlement-free with access ISPs, which is cheaper than transit and fewer hops away. New PoPs go where real-user data shows RTT above 30 ms for many users, ranked by users served × latency gained ÷ cost. For heavy, predictable traffic such as video, cache appliances can sit inside large ISPs, filling from the nearest PoP like an extra tier.

**Sizing.** Each PoP carries its normal peak, plus the traffic of its largest neighbor if that neighbor fails, plus attack headroom. That is why servers run at about 50% at peak.

**Layer 4.** Routers spread flows with ECMP to L4 load balancers, which run as XDP/eBPF programs on commodity servers. They combine consistent hashing (Maglev-style) with a connection table, so adding or removing an edge server moves about 1/N of new flows and no existing ones. QUIC packets are routed by connection ID, because a client's IP and port can change mid-connection.

**Layer 7 cache sharding.** If every server caches on its own, a 50-server PoP stores each hot object 50 times and the effective cache is one server's disk. Instead, the server that terminated TLS (the front) computes the key and asks the owner picked by rendezvous hashing (the back). Effective capacity is the sum of all disks, and long-tail hit ratio rises sharply. When a server dies, rendezvous hashing moves only that server's keys, and they refill from the shield, not the origin.

**Hot objects.** One owner for a viral object would receive the whole PoP's requests for it. Fronts therefore keep a small RAM cache of keys whose request rate crosses a threshold, so the hottest objects are served by every front without the extra hop.

**Storage efficiency.**
- Admission: often more than half of distinct objects are requested only once. Writing them to flash wastes endurance and pushes out useful objects. Objects are admitted to NVMe on their second request within a window, or through a frequency sketch (TinyLFU).
- Eviction: segmented LRU in RAM. On NVMe, log segments are evicted FIFO and hot objects in them are reinserted, which keeps writes sequential.
- Large files are cached in fixed slices (for example 2 MB) keyed by (key, slice index). A range request, or a viewer who stops after 10% of a 4 GB file, only pulls the slices it touches.

### Tiered caching, origin shielding and request collapsing

1. **Flat.** Every edge goes straight to the origin on a miss. Origin load grows with PoP count (250 fetches for a long-tail object), and a newly popular object hits the origin from every PoP at once.
2. **Fixed shield per property (the reference default).** Each property gets a primary shield, the shield-capable PoP with the lowest measured RTT to its origin, and a secondary in another metro. Every edge miss goes to the shield, and only the shield talks to the origin.
   - Pros: maximum offload; the origin sees only a few known addresses, and the shield-to-origin hop is short.
   - Cons: the shield concentrates that property's misses, and edges far from it pay a long RTT on each miss (Sydney to Virginia is about 200 ms).
3. **Hashed regional tier.** In each region, edges consistent-hash every key over the region's tier-2 PoPs, so each key has one tier-2 owner per region.
   - Pros: spreads load and keeps miss latency within the region.
   - Cons: each region fetches from the origin separately.

The reference uses option 2 by default. For very large properties with global audiences it puts option 3 between edge and shield (edge → regional tier → shield → origin). The extra hop costs only on misses and is enabled per property based on traffic.

**Request collapsing.**
- At every tier, the first miss for a key creates an in-flight entry. Concurrent requests attach to it and are fed from the same response as it streams in, so a viral object causes at most one fetch per tier node.
- The pitfall: if the origin answers `Cache-Control: private` or sets a cookie, the waiting requests must not get that response. The edge releases them to fetch individually and records a short "hit-for-pass" marker on the key (about 2 minutes), so later requests skip collapsing instead of queuing behind each other.

**Freshness and origin protection.**
- Expired objects are revalidated with `If-None-Match` or `If-Modified-Since`. A 304 renews the TTL without resending the body.
- `stale-while-revalidate` serves the old copy at once and refreshes in the background, so users never wait on the origin for hot objects.
- `stale-if-error` serves stale content for a configured window while the origin is down or returning 5xx, so the CDN masks origin outages.
- Negative caching: 404s are cached briefly (about 10 s) so a popular missing URL does not hammer the origin.
- Shields cap concurrent connections per origin and queue the excess.

### Cache keys and invalidation

**Cache key.**
- Default key: property ID + host + path + normalized query. The property ID keeps tenants apart even if a hostname moves to another account.
- Normalization: lowercase the host, normalize percent-encoding, sort query parameters and drop configured ones (`utm_*`, click IDs). Customers set include or exclude lists; static rules usually ignore the query.
- Variants: `Vary` is honored only on normalized values. `Accept-Encoding` maps to {br, gzip, identity}. `Vary: User-Agent` or `Cookie` either maps to a few configured device classes or makes the response uncacheable; otherwise every distinct header value creates a separate copy and the hit ratio collapses. Variants hang off a primary key (the URL), so a URL purge removes all of them.
- Cache poisoning: a request header that changes the origin's response but is not in the key (for example `X-Forwarded-Host`) lets one attacker poison the cached copy for everyone. Edges forward only headers that are in the key or explicitly allowed, and overwrite the rest.

**Invalidation options.**
1. **TTL plus versioned URLs.** Content-hashed asset names (`app.9f3c.js`) with year-long TTLs need no purge, and we recommend them. Not enough alone: customers must fix mistakes immediately and cannot version every URL.
2. **Eager delete by enumeration.** Find every matching object and delete it. Cheap for one URL (hash the key, delete). Tag and prefix purges, though, need disk scans or large tag → keys indexes on every server, and purging a popular tag touches millions of entries.
3. **Lazy invalidation rules (the reference for tag, prefix and all).** A purge becomes a rule (property, scope, value, purged_at). On each lookup the server checks the object's `stored_at` against the rules for its property: a hash lookup per tag, a per-property prefix trie, and the property-wide rule. An object stored before a matching rule counts as expired. Soft purge revalidates with its ETag; hard purge refetches. Applying a purge costs O(1) per server, a hit costs a few hash lookups, and a rule is dropped once the property's maximum TTL plus stale window has passed.

The reference applies URL purges directly to the entry by key (delete, or mark stale for a soft purge) and uses rules for the other scopes.

**Propagation.**
- The control-plane API appends the purge to Kafka and returns a purge ID. Each PoP's purge agent consumes from its region's mirror, broadcasts the purge inside the PoP, collects acknowledgments from every server, then commits its offset and reports back. Typical global completion is 1–2 s, mostly cross-region replication.
- **Tier ordering.** If an edge purges first and refetches from a shield that has not purged yet, it re-caches the old object. Two defenses: the control plane releases each purge to edges only after every shield has acknowledged it (a few hundred milliseconds, or a timeout), and an edge records an object's original origin-fetch time (passed down by the shield) as `stored_at`, so a copy fetched before the purge still matches the rule and is refetched with a cache-bypass flag.
- **Lagging PoPs.** A PoP more than about 30 s behind on the purge log is withdrawn from anycast and DNS until it catches up. A restarting server replays rules from its last checkpoint before rejoining the hash ring. "A PoP missed a purge" becomes "a PoP served no traffic", which is the safer failure.
- **Clocks.** `purged_at` is set by the control plane. Servers are NTP-synced to within milliseconds, and a 1 s safety margin in the comparison covers skew.
- Per-account purge rate limits and a cap on live rules per property protect the log; past the cap, rules collapse into a property-wide rule.

### TLS at the edge

The problem: 1M hostnames, millions of new connections a minute, keys needed in 250 PoPs, and shrinking certificate lifetimes.

**Issuance and renewal.**
- Managed certificates come from ACME CAs. Validation uses HTTP-01, answered by our own edges once the customer's CNAME points at us, or DNS-01, where the customer delegates `_acme-challenge` to a zone we control so we can issue before traffic moves.
- Public certificate lifetimes are being cut in stages, to 200 days from March 2026, 100 days from March 2027 and 47 days from March 2029, so renewal must be fully automatic. Renew at about two thirds of the lifetime, keep two CAs for redundancy, and alert on any certificate within 14 days of expiry.
- Issue ECDSA P-256 certificates by default, because ECDSA signing is far cheaper than RSA-2048. Serve an RSA certificate only to old clients that do not offer ECDSA.

**Where private keys live.**
1. **Plaintext keys on every edge disk.** Simple, but one compromised server exposes every customer's key. Rejected.
2. **Wrapped keys fetched on demand (the reference default).** Keys are stored encrypted under a key-encryption key held in an HSM-backed KMS. The first time an edge sees an SNI, it fetches the certificate and wrapped key, asks the regional KMS to unwrap it (authenticating with its own machine identity), and keeps the plaintext only in the TLS process's memory, LRU-bounded. Cutting off a compromised server means revoking its machine identity.
3. **Keyless (remote signing).** The key never leaves a key server, ours or the customer's. During a full handshake the edge sends the data to be signed over mTLS and gets the signature back. That adds one round trip to the key server on full handshakes; resumed sessions skip it. Offered to customers who need their keys to stay in their own HSM.

**Handshake cost.**
- TLS 1.3 needs one round trip for a full handshake, and HTTP/3 folds the transport and TLS handshakes into one.
- Session resumption: ticket-encryption keys rotate hourly and are shared by every server in a region, so a client resuming on another server or PoP skips the certificate signature.
- 0-RTT early data is accepted only for idempotent requests (GET, HEAD), because it can be replayed.
- Current browsers enable hybrid post-quantum key exchange (X25519 with ML-KEM) by default. The bigger ClientHello often spans two packets, which the L4 layer and QUIC routing must handle.

**Toward the origin.** Shields validate the origin's certificate against the configured hostname, can present a client certificate (authenticated origin pulls) so the origin rejects traffic that bypasses the CDN, and reuse pooled connections so most origin requests skip the handshake.

**Rotation and revocation.** OCSP is optional for public CAs and some have retired it, so the design relies on short-lived certificates and fast reissue. On renewal or key compromise, an event on the config log makes edges drop the cached certificate and key, and the old wrapped key is deleted; after a compromise the certificate is also revoked at the CA.

## Key Points

```keypoints
- id: request-routing
  title: Routing users to a nearby healthy PoP
  description: >
    Users reach the edge through anycast and/or DNS-based steering; the design covers how
    proximity is measured, how load and failures move traffic (route withdrawal, short DNS
    TTLs), and each method's weakness (BGP ignores latency, resolvers are not users).
  weight: 3
  signals: [dns, load-balancer]
- id: pop-placement-capacity
  title: PoP placement and capacity headroom
  description: >
    PoPs sit at interconnection points close to user networks and are sized from traffic
    math with headroom for a neighboring PoP's failure and for attack traffic.
  weight: 2
- id: in-pop-cache-sharding
  title: A PoP's servers act as one cache
  description: >
    Connections are spread with consistent hashing, and objects are sharded across a
    PoP's servers by cache key, with hot objects replicated, so capacity adds up instead
    of every server caching the same objects.
  weight: 2
  signals: [load-balancer, cache]
- id: tiered-cache-origin-shield
  title: Tiered caching and origin shielding with request collapsing
  description: >
    Edge misses go through an upper tier or shield before the origin, and concurrent misses
    for the same object are collapsed, so origin load does not grow with the number of
    PoPs or with sudden popularity.
  weight: 3
  signals: [cdn]
- id: cache-key-design
  title: Correct, tenant-safe cache keys
  description: >
    Keys include the tenant or host and a normalized path and query, limit variants to a
    bounded set of values, and keep unkeyed inputs from changing origin responses,
    avoiding cross-tenant leaks, cache poisoning and a collapsed hit ratio.
  weight: 3
- id: fast-global-invalidation
  title: Fast, reliable global invalidation
  description: >
    Purges by URL, tag and prefix travel through a durable, ordered log with per-PoP
    acknowledgments, are cheap to apply (rules or generations, not scans), respect the
    order of cache tiers, and handle PoPs that fall behind.
  weight: 3
  signals: [event-stream, message-queue]
- id: edge-tls
  title: TLS termination at scale
  description: >
    Certificates for many hostnames are issued and renewed automatically and selected by
    SNI; private keys are protected (encrypted at rest and unwrapped in memory, or kept on
    a remote signer), and session resumption keeps handshake cost down.
  weight: 2
- id: control-plane-decoupled
  title: Control plane kept off the request path
  description: >
    Customer configuration is versioned, validated and pushed to every server ahead of time
    with a staged rollout; edges keep serving on the last good config if the control plane
    fails, and nothing central is consulted per request.
  weight: 2
  signals: [event-stream, sql-db]
- id: origin-protection-stale-serving
  title: Protecting origins and masking their failures
  description: >
    Revalidation, stale-while-revalidate, stale-if-error, negative caching and per-origin
    connection limits keep the origin healthy, and keep content available when it is not.
  weight: 1
```

## Trade-offs and Alternatives

- **DNS-only steering with unicast PoP addresses.** Finer load control and simpler networking. A good fit with fewer, larger PoPs, or without our own ASN and address space, at the cost of slower failover and resolver-location errors.
- **Pure anycast with no DNS steering.** The simplest to operate and the strongest against volumetric attacks. Fine when PoPs are provisioned evenly.
- **Push (pre-positioned) content.** For a known catalog such as software releases or a streaming library, copy content to PoPs or ISP appliances off-peak. No cold misses, but wasteful for long-tail web content.
- **Flat caching or a single global shield.** Enough for a small CDN with tens of PoPs, or for one company's internal CDN.
- **A hashed regional tier as the default** instead of a shield per property. Spreads load better when a few huge customers with global audiences dominate traffic.
- **An eager tag index instead of lazy rules.** Keep tag → keys on each server and delete at once. Space is freed immediately and purge counts are exact, at a higher memory cost.
- **TTLs and versioned URLs only, with no purge system.** Valid for an internal CDN serving one company's build artifacts.
- **Keyless TLS for every customer.** The strongest key isolation, paid for with a dependency on key servers and extra handshake latency.
- **Buying instead of building (multi-CDN).** If the goal is delivery rather than selling a CDN, two commercial CDNs behind DNS-based switching are enough.

## Common Mistakes

- Drawing the CDN as one box, with no explanation of how a user reaches a PoP or what happens inside it.
- Claiming anycast routes to the lowest-latency PoP, or doing GeoIP on the user's address when DNS only sees the resolver.
- One cache layer talking straight to the origin with no request collapsing, so the origin falls over on a newly popular object or after a purge.
- Cache keys without the host or tenant (leaking content across customers), or with every header and cookie (hit ratio near zero); honoring `Vary: User-Agent` as is.
- Purges done as synchronous calls to every server, as disk scans, or fire-and-forget with no acknowledgments or plan for offline PoPs.
- Calling a central database or config service on every request.
- Plaintext private keys on every edge, or manual certificate renewal.
- Sizing PoPs for average traffic, with no headroom for a neighbor's failure or an attack.

## Follow-up Questions

- **A 3 Tbps volumetric attack targets one customer. What happens?** Anycast splits it across all PoPs. XDP filters in the L4 layer drop spoofed and malformed packets, and SYN cookies handle SYN floods, before the HTTP stack sees anything. Per-IP and per-property rate limits handle layer-7 floods. The customer can be moved to a dedicated prefix so their traffic can be isolated or blackholed without affecting others.
- **How do you serve live video well?** Segments are immutable and cacheable; manifests get a 1–2 s TTL. Collapsing is critical, because thousands of viewers ask for each new segment within the same second. For low-latency HLS the edge holds blocking playlist requests until the next part exists, instead of polling the origin.
- **How do you speed up uncacheable API traffic?** Terminate TCP and TLS at the nearby edge, then forward over long-lived connections across our backbone to the PoP nearest the origin, avoiding repeated handshakes and using better paths than the public internet.
- **A customer purges everything on a busy site. What do you watch for?** The origin suddenly sees the full miss rate. Soft purge (mostly 304s on revalidation), the shield absorbing edge misses, request collapsing and per-origin concurrency limits keep it standing.
- **How do you roll out new edge software safely?** Canary servers in one PoP, then a few PoPs, then a growing percentage, comparing error rate, TTFB and hit ratio against controls with automatic rollback. Config versions get the same staged rollout, because one bad config can break every property.
- **How do you keep billing accurate?** Each edge emits per-minute byte counts per property with sequence numbers; the pipeline deduplicates by (server, sequence) and sums them into hourly usage records, with raw logs as the audit trail.
- **How do you measure and improve hit ratio?** Track request and byte hit ratio per property and tier, with a reason for each miss: first fetch, expired, evicted, uncacheable or purged. Many uncacheable misses point to cookies or Cache-Control headers; many evictions point to capacity or admission; many first fetches across PoPs mean tiered caching should be on.
