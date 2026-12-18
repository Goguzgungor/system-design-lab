---
slug: llm-inference-platform
title: "Design an LLM Inference Platform (ChatGPT)"
difficulty: hard
category: ai
tags: [llm-serving, gpu, kv-cache, continuous-batching, streaming, autoscaling, multi-tenant, lora]
summary: Serve chat and API traffic for large language models on a GPU fleet with streamed tokens, KV-cache reuse, tenant limits and SLO-driven autoscaling.
timeLimitMinutes: 60
---

## Problem

We are building the serving platform behind a ChatGPT-style assistant. People chat with a model in our web and mobile apps and watch the answer appear token by token. Businesses use the same models through an API from their own products.

Design the system that takes a prompt, runs it on a model and streams the answer back. We run open-weight models on our own GPUs, and GPUs are by far our largest cost, so how well we use them matters as much as latency.

Assume a large product. Walk me through how you would size it, where the hard parts are, and what happens when traffic spikes.

## Clarifying Questions

- **Which models, and how big?** A few open-weight models. The flagship is a 70B-parameter dense transformer: 80 layers, grouped-query attention with 8 KV heads of dimension 128, 128k context. There is also an 8B model for cheap traffic. Size the system for the 70B.
- **What scale?** About 300M chat turns a day: 200M from the consumer app (20M daily users) and 100M from roughly 5,000 API tenants. Peak is about twice the average.
- **What latency matters?** The first token should arrive within a second for normal prompts; after that the text should stream faster than people read, at least 20 tokens/s per response.
- **Do we store conversations?** Yes for the consumer app: users list, reopen and continue them on any device. API calls are stateless; we keep usage records only.
- **What hardware?** Nodes with 8 × H100 80 GB, NVLink inside the node and one 400 Gb/s RDMA NIC per GPU between nodes. The fleet is fixed for the quarter, but GPUs can be moved between models.
- **Do tenants bring fine-tunes?** Yes, LoRA adapters on our base models. Expect thousands, most of them rarely used.
- **How are tenants limited?** Each tier has requests-per-minute, tokens-per-minute and concurrency limits; free consumer users have a daily message cap.
- **Training, tools, retrieval, safety?** Out of scope. Assume a moderation call exists.

## Functional Requirements

- Accept a chat request (model, messages, sampling parameters, max output tokens) and stream generated tokens back as they are produced; non-streaming responses are also supported.
- Consumer app: create, list, reopen, continue and delete conversations; regenerate an answer; stop generation mid-stream; resume a stream after a dropped connection.
- OpenAI-compatible API for tenants: API keys, per-tenant model entitlements, RPM/TPM/concurrency limits.
- Serve several base models plus thousands of tenant LoRA adapters.
- Exact per-request token accounting (input, cached input, output) for billing and quotas.
- Model training and fine-tuning (out of scope).
- Tool calling, retrieval and agents beyond passing messages through (out of scope).
- Moderation models (out of scope; a side call).

## Non-Functional Requirements

- **Time to first token (TTFT):** p50 ≤ 400 ms, p99 ≤ 2 s for prompts with up to 8k uncached tokens; longer prompts get a proportional budget.
- **Inter-token latency (ITL):** p50 ≤ 30 ms, p99 ≤ 50 ms, i.e. at least 20 tokens/s per stream.
- **Availability:** 99.9% for admission and streaming. Losing a GPU or node fails only the requests running on it. Overload degrades gracefully (queue, then shed lower tiers) instead of failing globally.
- **Efficiency:** each decode GPU sustains ≥ 1,500 output tokens/s at peak while meeting the latency SLOs; ~70% of input tokens are served from the prefix cache (the capacity plan depends on it).
- **Isolation:** one tenant cannot push another tenant's p99 past the SLO, and cached prompts must not leak across tenants, including through timing.
- **Durability:** a completed turn is never lost; a partially streamed answer may be lost in a crash. Users read their own writes.
- **Scale:** 7,000 requests/s and about 70,000 concurrent streams at peak.

## Capacity Estimation

**Traffic**
- 300M turns/day ÷ 86,400 s ≈ 3,500 req/s average, 7,000 req/s at peak.
- Average input 3,000 tokens (≈1,000-token system prompt + history + new message); average output 400 tokens.
- Peak input: 7,000 × 3,000 = 21M tokens/s. Peak output: 7,000 × 400 = 2.8M tokens/s.

