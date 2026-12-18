---
slug: digital-wallet
title: Design a Digital Wallet
difficulty: hard
category: commerce
tags: [payments, ledger, double-entry, idempotency, distributed-transactions, saga, sharding, reconciliation]
summary: Hold user balances, top up from cards and banks, and move money between wallets at 60k TPS without ever creating, losing or double-spending a cent.
timeLimitMinutes: 60
---

## Problem

"We want to build a digital wallet. Users keep a balance in our app, add money from a card or bank account, send money to friends, pay merchants, and withdraw back to their bank.

We have a few hundred million users, and usage spikes around holidays and big shopping events. Money is involved, so finance and regulators will look closely at anything we build.

Design the backend. I care most about the core money movement: how balances are stored and updated, and how you make sure money is never lost or duplicated."

## Clarifying Questions

- **What operations must the wallet support?** Top up from a card or bank account, send money to another user, pay a merchant, refund a merchant payment, withdraw to a bank account, and see the balance and transaction history.
- **How many users and how much traffic?** 300 million wallets, 50 million daily active users, about 500 million money movements per day. Expect peaks around 60,000 movements per second during big events.
- **Can a balance go negative?** Not through normal use: a user cannot spend more than the available balance. The exception is a card chargeback after the money was already spent, which the business must absorb or collect.
- **Multiple currencies?** Assume each wallet holds one currency. Currency conversion is out of scope, but the data model should not rule it out.
- **How fast must a transfer be?** A wallet-to-wallet transfer should feel instant: confirmed to the sender in under a second and visible to the recipient within a couple of seconds. Top-ups and withdrawals depend on card networks and banks and can take seconds to days.
- **Which external systems are involved?** A card payment service provider (PSP) for card top-ups and bank payment rails for bank top-ups and withdrawals. Both are asynchronous, call back via webhooks, and are occasionally slow or ambiguous.
- **Fraud and compliance?** KYC happens at signup and sets per-user limits. You must enforce limits and call a fraud check before money leaves a wallet; designing the fraud model is out of scope.
- **How long do we keep records?** Every movement, at least 10 years.

## Functional Requirements

- Create a wallet per user; show available and pending balance.
- Top up from a card or bank account through an external provider.
- Transfer money to another user by phone number, username or wallet id.
- Pay merchants and refund merchant payments, fully or partially.
- Withdraw to a linked bank account.
- Paginated transaction history and monthly statements.
- Enforce per-user limits (per transaction, daily, monthly) and run a fraud check on outgoing money.
- Notify both parties of completed movements.
- Reconcile daily against PSP and bank reports.
- KYC onboarding, fraud model training, lending, rewards and currency exchange (out of scope).

## Non-Functional Requirements

- **Correctness:** the system never creates or destroys money; every movement is a balanced double-entry posting; each requested movement is applied exactly once.
- **Consistency:** balance updates are strongly consistent and serialized per account; concurrent spends cannot overdraw; users read their own writes. History and notifications may lag by a few seconds.
- **Latency:** wallet-to-wallet transfer p99 < 500 ms at the API; balance read p99 < 50 ms; history page p99 < 200 ms.
- **Availability:** 99.99% for transfers and balance reads (about 52 minutes of downtime per year). A provider outage may degrade only top-ups and withdrawals.
- **Durability:** RPO = 0 for the ledger within a region (synchronous replication across availability zones); 10-year retention.
- **Scale:** 300 M wallets, 5,800 movements/s average, 60,000/s peak.
- **Auditability and security:** append-only ledger with every balance derivable from its entries; card numbers tokenized by the PSP so they never enter our systems.

## Capacity Estimation

**Traffic**
- 500 M movements/day ÷ 86,400 s ≈ 5,800/s average.
- Daily peaks run ~3× average and shopping events add another 3–4×, so design for 60,000/s.
- Mix: ~40% wallet-to-wallet transfers, ~20% merchant payments, ~25% top-ups, ~15% withdrawals and refunds.

