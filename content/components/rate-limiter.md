---
id: rate-limiter
name: Rate Limiter
category: edge
shortLabel: Rate Limiter
icon: gauge
aliases: [throttling, throttler, quota, rate limiting, token bucket, leaky bucket, sliding window, fixed window]
examples: [Redis with Lua token bucket, Envoy global rate limit service, NGINX limit_req, Cloudflare rate limiting, AWS WAF rate-based rules]
---

Caps how many requests a user, API key, IP or tenant can make per time window, rejecting the excess with HTTP 429 and a Retry-After header.

## When to use
- Protecting backends from abuse, scraping, credential stuffing and runaway clients.
- Enforcing plan quotas on a public API, for example 1,000 requests per minute per key.
- Guarding expensive or scarce operations: login attempts, SMS sends, LLM calls, writes to a hot partition.
- Load shedding: dropping low-priority traffic first during overload.

## Trade-offs
- Algorithms differ: token bucket allows bursts up to the bucket size; leaky bucket smooths output; fixed windows allow up to 2x the limit across a window boundary; a sliding-window log is exact but stores every timestamp; a sliding-window counter is a cheap approximation.
- A shared counter store such as Redis adds about a millisecond and a dependency. Decide whether to fail open (availability) or fail closed (protection) when it is down.
- Per-instance local limits are fast but drift as the instance count changes; hybrids sync local counts to the central store periodically.
- Identifying the caller is hard behind NAT and proxies; IP limits punish shared networks.

## Interview tips
- Say where it runs (gateway, sidecar or in the service) and what the key is (user, API key, IP, endpoint).
- Expect "how do you keep it accurate across 50 gateway nodes?" Atomic increments in a shared store, for example a Lua script in Redis, sharded by key.
- Explain the race in read-then-increment and how atomic operations remove it.
- Mention limit, remaining and reset headers, and clients backing off.
