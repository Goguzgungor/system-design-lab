---
slug: video-conferencing
title: "Design Video Conferencing (Zoom)"
difficulty: hard
category: media
tags: [real-time, webrtc, sfu, udp, simulcast, signaling, geo-distribution, recording]
summary: Multi-party audio and video meetings for 10M concurrent participants with sub-150 ms latency, per-receiver quality and cloud recording.
timeLimitMinutes: 60
---

## Problem

Design a video conferencing service like Zoom or Google Meet. People open a meeting link on desktop, on mobile or in a browser and talk to each other with audio and video. They can share their screen and chat, and the host can record the meeting.

Meetings range from one-on-one calls to company all-hands with hundreds of people. Participants are spread around the world and sit on every kind of network, from office fibre to a phone on a train.

Focus on the real-time part: how audio and video get from each participant to everyone else, and how the experience holds up when networks are poor.

## Clarifying Questions

- **What scale?** About 200M meeting joins a day, and people stay 36 minutes on average. The average meeting has 6 participants. Plan for 10M concurrent participants at peak.
- **How big can a meeting get?** Interactive meetings go up to 1,000 participants, though any one viewer sees at most a few dozen videos. Webinars with 10,000+ view-only attendees also exist; treat them as a separate mode.
- **What latency is acceptable?** Conversation must feel natural: under 150 ms one-way mouth-to-ear within a region, under 300 ms between continents.
- **Which clients?** Native desktop and mobile apps and modern browsers. Browsers give us WebRTC; native apps can use the same protocols.
- **Is recording required?** Yes: host-started cloud recording, ready for playback a few minutes after the meeting ends.
- **Encryption?** All media and signaling encrypted in transit. End-to-end encryption as an optional per-meeting setting, accepting that some features stop working.
- **Phone dial-in, breakout rooms, live captions?** Out of scope for the core design, but be ready to say how they would fit.

## Functional Requirements

- Schedule or start a meeting and get a join link, with optional passcode and waiting room.
- Join a meeting; publish microphone, camera and screen share; receive the others' audio and video.
- Speaker view and gallery view (up to 25 tiles per page) with active-speaker detection.
- Mute/unmute, raise hand, reactions, in-meeting chat.
- Host controls: admit from the waiting room, mute others, remove participants, lock the meeting.
- Host-started cloud recording with later playback.
- Meetings of up to 1,000 participants; a webinar mode for larger audiences.
- Phone dial-in, breakout rooms, live captions, whiteboard (out of scope).

## Non-Functional Requirements

- **Latency:** one-way mouth-to-ear p95 < 150 ms in a region, < 300 ms intercontinental. Join p95 < 3 s from click to first audio.
- **Resilience:** audio stays intelligible at 20% packet loss or 100 kbps; video degrades in resolution and frame rate rather than freezing.
- **Availability:** 99.99% for joining and for meetings in progress. A media server failure interrupts its participants for ≤ 5 s, with automatic reconnect.
- **Scale:** 10M concurrent participants, ~1.7M concurrent meetings, join bursts of ~40k/s at the top of the hour.
- **Consistency:** meeting metadata is strongly consistent (a new link works immediately). Live room state (roster, mutes) converges for all participants within ~1 s, in the same order for everyone.
- **Security:** DTLS-SRTP for media, TLS for signaling, optional E2EE; meeting ids are not usable without the passcode or link token.
- **Durability:** recordings get object-storage durability (eleven nines).

## Capacity Estimation

**Concurrency**
- 200M joins/day × 36 min = 7.2B participant-minutes/day ÷ 1,440 min ≈ 5M average concurrent participants. Peak ≈ 2× = **10M**.
- Meetings: 10M ÷ 6 ≈ **1.7M concurrent meetings**. Meeting instances: 200M ÷ 6 ≈ 33M/day ≈ 385 new instances/s.