**Ledger writes**
- A single-shard movement is one local transaction: 2 entries, 2 balance updates, 1 transaction row, 1 idempotency row and 1 outbox row ≈ 7 row writes. A cross-shard transfer (see Deep Dives) is two such transactions plus a one-row status update, ≈ 13 row writes.
- Peak: transfers are 40% of 60,000/s = 24,000/s, ~97% of them cross-shard: ≈ 23,000 × 3 ≈ 70,000 local transactions. Treat the other ≈ 37,000/s (top-ups, withdrawals, payments to merchants with per-shard slices) as one each. Total ≈ 107,000 local transactions/s and ≈ 560,000 row writes/s.
- A well-tuned PostgreSQL primary with synchronous replication and group commit sustains roughly 5,000–8,000 such small transactions per second, so one database is short by more than an order of magnitude.
- 107,000 / 6,500 ≈ 17 shards at full load; with about 2× headroom, 32 physical shards. The account keyspace is hashed into 4,096 logical partitions mapped onto those 32 shards, so partitions can move later without rehashing.

**Storage**
- Cross-shard transfers write 4 entries (payer, two transit slices, payee), everything else 2: 195 M × 4 + 305 M × 2 ≈ 1.4 B ledger entries/day.
- Entry row ≈ 120 bytes; with the primary key and the (account_id, created_at) index ≈ 250 bytes → 350 GB/day ≈ 128 TB/year.
- Keep the last 13 months in the sharded ledger: ≈ 140 TB, ≈ 4.4 TB per shard. Older entries move to compressed columnar storage (~10× smaller): ≈ 13 TB/year, ≈ 130 TB for 10 years.
- Transactions table: 500 M × ~300 bytes ≈ 150 GB/day.
- Idempotency keys: 500 M × ~100 bytes = 50 GB/day; with 7-day retention ≈ 350 GB across all shards.

**Reads**
- Balance: 50 M DAU × 10 checks/day = 500 M/day ≈ 5,800/s average, ~30,000/s peak. Across 32 shards that is ~1,000/s per shard, cheap enough to serve from the primaries.
- History: 50 M × 3 page views/day = 150 M/day ≈ 1,700/s average, ~10,000/s peak, served from a separate read model.

**Events**
- ~3 events per movement (created, posted, notified) ≈ 1.5 B/day ≈ 17,000/s average; a Kafka topic with 64 partitions carries this comfortably.

## API Design

```http
POST /v1/topups
Idempotency-Key: 8b1f6c2e-...
{ "walletId": "w_123", "amount": { "minor": 5000, "currency": "USD" }, "fundingSourceId": "fs_card_789" }
-> 202 { "topupId": "tp_...", "status": "PENDING" }             # completes via provider callback

POST /v1/transfers
Idempotency-Key: 3c9a0d4e-...
{ "fromWalletId": "w_123", "to": { "type": "PHONE", "value": "+15550100" },
  "amount": { "minor": 2500, "currency": "USD" }, "note": "dinner" }
-> 200 { "transferId": "tr_...", "status": "COMPLETED", "availableAfter": { "minor": 12500 } }
-> 202 { "transferId": "tr_...", "status": "PROCESSING" | "PENDING_REVIEW" }

POST /v1/payments                     # merchant checkout: same shape plus merchantId and orderRef
POST /v1/payments/{id}/refunds        # full or partial, idempotent
POST /v1/withdrawals                  # to a linked bank account; PENDING until the bank confirms
GET  /v1/wallets/{walletId}           # available and pending balance, read from the ledger shard
GET  /v1/wallets/{walletId}/transactions?cursor=...&limit=50
POST /v1/provider-callbacks/{provider}   # signed webhooks from the PSP and bank rails
```

Every money-moving POST requires an Idempotency-Key. A retry with the same key and body returns the original response; the same key with a different body returns 422. Amounts are integers in minor units with an explicit currency.

## Data Model

The ledger lives in a sharded relational database (PostgreSQL), because the core operation is a multi-row ACID transaction with constraints. Shard key: account_id, hashed into 4,096 logical partitions. An account's balance row, entries and the idempotency keys of requests it initiates live on the same shard, so any single-account operation is one local transaction.

