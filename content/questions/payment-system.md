---
slug: payment-system
title: "Design a Payment System"
difficulty: hard
category: commerce
tags: [payments, idempotency, double-entry-ledger, reconciliation, state-machine, outbox, exactly-once, psp]
summary: Charge buyers through external payment providers and pay out sellers with no double charges, no lost money and a ledger that always balances.
timeLimitMinutes: 60
---

## Problem

We run a large online marketplace: millions of buyers and a few million third-party
sellers. Today the order service calls a single payment provider directly, and finance
reconciles the numbers in spreadsheets at the end of the month. That will not survive
the next stage of growth.

Design the payment system behind checkout. Buyers pay for their orders, sellers receive
their money minus our commission on a regular schedule, and refunds have to work.

Money is involved, so be explicit about what happens when something fails halfway
through.

## Clarifying Questions

- **Are we building a card processor, or integrating with existing payment providers?** Integrate. We use external payment service providers (PSPs): one today, and we want a second for redundancy. We never connect to card networks directly.
- **Do we handle raw card numbers?** We would rather not. The PSPs offer client-side SDKs that tokenize cards, and we only want tokens on our side.
- **What volume should we plan for?** About 20 million payments per day, average order around $40. Flash sales push traffic to roughly 10x the daily average for an hour or two.
- **When is the buyer actually charged?** Authorize at checkout, capture when the seller ships, which is usually within 3 days. Digital goods are captured immediately.
- **Which payment methods and currencies?** Cards and wallets through the PSP, in about 20 currencies. Stored buyer balances, buy-now-pay-later and crypto are out of scope.
- **How are sellers paid?** Daily payouts to their bank accounts, net of commission and minus a reserve for refunds. Seller onboarding and KYC already exist elsewhere.
- **What about fraud?** An internal risk service returns a score for each payment. You call it; you do not build it.
- **How exact must the books be?** To the cent. Finance needs an auditable ledger kept for seven years, and every PSP settlement has to be explained.

## Functional Requirements

- Authorize a payment for an order at checkout, including a 3-D Secure challenge when the issuer requires one.
- Capture fully or partially when the order ships; void the authorization when an order is cancelled.
- Refund fully or partially, possibly several times per payment, never more than was captured.
- Record every money movement in a double-entry ledger: captures, commission, refunds, PSP fees, chargebacks, payouts.
- Pay sellers daily from their available balance, holding back a reserve.
- Process asynchronous PSP notifications (webhooks): authorization results, captures, refunds, chargebacks.
- Reconcile daily against PSP settlement reports and bank statements.
- Expose payment status to the order service and balances and payout history to sellers.
- Fraud model development (out of scope); seller KYC and onboarding (out of scope); buyer wallets (out of scope); tax calculation (out of scope).

## Non-Functional Requirements

- Correctness over everything: no double charge, no lost charge, no money movement without a ledger record. Every mutating operation is idempotent.
- Consistency: linearizable state per payment; ledger postings atomic and balanced. Derived views (order status, seller dashboard) may lag by a few seconds.
- Durability: RPO 0 for committed payment and ledger writes, via synchronous replication across availability zones. Ledger records are immutable and kept 7 years.
- Availability: 99.99% for the authorize path, about 52 minutes of downtime per year. Payouts and reconciliation are batch jobs and tolerate hours of delay.
- Latency: our own overhead under 150 ms p99 on authorize; end-to-end authorize under 3 s p99, dominated by PSP and issuer time (3-D Secure challenges excluded).
- Scale: 3,000 payment creations per second at peak, 20M payments per day, 20 currencies, 2 or more PSPs.
- Security: no raw card data in our systems, encryption in transit and at rest, least-privilege write access to the ledger, a full audit trail.

## Capacity Estimation

Traffic:

- 20M payments/day ÷ 86,400 s ≈ 230 payments/s on average. A 10x flash-sale peak is about 2,300/s; design for 3,000/s.
- Gross volume: 20M × $40 = $800M per day. A 0.01% double-charge rate would mean 2,000 wrongly charged buyers every day. The throughput is modest; correctness is what drives the design.
- Mutating calls per payment: authorize 1, capture about 1.1 (split shipments), refund about 0.08, void about 0.03, so roughly 2.2. That is 44M mutating calls/day, about 510/s on average.
- Status reads, mostly checkout polling while a 3-D Secure challenge or an unknown result resolves: about 3 per payment, so 60M/day, about 700/s on average and 7,000/s at peak.
- PSP calls: mutating calls plus occasional status queries, about 2.5 per payment, so about 580/s on average and 3,500/s at peak. Authorizations peak at checkout; captures follow shipping and are much smoother.
- Concurrent PSP requests at peak: 3,000 authorizations/s × 1.5 s mean PSP latency ≈ 4,500 in flight. That needs non-blocking I/O and per-PSP connection pools, not a thread per request, and it must stay inside the request-rate limits agreed with each PSP.
- Webhooks: about 3 per payment, so 60M/day, 700/s on average and up to 7,000/s.

