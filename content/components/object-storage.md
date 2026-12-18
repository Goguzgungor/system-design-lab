---
id: object-storage
name: Object Storage
category: storage
shortLabel: Object Store
icon: archive
aliases: [blob storage, blob store, s3, bucket, file storage, data lake storage, gcs, media storage, image storage]
examples: [Amazon S3, Google Cloud Storage, Azure Blob Storage, Cloudflare R2, MinIO]
---

A flat, highly durable store for immutable blobs addressed by bucket and key over HTTP, replicated or erasure-coded across facilities and priced per GB-month, per request and per GB of egress. Large files live here; databases keep only pointers and metadata.

## When to use
- Media and files: images, video segments, user uploads, backups, ML datasets and model weights.
- Data lake storage for analytics (Parquet or Iceberg tables) and long-term log archives.
- Static assets served to users through a CDN.

## Trade-offs
- Tens of milliseconds to first byte; not for small, frequent reads or in-place updates. Objects are written whole, with multipart upload for large ones.
- Request and egress charges can exceed storage cost at high volume; a CDN in front reduces both.
- Listing is slow and paginated, so never use it as a query; keep a metadata index in a database.
- Request rates are limited per key prefix (a few thousand writes/s per prefix in S3), so spread hot keys across prefixes.
- Read-after-write is now strongly consistent in the major clouds, but cross-region replication is asynchronous.

## Interview tips
- Have clients upload and download directly with presigned URLs so large payloads bypass your app servers, then process asynchronously from an upload event.
- Distinguish durability (eleven nines) from availability, and mention storage classes with lifecycle rules moving data from hot to infrequent-access to archive.
- Expect follow-ups on resumable multipart uploads, deduplication by content hash, CDN invalidation or versioned keys, and access control for private files.