```text
accounts            (account_id PK, owner_type USER|MERCHANT|SYSTEM, owner_id, currency,
                     kind WALLET|MERCHANT|TRANSIT|PSP_CLEARING|PENDING_PAYOUT|BANK|FEES|RECEIVABLES,
                     status ACTIVE|FROZEN|CLOSED, created_at)
balances            (account_id PK, available_minor BIGINT, pending_minor BIGINT, version BIGINT,
                     updated_at; CHECK available_minor >= 0 for WALLET accounts)
ledger_transactions (txn_id PK, type TRANSFER|TOPUP|WITHDRAWAL|PAYMENT|REFUND|REVERSAL,
                     status PENDING|POSTED|FAILED|REVERSED, amount_minor, currency,
                     related_txn_id, created_at)
ledger_entries      (entry_id PK, txn_id, account_id, direction DEBIT|CREDIT, amount_minor,
                     currency, balance_after_minor, created_at)
                     INDEX (account_id, created_at DESC); append-only: no UPDATE, no DELETE
idempotency_keys    PK (client_id, idem_key), request_hash, status IN_PROGRESS|DONE,
                     response_body, txn_id, expires_at
outbox              (event_id PK, aggregate_id, event_type, payload JSONB, created_at)
transfers           (transfer_id PK, payer_account_id, payee_account_id, amount_minor,
                     state DEBITED|CREDITED|COMPENSATED, updated_at)   -- on the payer shard
external_payments   UNIQUE (provider, provider_ref), txn_id, direction IN|OUT, amount_minor,
                     status INITIATED|AUTHORIZED|SENT|SETTLED|FAILED|RETURNED|UNKNOWN, updated_at
```

Other stores:
- **History read model:** Cassandra table partitioned by (wallet_id, year_month), clustered by created_at descending, built from ledger events. It serves time-ordered pages at 10,000/s without touching the ledger primaries.
- **Directory:** phone or username → wallet_id, and logical partition → shard map; small, cached in every service with a version number.
- **Analytics and audit:** every event in a data warehouse; provider settlement files in object storage.

Invariants:
- For every txn_id, the sum of debits equals the sum of credits.
- Every account's balance equals the signed sum of its entries (verified by a background job, not on the write path).
- Amounts are integer minor units, never floating point.

## High-Level Design

**Wallet-to-wallet transfer (main write path).**
1. The app calls `POST /v1/transfers` with an Idempotency-Key. The API gateway authenticates the user (token plus device binding, step-up authentication above a threshold) and applies rate limits.
2. The stateless Transfer Service resolves the recipient to an account and shard, checks the payer's limits, and calls fraud scoring synchronously (p99 < 50 ms). Risky transfers become PENDING_REVIEW.
3. If payer and payee share a shard (about 1 in 32), the Ledger Service runs one local ACID transaction: insert the idempotency key, conditionally debit the payer, credit the payee, write both entries, the transaction row and an outbox row.
4. Otherwise, which is the common case, the Ledger Service runs two local transactions linked by a transit account (see Deep Dives): step 1 debits the payer on the payer's shard, step 2 credits the payee on the payee's shard. The service runs step 2 inline and returns COMPLETED when both commit, typically within 50 ms. If step 2 is delayed, it returns PROCESSING and the workflow engine finishes the transfer.

**Top-up and withdrawal paths.** The Transfer Service creates an external payment record and hands it to the workflow engine, which calls the PSP or bank with our transaction id as the provider's idempotency key, waits for the result or a webhook, and posts the ledger transaction when the outcome is known. Withdrawals reserve the funds in the ledger before anything is sent to the bank. Provider webhooks arrive through the API gateway, are signature-checked and deduplicated, and signal the waiting workflow.

**Events.** Each ledger transaction writes an outbox row in the same database transaction. Change data capture reads it from the database log and publishes to Kafka (`ledger-events`, keyed by account). Consumers build the history read model in Cassandra, send notifications, feed fraud features and load the audit warehouse.

**Reads.** Balance reads go to the account's ledger shard primary, so a user always sees their own latest transfer. History reads go to Cassandra and may lag by a second or two.

