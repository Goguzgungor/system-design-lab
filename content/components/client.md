---
id: client
name: Client
category: edge
shortLabel: Client
icon: monitor-smartphone
aliases: [user, browser, mobile app, web app, frontend, end user, device]
examples: [Web browser (SPA), iOS app, Android app, CLI or SDK, IoT device]
---

The device or program that starts requests: a browser, a mobile app, an SDK, or a partner's backend calling your public API. It is the part of the system you do not control.

## When to use
- Every diagram starts with it: it shows where requests come from and over which protocol (HTTPS, WebSocket, gRPC, long polling).
- Draw separate clients when they behave differently: mobile on flaky networks, web, partner servers, internal admin tools.
- When work can move to the device: local caching, optimistic UI, offline queues, or uploading bytes straight to object storage with a presigned URL.

## Trade-offs
- You cannot force upgrades. Old app versions stay in use for months or years, so APIs need versioning and backward-compatible changes.
- Clients retry. Without idempotency keys, a retry after a timeout duplicates a payment or a post; retries without jitter turn a short outage into a retry storm.
- Client data is untrusted: clocks skew, payloads can be tampered with, and anything security-relevant must be checked on the server.
- Mobile round trips cost 100–300 ms and connections drop, which favours fewer, larger requests and resumable uploads.

## Interview tips
- State the client mix and the read/write ratio early; they drive the capacity numbers.
- Expect "the request timed out and the client retried; what happens?" Answer with idempotency keys and exponential backoff with jitter.
- Mention cursor-based pagination, compression and delta sync for mobile.
- Be ready to say how the client learns about new data: polling, long polling, SSE, WebSocket or push notifications.
