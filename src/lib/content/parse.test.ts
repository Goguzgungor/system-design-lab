import { describe, expect, it } from "vitest";
import { extractFencedBlocks, parseComponent, parseQAList, parseQuestion, splitSections } from "./parse";

const graph = `\`\`\`graph
nodes:
  - { id: client, type: client }
  - { id: lb, type: load-balancer }
  - { id: api, type: app-server, label: URL Service }
  - { id: cache, type: cache }
  - { id: db, type: kv-store }
edges:
  - { from: client, to: lb }
  - { from: lb, to: api }
  - { from: api, to: cache }
  - { from: api, to: db, style: dashed }
\`\`\``;

const keypoints = `\`\`\`keypoints
${[1, 2, 3, 4, 5, 6]
  .map((i) => `- id: point-${i}\n  title: Point ${i}\n  description: Description of point ${i}.\n  weight: ${i <= 3 ? 3 : 2}\n  signals: [cache]`)
  .join("\n")}
\`\`\``;

const qa = (n: number) => Array.from({ length: n }, (_, i) => `- **Question ${i}?** Answer ${i}.`).join("\n");

function questionFile(overrides: { slug?: string; graphBlock?: string; keypointsBlock?: string } = {}) {
  return `---
slug: ${overrides.slug ?? "url-shortener"}
title: Design a URL Shortener
difficulty: easy
category: fundamentals
tags: [hashing]
summary: Shorten long URLs and redirect quickly.
timeLimitMinutes: 35
---

## Problem
Design it.

## Clarifying Questions
${qa(5)}

## Functional Requirements
- shorten

## Non-Functional Requirements
- fast

## Capacity Estimation
math

## API Design
\`\`\`http
POST /urls
\`\`\`

## Data Model
table

## High-Level Design
Walkthrough.

${overrides.graphBlock ?? graph}

## Deep Dives
### One
text
### Two
\`\`\`text
## not a heading
\`\`\`
### Three
text

## Key Points
${overrides.keypointsBlock ?? keypoints}

## Trade-offs and Alternatives
- alt

## Common Mistakes
- mistake

## Follow-up Questions
${qa(5)}
`;
}

describe("splitSections", () => {
  it("ignores headings inside code fences", () => {
    const { sections } = splitSections("## A\n```\n## B\n```\n## C\ntext");
    expect(sections.map((s) => s.heading)).toEqual(["A", "C"]);
  });
});

describe("extractFencedBlocks", () => {
  it("returns only blocks of the requested language", () => {
    expect(extractFencedBlocks("```graph\na: 1\n```\n```yaml\nb: 2\n```", "graph")).toEqual(["a: 1"]);
  });
  it("handles longer outer fences", () => {
    expect(extractFencedBlocks("````graph\n```\ninner\n```\n````", "graph")).toEqual(["```\ninner\n```"]);
  });
});

describe("parseQAList", () => {
  it("joins continuation lines into the answer", () => {
    expect(parseQAList("- **Why?** Because\n  of this.\n- **How?** So.")).toEqual([
      { question: "Why?", answer: "Because\nof this." },
      { question: "How?", answer: "So." },
    ]);
  });
});

describe("parseQuestion", () => {
  it("parses a valid file", () => {
    const r = parseQuestion("url-shortener.md", questionFile());
    expect(r.errors).toEqual([]);
    expect(r.value?.graph.nodes).toHaveLength(5);
    expect(r.value?.graph.edges[3].style).toBe("dashed");
    expect(r.value?.keyPoints).toHaveLength(6);
    expect(r.value?.deepDiveTitles).toEqual(["One", "Two", "Three"]);
    expect(r.value?.clarifyingQuestions).toHaveLength(5);
  });

  it("rejects a slug that differs from the file name", () => {
    const r = parseQuestion("other.md", questionFile());
    expect(r.errors.join()).toMatch(/does not match file name/);
  });

  it("rejects the key point id `general`, which tags gaps in interview craft", () => {
    const reserved = keypoints.replace("id: point-1", "id: general");
    const r = parseQuestion("url-shortener.md", questionFile({ keypointsBlock: reserved }));
    expect(r.value).toBeUndefined();
    expect(r.errors.join("\n")).toMatch(/"general" is reserved/);
  });

  it("rejects unknown component types and dangling edges", () => {
    const bad = graph.replace("type: cache", "type: redis").replace("{ from: lb, to: api }", "{ from: lb, to: nope }");
    const r = parseQuestion("url-shortener.md", questionFile({ graphBlock: bad }));
    expect(r.value).toBeUndefined();
    expect(r.errors.join("\n")).toMatch(/type/);
    expect(r.errors.join("\n")).toMatch(/"nope" is not a node id/);
  });
});

describe("parseComponent", () => {
  it("checks the category against the fixed table", () => {
    const raw = `---
id: cache
name: Cache
category: database
shortLabel: Cache
icon: zap
---

Intro.

## When to use
- x

## Trade-offs
- y

## Interview tips
- z
`;
    const r = parseComponent("cache.md", raw);
    expect(r.errors.join()).toMatch(/should be "cache"/);
  });
});
