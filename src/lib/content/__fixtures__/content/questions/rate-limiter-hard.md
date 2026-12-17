---
slug: rate-limiter-hard
title: Design a Rate Limiter Hard
difficulty: hard
category: fundamentals
tags: [hashing]
summary: Shorten long URLs and redirect quickly.
timeLimitMinutes: 35
---

## Problem
Design it.

## Clarifying Questions
- **Question 0?** Answer 0.
- **Question 1?** Answer 1.
- **Question 2?** Answer 2.
- **Question 3?** Answer 3.
- **Question 4?** Answer 4.

## Functional Requirements
- shorten

## Non-Functional Requirements
- fast

## Capacity Estimation
math

## API Design
```http
POST /urls
```

## Data Model
table

## High-Level Design
Walkthrough.

```graph
nodes:
  - { id: client, type: client }
  - { id: lb, type: load-balancer }
  - { id: api, type: app-server, label: URL Service }
  - { id: cache, type: cache }
  - { id: db, type: kv-store }
edges:
  - { from: client, to: lb }
  - { from: lb, to: api }
  - { from: api, to: cache }
  - { from: api, to: db, style: dashed }
```

## Deep Dives
### One
text
### Two
text
### Three
text

## Key Points
```keypoints
- id: point-1
  title: Point 1
  description: Description of point 1.
  weight: 3
  signals: [cache]
- id: point-2
  title: Point 2
  description: Description of point 2.
  weight: 3
  signals: [cache]
- id: point-3
  title: Point 3
  description: Description of point 3.
  weight: 3
  signals: [cache]
- id: point-4
  title: Point 4
  description: Description of point 4.
  weight: 2
  signals: [cache]
- id: point-5
  title: Point 5
  description: Description of point 5.
  weight: 2
  signals: [cache]
- id: point-6
  title: Point 6
  description: Description of point 6.
  weight: 2
  signals: [cache]
```

## Trade-offs and Alternatives
- alt

## Common Mistakes
- mistake

## Follow-up Questions
- **Question 0?** Answer 0.
- **Question 1?** Answer 1.
- **Question 2?** Answer 2.
- **Question 3?** Answer 3.
- **Question 4?** Answer 4.