Storage, payments database:

- Payment row with indexes ≈ 1 KB; attempts 2.2 × 300 B ≈ 0.7 KB; state history 6 transitions × 120 B ≈ 0.7 KB; outbox rows are pruned. About 2.5 KB per payment.
- 20M × 2.5 KB = 50 GB/day ≈ 18 TB/year before replication. Keep about 90 days hot (4.5 TB) and archive older partitions to columnar files in object storage, still queryable for audits and disputes.

Storage, ledger:

- A capture posts 3 entries (PSP receivable, seller payable, commission). Settlements and payouts are posted per batch rather than per payment, and refunds are rare, so the amortized cost is about 4 entries per payment.
- 20M × 4 = 80M entries/day, about 930/s on average and at most 9,000/s at peak (if every peak payment captured immediately). At about 300 B per entry including indexes: 24 GB/day, about 9 TB/year, about 60 TB over the 7-year retention. Partition by month.

Other:

- Idempotency records: 44M mutating requests/day kept 7 days × about 500 B (key, request hash, response snapshot) ≈ 150 GB across all shards.
- Events: about 6 per payment, 120M/day, around 14,000/s at peak × 1 KB ≈ 14 MB/s. Small for any log-based broker.
- Payouts: about 2M sellers paid per day, spread over a few hours, about 200 payout calls/s.
- Cache: none on the money path. 7,000 status reads/s over 16 shards is trivial, and a cache would add a stale-state failure mode.

## API Design

```http
POST /v1/payments
Idempotency-Key: ord_8812:attempt_1
{ "order_id": "ord_8812", "amount": {"value": 4999, "currency": "USD"},
  "payment_method": "pm_tok_9f2", "capture": "manual", "return_url": "..." }
→ 201 { "payment_id": "pay_07_c41d", "status": "authorized | requires_action | processing | declined",
        "next_action": { "type": "3ds_challenge", "data": "..." } }

POST /v1/payments/{payment_id}/capture   Idempotency-Key: ...  { "amount": 4999, "splits": [{"seller_id": "s1", "amount": 4999}] }
POST /v1/payments/{payment_id}/void      Idempotency-Key: ...
POST /v1/payments/{payment_id}/refunds   Idempotency-Key: ...  { "amount": 1500, "reason": "item_returned" }
GET  /v1/payments/{payment_id}           → status, authorized/captured/refunded amounts, attempts

POST /internal/webhooks/{psp}            PSP → us; signature verified; 200 only after durable storage
GET  /v1/sellers/{seller_id}/balance     → pending, available, reserved per currency
GET  /v1/sellers/{seller_id}/payouts?cursor=...
```

- Amounts are integers in minor units with an explicit currency. Never floating point.
- Repeating an Idempotency-Key with the same body returns the stored response; while the first request is still in progress it returns 409 with Retry-After. The same key with a different body returns 422.
- `processing` means the PSP outcome is not yet known. The client polls or waits for a push, and must not start a new attempt.
- `splits` on capture tells the ledger how much belongs to each seller in a multi-seller order.

## Data Model

**Payments database: PostgreSQL, 16 logical shards** (on 4 physical clusters at first),
shard = hash(order_id) mod 16. The shard number is embedded in `payment_id`, so later
calls route without a lookup. Each cluster runs a primary, a synchronous standby in
another availability zone and an asynchronous replica for reporting. Relational is the
right fit: one commit must cover the state change, the attempt row and the outbox row;
unique constraints implement idempotency; check constraints guard amounts. An
authorization writes about 8 rows (payment, attempt, transitions, outbox), so 3,000/s
at peak is about 24,000 row writes/s, roughly 6,000 per primary. That is comfortable;
sharding is driven mostly by 18 TB/year of growth and by blast radius.