**Memory for the 70B model**
- Weights: 70.6B parameters × 1 byte (FP8) ≈ 71 GB (141 GB in BF16).
- KV cache per token = 2 (K and V) × 80 layers × 8 KV heads × 128 dims × 1 byte (FP8 KV) = 163,840 B = 160 KiB (320 KiB in BF16).
- A 3,000-token conversation holds 3,000 × 160 KiB ≈ 490 MB of KV; a full 128k context holds ≈ 21 GB.
- Replica = 4 × H100 with tensor parallelism 4 (TP=4): 320 GB × 0.9 usable = 288 GB − 71 GB weights − ~17 GB activations, CUDA graphs and communication buffers ≈ 200 GB of KV ≈ 1.2M tokens (≈76k blocks of 16 tokens). Each GPU holds 2 of the 8 KV heads: 40 KiB per token per GPU.

**Decode throughput (memory-bandwidth bound)**
Every decode step reads each GPU's weight shard (71 ÷ 4 ≈ 17.8 GB) plus the KV of every sequence in the batch. At batch 256 with 3,000 tokens of context: 256 × 3,000 × 40 KiB ≈ 31.5 GB per GPU. Total ≈ 49 GB ÷ 3.35 TB/s ≈ 15 ms; at ~80% achievable bandwidth plus ~3 ms of all-reduce and scheduling, ≈ 22 ms per step → 45 tokens/s per stream and 256 ÷ 0.022 s ≈ 11,600 tokens/s per replica (≈2,900 per GPU). We plan for **1,500 output tokens/s per GPU**, leaving room for prefill interference, uneven batches and p99 ITL. At that rate a replica carries ~150 streams at ~40 tokens/s.

**Prefill throughput (compute bound)**
≈ 2 × 70.6B ≈ 141 GFLOP per token. H100 FP8 dense peak ≈ 1,979 TFLOPS; at ~45% utilisation ≈ 900 TFLOPS → **~6,000 tokens/s per GPU**, ~24,000 per replica. A 3,000-token uncached prompt costs ~125 ms of replica time.

**GPUs at peak**
- Decode: 2.8M ÷ 1,500 ≈ 1,870 GPUs. Cross-check: 7,000 req/s × ~10 s per answer (400 tokens at 40 tokens/s) = 70,000 concurrent streams ÷ 150 per replica ≈ 467 replicas × 4 GPUs.
- Prefill with no reuse: 21M ÷ 6,000 = 3,500 GPUs. With 70% of input tokens served from the prefix cache (system prompt, earlier turns): 6.3M ÷ 6,000 ≈ 1,050 GPUs.
- Total ≈ 2,920 GPUs + 20% for failures, rollouts and bursts ≈ **3,500 H100s ≈ 440 nodes**. Prefix caching saves ~2,450 GPUs, the biggest single lever in the design. Routing free-tier and simple traffic to the 8B model lowers the total further.

**Warm KV for follow-up turns**
Users pause ~60 s between turns, so ≈ 7,000 × 60 = 420k conversations are warm at any time × 490 MB ≈ 200 TB of KV. Decode HBM is ≈ 467 replicas × 200 GB ≈ 93 TB, of which running sequences take ~37 TB (70,000 × ~3,200 tokens × 160 KiB); the remaining ~57 TB cannot hold 200 TB, so warm KV is offloaded to host DRAM (~1.5 TB per node × 440 ≈ 660 TB) and local NVMe. Reloading 490 MB over four PCIe Gen5 links takes well under 10 ms, versus ~125 ms to recompute.

**Storage and bandwidth**
- Conversations: 200M turns × ~3.5 KB (prompt ~1 KB, answer ~1.6 KB, metadata) ≈ 700 GB/day ≈ 255 TB/year, ~770 TB with 3× replication. About five writes per turn (user message, assistant placeholder, final message, conversation-list delete + insert): ≈ 11,600/s average, ~23,000/s at peak.
- Usage events: 300M × ~200 B ≈ 60 GB/day.
- Artifacts: 71 GB per base-model version. A rank-16 LoRA adapter on all linear layers of the 70B is ≈ 207M parameters ≈ 0.4 GB in BF16; 5,000 adapters ≈ 2 TB.
- Client streaming: 2.8M tokens/s × ~200 B per SSE event ≈ 560 MB/s (~4.5 Gb/s), trivial. KV transfer for disaggregated prefill is at most 7,000 × 490 MB ≈ 3.4 TB/s fleet-wide ≈ 8 GB/s per node, against 400 GB/s of NIC capacity per node.

