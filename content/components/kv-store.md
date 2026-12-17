---
id: kv-store
name: Key-Value Store
category: database
shortLabel: KV Store
icon: key-square
aliases: [key value, kv, key-value database, nosql, hash table store]
examples: [Amazon DynamoDB, Aerospike, Redis with persistence, FoundationDB, TiKV, RocksDB]
---

A store that maps a key to a value (an opaque blob or a small item) and serves get, put and delete by key, partitioned by hashing the key across many nodes. It gives up query flexibility in exchange for predictable single-digit-millisecond latency at almost any scale.

## When to use
- Nearly every access is by primary key: sessions, carts, user settings, short-code-to-URL mappings, idempotency keys.
- Very high throughput with linear horizontal scaling, from hundreds of thousands to millions of operations per second.
- Item-level atomicity is enough: conditional puts, compare-and-set, TTL expiry.

## Trade-offs
- No joins and few or no secondary indexes; each new query pattern needs its own key design or a duplicated table.
- Many are eventually consistent by default (quorum replication, last-writer-wins), so concurrent updates can be silently lost without conditional writes or version checks.
- One key is bounded by one partition's throughput (in DynamoDB roughly 1,000 writes/s and 3,000 reads/s per partition), so hot keys need special handling.
- Large values hurt latency and cost; put blobs in object storage and store a pointer.

## Interview tips
- Write down the key and value explicitly and show that every read path in your API is a key lookup.
- State the consistency you need and how you get it: strongly consistent reads, R + W > N quorums, or conditional writes.
- Distinguish a durable KV store from a cache; interviewers often ask what happens when a node restarts or loses memory.
- Expect questions on hot keys (caching, key salting, write sharding), TTL expiry, and capacity per partition.
