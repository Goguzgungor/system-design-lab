---
id: workflow-engine
name: Workflow Engine
category: compute
shortLabel: Workflow
icon: workflow
aliases: [orchestrator, saga orchestrator, durable execution, state machine, pipeline orchestrator, dag scheduler]
examples: [Temporal, AWS Step Functions, Cadence, Conductor, Apache Airflow, Argo Workflows]
---

Runs multi-step, long-running processes durably: it persists each step's state, retries failed steps, handles timers and waits for external signals, and resumes where it stopped after a crash.

## When to use
- Business processes spanning several services, such as order, payment, inventory and shipping, with compensating steps (a saga) when a later step fails.
- Processes that wait hours or days: approvals, subscription renewals, onboarding sequences, trip lifecycles.
- Data and ML pipelines expressed as DAGs of dependent tasks.
- Anywhere you would otherwise hand-build a state machine from queues, cron jobs and status columns.

## Trade-offs
- Another critical stateful system to run or pay for, with its own database and scaling limits.
- Replay-based engines (Temporal, Cadence) require deterministic workflow code; non-deterministic code breaks recovery.
- Activities can run more than once, so every external call must be idempotent.
- Each step adds latency for persisting state, which rules it out for hot synchronous paths that must answer in milliseconds.
- Changing code while thousands of workflows are mid-flight requires explicit versioning.

## Interview tips
- Contrast orchestration (a central workflow) with choreography (services reacting to each other's events). Orchestration makes the flow visible and compensation easy; choreography avoids a central component but scatters the logic.
- Expect "payment succeeded but inventory failed; now what?" Answer with compensating steps and idempotency keys.
- Say what state is persisted and how timeouts and retries are set per step.
