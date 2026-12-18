---
id: id-generator
name: ID Generator
category: compute
shortLabel: ID Generator
icon: hash
aliases: [unique id, snowflake, sequence, ticket server, uuid, key generation service, kgs, ulid, short code]
examples: [Snowflake-style IDs, UUIDv7, ULID, database sequences, range allocator backed by etcd or ZooKeeper]
---

Produces unique identifiers across many machines without a central bottleneck, often with extra properties such as rough time ordering or a short length.

## When to use
- Primary keys in sharded databases, where per-shard auto-increment values would collide.
- IDs that should sort by creation time (messages, posts, events), so they double as pagination cursors.
- Short codes (URL shortener, invite codes) that must be unique.

## Trade-offs
- Random UUIDv4 (128 bits) needs no coordination but is large and scatters B-tree inserts; UUIDv7 and ULID put a timestamp first to keep inserts local.
- Snowflake-style 64-bit IDs (41 bits of milliseconds, 10 bits of worker ID, 12 bits of sequence) allow 4,096 IDs per millisecond per worker and fit in a long, but need unique worker IDs and break if the clock moves backwards.
- A central counter is simple and strictly ordered but is a bottleneck and single point of failure. Leasing ranges (say 1,000 IDs at a time) to each server removes most of that load, at the cost of gaps and only rough ordering.
- Sequential IDs are guessable; expose opaque or encoded IDs when enumeration is a risk.

## Interview tips
- Ask which properties matter: size, sortability, guessability, global uniqueness.
- Expect "what if the clock goes backwards?" Wait until it catches up or refuse to issue IDs; assign worker IDs through a coordination service.
- For short codes: 62^7 is about 3.5 trillion, so 7 base62 characters cover billions of links.
- It is usually a library inside each service rather than a network hop; say so.
