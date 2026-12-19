import { describe, expect, it } from "vitest";
import type { ChatMessage } from "@/lib/interview/types";
import { evaluationResult } from "./__fixtures__/evaluation-result";
import { candidateSaid, candidateText, isVerbatim, markVerbatim, shownEvidence } from "./evidence";

const text = [
  "Components:\n- [Key-Value Store] Session registry + presence (Redis)\n\nConnections:\n- Chat service → Per-conversation seq (seq)",
  "messages (Cassandra)\n- PK: conv_id,  CK: seq DESC\n- client_msg_id for idempotent retries",
  "It’s “fine” — really",
].join("\n");

describe("isVerbatim", () => {
  it("finds a quote in the candidate's text whatever its case and whitespace", () => {
    expect(isVerbatim("Session registry + presence (Redis)", text)).toBe(true);
    expect(isVerbatim("pk: conv_id, ck: seq desc", text)).toBe(true);
    expect(isVerbatim("PK: conv_id,\nCK: seq DESC", text)).toBe(true);
  });

  it("ignores typographic quotes, dashes and arrows, and quote marks or a final stop around the quote", () => {
    expect(isVerbatim(`It's "fine" - really`, text)).toBe(true);
    expect(isVerbatim("“Session registry + presence (Redis)”.", text)).toBe(true);
    expect(isVerbatim("'client_msg_id for idempotent retries'", text)).toBe(true);
    expect(isVerbatim("Chat service -> Per-conversation seq", text)).toBe(true);
  });

  it("rejects a paraphrase, a quote stitched from separate places and an empty quote", () => {
    expect(isVerbatim("Sessions are kept in Redis", text)).toBe(false);
    expect(isVerbatim("PK: conv_id ... client_msg_id", text)).toBe(false);
    expect(isVerbatim("", text)).toBe(false);
    expect(isVerbatim(" . ", text)).toBe(false);
  });
});

describe("candidateText", () => {
  it("joins the diagram text and every notes section", () => {
    const joined = candidateText("[Cache] Redis", {
      requirements: "Shorten URLs",
      estimation: "",
      api: "POST /v1/shorten",
      dataModel: "",
      deepDives: "",
    });
    expect(joined).toContain("[Cache] Redis");
    expect(joined).toContain("Shorten URLs");
    expect(joined).toContain("POST /v1/shorten");
  });

});

describe("candidateSaid", () => {
  it("leaves out a suggested clarifying question the candidate picked: its words are the question's author's", () => {
    const at = "2026-12-19T10:00:00.000Z";
    expect(
      candidateSaid([
        { id: "1", role: "candidate", text: "Do links expire?", at, kind: "clarification", clarification: 1 },
        { id: "2", role: "interviewer", text: "Not by default.", at, kind: "clarification", clarification: 1 },
        { id: "3", role: "candidate", text: "Then no TTL index.", at },
      ]),
    ).toEqual(["Then no TTL index."]);
  });
});

describe("shownEvidence", () => {
  it("shows only a verified quote as the candidate's words, on one line", () => {
    expect(shownEvidence({ evidence: "PK: conv_id,\n  CK: seq", verbatim: true, quotedFrom: "written" }, true)).toEqual({
      kind: "quote",
      text: "PK: conv_id, CK: seq",
      from: "written",
    });
    expect(shownEvidence({ evidence: "salt and retry", verbatim: true, quotedFrom: "said" }, true)).toEqual({
      kind: "quote",
      text: "salt and retry",
      from: "said",
    });
    // Checked before the source was recorded: only the notes and diagram were searched then.
    expect(shownEvidence({ evidence: "PK: conv_id", verbatim: true }, true)).toEqual({
      kind: "quote",
      text: "PK: conv_id",
      from: "written",
    });
    expect(shownEvidence({ evidence: "a paraphrase", verbatim: false }, true)).toEqual({
      kind: "paraphrase",
      text: "a paraphrase",
    });
    // Saved before quotes were checked: not shown as the candidate's words.
    expect(shownEvidence({ evidence: "unchecked" }, true)).toEqual({ kind: "paraphrase", text: "unchecked" });
  });

  it("says nothing was found only where that is the point, and nothing for evidence never asked for", () => {
    expect(shownEvidence({ evidence: "" }, true)).toEqual({ kind: "not-found" });
    expect(shownEvidence({ evidence: "" }, false)).toBeNull();
    expect(shownEvidence({}, true)).toBeNull();
  });
});

describe("markVerbatim", () => {
  it("marks each quote of a key point and a gap, and leaves empty and absent evidence unmarked", () => {
    const { keyPoints, gaps } = markVerbatim(
      evaluationResult({
        keyPoints: [
          { id: "a", evidence: "client_msg_id for idempotent retries", status: "covered", reason: "r" },
          { id: "b", evidence: "Sessions live in Redis", status: "partial", reason: "r" },
          { id: "c", evidence: "", status: "missing", reason: "r" },
          { id: "d", status: "missing", reason: "saved before evidence existed" },
        ],
        gaps: [
          { title: "g1", evidence: "PK: conv_id, CK: seq DESC", detail: "d", severity: "major" },
          { title: "g2", evidence: "a paraphrase", detail: "d", severity: "minor" },
        ],
      }),
      text,
    );
    expect(keyPoints.map((k) => k.verbatim)).toEqual([true, false, undefined, undefined]);
    expect(keyPoints[2]).not.toHaveProperty("verbatim");
    expect(gaps.map((g) => g.verbatim)).toEqual([true, false]);
    expect(keyPoints.map((k) => k.quotedFrom)).toEqual(["written", undefined, undefined, undefined]);
    expect(keyPoints[1]).not.toHaveProperty("quotedFrom");
  });

  it("finds a quote in what the candidate said in the interview too, and records where it was found", () => {
    const notes = { requirements: "Shorten URLs", estimation: "", api: "", dataModel: "", deepDives: "" };
    const at = "2026-12-19T10:00:00.000Z";
    const interview: ChatMessage[] = [
      { id: "1", role: "candidate", text: "I'd hash the long URL with a salt and retry on a collision.", at },
      { id: "2", role: "interviewer", text: "Let's say 100 million new links a day.", at },
      { id: "3", role: "candidate", text: "Shorten URLs first, then analytics.", at },
    ];
    // The debrief came after the design was graded: only the interview is said (see the runner).
    const debrief: ChatMessage = { id: "4", role: "candidate", text: "I would also add a bloom filter.", at };
    const quotes = [
      "hash the long URL with a salt and retry on a collision",
      "Shorten URLs",
      "100 million new links a day",
      debrief.text,
      // Stitched from two messages: not one thing they said.
      "retry on a collision. Shorten URLs first",
    ];
    const marked = (said?: readonly string[]) =>
      markVerbatim(
        evaluationResult({
          keyPoints: [],
          gaps: quotes.map((evidence, i) => ({ title: `g${i}`, evidence, detail: "d", severity: "minor" as const })),
        }),
        candidateText("[Cache] Redis", notes),
        said,
      ).gaps.map((g) => [g.verbatim, g.quotedFrom]);
    expect(marked(candidateSaid(interview))).toEqual([
      [true, "said"],
      // In the notes as well as said: the notes are what is quoted.
      [true, "written"],
      [false, undefined],
      [false, undefined],
      [false, undefined],
    ]);
    // Without the conversation, nothing said counts.
    expect(marked()[0]).toEqual([false, undefined]);
  });
});