## API Design

```text
POST /v1/chat/completions
  {model: "llama-70b" | "llama-70b:<adapter_id>", messages[], max_tokens,
   temperature, top_p, stop[], stream: true}
  -> 200 text/event-stream
     data: {"id", "choices":[{"delta":{"content":"..."}}]}        (repeated)
     data: {"usage":{"prompt_tokens","cached_tokens","completion_tokens"},"finish_reason"}
     data: [DONE]
  Tenant API, API-key auth, stateless. 429 + Retry-After when a limit is hit.

POST   /v1/conversations                               -> {conversation_id}
POST   /v1/conversations/{cid}/messages                {content, parent_message_id, model}
  -> SSE stream of the assistant message (first event carries message_id)
  Consumer path: the server builds the prompt from stored history.
POST   /v1/conversations/{cid}/messages/{mid}/stop     -> 202; aborts decoding, frees KV
GET    /v1/conversations/{cid}/messages/{mid}/stream?after_seq=N
  -> SSE replay plus live tail of an answer still being generated
GET    /v1/conversations?cursor=&limit=20              -> most recently active first
GET    /v1/conversations/{cid}/messages?before_seq=&limit=50
DELETE /v1/conversations/{cid}

GET    /v1/models                                      -> models and adapters this tenant may use
POST   /v1/adapters {base_model, artifact_uri}         -> validates base, rank, target modules
```

## Data Model

- **Conversations and messages: wide-column store (Cassandra/ScyllaDB or DynamoDB).** Write-heavy (~23k writes/s at peak), always read by key, no cross-conversation transactions, scales horizontally.
  - `conversations_by_user`: partition `user_id`, clustering `(updated_at DESC, conversation_id)`; title, model. Each turn moves the row (delete + insert).
  - `messages`: partition `conversation_id`, clustering `seq` ascending; `message_id`, `parent_message_id` (branches from edit/regenerate), role, content (very large content offloaded to object storage), model and adapter, status (`streaming | complete | stopped | failed`), input/cached/output tokens, created_at.
- **Tenants, API keys, tiers, limits, entitlements: Postgres.** Small, relational, must be consistent; gateways cache it for ~60 s.
- **Model and adapter registry: Postgres** (`model_id`, version, weights URI, checksum, TP size, max context, quantisation, status); artifacts in object storage.
- **Rate-limit buckets: Redis**, key `rl:{tenant}:{limit}`; ephemeral.
- **Resume buffer: Redis Streams**, key `gen:{message_id}`, entries `(seq, text chunk)`, 10-minute TTL (~2,300 turns/s average × 600 s × ~2 KB ≈ 3 GB).
- **KV-cache index: router memory**, `block_hash → {replica, tier}`, built from engine events; ephemeral and rebuilt after a restart.
- **Usage events: Kafka topic `usage`** (`request_id`, tenant, model, adapter, input/cached/output tokens, TTFT, finish reason) → warehouse for billing, deduplicated by `request_id`.

## High-Level Design

**Consumer turn**
1. The client posts a message. The API gateway authenticates, checks the user's tier limits and opens an SSE response.
2. The chat service writes the user message and an assistant placeholder (`streaming`), loads the history and builds the prompt deterministically: fixed system prompt first, then the turns in order, dropping old turns only when the context window forces it. The prefix produced by the previous turn stays byte-identical, so its KV can be reused.
3. The inference router picks a decode replica of the requested model, scoring each by cached prefix length, queue depth, KV utilisation and adapter residency.
4. If the uncached part of the prompt is long (over ~1,024 tokens), the router also picks a prefill replica; it computes the KV and the decode replica pulls those blocks over RDMA. Short uncached suffixes, the usual follow-up turn, are prefilled on the decode replica itself.
5. The decode replica runs continuous batching and streams detokenized text back through the router and chat service to the client. The chat service appends chunks to the resume buffer and, on completion, writes the final message with its token counts.
6. The gateway emits a usage event to Kafka and settles the token reservation.

**API request:** the gateway counts input tokens, reserves them against the tenant's TPM bucket and sends the request straight to the router (step 3 onward). There is no stored history, and a client disconnect cancels the generation.