**Reconciliation.** A daily batch job matches provider settlement files, landed in object storage, against external payments and ledger entries extracted to the warehouse; breaks go to an operations queue.

```graph
title: Digital wallet reference architecture
direction: LR
nodes:
  - id: app
    type: client
    label: Mobile / Web app
  - id: gateway
    type: api-gateway
    label: API Gateway
    note: auth, step-up, rate limits
  - id: transfer
    type: service
    label: Transfer Service
    note: idempotency, limits, routing
  - id: fraud
    type: ml-model
    label: Fraud scoring
    note: sync, p99 < 50 ms
  - id: ledger
    type: service
    label: Ledger Service
    note: double-entry postings
  - id: ledgerdb
    type: sharded-db
    label: Postgres ledger (32 shards)
    note: sync standby in second AZ
  - id: workflow
    type: workflow-engine
    label: Workflow engine
    note: cross-shard steps, top-ups, payouts
  - id: psp
    type: third-party-api
    label: Card PSP / bank rails
  - id: cdc
    type: cdc
    label: Outbox CDC
  - id: kafka
    type: event-stream
    label: "Kafka: ledger-events"
  - id: history
    type: wide-column-db
    label: "Cassandra: tx history"
  - id: notify
    type: notification-service
    label: Push / email notifications
  - id: warehouse
    type: data-warehouse
    label: Audit warehouse
  - id: files
    type: object-storage
    label: Settlement files
  - id: recon
    type: batch-processor
    label: Daily reconciliation
edges:
  - from: app
    to: gateway
    label: HTTPS
  - from: gateway
    to: transfer
  - from: transfer
    to: fraud
    label: score
  - from: transfer
    to: ledger
    label: post / step 1 + 2
  - from: transfer
    to: workflow
    label: cross-shard, external
  - from: workflow
    to: ledger
    label: retries, compensation
  - from: workflow
    to: psp
    label: charge / payout
  - from: psp
    to: gateway
    label: signed webhooks
    style: dashed
  - from: ledger
    to: ledgerdb
    label: ACID transaction
  - from: ledgerdb
    to: cdc
    label: outbox via WAL
    style: dashed
  - from: cdc
    to: kafka
    style: dashed
  - from: kafka
    to: history
    label: project
    style: dashed
  - from: kafka
    to: notify
    style: dashed
  - from: kafka
    to: warehouse
    style: dashed
  - from: kafka
    to: fraud
    label: features
    style: dashed
  - from: transfer
    to: history
    label: read history
  - from: psp
    to: files
    label: daily settlement
    style: dashed
  - from: files
    to: recon
    style: dashed
  - from: warehouse
    to: recon
    label: ledger extract
    style: dashed
```

## Deep Dives

### Double-entry ledger and race-free balance updates

Balances must always be explainable, and concurrent spends must never overdraw.

How to represent money:
- **Mutable balance column only** (`balance = balance - 25`): fast, but nothing records why a balance is what it is, a bug silently destroys money, and auditors will not accept it.
- **Pure event sourcing:** store only entries and sum them on read, with periodic snapshots. A perfect audit trail, but the overdraft check needs the current balance inside the same serialized step, so you end up materializing it anyway.
- **Double-entry entries plus a materialized balance, updated in one ACID transaction (chosen):** every movement writes balanced entries (debits equal credits) and updates the balance rows together. Entries are the source of truth; the balance row is a derived value that a background verifier compares against the entries.

System accounts are part of the same ledger, so money crossing the boundary is balanced too: a card top-up debits PSP clearing (money the PSP owes us) and credits the wallet; when the PSP pays us, the bank account is debited and PSP clearing credited.