**Join bursts**
- Average: 200M ÷ 86,400 ≈ 2,300 joins/s.
- Peak hour: 10M concurrent ÷ 36 min average stay ≈ 16.7M joins/hour. Meetings start on the hour, so assume 30% of those land in the 2 minutes around :00 → 5M ÷ 120 s ≈ **42k joins/s**. Each join is one HTTPS call plus ~10 signaling messages → ~500k signaling messages/s in that window.

**Per-participant bitrates**
- Audio: Opus at ~32 kbps, 50 packets/s (20 ms frames).
- Camera with 3-layer simulcast: 720p ~1.2 Mbps + 360p ~350 kbps + 180p ~100 kbps ≈ 1.65 Mbps up. Screen share 0.3–2 Mbps, mostly static content.
- With ~60% of participants sending video: average upstream ≈ 0.6 × 1.65 + 0.03 ≈ **1.0 Mbps**.
- Downstream: the active speaker at 720p plus a page of thumbnails, averaged with audio-only and mobile users: ≈ **1.5 Mbps**.

**Media servers (SFUs)**
- Fleet egress at peak: 10M × 1.5 Mbps = **15 Tbps**; ingress 10M × 1.0 Mbps = 10 Tbps; cascading between regions adds ~5–10%.
- Forwarding cost is per packet and per receiver: decrypt SRTP once on ingress, then rewrite headers and re-encrypt for every receiver, plus RTCP feedback. Per participant: 1.5 Mbps ÷ (1,100 B × 8) ≈ 170 video packets/s + 3 forwarded audio streams × 50 = 150 audio packets/s ≈ 320 packets/s of egress.
- Planning number: a 32-vCPU host with a 25 Gbps NIC carries **~1,000 participants** (~320k packets/s, ~1.5 Gbps egress) at about 50% CPU. Per-packet CPU, not NIC bandwidth, is the limit; the headroom absorbs failover and growing meetings, and a modest host size limits how many people one failure disconnects.
- 10M ÷ 1,000 = 10,000 hosts + 30% for per-region N+1 and the top-of-hour spike ≈ **13,000 SFU hosts** across ~20 regions.

**Signaling**
- 10M WebSocket connections at ~100k per node ≈ 100 nodes, ~150 with headroom. Steady traffic is light (roster changes, mutes, chat).

**Recording**
- Participant-hours/day = 200M × 0.6 h = 120M; meeting-hours ≈ 120M ÷ 6 = 20M/day. With 3% recorded: 600k hours/day.
- Composite 720p at ~1 Mbps ≈ 450 MB/hour → 600k × 450 MB ≈ **270 TB/day ≈ 100 PB/year** before lifecycle policies. Raw per-track capture is temporary.

**Telemetry**
- Each SFU publishes every participant's QoS stats (~1 KB, from RTCP and client reports over signaling) every 10 s: 10M ÷ 10 = 1M events/s ≈ 1 GB/s at peak, into a stream and then downsampled into a time-series store.

## API Design

```text
POST /v1/meetings
  {topic, start_time, duration_min, settings:{passcode, waiting_room, e2ee, auto_record}}
  -> 201 {meeting_id, join_url}

GET  /v1/meetings/{meeting_id}

POST /v1/meetings/{meeting_id}/join
  {display_name, passcode, client:{type, version, rtt_probes:{region: ms}}}
  -> 200 {participant_id, join_token (signed, 60 s), signaling_url,
          media:{sfu_host, ice_servers[]}}
  Checks access, finds or creates the live meeting instance, places the participant on an SFU.

WSS  /v1/signal?token=...                         bidirectional JSON messages
  client -> server: join, sdp-offer/answer, ice-candidate, publish{kind, layers},
                    subscribe{participant, track, max_height}, mute{track}, chat{text},
                    raise-hand, leave
  server -> client: joined{roster, version}, roster-delta{version, changes[]},
                    track-published, active-speakers{ids}, mute-request,
                    migrate{sfu_host}, recording-started, chat

POST /v1/meetings/{meeting_id}/recordings:start | :stop        host only
GET  /v1/recordings/{recording_id} -> {status, playback_url (signed CDN URL)}
```