**Control plane:** engines export waiting-queue depth, KV utilisation and latency histograms; the autoscaler scales the prefill and decode pools of each model independently. New replicas load weights from object storage through a node-local NVMe cache. The 8B model and adapter-heavy traffic run on a separate aggregated (non-disaggregated) pool.

```graph
title: LLM inference platform
direction: LR
nodes:
  - id: client
    type: client
    label: Web / Mobile / API SDKs
  - id: gateway
    type: api-gateway
    label: API Gateway (auth, SSE)
    note: counts tokens, checks limits
  - id: limiter
    type: rate-limiter
    label: Redis token buckets (RPM/TPM)
  - id: tenants
    type: sql-db
    label: Postgres (tenants, keys, models)
  - id: chat
    type: app-server
    label: Chat Service (history, prompt build)
  - id: convdb
    type: wide-column-db
    label: Cassandra (conversations, messages)
  - id: resume
    type: cache
    label: Redis Streams (resume buffer)
  - id: router
    type: load-balancer
    label: Inference Router (prefix/KV-aware)
  - id: prefill
    type: ml-model
    label: Prefill Pool (vLLM, 70B, TP=4)
  - id: decode
    type: ml-model
    label: Decode Pool (vLLM, 70B, TP=4)
  - id: small
    type: ml-model
    label: Aggregated Pools (8B, 70B multi-LoRA)
  - id: kvtier
    type: cache
    label: KV Offload (host DRAM / NVMe)
  - id: artifacts
    type: object-storage
    label: Object Storage (weights, adapters)
  - id: metrics
    type: monitoring
    label: Prometheus (queue, KV %, TTFT/ITL)
  - id: autoscaler
    type: service
    label: Inference Autoscaler
  - id: usage
    type: event-stream
    label: "Kafka: usage"
  - id: billing
    type: data-warehouse
    label: Usage & Billing Warehouse
edges:
  - from: client
    to: gateway
    label: HTTPS, SSE stream
  - from: gateway
    to: limiter
    label: reserve tokens
  - from: gateway
    to: tenants
    label: key lookup (cached)
  - from: gateway
    to: chat
    label: consumer turns
  - from: gateway
    to: router
    label: API requests
  - from: chat
    to: convdb
    label: history, final message
  - from: chat
    to: resume
    label: token chunks
  - from: chat
    to: router
    label: prompt, stream back
  - from: router
    to: decode
    label: pick replica
  - from: router
    to: prefill
    label: long uncached prompts
  - from: router
    to: small
    label: 8B / adapter requests
  - from: prefill
    to: decode
    label: KV blocks over RDMA
  - from: decode
    to: kvtier
    label: offload / reload KV
  - from: decode
    to: router
    label: KV events, load
    style: dashed
  - from: artifacts
    to: decode
    label: weights
    style: dashed
  - from: artifacts
    to: small
    label: adapters on demand
    style: dashed
  - from: decode
    to: metrics
    label: queue, KV %, latency
    style: dashed
  - from: metrics
    to: autoscaler
    style: dashed
  - from: autoscaler
    to: decode
    label: scale replicas
    style: dashed
  - from: autoscaler
    to: prefill
    label: scale replicas
    style: dashed
  - from: gateway
    to: usage
    label: usage on completion
    style: dashed
  - from: usage
    to: billing
    style: dashed
```

## Deep Dives

### Continuous batching and KV-cache memory

Static batching groups requests and runs them until the longest one finishes: slots sit idle as short answers end, and new requests wait for the whole batch. Continuous (iteration-level) batching re-forms the batch at every decode step: finished sequences leave and waiting ones join. On chat traffic, where answers range from 5 to 2,000 tokens, this multiplies throughput several times.

Memory is the real limit. Reserving contiguous KV for the maximum context (128k × 160 KiB ≈ 21 GB) per request would allow nine requests per replica. Paged KV allocates fixed 16-token blocks (2.5 MiB each here) on demand through a per-sequence block table, so waste is under one block per sequence, and blocks can be shared: requests with a common prefix point at the same blocks (reference-counted, copy-on-write for parallel samples).

