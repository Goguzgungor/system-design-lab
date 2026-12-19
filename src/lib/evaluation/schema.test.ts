import { afterEach, describe, expect, it, vi } from "vitest";
import {
  evaluationJsonSchemaFor,
  followUpGradeSchema,
  parseEvaluationOutput,
  storedEvaluationSchema,
  storedFollowUpsSchema,
  unescapeNewlines,
} from "./schema";
import { DIMENSIONS } from "./types";

const IDS = ["a", "b", "c"];

const valid = () => ({
  summary: "Solid.",
  verdict: "hire",
  dimensions: [...DIMENSIONS].reverse().map((d) => ({
    id: d.id,
    shortcomings: [] as { what: string; basis: string }[],
    score: 3,
    justification: "Because.",
  })),
  keyPoints: [
    { id: "b", evidence: "GET /messages?after_seq=N", status: "partial", reason: "Half." },
    { id: "c", evidence: "", status: "missing", reason: "No." },
    { id: "a", evidence: "[Cache] Redis", status: "covered", reason: "Yes." },
  ],
  strengths: ["Clear."],
  gaps: [] as { keyPoint: string; title: string; evidence: string; detail: string; severity: string }[],
  beyondTheBar: [] as { title: string; detail: string }[],
  validAlternatives: [],
  followUpQuestions: ["Q1?", "Q2?", "Q3?"],
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("evaluationJsonSchemaFor", () => {
  const p = evaluationJsonSchemaFor(IDS).properties;

  it("requires exactly 7 dimensions, 3-5 follow-ups and 1-5 strengths, and leaves computed fields out", () => {
    expect([p.dimensions.minItems, p.dimensions.maxItems]).toEqual([7, 7]);
    expect([p.followUpQuestions.minItems, p.followUpQuestions.maxItems]).toEqual([3, 5]);
    expect([p.strengths.minItems, p.strengths.maxItems]).toEqual([1, 5]);
    for (const computed of ["score", "model", "sessionId", "createdAt", "durationMs"]) {
      expect(Object.keys(p)).not.toContain(computed);
    }
  });

  it("limits key point ids to the question's and requires one entry per key point", () => {
    expect(p.keyPoints.items.properties.id.enum).toEqual(IDS);
    expect([p.keyPoints.minItems, p.keyPoints.maxItems]).toEqual([3, 3]);
  });

  it("asks for the candidate's own words before a key point's status and before a gap's detail", () => {
    // The model writes fields in schema order: the quote comes first, the judgement after it.
    expect(p.keyPoints.items.required).toEqual(["id", "evidence", "status", "reason"]);
    expect(p.gaps.items.required).toEqual(["keyPoint", "title", "evidence", "detail", "severity"]);
    // An empty quote is how the model says it searched and found nothing.
    expect(p.keyPoints.items.properties.evidence).not.toHaveProperty("minLength");
    expect(p.gaps.items.properties.evidence).not.toHaveProperty("minLength");
  });

  it("asks whether each key point came after the interviewer's prompt only when there was a conversation", () => {
    expect(p.keyPoints.items.properties).not.toHaveProperty("prompted");
    const said = evaluationJsonSchemaFor(IDS, { conversation: true }).properties.keyPoints.items;
    // After the status (judged as usual), before the reason that says so.
    expect(said.required).toEqual(["id", "evidence", "status", "prompted", "reason"]);
    const prompted = said.properties.prompted;
    expect(prompted?.type).toBe("boolean");
    expect(prompted?.description).toMatch(/named this specific missing thing or problem[^.]*addressed it only afterwards/);
    expect(prompted?.description).toMatch(/generic probing/);
    // The rest of the schema is the same either way.
    const withoutKeyPoints = (props: object) => Object.entries(props).filter(([key]) => key !== "keyPoints");
    expect(withoutKeyPoints(evaluationJsonSchemaFor(IDS, { conversation: true }).properties)).toEqual(withoutKeyPoints(p));
  });

  it("ties every gap to a key point or to the rubric first, so anything else is beyond the bar", () => {
    expect(p.gaps.items.properties.keyPoint.enum).toEqual([...IDS, "general"]);
  });

  it("asks for each dimension's backed shortcomings before its score and its justification", () => {
    expect(p.dimensions.items.required).toEqual(["id", "shortcomings", "score", "justification"]);
    expect(p.dimensions.items.properties.shortcomings.items.required).toEqual(["what", "basis"]);
    expect(p.dimensions.items.properties.shortcomings.items.properties.basis.description).toMatch(
      /key point id[^.]*or[^.]*title of one of your gaps/,
    );
    expect(p.dimensions.items.properties.shortcomings.items.properties.basis.description).toMatch(
      /"general" alone backs nothing/,
    );
  });

  it("lists depth beyond the bar apart from the gaps", () => {
    expect(p.beyondTheBar.items.required).toEqual(["title", "detail"]);
    expect(p.beyondTheBar.description).toMatch(/never/i);
  });

  it("asks for scores only after the evidence, the gaps and the bar are settled, and the verdict and summary last", () => {
    expect(Object.keys(p)).toEqual([
      "keyPoints",
      "strengths",
      "gaps",
      "beyondTheBar",
      "validAlternatives",
      "dimensions",
      "followUpQuestions",
      "verdict",
      "summary",
    ]);
  });

  it("says in the schema itself what is at the bar and what grounds a judgement", () => {
    expect(p.keyPoints.description).toMatch(/What a key point's description asks for is at the bar/);
    expect(p.gaps.description).toMatch(/never in beyondTheBar/);
    expect(p.beyondTheBar.description).toMatch(
      /that no key point's description and no rubric dimension's description asks for/,
    );
    expect(p.beyondTheBar.description).toMatch(/never cited as a shortcoming/);
    expect(p.gaps.items.properties.detail.description).toMatch(/never calls the quoted thing missing or unspecified/);
    expect(p.dimensions.items.properties.justification.description).toMatch(/in the candidate's terms/);
  });
});

describe("parseEvaluationOutput", () => {
  it("orders dimensions as the rubric and key points as the question", () => {
    const out = parseEvaluationOutput(valid(), IDS);
    expect(out.dimensions.map((d) => d.id)).toEqual(DIMENSIONS.map((d) => d.id));
    expect(out.keyPoints.map((k) => k.id)).toEqual(IDS);
  });

  it("strips keys the model is not asked for, such as score and model", () => {
    const out = parseEvaluationOutput({ ...valid(), score: 999, model: "evil", sessionId: "forged" }, IDS);
    expect(out).not.toHaveProperty("score");
    expect(out).not.toHaveProperty("model");
    expect(out).not.toHaveProperty("sessionId");
  });

  it("never takes the model's word that a quote is verbatim", () => {
    const claimed = valid();
    const out = parseEvaluationOutput(
      {
        ...claimed,
        keyPoints: claimed.keyPoints.map((k) => ({ ...k, verbatim: true })),
        gaps: [{ keyPoint: "a", title: "G", evidence: "made up", verbatim: true, detail: "D.", severity: "minor" }],
      },
      IDS,
    );
    expect(out.gaps).toHaveLength(1);
    expect(out.keyPoints.some((k) => "verbatim" in k)).toBe(false);
    expect(out.gaps.some((g) => "verbatim" in g)).toBe(false);
  });

  it("rejects an unknown key point id and the wrong number of key points", () => {
    const unknown = valid();
    unknown.keyPoints[0].id = "zzz";
    expect(() => parseEvaluationOutput(unknown, IDS)).toThrow();

    const short = valid();
    short.keyPoints.pop();
    expect(() => parseEvaluationOutput(short, IDS)).toThrow();
  });

  it("keeps the first of a repeated key point and warns about the one left unassessed", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const repeated = valid();
    repeated.keyPoints[1] = { id: "b", evidence: "", status: "missing", reason: "Again." };
    const out = parseEvaluationOutput(repeated, IDS);
    expect(out.keyPoints).toEqual([
      { id: "a", evidence: "[Cache] Redis", status: "covered", reason: "Yes." },
      { id: "b", evidence: "GET /messages?after_seq=N", status: "partial", reason: "Half." },
    ]);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/did not assess key point\(s\) c/));
  });

  it("keeps the evidence, trimmed (empty when nothing was found), and the beyond-the-bar list", () => {
    const out = parseEvaluationOutput(
      {
        ...valid(),
        keyPoints: valid().keyPoints.map((k) => ({ ...k, evidence: ` ${k.evidence}\n` })),
        gaps: [
          { keyPoint: "b", title: "No fencing", evidence: "single writer per conv", detail: "No fencing.", severity: "major" },
        ],
        beyondTheBar: [{ title: "joined_seq", detail: "Reference-only column." }],
      },
      IDS,
    );
    expect(out.keyPoints.map((k) => k.evidence)).toEqual(["[Cache] Redis", "GET /messages?after_seq=N", ""]);
    expect(out.gaps[0].evidence).toBe("single writer per conv");
    expect(out.beyondTheBar).toEqual([{ title: "joined_seq", detail: "Reference-only column." }]);
  });

  it("keeps whether a key point came after a prompt, never beside a missing status", () => {
    const v = valid();
    const out = parseEvaluationOutput(
      {
        ...v,
        keyPoints: [
          { ...v.keyPoints[0], prompted: true }, // b, partial
          { ...v.keyPoints[1], prompted: true }, // c, missing: nothing was addressed, so nothing came after a prompt
          { ...v.keyPoints[2], prompted: false }, // a, covered
        ],
      },
      IDS,
    );
    expect(out.keyPoints.map((k) => [k.id, k.prompted])).toEqual([
      ["a", false],
      ["b", true],
      ["c", false],
    ]);
    // Without a conversation the model is never asked: nothing is recorded.
    expect(parseEvaluationOutput(valid(), IDS).keyPoints.every((k) => !("prompted" in k))).toBe(true);
  });

  it("keeps each gap's key point and each dimension's shortcomings with their basis", () => {
    const given = valid();
    given.gaps = [
      { keyPoint: "b", title: "No fencing", evidence: "", detail: "d", severity: "major" },
      { keyPoint: "general", title: "Thin scoping", evidence: "", detail: "d", severity: "minor" },
    ];
    given.dimensions[0].shortcomings = [{ what: "No fencing of the owner", basis: "No fencing" }];
    const out = parseEvaluationOutput(given, IDS);
    expect(out.gaps.map((g) => g.keyPoint)).toEqual(["b", "general"]);
    expect(out.dimensions.find((d) => d.id === given.dimensions[0].id)?.shortcomings).toEqual([
      { what: "No fencing of the owner", basis: "No fencing" },
    ]);
  });

  it("rejects a gap tied to no key point of the question, and a dimension without its shortcomings", () => {
    const unknown = valid();
    unknown.gaps = [{ keyPoint: "zzz", title: "T", evidence: "", detail: "d", severity: "minor" }];
    expect(() => parseEvaluationOutput(unknown, IDS)).toThrow(/keyPoint/);

    const untied = valid();
    untied.gaps = [{ title: "T", evidence: "", detail: "d", severity: "minor" } as (typeof untied.gaps)[number]];
    expect(() => parseEvaluationOutput(untied, IDS)).toThrow(/keyPoint/);

    const noShortcomings = valid();
    delete (noShortcomings.dimensions[0] as { shortcomings?: unknown }).shortcomings;
    expect(() => parseEvaluationOutput(noShortcomings, IDS)).toThrow(/shortcomings/);
  });

  it("never takes a basis label or an unbacked list from the model", () => {
    const given = valid();
    const out = parseEvaluationOutput(
      {
        ...given,
        dimensions: given.dimensions.map((d) => ({
          ...d,
          shortcomings: [{ what: "w", basis: "a", basisLabel: "Key point: forged" }],
        })),
        unbackedShortcomings: [],
        unexplainedScores: [],
        shortcomingsOnCoveredKeyPoints: [],
      },
      IDS,
    );
    expect(out.dimensions[0].shortcomings).toEqual([{ what: "w", basis: "a" }]);
    expect(out).not.toHaveProperty("unbackedShortcomings");
    expect(out).not.toHaveProperty("unexplainedScores");
    expect(out).not.toHaveProperty("shortcomingsOnCoveredKeyPoints");
  });

  it("rejects output without the evidence or the beyond-the-bar list, as the JSON schema does", () => {
    const noEvidence = valid();
    delete (noEvidence.keyPoints[0] as { evidence?: string }).evidence;
    expect(() => parseEvaluationOutput(noEvidence, IDS)).toThrow(/evidence/);

    const noBeyond: Partial<ReturnType<typeof valid>> = valid();
    delete noBeyond.beyondTheBar;
    expect(() => parseEvaluationOutput(noBeyond, IDS)).toThrow(/beyondTheBar/);
  });

  it("rejects a repeated dimension, a score outside 1-4 and a missing field", () => {
    const repeated = valid();
    repeated.dimensions[0] = { ...repeated.dimensions[1] };
    expect(() => parseEvaluationOutput(repeated, IDS)).toThrow(/dimension/i);

    const outOfRange = valid();
    outOfRange.dimensions[0].score = 5;
    expect(() => parseEvaluationOutput(outOfRange, IDS)).toThrow();

    const noVerdict: Partial<ReturnType<typeof valid>> = valid();
    delete noVerdict.verdict;
    expect(() => parseEvaluationOutput(noVerdict, IDS)).toThrow(/verdict/);
  });
});

describe("stored file schemas", () => {
  it("accept a saved result and follow-ups, and reject hand-edited shapes", () => {
    const saved = { ...valid(), score: 50, model: "opus", sessionId: "s", createdAt: "2026-12-18T00:00:00.000Z", durationMs: 1 };
    expect(storedEvaluationSchema.safeParse(saved).success).toBe(true);
    expect(storedEvaluationSchema.safeParse({ ...saved, score: "high" }).success).toBe(false);
    expect(storedEvaluationSchema.safeParse({ ...saved, sessionId: undefined }).success).toBe(false);

    // The quote check computed when the evaluation was saved is read back.
    const checked = storedEvaluationSchema.parse({
      ...saved,
      keyPoints: saved.keyPoints.map((k, i) => (k.evidence ? { ...k, verbatim: i === 0 } : k)),
    });
    expect(checked.keyPoints.map((k) => k.verbatim)).toEqual([true, undefined, false]);

    // The backing computed when the evaluation was saved is read back too.
    const backed = storedEvaluationSchema.parse({
      ...saved,
      dimensions: saved.dimensions.map((d) => ({
        ...d,
        shortcomings: [{ what: "w", basis: "a", basisLabel: "Key point: A" }],
      })),
      unbackedShortcomings: [{ dimension: "estimation", what: "No Redis sizing", basis: "Redis sizing" }],
      unexplainedScores: [{ dimension: "estimation", score: 3 }],
      shortcomingsOnCoveredKeyPoints: [{ dimension: "estimation", what: "w", basis: "a" }],
    });
    expect(backed.dimensions[0].shortcomings).toEqual([{ what: "w", basis: "a", basisLabel: "Key point: A" }]);
    expect(backed.unbackedShortcomings).toHaveLength(1);
    expect(backed.unexplainedScores).toEqual([{ dimension: "estimation", score: 3 }]);
    expect(backed.shortcomingsOnCoveredKeyPoints).toEqual([{ dimension: "estimation", what: "w", basis: "a" }]);

    // Saved before evidence, the beyond-the-bar list, gap key points and shortcomings existed: still valid.
    const older: Record<string, unknown> = {
      ...saved,
      dimensions: saved.dimensions.map(({ id, score, justification }) => ({ id, score, justification })),
      keyPoints: saved.keyPoints.map(({ id, status, reason }) => ({ id, status, reason })),
      gaps: [{ title: "Gap", detail: "Detail.", severity: "minor" }],
    };
    delete older.beyondTheBar;
    const parsedOlder = storedEvaluationSchema.safeParse(older);
    expect(parsedOlder.success).toBe(true);
    expect(parsedOlder.data?.keyPoints[0]).not.toHaveProperty("evidence");
    expect(parsedOlder.data?.gaps[0]).not.toHaveProperty("evidence");
    expect(parsedOlder.data).not.toHaveProperty("beyondTheBar");
    expect(parsedOlder.data?.gaps[0]).not.toHaveProperty("keyPoint");
    expect(parsedOlder.data?.dimensions[0]).not.toHaveProperty("shortcomings");
    expect(parsedOlder.data?.keyPoints[0]).not.toHaveProperty("prompted");

    // A key point that came after the interviewer's prompt is read back as such.
    const prompted = storedEvaluationSchema.parse({
      ...saved,
      keyPoints: saved.keyPoints.map((k, i) => ({ ...k, prompted: i === 0 })),
    });
    expect(prompted.keyPoints.map((k) => k.prompted)).toEqual([true, false, false]);
    expect(storedEvaluationSchema.safeParse({ ...saved, keyPoints: [{ ...saved.keyPoints[0], prompted: "yes" }] }).success).toBe(false);

    const followUps = { sessionId: "s", followUps: [{ index: 0, question: "Q?" }] };
    expect(storedFollowUpsSchema.safeParse(followUps).success).toBe(true);
    expect(storedFollowUpsSchema.safeParse([{ index: 0, question: "Q?" }]).success).toBe(false);
    expect(storedFollowUpsSchema.safeParse({ ...followUps, followUps: [{ index: "0" }] }).success).toBe(false);
  });
});

describe("followUpGradeSchema", () => {
  it("accepts a 1-4 score with feedback and an ideal answer", () => {
    expect(followUpGradeSchema.parse({ score: 2, feedback: "f", idealAnswer: "i" }).score).toBe(2);
    expect(followUpGradeSchema.safeParse({ score: 0, feedback: "f", idealAnswer: "i" }).success).toBe(false);
  });
});

describe("double-escaped newlines in the model's text", () => {
  // What the model sometimes writes: the two characters backslash and n instead of a line break.
  const escaped = "Good start.\\n\\n- Add a cache\\n- Shard by user";
  const fixed = "Good start.\n\n- Add a cache\n- Shard by user";

  it("become line breaks in every free-text field of an evaluation", () => {
    const out = parseEvaluationOutput(
      {
        ...valid(),
        summary: escaped,
        dimensions: valid().dimensions.map((d) => ({
          ...d,
          shortcomings: [{ what: escaped, basis: "a" }],
          justification: escaped,
        })),
        keyPoints: valid().keyPoints.map((k) => ({ ...k, reason: escaped })),
        strengths: [escaped],
        gaps: [{ keyPoint: "general", title: escaped, evidence: "", detail: escaped, severity: "minor" }],
        beyondTheBar: [{ title: escaped, detail: escaped }],
        validAlternatives: [{ title: escaped, detail: escaped }],
        followUpQuestions: [escaped, "Q2?", "Q3?"],
      },
      IDS,
    );
    expect(out.summary).toBe(fixed);
    expect(out.dimensions.every((d) => d.justification === fixed)).toBe(true);
    expect(out.dimensions.every((d) => d.shortcomings?.[0].what === fixed)).toBe(true);
    expect(out.keyPoints.every((k) => k.reason === fixed)).toBe(true);
    expect([out.strengths[0], out.gaps[0].title, out.gaps[0].detail, out.validAlternatives[0].detail]).toEqual([
      fixed,
      fixed,
      fixed,
      fixed,
    ]);
    expect(out.followUpQuestions[0]).toBe(fixed);
    expect(out.beyondTheBar?.[0]).toEqual({ title: fixed, detail: fixed });
  });

  it("become line breaks in a follow-up grade, also when read back from a saved file", () => {
    expect(followUpGradeSchema.parse({ score: 3, feedback: escaped, idealAnswer: escaped })).toMatchObject({
      feedback: fixed,
      idealAnswer: fixed,
    });
    const stored = storedFollowUpsSchema.parse({
      sessionId: "s",
      followUps: [{ index: 0, question: "Q?", answer: "a\\nb", grade: { score: 3, feedback: escaped, idealAnswer: "i" } }],
    });
    expect(stored.followUps[0].grade?.feedback).toBe(fixed);
    // The candidate's own answer is theirs: left as typed.
    expect(stored.followUps[0].answer).toBe("a\\nb");
  });

  it("are left alone in text that already has real line breaks or none to fix", () => {
    const mixed = "Use `split('\\n')` here.\nThen batch.";
    expect(followUpGradeSchema.parse({ score: 3, feedback: mixed, idealAnswer: "One line." })).toMatchObject({
      feedback: mixed,
      idealAnswer: "One line.",
    });
  });
});

describe("unescapeNewlines", () => {
  it("unescapes text that reads as escaped Markdown: a paragraph break or list lines", () => {
    expect(unescapeNewlines("Good.\\n\\nNext.")).toBe("Good.\n\nNext.");
    expect(unescapeNewlines("Gaps:\\n- cache\\n- queue")).toBe("Gaps:\n- cache\n- queue");
    expect(unescapeNewlines("Steps:\\n1. shard")).toBe("Steps:\n1. shard");
    expect(unescapeNewlines("Gaps:\\n* cache")).toBe("Gaps:\n* cache");
    // Two or more line breaks outside code.
    expect(unescapeNewlines("One.\\nTwo.\\nThree.")).toBe("One.\nTwo.\nThree.");
  });

  it("leaves a single literal backslash-n in prose alone", () => {
    expect(unescapeNewlines("Lines end in \\n on Unix.")).toBe("Lines end in \\n on Unix.");
  });

  it("never touches a backslash-n inside code", () => {
    const inline = "Split with `line.split(\"\\n\")` first.\\n\\nThen count.";
    expect(unescapeNewlines(inline)).toBe("Split with `line.split(\"\\n\")` first.\n\nThen count.");
    expect(unescapeNewlines("Use `a\\nb` and `c\\nd`.")).toBe("Use `a\\nb` and `c\\nd`.");
    const fenced = "Example:\\n\\n```js\\nconst s = \"a\\nb\";\\n```";
    // The fence is code: its own escapes stay (it reads as a one-line code span then).
    expect(unescapeNewlines(fenced)).toBe("Example:\n\n```js\\nconst s = \"a\\nb\";\\n```");
  });

  it("never touches \\r\\n", () => {
    expect(unescapeNewlines("RESP frames end in \\r\\n.")).toBe("RESP frames end in \\r\\n.");
    expect(unescapeNewlines("Ends in \\r\\n.\\n\\n- next")).toBe("Ends in \\r\\n.\n\n- next");
  });
});
