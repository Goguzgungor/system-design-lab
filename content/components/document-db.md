---
id: document-db
name: Document Database
category: database
shortLabel: Document DB
icon: file-braces
aliases: [document store, json store, nosql, mongo, document-oriented database, mongodb]
examples: [MongoDB, Amazon DocumentDB, Couchbase, Google Firestore, Azure Cosmos DB]
---

A database that stores self-describing documents (JSON or BSON) in collections, with secondary indexes on fields inside them. Related data is usually embedded in one document rather than joined at read time.

## When to use
- Entities are hierarchical and read as a whole: a product with variants, a user profile with preferences, an article made of content blocks.
- Attributes vary across records or change often, such as catalog items whose fields depend on category.
- You want richer queries and secondary indexes than a key-value store, with sharding built in.

## Trade-offs
- Embedding duplicates data; changing a value copied into many documents becomes a fan-out update. Referencing instead means joins in application code.
- Unbounded arrays (comments, followers) grow documents toward size limits (16 MB in MongoDB) and make every update rewrite a large document; model them as separate documents.
- Multi-document transactions exist but are slower and more limited, especially across shards. Design so most writes touch one document.
- Flexible schema moves validation into the application; without schema validation rules, data drifts over time.

## Interview tips
- Show the document shape and justify embed vs. reference: embed what is read together and stays bounded, reference what grows without limit or is shared.
- Name the shard key and the index behind each query; an unindexed query is a full collection scan.
- Be ready for "why not a relational database?". If the design needs many joins or invariants across entities, interviewers will push back.
- Mention write and read concerns (for example majority) when durability or read-after-write matters.