```text
payments             PK payment_id
  order_id, buyer_id, amount_minor, currency, status, version,
  authorized_minor, captured_minor, refunded_minor,
  psp, psp_payment_ref, payment_method_ref, auth_expires_at,
  idempotency_key, request_hash, created_at, updated_at
  UNIQUE (order_id, idempotency_key)
  CHECK  (refunded_minor <= captured_minor AND captured_minor <= authorized_minor)
  INDEX  (status, updated_at) WHERE status is non-terminal       -- recovery scans

payment_attempts     PK attempt_id            -- also the idempotency key sent to the PSP
  payment_id, operation (authorize|capture|void|refund), amount_minor,
  status (pending|succeeded|failed|unknown), psp, psp_ref, error_code, sent_at, completed_at

refunds              PK refund_id;  payment_id, amount_minor, status, idempotency_key
idempotency_keys     PK (payment_id, idempotency_key);  operation, request_hash, response, created_at
                     -- capture / void / refund calls; pruned after 7 days
payment_transitions  PK (payment_id, seq);  from_status, to_status, cause (api|webhook|recovery), at
outbox               PK id;  aggregate_id, event_type, payload, created_at   -- read by CDC, pruned after 7 days
psp_events           PK (psp, psp_event_id);  payload_ref, received_at, processed_at
```

**Ledger database: PostgreSQL, 8 shards keyed by account owner** (the seller). System
accounts such as PSP receivable and commission revenue are split into one sub-account
per shard, so every posting is a single-shard transaction.

```text
accounts             PK account_id;  owner_type (seller|system), owner_id,
                     kind (asset|liability|revenue|expense), currency, sub_account_no
ledger_transactions  PK txn_id;  source_type, source_id, source_event, effective_date, created_at
                     UNIQUE (source_type, source_id, source_event)        -- idempotent posting
ledger_entries       PK entry_id;  txn_id, account_id, direction (D|C), amount_minor (> 0), currency
                     INDEX (account_id, entry_id)                          -- statements, balance rebuilds
account_balances     PK account_id;  balance_minor, version, last_entry_id
payouts              PK payout_id;  seller_id, payout_date, currency, amount_minor, status, psp_payout_ref
                     UNIQUE (seller_id, payout_date, currency)
recon_breaks         PK break_id;  run_date, kind, our_ref, psp_ref, expected_minor, actual_minor, status, assignee
```

Ledger rules: entries are insert-only (the service's database role has no UPDATE or
DELETE grant on them); debits equal credits per currency in every transaction, checked
before commit; mistakes are corrected with new reversing transactions, never edits.

## High-Level Design

**Tokenization.** The buyer's browser or app renders the PSP's hosted card fields (an
iframe or native SDK). Card details go straight from the device to the PSP, which returns
a payment-method token. Our servers only ever see tokens, which keeps cardholder data,
and most of the PCI DSS burden, out of our backend.

**Authorize path.**

1. Checkout traffic enters through the API Gateway (authentication, rate limits). The order service calls the Payment Service with the order id, amount and token, and an Idempotency-Key of the form `order_id:attempt_n`.
2. The Payment Service routes to the shard by order id and inserts the payment row (status CREATED) with the idempotency key. A unique-key conflict means this is a retry, so it returns the stored result instead of creating anything.
3. It calls the Risk Service with a 100 ms budget. On timeout it applies a conservative rules-based default rather than blocking checkout.
4. Before touching the PSP, it inserts a `payment_attempts` row (pending) and moves the payment to AUTHORIZING in one commit. The attempt id is the idempotency key the PSP will see.
5. The PSP Gateway chooses the PSP (routing rules, health, currency), translates the request into that PSP's API, and calls it with a timeout.
6. The result is recorded as a state transition plus an outbox row, in one transaction: AUTHORIZED, DECLINED, REQUIRES_ACTION (the client completes 3-D Secure and the flow resumes), or UNKNOWN on a timeout, a 5xx or a dropped connection.
7. Checkout gets the answer. UNKNOWN is shown as "processing" and the order stays pending.

**Capture, void and refund** follow the same pattern: idempotent API call, attempt row
committed before the PSP call, state transition plus outbox row on the result. Refunds
are child records. A conditional update on the payment row
(`refunded_minor + :amount <= captured_minor`) reserves the amount before the PSP call
(released if the PSP rejects it) and serializes concurrent refunds on the same payment,
so two support agents cannot refund the same item twice.

**Event propagation.** Change data capture on the Postgres write-ahead log publishes
outbox rows to Kafka `payment-events`, partitioned by payment id so the events of one
payment stay in order. The Ledger Service consumes them and writes balanced postings;
the order service consumes them to update order status; notifications and analytics
consume them too.