Preventing double spend: the naive sequence "read balance 30, check 30 ≥ 25, write 5" lets two concurrent requests both pass the check. Options:
- **Pessimistic lock:** `SELECT ... FOR UPDATE`, check, update. Correct; holds the lock for the whole transaction, including application round trips.
- **Optimistic version check:** read balance and version, then `UPDATE ... WHERE version = :v` and retry on conflict. Good when contention is rare; retry storms on busy accounts.
- **Conditional atomic update (chosen):** one statement checks and debits together: `UPDATE balances SET available_minor = available_minor - :amt, version = version + 1 WHERE account_id = :payer AND available_minor >= :amt RETURNING available_minor`. Zero rows updated means insufficient funds. The row lock serializes debits of the same account only for the few milliseconds of the transaction, and the CHECK constraint is a second line of defense.

When one transaction updates two balance rows on a shard, it locks them in account_id order to avoid deadlocks. Each entry stores balance_after, so statements and "balance on date X" queries read one row instead of summing years of entries.

### Idempotency and exactly-once money movement

A retried request, a duplicated webhook or a redelivered event must never move money twice. Duplicates come from mobile clients retrying after timeouts, services retrying after errors with unknown outcome, providers delivering webhooks at least once, and Kafka consumers re-reading after a rebalance.

Layers of defense:
- **Client idempotency key:** the app generates a UUID per user intent (one tap of "Send") and reuses it on every retry. The Ledger Service inserts (client_id, key, request_hash) in the same database transaction as the posting, on the payer's shard. A unique-key conflict means the request was seen before: DONE returns the stored response; IN_PROGRESS (a top-up or withdrawal still waiting on a provider) returns 409 so the client polls; a different request hash returns 422. Because the key and the money movement commit atomically, one can never exist without the other.
- **Why not keys in Redis:** faster, but not atomic with the posting; a crash between "money moved" and "key recorded" lets a retry move money again. Redis can sit in front as a cheap early filter, but the database constraint is the authority.
- **Step keys in cross-shard transfers:** step 2 inserts its entries under a unique (transfer_id, step) key on the payee shard, so a retried step 2 is a no-op.
- **Provider calls:** every PSP or bank request carries our txn_id as the provider's idempotency key. A timeout is not a failure: the payment becomes UNKNOWN, and the workflow queries the provider's status or waits for the webhook before deciding. Retrying with a fresh key is how customers get charged twice.
- **Webhooks:** deduplicated by a unique (provider, provider_event_id) constraint; status transitions only move forward, so a late AUTHORIZED cannot overwrite SETTLED.
- **Events:** the outbox row commits inside the ledger transaction and CDC publishes it, so an event exists if and only if money moved; no dual write to the database and Kafka. Consumers dedupe by event id; the history projector writes rows keyed by entry id, so a replay overwrites the same row.

### Cross-shard transfers

With 32 shards and random placement, about 97% of wallet-to-wallet transfers touch two shards, and each must be atomic in effect.

Options:
- **Two-phase commit across shards:** a coordinator prepares both shards, then commits. True atomicity, but row locks are held across network round trips, and a coordinator failure leaves prepared transactions holding the payer's row lock until recovery. Throughput suffers most on the busiest accounts.
- **Distributed SQL database** (Spanner-, CockroachDB- or YugabyteDB-style) with consensus-replicated, serializable cross-shard transactions: much simpler application code, and cross-shard commits of 10–50 ms fit the 500 ms budget. Fully valid. The reference keeps single-node ACID per shard and owns the protocol, which keeps the per-transfer cost low and makes every failure state explicit and visible in the ledger.
- **Two local transactions linked by a transit account (chosen):** each shard has a transit account, a slice of one logical inter-shard clearing account.
  1. Payer shard, one transaction: conditional debit of the payer, credit of transit-A, the transfers row (DEBITED), the idempotency key and an outbox event. Insufficient funds fail here, with nothing to undo.
  2. Payee shard, one transaction: debit transit-B, credit the payee, unique (transfer_id, step 2) key. This step cannot fail for lack of funds, because transit slices may go negative.
  3. Payer shard: mark the transfer CREDITED.

  If step 2 fails permanently (payee account frozen or closed), a compensating transaction on the payer shard reverses step 1 with new entries and the sender is notified. Original entries are never deleted.