The scheduler fills each step under a token budget: one token for each running sequence first, then chunks of waiting prompts (chunked prefill). The budget bounds the worst-case step: at ~24,000 prefill tokens/s per replica, every 512 prompt tokens add ~21 ms, so a replica that must hold p99 ITL ≤ 50 ms admits only a few hundred prompt tokens per step, while a prefill-only replica runs budgets of 8k or more. A 30k-token prompt, about 1.5 s of replica time once attention is counted, is spread over many steps instead of freezing every stream. Admission checks that free blocks cover the prompt plus a watermark. When running sequences exhaust memory as they grow, the lowest-priority, most recent one is preempted and recomputed later, which is cheap while its prefix is still cached.

Batch size is the throughput/latency knob: step time grows with batch size and context length, so each pool gets a maximum batch that keeps p99 ITL ≤ 50 ms (150–250 sequences here). A few 100k-token contexts can dominate step time, so long-context requests go to a dedicated pool or get a per-replica concurrency cap. FP8 weights and KV halve the bytes read per step, with a small quality loss that is measured on evals before rollout. Speculative decoding (draft model or n-gram) speeds up individual streams at small batch sizes, but the gain shrinks as batches fill, so it is enabled only on a low-latency tier.

**Reference:** paged KV with prefix sharing, continuous batching with chunked prefill, FP8, and a per-pool batch cap tuned against the ITL SLO.

### Prefill/decode disaggregation

Prefill processes thousands of tokens in one pass and is compute bound; decode produces one token per sequence per step and is bandwidth bound. On the same GPUs they interfere: a step that carries a 2,048-token prefill chunk costs an extra 2,048 ÷ 24,000 ≈ 85 ms, so every stream in that batch sees its ITL jump from ~22 ms to over 100 ms. Smaller chunks shrink the spike but stretch TTFT.

- **Aggregated with chunked prefill.** One pool, no KV transfer, simplest operations. Good for small models, short prompts and moderate load; p99 ITL suffers when long prompts arrive.
- **Full disaggregation.** Separate prefill and decode pools. The prefill replica computes the KV and the decode replica pulls it over RDMA. With matching TP layouts each GPU moves its own shard: 490 MB ÷ 4 ≈ 123 MB per GPU at ~40 GB/s ≈ 3 ms. Each pool is tuned for its phase: prefill for large token budgets, decode for the largest batch the ITL SLO allows. Costs: an extra hop on every request, a prefill-to-decode ratio that drifts with the prompt/answer mix, and new failure modes (KV computed, decode replica gone).
- **Selective disaggregation.** The router checks the uncached suffix length: short suffixes are prefilled locally on the decode replica, and only long uncached prompts also get a prefill replica. Thanks to prefix caching, a typical follow-up turn has 100–300 new tokens and stays local; first turns with pasted documents go remote.

**Reference:** selective disaggregation for the 70B (threshold ~1,024 uncached tokens, tuned from TTFT and ITL data) and aggregated serving for the 8B pool. Prefill scales on TTFT and prefill queue depth, decode on ITL and KV utilisation, so the ratio follows traffic instead of being fixed.

### Prefix-cache-aware routing and the KV tier

70% of input tokens repeat earlier work, but a hit only happens if the request reaches a replica, or a tier, that holds those blocks. With round-robin over ~470 decode replicas, the chance of landing on the replica that served the previous turn is about 0.2%; only the shared system prompt (~1,000 of 3,000 tokens) still hits, and prefill needs 21M × 0.67 ÷ 6,000 ≈ 2,350 GPUs instead of 1,050.

Each full 16-token block is identified by a hash of its parent block's hash, its tokens and extra keys (adapter id, tenant salt). A request reuses the longest chain of leading blocks it finds. Any change near the start, such as a timestamp in the system prompt, reordered tool definitions or a re-summarised history, changes every hash after it. Stable, append-only prompt construction is a requirement, not an optimisation.

- **Session affinity:** consistent hashing on conversation id with bounded load. No index, but it misses reuse across conversations, loses placement when replicas are added or removed, and cannot see evictions.
- **Approximate prefix routing:** the router hashes each prompt's blocks and remembers where it sent them (an LRU per replica). No engine integration, but it drifts from reality as engines evict.
- **Precise KV-aware routing:** engines publish block-stored and block-removed events, with tier, to the router's index, so the router knows each replica's exact cached prefix length for a prompt.

