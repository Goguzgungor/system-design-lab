---
id: vector-db
name: Vector Database
category: database
shortLabel: Vector DB
icon: chart-scatter
aliases: [vector store, embedding store, ann index, similarity search, semantic search, knn, rag, embeddings]
examples: [pgvector, Pinecone, Milvus, Qdrant, Weaviate, FAISS, OpenSearch k-NN]
---

A store that indexes high-dimensional embedding vectors and answers approximate nearest-neighbor (ANN) queries, usually combined with metadata filters, using structures such as HNSW graphs or IVF with product quantization.

## When to use
- Semantic search and retrieval-augmented generation: find the passages whose embeddings are closest to the query's.
- Similarity and recommendations: similar products, images or songs, near-duplicate detection.
- Hybrid search that blends keyword relevance with vector similarity.

## Trade-offs
- Approximate by design: recall (often 95–99%) is traded against latency and memory through index parameters such as HNSW M and ef, or IVF nprobe.
- Memory-heavy: 100M vectors x 768 dimensions x 4 bytes is about 307 GB before index overhead; quantization shrinks that 4–32x at some cost in recall.
- Filtered queries are tricky: restrictive filters can starve ANN results unless the engine filters during traversal.
- Changing the embedding model means re-embedding and reindexing everything, since vectors from different models are not comparable.
- Frequent deletes and updates degrade HNSW graphs until they are rebuilt.

## Interview tips
- Size it: vector count, dimensions, bytes per dimension, replicas. Then choose in-memory HNSW, a disk-based index, or quantization.
- State a recall and latency target, such as recall@10 above 95% with p99 under 50 ms, and how you measure recall against exact search.
- Expect questions on the ingestion pipeline (chunking, embedding service, backfills), per-user access filtering, and whether pgvector in the existing Postgres is enough at your scale.
