---
id: service
name: Microservice
category: compute
shortLabel: Microservice
icon: box
aliases: [service, domain service, backend service, internal service, grpc service]
examples: [gRPC service on Kubernetes, Spring Boot service, Go service, service behind an Envoy or Istio mesh]
---

An independently deployable service that owns one business capability and its data, and talks to other services through APIs (REST, gRPC) or events.

## When to use
- Parts of the system with different scaling profiles, such as a read-heavy feed service and a write-heavy upload service.
- Domains owned by different teams that need to deploy on their own schedules.
- Failure isolation: a crash in recommendations should not take down checkout.
- In an interview, naming 3–6 services makes clear where responsibilities and data live.

## Trade-offs
- Function calls become network calls: added latency, partial failures, and timeouts and retries everywhere. A request that needs five services in series is only as available as all five together (five at 99.9% is about 99.5%).
- Each service owns its database, so cross-service joins and transactions turn into API composition, sagas or event-driven copies, and consistency becomes eventual.
- Operational cost: service discovery, distributed tracing, versioned contracts, per-service pipelines and on-call.
- Splitting too finely produces chatty calls and a distributed monolith that must be deployed in lockstep.

## Interview tips
- Draw boundaries around data ownership: say which service owns which table and is the source of truth.
- Expect "how do you keep data consistent across services?" Answer with sagas, the transactional outbox, and idempotent consumers.
- Use async events for side effects (notifications, analytics, search indexing) and synchronous calls only when the caller needs the answer.
- Cover discovery, timeouts, circuit breakers and tracing in one sentence rather than skipping them.
