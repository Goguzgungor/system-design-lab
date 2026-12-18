---
id: kv-store
name: Key-Value Store
category: database
shortLabel: KV Store
icon: key-square
aliases: [key value, kv, key-value database, nosql, hash table store, bloom filter, redis, dynamodb, presence, session store]
examples: [Amazon DynamoDB, Aerospike, Redis with persistence, FoundationDB, TiKV, RocksDB]
---

A store that maps a key to a value and serves get, put and delete by key, partitioned by hashing the key across many nodes. It gives up query flexibility for predictable single-digit-millisecond latency at scale.

## When to use
- Nearly every access is by primary key: sessions, carts, short-code-to-URL mappings, idempotency keys.
- Very high throughput with linear horizontal scaling, from hundreds of thousands to millions of operations per second.
- Item-level atomicity suffices: conditional puts, compare-and-set, TTL.

## Trade-offs
- No joins and few secondary indexes; each new query pattern needs its own key design or table.
- Many are eventually consistent by default (quorum replication, last-writer-wins), so concurrent updates can be lost without conditional writes.
- One key is bounded by one partition's throughput (in DynamoDB roughly 1,000 writes/s and 3,000 reads/s per partition), so hot keys need special handling.
- Large values hurt latency; keep blobs in object storage behind a pointer.
- LSM engines like RocksDB and Cassandra keep a per-SSTable Bloom filter (RocksDB: `filter_policy`, stored in the SST file, served from the block cache): "no" skips the disk read. No false negatives; ~10 bits per key gives ~1% false positives. It cannot delete (counting or cuckoo filters can) and does not help range or prefix scans.

## Interview tips
- Write down the key and value and show every read path is a key lookup.
- State the consistency you need and how: strongly consistent reads, R + W > N quorums, conditional writes.
- Distinguish a durable KV store from a cache: what happens when a node restarts?
- A Bloom filter is also a compact seen-before check (crawler seen URLs), but a false positive drops a new item; use a stored set of URL fingerprints if that matters.
- Expect questions on hot keys (caching, key salting, write sharding), TTL expiry, and capacity per partition.