**Webhooks.** The Webhook Receiver verifies the PSP's signature, stores the raw event
keyed by the PSP's event id (duplicates are dropped), returns 200, and passes the event
to the Payment Service, which applies it through the same guarded state machine as
synchronous responses.

**Recovery.** The Recovery Worker scans each shard for payments stuck in AUTHORIZING,
UNKNOWN or CAPTURING for more than about 30 seconds and resolves them by re-sending the
same request with the same PSP idempotency key, or by querying the PSP with our reference.

**Reconciliation and payouts.** Each PSP delivers a daily settlement report, which lands
in object storage. The Reconciliation Job matches every line against payment records and
ledger postings, posts the settlement entries (cash received, PSP fees) and files breaks
for anything that does not match. The Payout Scheduler reads each seller's available
balance from the ledger once a day, creates idempotent payout records, posts them to the
ledger and calls the PSP's payout API through the PSP Gateway.

```graph
title: Marketplace payment system
direction: LR
nodes:
  - id: client
    type: client
    label: Buyer app + PSP card SDK
  - id: gateway
    type: api-gateway
    label: API Gateway
  - id: orders
    type: service
    label: Checkout / Order Service
  - id: payments
    type: service
    label: Payment Service
    note: idempotency + state machine
  - id: risk
    type: service
    label: Risk Service
  - id: paydb
    type: sharded-db
    label: "Postgres shards: payments + outbox"
  - id: pspgw
    type: service
    label: PSP Gateway (adapters, routing)
  - id: psp
    type: third-party-api
    label: PSPs (card networks, banks)
  - id: webhooks
    type: service
    label: Webhook Receiver
  - id: kafka
    type: event-stream
    label: "Kafka: payment-events"
  - id: ledger
    type: service
    label: Ledger Service
  - id: ledgerdb
    type: sharded-db
    label: Ledger DB (double-entry)
  - id: recovery
    type: worker
    label: Recovery Worker
    note: resolves stuck / unknown
  - id: payouts
    type: scheduler
    label: Payout Scheduler (daily)
  - id: reports
    type: object-storage
    label: "S3: PSP settlement reports"
  - id: recon
    type: batch-processor
    label: Reconciliation Job
edges:
  - from: client
    to: psp
    label: card data → token
  - from: client
    to: gateway
    label: checkout with token
  - from: gateway
    to: orders
  - from: orders
    to: payments
    label: authorize/capture + key
  - from: payments
    to: risk
    label: score
  - from: payments
    to: paydb
    label: state + outbox, 1 txn
  - from: payments
    to: pspgw
  - from: pspgw
    to: psp
    label: idempotent PSP calls
  - from: psp
    to: webhooks
    label: webhooks
    style: dashed
  - from: webhooks
    to: payments
    label: verified, deduped
    style: dashed
  - from: paydb
    to: kafka
    label: outbox via CDC
    style: dashed
  - from: kafka
    to: ledger
    label: payment events
    style: dashed
  - from: kafka
    to: orders
    label: status updates
    style: dashed
  - from: ledger
    to: ledgerdb
    label: balanced postings
  - from: recovery
    to: paydb
    label: find stuck payments
  - from: recovery
    to: pspgw
    label: retry / status query
  - from: payouts
    to: ledgerdb
    label: available balances
  - from: payouts
    to: pspgw
    label: payout API
  - from: psp
    to: reports
    label: daily settlement files
    style: dashed
  - from: recon
    to: reports
  - from: recon
    to: ledgerdb
    label: match + post settlement
  - from: recon
    to: paydb
    label: match (replica)
```

## Deep Dives

### Idempotency end to end

A retry can turn into a duplicate in three places: the caller retrying the Payment
Service (checkout timeouts, double clicks, mobile clients resending after a reconnect),
the Payment Service retrying the PSP after a timeout, and consumers receiving the same
Kafka event or webhook twice.

For the caller-facing API there are three common options:

- **Check, then insert in application code.** Two concurrent requests both see "no payment yet" and both create one. Unsafe.
- **A distributed lock or a set-if-absent key in Redis.** It handles concurrency, but the lock store and the payments database can disagree after a crash (lock expired, payment half written), and it adds another dependency to the critical path.
- **A unique constraint in the same database and transaction that creates the payment.** The second insert fails atomically and the handler loads the existing row. If the row is final it returns the stored response; if it is still in progress it returns 409 with Retry-After. A hash of the request body is stored with the key, so reusing a key with different parameters is rejected instead of silently returning another request's result.