```graph
title: Cross-shard transfer
direction: LR
nodes:
  - id: svc
    type: service
    label: Transfer Service
  - id: wf
    type: workflow-engine
    label: Transfer workflow
  - id: shard-a
    type: sql-db
    label: "Shard A: payer -> transit A"
  - id: shard-b
    type: sql-db
    label: "Shard B: transit B -> payee"
  - id: check
    type: batch-processor
    label: Transit balance check
edges:
  - from: svc
    to: shard-a
    label: step 1 (debit payer)
  - from: svc
    to: shard-b
    label: step 2 inline
  - from: shard-a
    to: wf
    label: outbox event starts it
    style: dashed
  - from: wf
    to: shard-b
    label: retry step 2
  - from: wf
    to: shard-a
    label: mark done / compensate
  - from: check
    to: shard-a
    style: dashed
  - from: check
    to: shard-b
    style: dashed
```

Why a transit account and not just a "pending" flag: every intermediate state is still a balanced posting, so at any instant the sum of all transit slices equals the total of transfers between step 1 and step 2. A job checks exactly that every few minutes; a difference means a bug, found quickly instead of at month end.

Driving step 2: the Transfer Service runs it inline right after step 1 (each step takes ~10–20 ms), which completes almost every transfer. The step-1 outbox event also starts a workflow keyed by transfer_id, so if the service crashes between steps, the workflow retries step 2 with backoff until it succeeds or compensates. Both paths are idempotent, so racing between them is harmless. A sweeper flags any transfer still DEBITED after 30 seconds. Same-shard transfers skip all of this.

### Hot accounts

Personal wallets are almost never hot. The hot accounts are system accounts (PSP clearing is touched by every card top-up: up to 25% of 60,000/s = 15,000/s), fee revenue, and large merchants during a flash sale (say 5,000 payments/s to one merchant). A single row updated under a row lock, a few milliseconds per transaction, tops out at a few hundred to about a thousand updates per second.

Options:
- **Split into sub-accounts:** the logical account becomes N buckets (for example 64), each a real ledger account, spread across shards; a posting picks a bucket by hashing the transaction id; the balance is the sum of buckets. Debits such as merchant payouts need a bucket with enough money, or a sweep that consolidates buckets first.
- **Append-only credits with asynchronous rollup:** credits to merchant and system accounts need no funds check, so the posting only appends an entry; a background job folds new entries into the balance row every second. Inserts of new rows do not contend on one row.
- **Micro-batching:** collect postings to the same account for 5–10 ms and apply them as one balance update. High throughput, but it adds latency and ties unrelated transactions' failures together.

Reference: system accounts and large merchants get one slice per shard, and a posting always uses the slice on the user's shard, so top-ups, fees and merchant payments stay single-shard transactions. Those slices are credited append-only with a one-second rollup. Transit slices are hot too (each takes ~700 credits and ~700 debits per second at peak), and because they may go negative, both their debits and credits are append-only. A merchant payout first sweeps the slices into one payout account; debits hit balance rows synchronously while credits are folded in late, so the balance a payout sees can only be lower than the true balance, never higher, and a payout cannot overdraw. User wallets keep the synchronous conditional update.

### External money movement and reconciliation

Top-ups and withdrawals depend on systems we do not control, which are slow, deliver callbacks at least once, and are sometimes ambiguous. The ledger must still match reality to the cent.

Each external payment is a state machine (INITIATED → AUTHORIZED or SENT → SETTLED, with FAILED, RETURNED and UNKNOWN as side states) driven by a durable workflow with timers and retries.
- **Card top-up:** call the PSP to authorize and capture with our txn_id as idempotency key; on success post debit PSP clearing, credit wallet. Card payments can be charged back for weeks, so risk rules can keep part of a new or risky user's top-up in the pending balance for a few days. A chargeback after the money was spent debits the wallet only down to zero and debits a receivables account for the rest, so the wallet never goes negative and the ledger still balances.
- **Withdrawal:** reserve first. One transaction debits the wallet and credits a pending-payout account, so the money cannot be spent while the bank processes it. The workflow then sends the payout. On confirmation, pending-payout is debited and the bank account credited. If the bank rejects or later returns the payment, a reversal credits the wallet.
- **Unknown outcomes:** on a timeout, the workflow queries the provider by idempotency key; if still unclear, it waits for the webhook or the next settlement file. It never resubmits with a new key.

