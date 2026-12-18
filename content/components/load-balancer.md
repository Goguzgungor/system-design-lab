---
id: load-balancer
name: Load Balancer
category: edge
shortLabel: Load Balancer
icon: split
aliases: [lb, reverse proxy, l4 load balancer, l7 load balancer, alb, nlb, round robin]
examples: [AWS ALB, AWS NLB, NGINX, HAProxy, Envoy, Google Cloud Load Balancing]
---

Spreads incoming connections or requests across a pool of backends and stops sending traffic to instances that fail health checks. Works at layer 4 (TCP/UDP) or layer 7 (HTTP).

## When to use
- Any tier with more than one instance: app servers, internal services, read replicas.
- Horizontal scaling and zero-downtime deploys: drain connections from an instance, then replace it.
- TLS termination and routing by host or path (L7); very high connection rates or non-HTTP protocols (L4).

## Trade-offs
- It must itself be redundant. Managed load balancers are; self-hosted ones need an active-passive pair with a floating IP, or anycast/ECMP.
- L7 parsing costs CPU and a little latency; L4 is faster but cannot route by URL or retry an idempotent request on another backend.
- The algorithm matters: round robin ignores slow backends; least-requests or power-of-two-choices handles uneven request costs; consistent hashing gives cache affinity but uneven load with hot keys.
- Sticky sessions complicate scaling and failover; stateless backends avoid them.
- Long-lived connections (WebSockets, gRPC streams) stay pinned, so new instances get no load until clients reconnect.

## Interview tips
- Be specific: "L7, least-requests, health check on /healthz every 5 s, two failures to eject."
- Expect "isn't the load balancer a single point of failure?" Answer with redundant instances and DNS or anycast in front.
- For stateful routing, hash on a user or shard key rather than using sticky cookies.
- Know when no separate box is needed: client-side load balancing or a service mesh for internal calls.
