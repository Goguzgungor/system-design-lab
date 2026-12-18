---
id: cdn
name: CDN
category: edge
shortLabel: CDN
icon: globe
aliases: [content delivery network, edge cache, edge network, pop, point of presence, static assets]
examples: [Cloudflare, Amazon CloudFront, Akamai, Fastly, Google Cloud CDN]
---

A network of edge servers (points of presence) that cache content close to users and terminate TLS there, cutting latency and taking load off the origin.

## When to use
- Static assets and media: images, JS and CSS bundles, video segments (HLS/DASH), software downloads.
- Shared, cacheable API responses or pages, even with short TTLs: 1–10 s of micro-caching absorbs traffic spikes.
- Global audiences: an edge hit costs 10–30 ms instead of 100–200 ms to a distant origin.
- DDoS absorption, WAF rules and TLS termination at the edge.

## Trade-offs
- Purges are slow and sometimes rate-limited. Prefer content-hashed, versioned URLs with long TTLs so you rarely need to purge.
- Per-user responses usually cannot be cached, and a wrong `Cache-Control` header or cache key can serve one user's data to another.
- Misses still reach the origin. A purge or a cold region can cause a thundering herd unless you add an origin shield (mid-tier cache) and request collapsing.
- Egress costs, and lock-in if you rely on vendor-specific edge compute.

## Interview tips
- Say which content goes through the CDN and the hit ratio you expect (95%+ for static media), then size origin traffic from the misses.
- Explain pull (fetch on first miss, the default) versus push or prefetch for large, predictable releases.
- For media, mention multiple renditions and signed URLs or tokens for private content.
- Expect "how do you update a cached file?" The best answer is a new versioned URL, not a purge.