The reference uses the unique constraint. The caller generates the key and it must be
stable across retries: `order_id:attempt_n`. Checkout may only increment the attempt
number after the previous attempt has reached a terminal failure, so a "try again"
button can never create a second live authorization while the first is unresolved.

For outbound PSP calls, the attempt id is sent as the PSP's idempotency key. Most PSPs
accept one; for any that does not, the attempt id goes into the merchant reference and
the service queries by that reference before any retry. Because the attempt row is
committed before the call, a process that dies mid-request leaves a pending attempt
behind, and the recovery worker knows exactly which key to reuse. Generating a fresh key
for a retry of the same operation is precisely how double charges happen.

For consumers, deduplication uses natural keys: the ledger on
`(source_type, source_id, source_event)`, the webhook store on `(psp, psp_event_id)`,
and the state machine by allowing only forward transitions. At-least-once delivery
combined with idempotent consumers gives effectively-once effects without any
distributed transaction.

Retention: caller keys are kept 7 days, longer than any caller's retry window. PSP-side
idempotency windows are often around 24 hours, so automatic re-sends of an attempt stop
well before that; after the cut-off, recovery switches to status queries only.

### Unknown outcomes and the payment state machine

```text
CREATED → AUTHORIZING → AUTHORIZED → CAPTURING → CAPTURED → PARTIALLY_REFUNDED → REFUNDED
AUTHORIZING → REQUIRES_ACTION → AUTHORIZING        (3-D Secure completed)
AUTHORIZING → DECLINED | UNKNOWN;   UNKNOWN → AUTHORIZED | DECLINED
AUTHORIZED → VOIDED | EXPIRED;      CAPTURED → DISPUTED
```

Every transition is a conditional update, for example
`UPDATE payments SET status = 'AUTHORIZED', version = version + 1 WHERE payment_id = $1 AND status IN ('AUTHORIZING', 'UNKNOWN')`.
If zero rows change, another actor got there first; the handler re-reads the row and,
if the current state already reflects the same fact, treats the call as a success. This
is what lets the synchronous PSP response, a webhook and the recovery worker race on the
same payment without corrupting it.

The hard case is a timeout. Treating it as a failure is wrong: the card may already be
authorized, the buyer retries, and the buyer is charged twice. Treating it as a success
is wrong too: we would ship goods that were never paid for. The reference moves the
payment to UNKNOWN and then:

- retries inline once or twice with the same PSP idempotency key and short backoff, within the checkout's roughly 10-second budget;
- if still unknown, returns "processing" to checkout and keeps the order pending; the client polls or receives a push;
- lets the Recovery Worker re-send the same idempotent request or query the PSP by our reference, with exponential backoff, until it gets a definitive answer (a webhook may resolve it first);
- if nothing is definitive within a deadline of about an hour, cancels the order and marks the payment for void; reconciliation voids any authorization that surfaces later.

Alternatives: a synchronous-only design that treats timeouts as failures is simple and
double-charges. A webhook-only design (send, then wait for the notification) is slow,
and webhooks are delayed, duplicated and occasionally lost. The reference combines a synchronous fast path, an explicit UNKNOWN
state for ambiguity, and two independent convergence paths, webhooks and active polling.
Webhooks are treated as hints: before acting on a high-stakes transition such as a
chargeback, the service confirms the state with a status query to the PSP.

Webhooks: verify signature and timestamp (reject replays older than a few minutes);
persist before acknowledging, because PSPs retry on non-2xx and may disable endpoints
that keep timing out; tolerate reordering, since a late "authorized" after "captured" is
a no-op in a forward-only state machine.

Authorization expiry matters for authorize-then-capture. Holds lapse after a period that
depends on the card network and merchant category, commonly 5 to 7 days for online
purchases. `auth_expires_at` is stored per payment, and a scheduled job re-authorizes
orders that have not shipped shortly before expiry, so captures do not fail on stale
authorizations.

### Double-entry ledger and hot accounts

The payments table records what we asked the PSPs to do. The ledger records who owes
whom. Seller balances, payouts, revenue reporting and reconciliation all derive from it.
The tempting shortcut, a mutable `balance` column per seller that is incremented in
place, loses history, cannot be audited, and lets a single bug silently corrupt money.

