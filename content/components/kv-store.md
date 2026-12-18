---
id: kv-store
name: Key-Value Store
category: database
shortLabel: KV Store
icon: key-square
aliases: [key value, kv, key-value database, nosql, hash table store, bloom filter]
examples: [Amazon DynamoDB, Aerospike, Redis with persistence, FoundationDB, TiKV, RocksDB]
---

A store that maps a key to a value and serves get, put and delete by key, partitioned by hashing the key across many nodes. It gives up query flexibility for predictable single-digit-millisecond latency at scale.

## When to use
- Nearly every access is by primary key: sessions, carts, user settings, short-code-to-URL mappings, idempotency keys.
- Very high throughput with linear horizontal scaling.
- Item-level atomicity is enough: conditional puts, compare-and-set, TTL.

## Trade-offs
- No joins and few secondary indexes; each new query pattern needs its own key design or table.
- Many are eventually consistent by default (quorum replication, last-writer-wins), so concurrent updates can be silently lost without conditional writes or version checks.
- One key is bounded by one partition's throughput (in DynamoDB roughly 1,000 writes/s and 3,000 reads/s per partition), so hot keys need special handling.
- Large values hurt latency and cost; keep blobs in object storage and store a pointer.
- LSM engines (RocksDB, Cassandra) read several immutable files, so each keeps an in-memory Bloom filter: "no" skips the disk read, "maybe" costs one. No false negatives; ~10 bits per key gives ~1% false positives. It cannot delete (counting or cuckoo filters can); compaction rebuilds it.

## Interview tips
- Write down the key and value explicitly and show that every read path in your API is a key lookup.
- State the consistency you need and how you get it: strongly consistent reads, R + W > N quorums, or conditional writes.
- Distinguish a durable KV store from a cache: what happens when a node restarts?
- A Bloom filter is also a compact seen-before check (a crawler's seen URLs), but a false positive silently drops a new item; use exact fingerprints if that matters.
- Expect questions on hot keys (caching, key salting), TTL expiry, and capacity per partition.