Reconciliation has three layers:
1. **Continuous internal checks:** every transaction balances; balance rows equal entry sums (sampled continuously, full scan nightly); transit slices sum to in-flight transfers; the trial balance across all accounts is zero.
2. **Daily provider reconciliation:** each provider delivers a settlement file listing every capture, refund, chargeback and fee. A batch job matches lines to external_payments and ledger entries by provider reference and amount, and classifies the rest as missing in our ledger, missing at the provider, or amount mismatch. Breaks go to an operations queue with an SLA; most are late webhooks or fees.
3. **Bank statement reconciliation:** cash that actually arrived in our bank account must equal the PSP clearing movement for the settlement period, minus fees.

Corrections are always new, balanced adjusting entries with a reason code and an approver, never edits to existing rows.

## Key Points

```keypoints
- id: double-entry-ledger
  title: Immutable double-entry ledger as the source of truth
  description: >
    Every movement is recorded as balanced debit and credit entries, including system accounts for
    providers, fees and in-flight money; entries are append-only, balances are derivable from
    entries, and corrections are new entries, never edits.
  weight: 3
- id: atomic-no-overdraft
  title: Atomic balance check and debit that prevents double spend
  description: >
    The funds check and the debit happen in one atomic step (conditional update, row lock or
    serializable transaction) together with the entries, so concurrent spends cannot overdraw;
    amounts are integer minor units.
  weight: 3
- id: idempotent-exactly-once
  title: Idempotency keys stored atomically with the money movement
  description: >
    Client idempotency keys are recorded in the same transaction as the posting, with request
    fingerprinting; provider calls reuse stable keys and treat timeouts as unknown; webhooks and
    events are deduplicated.
  weight: 3
- id: cross-shard-atomicity
  title: Correct transfers between accounts on different shards
  description: >
    Cross-partition transfers are atomic in effect, through a saga with a transit (in-flight)
    account and compensation, two-phase commit, or a distributed SQL database, with every
    intermediate state balanced and recoverable after a crash.
  weight: 3
  signals: [workflow-engine]
- id: ledger-sharding
  title: Partitioning the ledger by account for write throughput
  description: >
    Peak write load exceeds one primary, so accounts are partitioned (with logical partitions for
    rebalancing) and each account's balance, entries and keys are co-located so single-account
    work stays local.
  weight: 2
  signals: [sharded-db]
- id: reliable-events
  title: Reliable event publication without dual writes
  description: >
    History, notifications, fraud features and analytics are fed through an outbox or change data
    capture from the ledger transaction, so an event exists if and only if the money moved;
    consumers are idempotent.
  weight: 2
  signals: [cdc, event-stream, message-queue]
- id: external-payment-state-machine
  title: Durable state machines for asynchronous provider flows
  description: >
    Top-ups and withdrawals use pending states, reserve-before-payout, durable retries with timers,
    webhook handling, and reversals for returns and chargebacks.
  weight: 2
  signals: [third-party-api, workflow-engine]
- id: reconciliation
  title: Internal invariants and external reconciliation
  description: >
    Continuous checks that the ledger balances and in-flight money adds up, plus daily matching
    against provider settlement files and bank statements with a process for investigating breaks.
  weight: 2
  signals: [batch-processor]
- id: hot-accounts
  title: Hot merchant and system accounts
  description: >
    Accounts touched by a large share of traffic are split into sub-accounts or credited
    append-only with asynchronous rollup, so one row lock does not cap throughput.
  weight: 1
- id: limits-fraud-history
  title: Limits, fraud scoring and a separate history read model
  description: >
    Outgoing money passes limit checks and a fast synchronous fraud score; transaction history is
    served from a read-optimized store so it does not load the ledger primaries.
  weight: 1
  signals: [ml-model, wide-column-db, read-replica]
```

## Trade-offs and Alternatives