In double-entry bookkeeping each transaction has at least two entries and debits equal
credits per currency. For a $100 order with 10% commission and a $2.90 PSP fee:

```text
capture   D psp_receivable          100.00
          C seller_payable:S1        90.00
          C commission_revenue       10.00
settle    D cash:operating_bank      97.10
          D psp_fee_expense           2.90
          C psp_receivable          100.00
payout    D seller_payable:S1        90.00
          C payouts_in_transit       90.00
refund    D seller_payable:S1        90.00
          D commission_revenue       10.00
          C psp_receivable          100.00
```

Commission is computed in integer minor units with a single documented rounding rule,
and any remainder goes to the commission line, so entries always sum exactly. An hourly
job computes a trial balance across all accounts; anything other than zero pages
someone.

**Keeping the ledger consistent with payment state.** Three options:

- Post ledger entries in the same database transaction as the payment state change. This is the strongest guarantee, but it forces payments and ledger into one database (or a distributed transaction) and couples their schemas and scaling.
- Two-phase commit across the payments and ledger databases. A coordinator failure blocks participants, operations are painful, and it still cannot include the PSP, which is the actual source of uncertainty.
- Transactional outbox. The payment transition and its event commit together; the ledger consumes the event and posts it idempotently, keyed on the source event.

The reference uses the outbox. The ledger trails payment state by a second or two, which
is acceptable because ledger balances drive daily payouts and reporting, not checkout
decisions. An hourly internal reconciliation checks that every captured, refunded or
disputed payment has exactly one matching posting.

**Hot accounts.** Every capture touches the seller's account and two system accounts,
PSP receivable and commission revenue. If each system account is one row with a running
balance, every capture in the company locks the same row. With synchronous replication a
commit holds that lock for 2–5 ms, which caps the whole marketplace at a few hundred
postings per second, well below the peak of about 3,000. Options:

- Store no running balance for system accounts; inserts never contend, and balances are computed by summing entries on demand or periodically. Fine for accounts nobody checks in real time.
- Split each hot account into N sub-accounts chosen by hash of payment id; the true balance is the sum. Contention drops by a factor of N, and with one sub-account per shard each posting stays on a single shard.
- Use a ledger database built for this workload, which serializes transfers in large batches and sustains far higher rates than row-locking on a general-purpose database.

The reference shards by seller and splits system accounts into per-shard sub-accounts
whose balances are derived by summing entries every few minutes. Stored balances exist
only for seller accounts, updated with an optimistic version check in the same
transaction as the entries; the few very large sellers are split into sub-accounts too.
A multi-seller capture is posted as one balanced transaction per seller, so each stays
on that seller's shard. Seller payables are allowed to go negative (a refund after a
payout) and are recovered from the reserve or future payouts, so no posting has to lock a
balance to check funds.

### Reconciliation and payouts

The PSP is an external system we cannot include in a transaction, so our records and its
records will diverge: a capture we recorded as failed that the PSP actually processed,
an authorization that stayed unknown, fee differences, currency conversion, chargebacks,
a settlement that never reached the bank. Reconciliation is the only evidence that the
books are right.

The daily run is a three-way match:

1. **Internal:** payment states against ledger postings.
2. **External:** PSP settlement report lines (captures, refunds, fees, chargebacks, each with our attempt id as reference) against our attempts and postings.
3. **Cash:** PSP payout batches against deposits on the bank statement.

