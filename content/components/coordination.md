---
id: coordination
name: Coordination Service
category: compute
shortLabel: Coordination
icon: handshake
aliases: [zookeeper, etcd, consensus, leader election, distributed lock, service discovery, config store, raft, paxos, consul]
examples: [Apache ZooKeeper, etcd, HashiCorp Consul]
---

A small, strongly consistent store replicated with a consensus protocol (Raft, ZAB) that distributed systems use to agree on facts: who the leader is, who holds a lock, which nodes are alive, and the current cluster configuration.

## When to use
- Leader election: one active scheduler, one primary per shard, one owner per partition.
- Distributed locks and leases, with fencing tokens so a stale holder cannot write.
- Cluster membership, shard-to-node maps and service discovery that every node must see consistently.
- Small, critical configuration, with watches that notify clients when it changes.

## Trade-offs
- Every write goes through a quorum, so throughput is limited (thousands to low tens of thousands of writes/s) and latency grows when members span zones or regions. It is not a general database or queue.
- Three members tolerate one failure, five tolerate two; without a majority it stops accepting writes rather than returning wrong answers.
- Locks are leases: a process paused by GC or cut off by a partition can keep acting after its lease expired. Only fencing tokens checked by the protected resource make this safe.
- Another critical system to operate, though platforms often bundle one (Kubernetes runs on etcd).

## Interview tips
- Use it for control-plane metadata, not data-plane traffic: nodes cache the shard map and watch for changes.
- Expect "how do you prevent two leaders?" Quorum-based election plus epoch numbers or fencing tokens.
- Know why a lock in a single Redis with a TTL is weaker: asynchronous replication can lose it on failover, and it provides no fencing.
- Use an odd number of members spread across three availability zones.
