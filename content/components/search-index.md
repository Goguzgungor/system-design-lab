---
id: search-index
name: Search Index
category: database
shortLabel: Search Index
icon: text-search
aliases: [search engine, inverted index, full-text search, elasticsearch, elastic, lucene, autocomplete, typeahead]
examples: [Elasticsearch, OpenSearch, Apache Solr, Vespa, Typesense]
---

An inverted index that maps terms to the documents containing them, with relevance ranking (BM25), filters, facets and fuzzy matching, spread across shards and replicas. It is a derived read model, not the source of truth.

## When to use
- Full-text search over titles, descriptions, messages or logs, with typo tolerance, stemming and autocomplete.
- Combining text relevance with structured filters, facets and sorting (price, category, distance).
- Filtering on many optional fields that would need too many indexes in the primary database.

## Trade-offs
- Near-real-time rather than real-time: new documents become searchable after a refresh interval (about 1 s by default in Elasticsearch and OpenSearch), plus the delay of the pipeline that feeds it.
- Keeping it in sync is your job: dual writes drift, while CDC or an outbox feeding an indexer is reliable but adds moving parts.
- Primary shard count is set at index creation and only changes through split, shrink or reindex; changing the mapping or analyzers means reindexing into a new index and switching an alias.
- Memory- and disk-hungry; deep pagination and large aggregations are expensive.

## Interview tips
- Say what feeds the index (CDC or outbox, then a stream, then an indexer), how deletes propagate, and how you rebuild it from the source of truth.
- Size it: document count x average size x replicas, with shards of roughly 10–50 GB each.
- Expect questions on ranking (BM25 blended with popularity, recency or personalization), typeahead (edge n-grams or a dedicated suggester), and hybrid keyword plus vector search.