Whatever the source, the score must combine reuse with load, for example `a × cached_fraction − b × queue_depth − c × kv_utilisation`, after filtering out saturated replicas. Pure cache affinity piles a popular shared prefix or a heavy user onto one replica.

KV is tiered: HBM (~200 GB per replica), host DRAM (~1.5 TB per node), then local NVMe. Evicted blocks are offloaded instead of discarded, and the index records the tier, so an HBM hit scores above a DRAM hit. Tenant traffic salts block hashes with the tenant id: a hit lowers TTFT measurably, and without the salt one tenant could probe whether another sent a given prompt.

**Reference:** precise KV-aware scoring with load terms, falling back to approximate hashing when events lag, plus KV offload to host memory to sustain the 70% hit rate.

### Autoscaling, multiple models and LoRA adapters

GPU utilisation is useless as a scaling signal: an engine looks busy whether it runs 10 sequences or 250. Requests per second misleads too, because one request can cost 100× another. The signals that track user experience are per pool: waiting-queue depth per replica (leading), KV-cache utilisation (sustained > 90% means preemptions are close), TTFT p99 for prefill, ITL p99 for decode. The autoscaler adds replicas when queue depth stays above a few requests per replica for 30 s or KV utilisation passes ~85%, and removes them slowly (10–15 minute stabilisation) after draining: stop routing, let open streams finish, then release the GPUs.

Capacity arrives in minutes, not seconds: pulling a ~10 GB image, loading 71 GB of weights (15–35 s at 2–5 GB/s), compiling kernels and capturing CUDA graphs, and finding free GPUs at all. Mitigations: pre-pulled images, weights cached on local NVMe and streamed straight into GPU memory, a warm buffer of ~10%, moving GPUs between models instead of acquiring new ones, and a sleep mode that parks an idle model's weights in host memory and wakes it in seconds. Because scaling is slow, overload is handled at admission: deadline-aware queues, priority (paid over free, interactive over batch), and shedding free-tier traffic to the 8B model or returning 429/503 with Retry-After.

Each base model is its own pool with its own replicas, metrics and scaling; the router maps model name to pool. Rarely used models share nodes or scale to zero and answer "warming up" while loading.

Deploying each fine-tune as its own replica would cost four GPUs per adapter, for adapters of 0.4 GB against a 71 GB base. Multi-LoRA engines instead batch requests for different adapters on one base model with gather-style matmul kernels. Each engine has a fixed number of adapter slots in HBM (for example 16–32 per batch) plus a larger LRU in host memory, and loads a missing adapter from object storage in about a second. The router adds adapter affinity to its score: prefer replicas with the adapter resident, spread hot adapters over several replicas, load cold ones lazily. The adapter id is part of the prefix-cache hash, since KV differs per adapter. Registration validates base model, rank (≤ 64) and target modules, so one adapter cannot exhaust slot memory.

**Reference:** per-pool autoscaling on queue depth and KV utilisation with SLO guardrails, admission-time priority and shedding, and multi-LoRA on shared base pools with adapter-aware routing.

### Streaming, cancellation and tenant fairness

Tokens stream as Server-Sent Events: plain HTTP that passes through proxies and load balancers, and the one-way direction fits. Every hop must forward without buffering: proxy buffering and response compression off, idle timeouts above the longest generation, a heartbeat comment every 15 s. Detokenization is incremental and holds back bytes until they form valid UTF-8 and can no longer match a stop sequence. Coalescing tokens into ~50 ms chunks cuts the event rate at 2.8M tokens/s with no visible effect.

Cancellation must propagate end to end. A client disconnect (API) or Stop (consumer) cancels the upstream call, the router aborts the request, and the engine frees its blocks on the next step; otherwise abandoned generations keep holding decode slots. On the consumer path, generation is deliberately decoupled from the connection: the chat service keeps reading the stream, appends sequenced chunks to the resume buffer, and a reconnecting client replays from its last sequence number. If a replica dies before the first token, the router retries elsewhere; after that, the message is marked failed with its partial text and a "continue" action that re-prefills prompt plus partial answer.

Limits are enforced in tokens, not just requests, but output length is unknown at admission. The gateway reserves `input tokens + max_tokens` (or a p95 output estimate when `max_tokens` is unset) from the tenant's TPM bucket and refunds the difference when the usage event arrives. Buckets live in Redis behind an atomic Lua check-and-decrement; for the largest tenants each gateway leases a slice of the budget locally to avoid a Redis round trip per request. A per-tenant concurrency cap bounds how many decode slots one tenant can hold.

