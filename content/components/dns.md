---
id: dns
name: DNS
category: edge
shortLabel: DNS
icon: signpost
aliases: [domain name system, name resolution, geodns, resolver, latency-based routing]
examples: [Amazon Route 53, Cloudflare DNS, Google Cloud DNS, NS1, Azure DNS]
---

Resolves hostnames to IP addresses. Managed DNS also steers traffic: it can return different answers by geography, latency or weight, and drop unhealthy endpoints based on health checks.

## When to use
- Sending users to the nearest healthy region (GeoDNS or latency-based records).
- Multi-region failover, active-passive or active-active: health checks remove a failed region's records.
- Weighted records for gradual migrations, blue/green cutovers between stacks, or splitting traffic between providers.

## Trade-offs
- Caching is outside your control. Resolvers and clients keep answers for the TTL, and some ignore it, so even with a 60 s TTL a share of users keeps hitting a dead region for minutes.
- Low TTLs (30–60 s) speed up failover but raise query volume and add lookup latency on misses.
- Routing is coarse: DNS sees the resolver's location, not the user's (EDNS Client Subnet helps only partly), and knows nothing about per-server load.
- It is not a load balancer: plain round-robin DNS keeps returning dead servers and spreads load unevenly behind large shared resolvers.

## Interview tips
- One sentence is usually enough: "GeoDNS sends users to the closest healthy region." Go deeper only for multi-region or CDN questions.
- Expect "how fast is failover?" Health-check interval plus TTL plus resolvers that ignore TTL. Anycast or a global load balancer fails over in seconds.
- Know the difference between DNS-based routing and anycast, where one IP is announced from many locations via BGP.
- Every request depends on DNS; for critical systems mention a provider with a strong SLA or two providers.