Reports land in object storage; the job loads them into staging tables, normalizes
amounts and currencies, and joins on our reference. About 20M lines per day is a
few-minute batch on a warehouse or Spark job. Each line ends up matched, matched with a
difference, missing on our side, or missing on the PSP side. Cut-off differences (the
PSP's day ends at a different time than ours) roll forward for up to 3 days before they
become breaks. Auto-resolution rules handle the common cases: an orphan authorization is
voided; a capture the PSP processed but we marked failed gets a corrective state
transition and ledger posting; a fee difference posts an adjustment to fee expense. The
remainder goes to an operations queue with an SLA. Settlement postings (cash received,
fees paid) are generated from the report itself, so reported revenue matches what
actually arrived.

Payouts run on top of the ledger:

- A seller's payable is split into pending and available. A captured amount moves from pending to available once its settlement has been reconciled and the return window has passed (for example 7 days after delivery). The move is itself a ledger transfer.
- Once a day the scheduler selects sellers whose available balance, minus a reserve sized from their recent refund and chargeback rate, exceeds the payout minimum. For each it inserts a payout row (unique per seller, date and currency), posts a transfer from seller payable to payouts in transit, and calls the PSP payout API with the payout id as idempotency key.
- On confirmation by webhook or report, the ledger debits payouts in transit and credits cash. A returned payout (closed bank account) is reversed and the seller is notified.
- About 2M payouts per day are partitioned by seller across a worker pool. Re-running the job after a crash is safe because of the unique payout key.

## Key Points

```keypoints
- id: idempotent-payment-api
  title: Idempotent payment API with caller-supplied keys
  description: >
    Every mutating call carries a stable idempotency key (for example order id plus
    attempt number). Deduplication is atomic with creating the payment (a unique
    constraint in the same transaction, not check-then-insert), stores a request hash,
    and returns the original response on retries.
  weight: 3
- id: unknown-outcome-handling
  title: Timeouts treated as unknown, resolved with the same PSP idempotency key
  description: >
    The attempt is recorded before calling the PSP, and its id is the PSP idempotency
    key. A timeout or 5xx is neither success nor failure: the payment enters an unknown
    state and converges through retries with the same key, status queries and webhooks.
    No new attempt is allowed while one is unresolved.
  weight: 3
  signals: [worker]
- id: payment-state-machine
  title: Explicit forward-only payment state machine
  description: >
    Payments move through defined states (authorizing, authorized, captured, refunded,
    voided, disputed) with guarded conditional updates, so synchronous responses,
    duplicated or reordered webhooks and recovery jobs can race without corrupting state.
    Webhooks are signature-verified, stored before acknowledgement and deduplicated.
  weight: 2
- id: double-entry-ledger
  title: Append-only double-entry ledger in integer minor units
  description: >
    Every money movement is a balanced transaction (debits equal credits per currency)
    of immutable entries; corrections are reversing entries. Amounts are integers in
    minor units with explicit currency and a defined rounding rule. Balances derive from
    entries and are auditable.
  weight: 3
- id: reliable-event-propagation
  title: Reliable propagation from payment state to ledger and order systems
  description: >
    State changes and their events commit atomically (transactional outbox or an
    equivalent single transaction), are delivered at least once in per-payment order,
    and consumers post idempotently. Rejects dual writes and two-phase commit across
    services or with the PSP.
  weight: 2
  signals: [event-stream, cdc, message-queue]
- id: reconciliation
  title: Daily reconciliation against PSP settlement reports and the bank
  description: >
    Our payments and ledger are matched against PSP settlement files and bank deposits;
    timing differences roll forward, common breaks are auto-resolved (void orphan
    authorizations, correct missed captures, fee adjustments) and the rest go to an
    operations queue. Settlement and fee entries come from the reports.
  weight: 3
  signals: [batch-processor, object-storage]
- id: pci-scope-tokenization
  title: Card data never touches our servers
  description: >
    Card details are entered into PSP-hosted fields or SDKs and exchanged for tokens,
    keeping our backend out of most PCI DSS scope. Only tokens or payment-method ids are
    stored.
  weight: 2
  signals: [third-party-api]
- id: payouts-and-refunds
  title: Safe refunds and scheduled seller payouts
  description: >
    Refunds are separate idempotent records whose total is bounded by the captured
    amount under concurrency. Payouts run on a schedule from ledger balances after
    settlement and a reserve, with a unique key per seller and period, and are posted to
    the ledger before and after the bank transfer.
  weight: 2
  signals: [scheduler, worker]
- id: durable-strongly-consistent-storage
  title: Strongly consistent, zero-data-loss storage for money records
  description: >
    Payment and ledger records live in a store with ACID transactions and synchronous
    replication across zones (RPO 0), partitioned for growth; no cache or eventually
    consistent store is the source of truth for payment state. Hot system accounts are
    split or derived so they do not serialize all writes.
  weight: 2
  signals: [sql-db, sharded-db]
- id: psp-abstraction-failover
  title: PSP abstraction with routing and failover
  description: >
    A gateway layer normalizes multiple PSPs, enforces per-PSP timeouts, concurrency
    limits and circuit breakers, and routes new payments away from an unhealthy
    provider without re-routing payments whose outcome is still unknown.
  weight: 1
```

## Trade-offs and Alternatives

- **Payments and ledger in one database, one transaction.** Writing the state change and the ledger postings in a single commit removes the outbox and the internal reconciliation step. It is a better choice at smaller scale, or on a distributed SQL database (Spanner, CockroachDB, YugabyteDB) that offers serializable cross-shard transactions, at the cost of higher write latency and tighter coupling.
- **Distributed SQL instead of hand-sharded Postgres.** It removes manual shard routing and makes cross-shard postings possible without sub-account tricks. A good choice when the team prefers operational simplicity over the last few milliseconds of commit latency.
- **A purpose-built ledger database or a ledger service.** Engines designed for double-entry transfers batch and serialize postings and handle hot accounts natively, enforcing balance invariants in the engine. Better when ledger volume is far higher, for example a wallet or a platform with many internal transfers.
- **Durable workflow engine for orchestration.** Temporal, Step Functions or similar can own the payment lifecycle (authorize, wait days for shipment, capture, retry, compensate) with durable timers and retries, replacing the hand-written state machine and recovery worker. Equally valid; the idempotency and unknown-outcome rules still apply inside each activity.
- **Event-sourced payments.** Deriving payment state from an append-only event stream gives a natural audit trail; it costs snapshotting and careful schema evolution.
- **Delegating payouts to the PSP's marketplace product.** Many PSPs offer split payments, connected seller accounts and payouts, including seller KYC. This removes the payout system and some regulatory burden, at the cost of PSP lock-in and harder multi-PSP routing.
- **Immediate capture instead of authorize then capture.** Simpler state machine and no authorization expiry, but refunds become the cancellation mechanism, with fees and worse buyer experience. Reasonable for digital goods.
- **A message queue instead of a log-based stream.** SQS or RabbitMQ with per-payment ordering (FIFO groups) works for ledger and order consumers; a log is preferable when several consumers need replay.

## Common Mistakes

- Representing money as floating point, or performing currency arithmetic without a defined rounding rule.
- Retrying a timed-out PSP call with a new idempotency key, or treating a timeout as a decline so the buyer pays again.
- Implementing idempotency as check-then-insert, or keeping idempotency keys in a store that is not transactional with the payment record.
- Proposing two-phase commit or a distributed transaction that includes the PSP. External systems cannot participate; the answer is idempotency, an unknown state and reconciliation.
- Keeping only a mutable balance per seller, updating or deleting ledger rows for refunds, or recording single-sided entries.
- Trusting webhooks as reliable, ordered and authentic: no signature check, no deduplication, processing before persisting.
- Storing raw card numbers, which pulls the whole backend into PCI DSS scope.
- Spending the interview on throughput and caching for a few thousand transactions per second while skipping reconciliation and failure handling.

## Follow-up Questions

- **One PSP has an outage at peak. What happens?** The PSP Gateway's circuit breaker opens on error rate and latency, and new payments route to the secondary PSP. That requires card tokens usable by both providers, typically network tokens or a third-party PCI vault that can forward card data to either PSP. Payments already in UNKNOWN on the failed PSP are never re-routed, because they may have succeeded there; they wait for recovery.
- **How do you handle multiple currencies?** Accounts are per currency and entries are never summed across currencies. A conversion is an explicit ledger transaction through an FX account at a rate locked at checkout (a quote id stored on the payment), and the difference between the quoted rate and the PSP's actual rate is posted as FX gain or loss during reconciliation.
- **How are chargebacks handled?** A dispute webhook (confirmed with a status query) creates a dispute record and moves the payment to DISPUTED. The ledger debits the seller's payable and credits PSP receivable for the disputed amount plus the fee; if the seller's balance is short, the reserve covers it. Evidence submission is a separate workflow with deadlines; a won dispute posts a reversing transaction.
- **A ledger entry was posted with the wrong amount. How do you fix it?** Never edit it. Post a reversing transaction that negates the original and a new correct transaction, both linked to the original by reference, so the audit trail shows the mistake and the correction.
- **How do you run this in multiple regions?** Each payment gets a home region when it is created and every write for it goes there; the shard's data replicates to a standby region for disaster recovery. Failover promotes the standby after confirming replication is caught up, because RPO 0 matters more than seconds of RTO; if the old region is unreachable, the last seconds of unreplicated writes are rebuilt from PSP status queries and reconciliation. Active-active writes to the same payment are avoided; a distributed SQL store with synchronous cross-region commits is the alternative if regional failure must be fully transparent.
- **How do you prove the ledger is correct continuously, not just once a day?** Enforce balanced transactions at write time, run an hourly trial balance that must sum to zero per currency, check that every terminal payment state has exactly one matching posting, and alert on any account whose stored balance differs from the sum of its entries.