- **Distributed SQL instead of a hand-built saga.** A Spanner-, CockroachDB- or YugabyteDB-style database runs each transfer as one serializable transaction across shards. Simpler code and fewer custom invariants, at 10–50 ms per commit and higher cost; hot accounts still need the same splitting. The better choice for a team that wants correctness from the database rather than from its own protocol.
- **A purpose-built ledger database** with a fixed schema of accounts and transfers, double-entry and balance limits built in, and thousands of transfers committed per consensus round. Very high throughput on few machines; descriptive metadata lives in a separate database.
- **Event-sourced ledger on a partitioned log:** commands partitioned by account through Kafka or a consensus log, balances held in memory with snapshots. High throughput and natural replay; cross-partition transfers still need a saga, and operations are more complex.
- **Two-phase commit across our own shards:** acceptable at moderate volume with few hot accounts; easier to reason about than compensation, at the cost of blocking on coordinator failure.
- **One primary with vertical scaling and read replicas:** below roughly 3,000 movements per second, a single PostgreSQL primary with a synchronous standby avoids cross-shard work entirely and is the simpler design.
- **Optimistic concurrency instead of a conditional update:** fine for user wallets, where contention on one account is rare.
- **Region-homed wallets for multi-region active-active:** each wallet lives in one region; cross-region transfers use the same transit-account pattern between regions. Lower latency for local users, more complex failover.

## Common Mistakes

- Storing money as floating point instead of integer minor units.
- Reading the balance, checking it in application code, then writing it in a separate step, which allows double spend under concurrency.
- Keeping only a mutable balance column with no entries, so nothing can be audited or rebuilt.
- Writing to the database and then publishing to Kafka as two separate steps, which produces lost or phantom events and notifications.
- Retrying a provider call after a timeout with a new idempotency key, or treating the timeout as a failure, which double-charges or loses top-ups.
- Authorizing spends from a cached balance or an asynchronous replica.
- Trying to include the PSP or bank in a distributed transaction; external systems only offer idempotent requests and callbacks.
- Fixing mistakes by updating or deleting ledger rows instead of posting adjusting entries.

## Follow-up Questions

- **How would you add multi-currency wallets and FX?** One ledger account per (wallet, currency). A conversion is one transaction with four entries through FX house accounts: debit the user's USD, credit FX-USD, debit FX-EUR, credit the user's EUR, at a quoted rate locked for a short time under a quote id that makes the conversion idempotent. Treasury hedges the net position of the FX accounts.
- **How do you move logical partitions between shards without downtime?** Copy the partition with logical replication, let it catch up, block writes to that partition for well under a second, flip the partition map version, and resume. Services cache the map with its version and retry when a shard answers "wrong shard".
- **How do you show a balance as of a past date?** Read balance_after from the account's last entry before that date using the (account_id, created_at) index, or from the columnar archive for older periods. Monthly statements are generated by a batch job and stored as immutable documents.
- **How do you survive a region failure?** Each shard has a synchronous standby in another zone (RPO 0 within the region) and an asynchronous replica in a second region. Promoting the remote region can lose the last fraction of a second of commits, so it is a declared decision, and the gap is repaired from events already in Kafka and from provider records. RPO 0 across regions requires synchronous cross-region commit, which adds roughly 30–80 ms per transfer.
- **What happens if Kafka is down?** Transfers keep working, because the ledger commit does not depend on Kafka. Outbox rows accumulate, history and notifications lag, and CDC resumes from its log position when Kafka recovers. Alert on outbox lag and database log retention.
- **How do you enforce a daily sending limit when the payer's transfers span shards?** The daily counter lives with the payer's account on the payer's shard and is updated in the step-1 transaction, so the limit is exact without any cross-shard coordination.
- **A user sent money to the wrong person. What can you do?** Wallet-to-wallet transfers are final. Support can ask the recipient to send it back as a new transfer; in fraud cases, operations can freeze the recipient and post an approved reversal transaction. The original entries are never changed.
- **How do you convince auditors the ledger is correct?** Append-only entries, a daily trial balance summing to zero, per-shard hash chaining of entries so tampering is detectable, reconciliation reports with break history, and approval records for every manual adjustment.
