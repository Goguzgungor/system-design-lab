---
id: third-party-api
name: External Service
category: external
shortLabel: External API
icon: plug
aliases: [third-party api, external api, vendor, provider, integration, saas dependency, webhook, payment provider]
examples: [Stripe, Twilio, SendGrid, Google Maps Platform, Firebase Cloud Messaging, Auth0]
---

A dependency your system calls but does not operate: payment processors, SMS and email providers, maps and routing, identity providers, LLM APIs. Its latency, rate limits, outages and pricing are outside your control.

## When to use
- Buying a non-core capability instead of building it: card payments, push delivery, geocoding, fraud scoring.
- Reach you cannot replicate yourself, such as card networks or carrier SMS delivery.
- Drawing it explicitly so the failure modes and the data leaving your system are visible in the design.

## Trade-offs
- Your availability is capped by theirs: three 99.9% dependencies called synchronously in series give about 99.7%.
- Rate limits and quotas cap your throughput; bursts need queuing and backoff.
- Latency varies; a slow provider ties up threads and connections unless timeouts are strict.
- Outcomes can be ambiguous: a timeout does not tell you whether the charge or message went through.
- Lock-in, per-call cost, and privacy obligations when user data leaves your system.

## Interview tips
- Call it asynchronously through a queue when the user does not need the result immediately; otherwise wrap calls with timeouts, bounded retries with backoff and jitter, and a circuit breaker.
- Send idempotency keys on every mutating call so retries cannot double-charge, and reconcile with webhooks or periodic status polling.
- Expect questions on fallback providers (a second SMS vendor), receiving webhooks reliably (verify signatures, deduplicate, acknowledge fast and process async), and what users see while the provider is down.
