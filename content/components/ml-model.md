---
id: ml-model
name: ML Model Server
category: compute
shortLabel: ML Model
icon: brain
aliases: [model serving, inference service, ranking model, llm, prediction service, embedding model, ai, recommendation model]
examples: [NVIDIA Triton, TorchServe, TensorFlow Serving, vLLM, KServe, Amazon SageMaker endpoints]
---

A service that loads trained models and answers inference requests (scores, rankings, classifications, embeddings or generated text), usually on GPUs or optimized CPUs.

## When to use
- Ranking feeds, search results and recommendations; fraud or spam scoring; ETA and price prediction.
- Producing embeddings for semantic search, or serving LLMs for chat and summarization.
- Any time a learned model must be consulted on the request path, or run in batch over large datasets.

## Trade-offs
- Latency budgets are tight: a ranker often gets 20–50 ms for hundreds of candidates, so a cheap candidate-generation stage feeds a heavier model that scores only the top few hundred.
- GPUs are expensive and scarce. Dynamic batching raises throughput but adds queueing delay; LLM serving is bounded by GPU memory for the KV cache and by tokens per second.
- Features must be computed the same way in training and serving, or accuracy silently drops (training/serving skew); a feature store with online and offline views helps.
- Models degrade as data drifts, so you need monitoring, shadow traffic and A/B tests for new versions.
- A timeout needs a fallback: cached results, popularity ranking or a simpler model.

## Interview tips
- Separate online inference from offline training and batch scoring, and show where features come from.
- Expect "what is the latency budget, and what happens on timeout?"
- Mention precomputing scores offline when inputs change slowly, and caching embeddings.
- For LLMs, discuss streaming tokens, per-user rate limits and cost per request.
