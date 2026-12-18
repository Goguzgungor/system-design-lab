---
id: geo-index
name: Geospatial Index
category: database
shortLabel: Geo Index
icon: map-pin
aliases: [geospatial, geohash, quadtree, spatial index, location index, proximity search, h3, s2, nearby search, location search]
examples: [PostGIS, Redis GEO, Uber H3, Google S2, Elasticsearch geo queries, MongoDB 2dsphere]
---

A spatial index that answers "what is near this point" or "what lies inside this area" quickly by encoding locations into cells (geohash, S2, H3) or trees (quadtree, R-tree), so a proximity query reads a few cells instead of scanning everything.

## When to use
- Nearby search: drivers near a rider, restaurants within 2 km, friends close by.
- Geofencing and region assignment: which city, zone or delivery area contains a point.
- Moving objects with frequent updates: 1M drivers reporting every 4 s is 250k writes/s.

## Trade-offs
- Cell size is a tuning decision: large cells return many candidates, small cells make one radius query span many cells. Queries must also read neighboring cells because a close point can sit across a boundary.
- Density varies by orders of magnitude between city centers and rural areas; fixed grids create hot cells, while adaptive quadtrees are harder to update and shard.
- Moving objects make the index write-heavy; an in-memory grid sharded by region beats a disk-based R-tree but needs a recovery story.
- Cell hits are only candidates; you still filter by exact distance and often rank by ETA rather than straight-line distance.

## Interview tips
- Name the scheme and the cell size at your search radius, for example geohash precision 6 (about 1.2 x 0.6 km) plus its 8 neighbors.
- Separate static places (PostGIS or a search index with geo queries) from moving entities (in memory, sharded by city or cell).
- Expect follow-ups on hot cells, the update-rate math, how stale a location may be, and how to expand the radius when too few results come back.