Limits stop abuse, not unfairness under saturation. When queues form, the router serves per-tenant queues with weighted fair queuing inside each priority class, and engines preempt batch-tier sequences when interactive work waits.

**Reference:** SSE, end-to-end cancellation, a resume buffer for consumer chats, reservation-based token buckets and weighted fair queuing at the router.

## Key Points

```keypoints
- id: gpu-capacity-math
  title: GPU sizing from token throughput and KV-cache memory
  description: >
    Fleet size is derived from tokens, not requests: prefill tokens/s per GPU (compute bound),
    decode tokens/s per GPU (memory-bandwidth bound), and KV-cache bytes per token for the stated
    model (about 160 KiB/token at FP8 for a 70B model with 8 KV heads), which caps concurrent
    sequences per replica.
  weight: 3
  signals: [ml-model]
- id: continuous-batching-paged-kv
  title: Continuous batching with paged KV memory
  description: >
    The engine re-forms the batch every decode step, allocates KV in small blocks on demand,
    interleaves prefill chunks with decode under a token budget, admits by free KV capacity and
    preempts when memory runs out; batch size is tuned against the inter-token latency SLO.
  weight: 3
- id: prefix-cache-routing
  title: Route requests to where their prefix KV already lives
  description: >
    Repeated prefixes (system prompt, earlier turns) are reused only if the request lands on a
    replica or tier that holds them, so routing scores cache overlap together with queue depth and
    KV utilisation, and prompts are built append-only so the prefix stays identical across turns.
  weight: 3
- id: prefill-decode-separation
  title: Keep prefill from hurting decode latency
  description: >
    Prefill and decode have different bottlenecks; chunked prefill bounds interference, and
    disaggregated (or selectively disaggregated) prefill and decode pools with KV transfer over a
    fast interconnect let each phase be tuned and scaled on its own SLO (TTFT vs ITL).
  weight: 2
- id: token-streaming
  title: Token streaming with cancellation and resume
  description: >
    Tokens stream over SSE or WebSocket without buffering at any hop; disconnects and stop actions
    abort generation and free GPU memory; consumer answers survive reconnects through a buffer
    keyed by message and sequence number.
  weight: 2
- id: slo-driven-autoscaling
  title: Autoscale on queue depth and KV pressure, not GPU utilisation
  description: >
    Scaling uses per-pool waiting-queue depth, KV-cache utilisation and TTFT/ITL percentiles;
    multi-minute cold starts are mitigated with warm capacity and fast weight loading, and
    overload is absorbed by priority queuing and shedding rather than instant scale-up.
  weight: 2
  signals: [monitoring]
- id: tenant-token-limits
  title: Token-based tenant limits and fair scheduling
  description: >
    Limits cover tokens per minute, requests and concurrency; output tokens are reserved at
    admission and reconciled with actual usage; under contention tenants are served by weighted
    fair queuing so one tenant cannot break another's latency.
  weight: 2
  signals: [rate-limiter]
- id: multi-model-lora
  title: Many models and adapters on shared GPUs
  description: >
    Each base model is a separately scaled pool; fine-tunes are served as LoRA adapters batched on
    a shared base, with adapter slots in GPU memory, an LRU in host memory and adapter-aware
    routing, instead of one deployment per fine-tune.
  weight: 2
- id: conversation-storage
  title: Durable, key-partitioned conversation history
  description: >
    Conversations and messages live in a horizontally scalable store partitioned by user and
    conversation, with message status for partial answers, read in order to rebuild the prompt.
  weight: 2
  signals: [wide-column-db, document-db, sharded-db, kv-store]
- id: usage-metering
  title: Exact token usage metering
  description: >
    Each request emits input, cached and output token counts as an idempotent event into an
    asynchronous pipeline for billing, quota reconciliation and capacity analytics.
  weight: 1
  signals: [event-stream, message-queue]
```

## Trade-offs and Alternatives

