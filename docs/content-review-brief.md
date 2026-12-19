# Brief for content reviewers

You are the second pair of eyes on reference solutions for **System Design Lab**, a
personal practice app for system design interviews used by a senior engineer. Each
question file was written by one author; you review it as a demanding staff-level
interviewer and fix what is wrong **in place**.

Project root: the repository root (the folder with `package.json`).
Read first: `content/README.md` (format) and `docs/content-brief.md` (quality bar).

## What to check, per file

1. **Technical correctness.** Wrong claims, outdated practice, numbers that do not
   follow from the stated assumptions, arithmetic errors (recompute every capacity
   estimate), impossible latency/throughput figures, consistency claims that do not
   hold.
2. **Internal consistency.** Requirements ↔ estimates ↔ API ↔ data model ↔ graph ↔
   deep dives ↔ key points must agree (e.g. a deep dive picks Cassandra but the graph
   shows Postgres; the API has no endpoint for a functional requirement).
3. **The graph** shows the design described in High-Level Design; node types are the
   closest fixed component; labels are concrete; async flows are dashed.
4. **Key points** describe problems solved (not products), weights are sensible (the
   3–4 things any passing answer must have are weight 3), signals are reasonable.
5. **Trade-offs and Alternatives** lists the valid alternatives a strong candidate might
   choose — especially the textbook answer when the reference deliberately differs —
   so the AI grader does not mark a valid design wrong.
6. **Interview usefulness.** The Problem is vague enough to require clarifying
   questions; deep dives cover what interviewers actually push on for this problem;
   follow-up answers are correct and concise.
7. **Originality.** No passages that read as copied from a well-known book or course.

## How to fix

- Edit the file directly. Keep the format and section order; keep the word count within
  the range for its difficulty (cut elsewhere if you add).
- Prefer precise, minimal edits over rewrites. Rewrite a section only when it is wrong
  at its core.
- After editing, run `nice -n 10 npm run -s content:check -- <slug>` until 0 errors and
  0 warnings.
- Only touch your assigned files. No git, no installs, no servers.

## Final report (your last message)

Per file: slug; verdict (`ok` | `fixed` | `needs-owner-attention`); one line per change
you made (what and why); anything you could not resolve. Nothing else.
