---
id: serverless-function
name: Serverless Function
category: compute
shortLabel: Function
icon: lambda
aliases: [lambda, faas, function as a service, cloud function, edge function]
examples: [AWS Lambda, Google Cloud Run functions, Azure Functions, Cloudflare Workers, Vercel Functions]
---

Code the platform runs on demand for each event or request, scaling from zero to thousands of concurrent instances and billed per invocation and execution time.

## When to use
- Spiky, low or unpredictable traffic where paying for idle servers is wasteful.
- Event glue: react to an object upload (generate thumbnails), a queue message, a change stream or a webhook.
- Short, stateless tasks for small teams that want no servers to manage.
- Edge functions for light logic near users: redirects, header rewrites, A/B routing.

## Trade-offs
- Cold starts add tens of milliseconds for light runtimes and up to seconds for large JVM packages; provisioned concurrency removes them at a cost.
- Hard limits on run time (15 minutes on Lambda), memory, payload size and account concurrency, which can throttle bursts.
- Unbounded scale-out can exhaust database connections; use a connection proxy or a store with an HTTP API.
- At steady high throughput, per-invocation pricing usually costs more than containers on reserved capacity.
- No state between invocations, and local testing and debugging are harder.

## Interview tips
- Justify it by traffic shape: bursty, event-driven or low volume. For a sustained 50,000 QPS core path, containers are usually cheaper and more predictable.
- Expect "what about cold starts?" and "what happens to the database when this scales to 3,000 instances?"
- Event sources retry on failure, so handlers must be idempotent.
- It can be the right choice for workers and pipelines even when the main API runs on containers.
