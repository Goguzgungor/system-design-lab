---
id: websocket-server
name: WebSocket Server
category: compute
shortLabel: WebSocket
icon: cable
aliases: [realtime gateway, connection server, push server, socket server, chat gateway, sse server, presence, websockets, long polling, real-time, socket.io]
examples: [Node.js ws or Socket.IO, Elixir Phoenix Channels, Go gateway, AWS API Gateway WebSocket APIs, Centrifugo, Ably]
---

A stateful server that holds long-lived, two-way connections to clients so the backend can push events (messages, presence, live updates) with low latency.

## When to use
- Chat, collaborative editing, multiplayer games, live dashboards, ride tracking: anything needing server-to-client updates within ~100–500 ms.
- When polling would be wasteful: 10 million clients polling every 5 s is 2 million QPS of mostly empty responses.
- Server-Sent Events are enough for one-way push; WebSockets suit frequent traffic in both directions.

## Trade-offs
- Stateful: you need a connection registry (user to server) in a shared store and a pub/sub layer to route each message to the server holding the recipient.
- Capacity is bound by memory and file descriptors. A tuned host holds hundreds of thousands of mostly idle connections; planning at 100k per host, 10 million concurrent users need about 100 hosts plus headroom.
- Deploys and crashes drop connections; clients reconnect with backoff and jitter and fetch missed messages from durable storage using their last-seen ID.
- Load balancers must allow long-lived connections, and load stays uneven until clients reconnect.

## Interview tips
- Keep it thin: it terminates connections and forwards; business logic and persistence sit in services behind it.
- Expect "user A is on server 3 and user B on server 7; how does the message arrive?" Pub/sub (Redis, Kafka) or a registry lookup plus a direct call.
- Explain heartbeats for presence and dead-connection detection.
- Store first, then push: offline users get a push notification and sync on reconnect.