Media never goes through these endpoints: after signaling, each client exchanges SRTP over UDP directly with its SFU.

## Data Model

- **Meetings: Postgres sharded by `meeting_id`** (or a distributed SQL store). Low write rate (~400 instances/s) and strong consistency for links, passcodes and settings. Joins read it through a cache.
  - `meetings`: `meeting_id` (random 10–11 digits, usable for dial-in, plus a random URL token), host_id, topic, schedule and recurrence, settings JSON, passcode hash.
  - `meeting_instances`: `instance_id`, meeting_id, started_at, ended_at, home_region, recording ids.
  - `recordings`: `recording_id`, instance_id, status (`capturing | processing | ready | failed`), object keys, duration, size, retention date.
- **Live room state: Redis cluster in the meeting's home region**, all keys of a meeting hash-tagged onto one shard. `room:{instance_id}` holds SFU hosts, version, locked and recording flags; `room:{instance_id}:participants` maps participant_id → user, role, SFU host, published tracks, muted, hand raised. A pub/sub channel per room fans changes out to signaling nodes. Updates run as Lua scripts that bump `version`, so every client sees changes in one order. Keys expire 10 minutes after the last participant leaves.
- **SFU registry: etcd, one cluster per region** (~650 hosts each) with host → region, zone, capacity, participants, CPU, health, held under a lease renewed every second (2 s TTL), so a dead host disappears on its own.
- **Meeting and QoS events: Kafka.** Consumers write per-participant bitrate, loss, jitter, RTT and freezes into a time-series store (30-day retention), and attendance into the analytics warehouse for reports.
- **Recordings and chat exports: object storage**, served through a CDN with signed URLs.

## High-Level Design

