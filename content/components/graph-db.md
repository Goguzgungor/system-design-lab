---
id: graph-db
name: Graph Database
category: database
shortLabel: Graph DB
icon: share-2
aliases: [graph store, property graph, knowledge graph, neo4j, triple store, social graph]
examples: [Neo4j, Amazon Neptune, JanusGraph, TigerGraph, Memgraph]
---

A database that stores entities as nodes and relationships as first-class edges with properties, and answers traversal queries (neighbors, paths, patterns) by following edges instead of joining tables.

## When to use
- The core query walks several hops: friends of friends, "people you may know", fraud rings that share devices or cards, permission inheritance, dependency graphs.
- The relationships are the data and query patterns keep changing (Cypher or Gremlin pattern matching).
- Knowledge graphs that feed recommendations or retrieval.

## Trade-offs
- Hard to scale horizontally: partitioning a graph cuts edges, and multi-hop traversals across machines become network-bound. Many deployments are a single primary with read replicas.
- Supernodes (an account with 100M followers) make traversals explode unless you cap degree, sample, or special-case them.
- Weak at bulk aggregation; whole-graph algorithms such as PageRank or community detection usually run offline in a batch engine.
- Smaller ecosystem and fewer engineers who operate it well.

## Interview tips
- Add it only when the main query is multi-hop. A one-hop follower list is better kept as an adjacency list in a KV or wide-column store, which is how large social networks typically store their graphs.
- Estimate traversal fan-out: two hops at 300 friends each touches about 90,000 nodes, so interactive latency needs precomputation or result caps.
- Expect follow-ups on supernodes, how the graph stays in sync with the system of record (CDC), and whether a nightly precomputed result would serve the product just as well.
