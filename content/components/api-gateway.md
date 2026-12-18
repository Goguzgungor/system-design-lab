---
id: api-gateway
name: API Gateway
category: edge
shortLabel: API Gateway
icon: door-open
aliases: [gateway, edge gateway, api proxy, bff, backend for frontend, ingress, graphql gateway]
examples: [Kong, AWS API Gateway, Apigee, Envoy Gateway, Azure API Management, NGINX]
---

The single entry point for external API traffic. It handles cross-cutting concerns (authentication, quotas, routing to backend services, request shaping) before requests reach your services.

## When to use
- Many services behind one public API: `/orders/*` goes to the order service, `/users/*` to the user service.
- Centralizing token validation, API keys, rate limits, CORS, request IDs and access logs instead of reimplementing them in every service.
- Different clients need different response shapes (backend-for-frontend), or protocols need translating, such as REST to gRPC.
- Canary routing and API versioning by path or header.

## Trade-offs
- One more network hop (typically 1–5 ms) and one more tier to scale and keep highly available.
- It turns into a bottleneck or a "god layer" when business logic creeps in; keep it to routing and policy.
- Aggregating many backend calls in the gateway couples its releases to theirs.
- Managed gateways get expensive per million requests at high QPS and impose payload and timeout limits.

## Interview tips
- Name the concrete duties: JWT validation, per-client rate limits, routing, request IDs for tracing.
- Know how it differs from a load balancer: the load balancer spreads traffic over instances; the gateway applies API policy and routes by endpoint. Often both exist, or one product does both.
- Expect "where is authorization checked?" Authentication at the gateway; fine-grained authorization in the service that owns the data.
- Do not add one to a two-service design by reflex; justify it.