**Join (control plane)**
1. The client reaches the nearest API region through GeoDNS/anycast and calls `join`. The meeting service checks the meeting, passcode and waiting room (Postgres, cached).
2. If the meeting has no live instance, the SFU allocator picks a host in the region closest to the joiner (from the client's RTT probes) with room for the meeting to grow, and creates the room state in Redis. Later joiners from that region land on the same host; a joiner far away gets an SFU in their own region, cascaded to the first.
3. The client opens a WebSocket to a signaling server, which loads the roster from Redis, subscribes to the room's pub/sub channel and relays the SDP offer/answer between the client and its SFU.

**Media (data plane)**

4. The client connects to the SFU over UDP: ICE (the SFU has a public address, so STUN/TURN is not needed in the common case), a DTLS handshake that yields the SRTP keys, then audio plus three simulcast video layers.
5. For each receiver the SFU forwards only what that receiver displays, at the layer its bandwidth allows, plus the three loudest audio streams. It handles RTCP feedback: bandwidth estimates, NACK retransmissions, keyframe requests.
6. Clients on networks that block UDP fall back to TCP/TLS on port 443, to the SFU directly or through a TURN relay.
7. Participants in other regions attach to their local SFU; SFUs relay each subscribed stream once per region pair over the backbone.

**Around the meeting**

8. Recording: a recording worker subscribes to the room on the SFU like a hidden participant, writes per-track segments to object storage, and after the meeting composes an MP4 that is played back through a CDN.
9. SFUs send QoS and meeting events to Kafka, which feeds the QoS store and alerting, and heartbeat their load into the registry the allocator reads.

```graph
title: Video conferencing — reference architecture
direction: LR
nodes:
  - id: client
    type: client
    label: Desktop / Mobile / Browser
  - id: gateway
    type: api-gateway
    label: API Gateway (geo-routed)
  - id: meeting
    type: service
    label: Meeting Service (create, join)
  - id: meetdb
    type: sql-db
    label: Postgres (meetings, recordings)
  - id: allocator
    type: service
    label: SFU Allocator
  - id: registry
    type: coordination
    label: etcd (SFU load, health)
  - id: signal
    type: websocket-server
    label: Signaling Servers (WSS)
  - id: room
    type: cache
    label: Redis (room state, pub/sub)
  - id: sfu-home
    type: service
    label: SFU (home region)
    note: forwards packets, never decodes
  - id: sfu-remote
    type: service
    label: SFU (remote region, cascaded)
  - id: relay
    type: service
    label: TURN / TCP-443 Relay
  - id: recorder
    type: worker
    label: Recording Workers
  - id: objstore
    type: object-storage
    label: Object Storage (recordings)
  - id: cdn
    type: cdn
    label: CDN (recording playback)
  - id: events
    type: event-stream
    label: "Kafka: QoS, meeting events"
  - id: tsdb
    type: time-series-db
    label: QoS Metrics Store
edges:
  - from: client
    to: gateway
    label: HTTPS create / join
  - from: gateway
    to: meeting
  - from: meeting
    to: meetdb
    label: meeting, passcode
  - from: meeting
    to: allocator
    label: place participant
  - from: allocator
    to: registry
    label: read host load
  - from: allocator
    to: room
    label: create room
  - from: client
    to: signal
    label: WSS signaling
  - from: signal
    to: room
    label: roster, pub/sub
  - from: signal
    to: sfu-home
    label: SDP, track control
  - from: client
    to: sfu-home
    label: SRTP over UDP
  - from: client
    to: sfu-remote
    label: SRTP (far participants)
  - from: client
    to: relay
    label: TCP/TLS 443 fallback
  - from: relay
    to: sfu-home
  - from: sfu-home
    to: sfu-remote
    label: cascade, once per region
  - from: sfu-home
    to: registry
    label: heartbeat, load
    style: dashed
  - from: sfu-home
    to: recorder
    label: RTP tracks
  - from: recorder
    to: objstore
    label: segments, MP4
    style: dashed
  - from: objstore
    to: cdn
    label: playback
  - from: sfu-home
    to: events
    label: QoS stats
    style: dashed
  - from: events
    to: tsdb
    style: dashed
```

## Deep Dives

### Media topology: mesh, MCU or SFU

- **Mesh (peer-to-peer).** Each client sends its stream to each of the N−1 others. No server cost and the lowest latency, but upload grows linearly: at N = 6 and 1.2 Mbps per copy that is 6 Mbps up, beyond many home and mobile uplinks, plus N−1 encryptions (or encodes, if peers need different qualities). Fine for 1:1, breaks past about 4 people.
- **MCU (mixing).** A server decodes every stream, composes a layout and encodes one stream per receiver. Clients send one stream and receive one, which suits weak devices, SIP room systems and phone audio. But decode, compose and encode cost one to two orders of magnitude more server CPU than forwarding, add tens of milliseconds or more of latency, lose quality to transcoding, impose one layout on every receiver, and cannot work with E2EE.
- **SFU (selective forwarding).** The server routes packets without decoding them. Each client uploads once (with simulcast layers) and downloads only what it displays, and every receiver gets its own selection and quality. Added latency is a few milliseconds. The cost moves to receivers, which decode several streams, bounded by the UI: at most 25 tiles, most at thumbnail size.

**Reference:** an SFU for every multi-party meeting. One-to-one calls may start peer-to-peer to save SFU bandwidth on the many two-person calls and move to the SFU when a third person joins, at the cost of a renegotiation (about a second of disruption). Mixing appears only at the edges: phone and legacy room-system gateways join as SFU participants and mix for their endpoints.

### Adapting to every receiver's network

In one meeting a receiver on fibre can take 720p of the speaker while one on a train can barely take 200 kbps. The sender cannot encode for each receiver, so the system gives the SFU choices and lets it pick per receiver.

- **Simulcast.** The sender encodes the camera at 2–3 resolutions (720p/360p/180p) as independent streams and the SFU forwards one per receiver. It costs ~38% more upstream and encoder work (1.65 vs 1.2 Mbps), and moving a receiver to another layer needs a keyframe on that layer.
- **SVC (scalable video coding).** One stream with spatial and temporal layers (VP9 or AV1); the SFU drops the layers a receiver does not need. Switching down is instant and upstream overhead is lower, but codec and hardware-encoder support is still uneven across devices.
- **Temporal layers**, where the encoder supports them, let the SFU cut frame rate (30 → 15 → 7.5 fps) for a congested receiver without waiting for a keyframe.

The SFU runs a bandwidth estimator per receiver, using transport-wide congestion-control feedback (packet arrival times and losses) to track the available downlink. It spends that budget in priority order: audio, screen share, active speaker, then thumbnails at the size each tile actually renders; a 180-pixel tile never receives 720p. Senders run their own estimate and drop the top layer when their uplink is constrained, and the SFU tells senders to pause layers nobody subscribes to.

Loss recovery depends on round-trip time. With RTT under ~100 ms, NACK and retransmission repair video losses inside the jitter buffer. With long RTTs or bursty loss, forward error correction is cheaper than waiting: Opus in-band FEC or redundant audio (RED), FlexFEC for video. Receivers use an adaptive jitter buffer (about 20–200 ms) that grows only as much as the network's jitter requires.

Keyframes are typically 5–20× the size of normal frames. New subscribers and unrecoverable losses need one, so the SFU throttles keyframe requests per sender (for example at most one per second) and serves all waiting receivers from the same keyframe; otherwise 500 joiners would flood the speaker's uplink.

**Reference:** 3-layer simulcast by default, because it works with the VP8 and H.264 encoders, hardware ones included, that nearly every device has; SVC with VP9/AV1 where both ends support it; per-receiver estimation and priority allocation on the SFU; NACK plus audio FEC; throttled keyframes.

### Large meetings and global cascading

A 1,000-person meeting cannot forward everything: 999 video streams per receiver would be over 1 Gbps each, and the SFU would handle about a million streams. The design keeps per-receiver cost constant:
- Receivers subscribe only to the tiles on their current gallery page (≤ 25) at tile size, plus the active speaker.
- Only the 3 loudest audio streams are forwarded. Each client tags its packets with an audio-level header extension, so the SFU ranks speakers without decoding; smoothing and hysteresis (a new speaker must dominate for ~1 s) keep the view from flickering.
- Senders whose video nobody is watching are told to stop their upper layers, or to stop sending entirely.
- Roster updates are batched. If 1,000 people join in the first minute and each join is announced to everyone, that is 1M messages; signaling sends deltas every ~500 ms, and large meetings send the visible page plus counts and paginate the rest on demand.

**Placement.** Most meetings are small and fit on one host, so the allocator bin-packs meetings onto hosts while reserving room for them to grow. A meeting that outgrows its host (a 1,000-person meeting needs at least two) or has participants in several regions spans several SFUs. Each SFU sends a stream to a peer SFU once, if anyone there subscribes, and the peer fans it out locally.

**Geography.** Each participant connects to the SFU in the nearest region, picked from RTT probes at join. A Frankfurt participant in a meeting homed in Virginia reaches a Frankfurt SFU in ~5 ms; the Frankfurt–Virginia hop over the backbone is ~45 ms one-way; the Virginia receiver is ~5 ms from its SFU. About 55 ms of network delay plus ~60–80 ms for capture, encoding, jitter buffer and decoding gives ~120–135 ms mouth-to-ear, well inside the 300 ms intercontinental budget. The gain is less about distance than about loss: retransmissions happen over short local hops, and the long hop runs on a managed backbone with little loss and jitter.

**Webinars.** Only panelists publish. Up to ~10k viewers, a tree of SFUs (origin, then edge SFUs, then viewers) keeps latency under a second. Beyond that, a compositor produces a low-latency HLS stream served from the CDN at 2–5 s latency with near-unlimited scale; Q&A runs over signaling, and a viewer promoted to panelist switches to the SFU path.

**Reference:** per-region SFUs with cascading, bin-packed placement with growth headroom, subscriptions limited to visible tiles, top-3 audio, batched rosters, SFU trees up to ~10k viewers and LL-HLS beyond.

### Signaling, room state and failure recovery

Signaling and media are separate planes on purpose. Signaling (WebSocket over TLS) carries join, SDP, roster, mutes, chat and control: low volume, but it must be reliable and ordered. Media is high-volume, loss-tolerant, latency-critical UDP. Because they are separate, either can fail without taking down the other: when a signaling node dies, audio keeps flowing while the client reconnects its WebSocket with a resume token.

Who owns room state:
- **Shared store.** Signaling nodes are stateless; the room lives in Redis, sharded by meeting. Lua scripts apply each change atomically and bump a version, and a per-room pub/sub channel fans changes out to the signaling nodes holding that room's sockets. Clients apply deltas in version order and fetch a snapshot when they see a gap.
- **Room actor.** Every message for a meeting is routed to one owner process (by consistent hashing on meeting id, or on the home SFU), which orders changes in memory and checkpoints them. Ordering is simpler, but it needs sticky routing and owner failover.

**Reference:** the shared store. Signaling nodes stay interchangeable, a meeting that spans several SFUs has no natural single owner, and one Redis shard per meeting gives per-room ordering for free. Signaling nodes in a remote region write to the home region's Redis across the backbone, which is acceptable for low-rate control messages. Host actions such as muting or removing someone are enforced by the SFU as well, so a modified client cannot ignore them.

**SFU failure.** The host's registry lease expires within ~2 s, and clients notice at about the same time (no incoming RTP, failing ICE consent checks). The allocator moves the host's meetings to healthy hosts in the same region, signaling sends `migrate{sfu_host}`, and clients run an ICE restart against the new host, republish and resubscribe. The roster survives in Redis, so the meeting resumes after a 3–5 s gap; in a cascaded meeting only the participants on the failed host are affected. A region failure works the same way at larger scale: GeoDNS stops sending joins there, and its meetings move to the next-nearest region, which keeps reserved capacity for this.

**Top-of-hour storms (~42k joins/s).** Meeting metadata is served from a read-through cache, not Postgres. The allocator samples two or three candidate hosts and takes the least loaded (power of two choices) from slightly stale registry data, instead of serialising through a global lock. The fleet is scaled up before :00 from the count of scheduled meetings, because a new SFU host takes minutes to come up.

### Recording and end-to-end encryption

With standard DTLS-SRTP, encryption is hop by hop: the SFU decrypts every packet to read its headers and re-encrypts it per receiver, so the server can technically access the media. That is what makes server-side recording, captions and dial-in mixing possible.

Recording options:
- **Client-side recording.** No server cost, but it depends on the host's machine and uplink, and stops if the host leaves.
- **Live composite.** A recorder renders the meeting layout in real time, like a headless participant, and encodes one MP4. Ready immediately, but every recorded meeting holds a decode-and-encode worker for its whole length.
- **Per-track capture, compose later.** The recorder subscribes to the tracks on the SFU (top layer for the active speaker and screen share, low layers for the rest) and writes the RTP into ~10 s segments in object storage, encrypted at rest. After the meeting, queued composition jobs render the MP4, an audio-only file and a speaker timeline.

**Reference:** per-track capture. During the meeting it is cheap packet writing; a crashed recorder loses at most one segment, and its replacement resumes from the room state; composition runs on batch capacity and finishes minutes after the meeting, which meets the requirement. Recordings move to colder storage after 30 days and expire per plan; playback uses signed CDN URLs.

**End-to-end encryption.** Clients encrypt each encoded frame with a meeting key before packetisation (SFrame-style insertable streams). The SFU still forwards using RTP headers and unencrypted header extensions (audio level, layer information), so simulcast selection and active-speaker detection keep working. Participants distribute keys among themselves, for example with MLS or by encrypting the key to each participant's public key over signaling, and rotate them when someone joins or leaves. The cost is explicit: no cloud recording, captions, phone dial-in or server-side mixing, and key rotation gets expensive in very large meetings. The reference offers E2EE as an opt-in meeting setting that disables those features.

## Key Points

```keypoints
- id: sfu-forwarding-topology
  title: Selective forwarding instead of mesh or mixing
  description: >
    A server forwards packets without decoding: each participant uploads once and receives only
    what it displays, avoiding mesh upload growth (N−1 copies) and the CPU, latency and quality
    cost of decoding and re-encoding on a mixing server. Peer-to-peer for 1:1 and mixing for
    phone or legacy endpoints are acceptable additions.
  weight: 3
- id: separate-signaling-media
  title: Separate signaling plane from UDP media plane
  description: >
    Join, negotiation, roster and control go over a reliable channel (WebSocket/HTTPS), while
    media travels as encrypted RTP over UDP directly between clients and media servers, with a
    TCP/TLS-443 fallback for networks that block UDP.
  weight: 3
  signals: [websocket-server]
- id: per-receiver-adaptation
  title: Adapt quality per receiver
  description: >
    Senders offer several qualities (simulcast or SVC); the media server estimates each
    receiver's bandwidth from congestion-control feedback and picks layers by priority (audio,
    screen share, speaker, thumbnails) and by rendered tile size.
  weight: 3
- id: geo-cascading
  title: Nearest-region media servers with cascading
  description: >
    Participants connect to a media server in their nearest region; servers in different regions
    relay each subscribed stream once over the backbone, keeping lossy last-mile hops short, and
    meetings are placed on hosts by region and load with room to grow.
  weight: 3
  signals: [coordination]
- id: loss-and-latency-handling
  title: Loss recovery within a latency budget
  description: >
    Mouth-to-ear stays under ~150 ms by using UDP with adaptive jitter buffers; losses are repaired
    with NACK and retransmission when RTT is short and with FEC when it is not; keyframe requests
    are throttled so new or lossy receivers do not overwhelm a sender.
  weight: 2
- id: large-meeting-scaling
  title: Large meetings without quadratic fan-out
  description: >
    Receivers subscribe only to visible tiles and the active speaker, only the few loudest audio
    streams are forwarded, unwatched senders pause layers, roster updates are batched, and very
    large audiences use a server tree or CDN broadcast.
  weight: 2
  signals: [cdn]
- id: room-state-failover
  title: Shared room state and fast media-server failover
  description: >
    Roster and control state live outside any single media server with versioned, ordered updates,
    so a failed server's participants reconnect to a new one within seconds and a signaling
    failure does not interrupt media; top-of-hour join bursts are absorbed with caching and
    pre-scaling.
  weight: 2
  signals: [cache, kv-store]
- id: recording-pipeline
  title: Recording as an asynchronous pipeline
  description: >
    A recorder subscribes to the meeting like a hidden participant and persists tracks in segments
    to durable storage; composition runs after the meeting on batch capacity, and playback goes
    through a CDN.
  weight: 2
  signals: [object-storage, worker]
- id: encryption-model
  title: Hop-by-hop encryption with optional E2EE
  description: >
    Media is encrypted in transit to the server by default; optional end-to-end encryption
    encrypts frames with participant-held keys the forwarding server cannot read, at the cost of
    server-side features such as recording and captions.
  weight: 1
```

## Trade-offs and Alternatives

- **Peer-to-peer for 1:1 calls**, moving to an SFU when a third person joins: saves server bandwidth on the many two-person calls, at the cost of a migration path and TURN relays for peers that cannot connect directly.
- **MCU / server-side mixing** for low-end devices, SIP/H.323 room systems, phone bridges or very constrained client downlinks; valid when server CPU is cheaper than client capability.
- **SVC instead of simulcast** as the primary scheme when the device fleet encodes VP9 or AV1 SVC reliably: smoother switching and less upstream.
- **A custom media stack** (a proprietary RTP-based protocol over UDP, or QUIC/WebTransport with WebCodecs in browsers) instead of standard WebRTC: more control over congestion control and FEC; the architecture (SFU, layers, cascading) does not change.
- **A per-room actor** (an owner process, possibly on the home SFU) instead of shared Redis room state; fine with sticky routing and owner failover.
- **One SFU per meeting with no cascading**, placed near the host: simpler, and acceptable when users are mostly in one region.
- **Live composite recording** instead of post-meeting composition when recordings must be available instantly, or when a compositor already runs for broadcasts.
- **CDN broadcast (LL-HLS) for all webinars** when a few seconds of latency is acceptable, instead of SFU trees.

## Common Mistakes

- Sending media through the WebSocket/HTTP tier, or over TCP by default rather than only as a fallback: head-of-line blocking turns packet loss into seconds of delay.
- Choosing mesh for group calls, or an MCU for everything without counting the transcoding CPU.
- Proposing HLS/DASH over a CDN for interactive meetings; 2–10 s of latency makes conversation impossible.
- One bitrate for all receivers, so the weakest network drags everyone down or gets nothing.
- Load balancing media packets across stateless servers: a participant's streams must be pinned to one SFU, and a meeting to a known set of SFUs.
- Forwarding every audio and video stream in large meetings (O(N²) streams).
- Forgetting NAT and firewall traversal, and the fallback for networks that block UDP.
- Ignoring the top-of-hour join spike when sizing the control plane and SFU capacity.

## Follow-up Questions

- **How would you add phone dial-in?** A PSTN gateway on a SIP trunk joins the meeting as a participant. A phone takes one audio stream, so the gateway mixes the loudest speakers and transcodes between Opus and G.711; callers enter the numeric meeting id and passcode with DTMF. It cannot work with E2EE meetings.
- **How do you detect the active speaker without decoding audio?** Clients compute their audio level and put it in an RTP header extension on every packet. The SFU smooths these levels and applies hysteresis (a new speaker must dominate for about a second) before announcing a change over signaling and switching high-resolution layers.
- **A participant has only 300 kbps. What do they get?** Audio first (~32 kbps, with FEC), then the screen share if there is one, then the active speaker at 180p and reduced frame rate; thumbnails are switched off. If the estimate drops further, video stops and avatars are shown; the user can also choose audio-only.
- **How would you add live captions?** The SFU forwards the active speakers' audio to streaming speech-recognition workers (GPU) in the same region; partial and final transcripts go to clients over signaling and are stored with the recording. With E2EE, the server has no audio, so captions must run on the device.
- **How do you measure call quality across millions of calls?** Clients and SFUs report bitrate, loss, jitter, RTT, freeze counts and an estimated MOS every 10 s. Aggregates by ISP, region, client version and SFU host drive alerts, SFU placement and client releases.
- **How would breakout rooms work?** Each breakout is a sub-room with its own room state on the same SFU hosts. Moving people changes subscriptions and rosters rather than connections, so the switch takes well under a second, and the host can broadcast to all sub-rooms over signaling.
- **What happens if a whole region fails during meetings?** SFU leases expire and signaling connections drop. Clients rejoin through GeoDNS, which now points to the next-nearest region, and the allocator places the meetings there in reserved capacity. Room state that lived in the failed region is rebuilt as clients rejoin, since each client knows its meeting and role; an in-progress recording continues as a new segment series.