- **Aggregated serving only (chunked prefill, no disaggregation).** Better for small fleets, small models, short prompts or clusters without RDMA; fewer moving parts, at the cost of higher p99 ITL when long prompts arrive.
- **Session affinity instead of a KV-event index.** Consistent hashing on conversation id captures most chat reuse; good enough when the fleet is stable and cross-conversation reuse is mostly a system prompt every replica already holds.
- **A different engine or router.** SGLang (radix-tree prefix cache), TensorRT-LLM, or other KV-aware routers are equally valid; the architecture (continuous batching, paged KV, prefix-aware routing, prefill/decode split) is the same.
- **Different GPUs or parallelism.** On H200 or B200 a smaller TP group holds the same model; the same arithmetic gives the KV pool and step time. Models that do not fit in one node use pipeline or expert parallelism across nodes.
- **BF16 instead of FP8.** Doubles weight and KV bytes: a TP=4 replica keeps ~130 GB for KV at 320 KiB/token (~400k tokens, a third of the FP8 figure), and each decode step reads twice the bytes, so decode throughput per GPU roughly halves. Chosen, usually with TP=8, when quantisation loss is unacceptable for a model.
- **Cost-weighted limits.** Metering "units" where an output token weighs several input tokens matches decode cost better than a flat token count.
- **Sharded Postgres or a document store for conversations.** At ~23k writes/s either works; one document per conversation is fine until conversations get very long.
- **WebSocket instead of SSE** when clients also push events mid-generation (voice, tool results).
- **A separate batch API** on a preemptible low-priority pool, to fill off-peak capacity with offline work.

## Common Mistakes

- Sizing by requests per second or by "the model fits in memory", with no KV-cache arithmetic; KV, not weights, limits concurrency.
- Putting model servers behind round-robin like stateless web servers, which throws away the prefix cache.
- Quoting one "latency" instead of separate TTFT and ITL targets, so the prefill/decode trade-off never comes up.
- Autoscaling on GPU or CPU utilisation, or assuming new GPU replicas appear in seconds.
- Rate limiting requests only; one 100k-token request costs as much as hundreds of small ones.
- Forgetting cancellation, so stopped or abandoned generations keep burning decode slots.
- Building prompts non-deterministically (timestamps at the top, re-summarising each turn), which silently drops the cache hit rate to near zero.
- Deploying a full model copy per fine-tune instead of multi-LoRA on a shared base.

## Follow-up Questions

- **How does a Mixture-of-Experts flagship change the math?** Memory must hold all experts (total parameters), while compute and bandwidth per token follow the active parameters, so decode is cheaper per token but needs more HBM per replica. Large MoE models are served with expert parallelism across many GPUs, often with data-parallel attention; the all-to-all between experts over RDMA becomes the bottleneck, and prefill/decode disaggregation pays off more. KV per token depends on the attention design; latent-attention models store a much smaller compressed KV.
- **A tenant sends 120k-token prompts. What happens?** The TPM reservation charges ~120k tokens up front and the request goes to the long-context pool. Prefill takes ~5 s of replica time for the weight matmuls alone (120k ÷ 24k tokens/s), and attention, quadratic in length, roughly doubles that to ~10 s, spread by chunking; its ~20 GB of FP8 KV limits a replica to a handful of such requests, so long-context concurrency is capped per tenant and priced accordingly.
- **How do you roll out a new model version?** Start a new pool, run offline evals and shadow traffic, then shift a small percentage at the router and compare TTFT, ITL, error rates and quality signals before ramping. Prefix caches are per version, so expect a warm-up dip in hit rate. Drain the old pool by stopping new routing and letting open streams finish.
- **How do you know the prefix cache is working?** Engines report cached tokens per request; track hit rate by model, route and tenant. Misses come from prompt drift (diff consecutive prompts of a conversation), eviction (KV utilisation, offload-tier hit rates) or routing (requests not landing where the prefix is). Each has a different fix.
- **Can outputs be reproducible?** A fixed seed is not enough: results change with batch composition, because kernels reduce in different orders at different batch sizes. Bitwise reproducibility needs batch-invariant kernels at a throughput cost, so seeds are offered as best effort.
- **A region goes down at peak. What happens?** Its in-flight streams fail and consumer messages are marked failed with a retry action. Global load balancing moves traffic to other regions, whose spare capacity is rarely enough at peak, so admission sheds batch and free-tier traffic first and paid interactive traffic last. Caches there start cold, so prefill demand jumps until hit rates recover.
- **How would you add a batch API?** Accept jobs into a durable queue with a 24-hour deadline, run them in the lowest priority class so they fill off-peak capacity and get preempted when interactive load rises, and price them lower.
