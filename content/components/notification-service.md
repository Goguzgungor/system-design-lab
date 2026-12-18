---
id: notification-service
name: Notification Service
category: compute
shortLabel: Notifications
icon: bell
aliases: [push service, notifier, alerts, email service, sms service, push notifications, apns, fcm]
examples: [Apple Push Notification service, Firebase Cloud Messaging, Amazon SNS, Amazon SES, Twilio, SendGrid]
---

Delivers messages to users outside the live app session (push, email, SMS, in-app inbox), applying templates, user preferences and rate limits before handing off to delivery providers.

## When to use
- Telling users about events: a new message, an order shipped, a price alert, a login from a new device.
- Many producers need one consistent way to notify, with shared preferences, quiet hours and unsubscribe handling.
- Broadcasts to millions of users that must be spread out over time.

## Trade-offs
- Delivery is best-effort at the end: APNs, FCM and SMS carriers guarantee neither delivery nor timing, and device tokens go stale when apps are uninstalled.
- Providers rate-limit and charge per message (SMS especially), so you need per-channel queues, throttling, retries with backoff and sometimes a fallback provider.
- Retries risk duplicates; dedupe on a notification ID per user and event.
- Large fan-outs (one event to 10 million followers) need batching and must not block the producer.
- Over-notifying drives uninstalls, so batching into digests and per-user caps matter as much as throughput.

## Interview tips
- Make it asynchronous: producers publish events to a queue; the service checks preferences, renders templates and fans out to per-channel workers.
- Expect "how do you avoid sending the same push twice?" and "what if APNs is down?"
- Mention device-token storage and cleanup, priority tiers (one-time codes before marketing), and delivery and open tracking.
- Keep it separate from the real-time path: online users get the message over their open connection, offline users get a push.
