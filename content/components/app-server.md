---
id: app-server
name: Application Server
category: compute
shortLabel: App Server
icon: server
aliases: [web server, api server, backend, application tier, monolith, stateless server, rest api, web tier]
examples: [Node.js, Spring Boot, Go net/http, FastAPI, Django, Ruby on Rails, ASP.NET Core]
---

The stateless tier that runs request-handling business logic: it parses requests, checks permissions, reads and writes data stores, and returns responses.

## When to use
- The default compute box for synchronous request/response paths in almost every design.
- One generic app tier fits simple problems; split into separate services only when parts must scale, deploy or fail independently.

## Trade-offs
- Keep it stateless (sessions in a token or cache, files in object storage) so any instance can serve any request and autoscaling is trivial. Local state breaks failover.
- Concurrency is finite: 200 worker threads at 50 ms per request handle about 4,000 requests/s. A slow dependency pins threads and stalls everything, so set timeouts and use async I/O or bulkheads.
- Database connections are the usual hidden limit: 200 instances with 20 pooled connections each means 4,000 connections, far more than one Postgres primary handles well without a pooler.
- Heavy work in the request path hurts tail latency; push it to a queue and workers.

## Interview tips
- Estimate the fleet: peak QPS divided by per-instance throughput, plus 30–50% headroom for failures and deploys.
- Say "stateless, behind a load balancer, autoscaled on CPU or request rate," and show where state lives instead.
- Expect "a downstream dependency is slow; what happens?" Timeouts, retries with backoff and a budget, circuit breakers, graceful degradation.
- Describe deploys: rolling or canary with connection draining, and a quick rollback.
