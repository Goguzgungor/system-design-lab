import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { KeyPoint } from "@/lib/content/schema";
import { KeypointChecklist } from "./keypoint-checklist";

const keyPoints: KeyPoint[] = [
  { id: "kp-a", title: "Cache hot links", description: "Serve popular redirects from a cache.", weight: 3, signals: [] },
  { id: "kp-b", title: "Unique short codes", description: "Generate codes without collisions.", weight: 2, signals: [] },
  { id: "kp-c", title: "Link expiry", description: "Expire links after their TTL.", weight: 1, signals: [] },
];

const render = (evaluation?: Parameters<typeof KeypointChecklist>[0]["evaluation"]) =>
  renderToStaticMarkup(
    <KeypointChecklist
      slug="url-shortener"
      attemptId="20261218-100657-dlmu"
      keyPoints={keyPoints}
      selfCheck={{}}
      hints={{}}
      evaluation={evaluation}
    />,
  );

describe("KeypointChecklist", () => {
  it("shows the interviewer's status and reason beside each key point", () => {
    const html = render({
      keyPoints: [
        { id: "kp-a", status: "covered", reason: "A Redis cache sits in front of the store." },
        { id: "kp-b", status: "partial", reason: "Codes are random but collisions are not handled." },
      ],
    });
    expect(html).toContain("A Redis cache sits in front of the store.");
    expect(html).toContain("Codes are random but collisions are not handled.");
    expect(html).toMatch(/data-status="covered"[^>]*>[^<]*Covered/);
    expect(html).toMatch(/data-status="partial"[^>]*>[^<]*Partial/);
    // A key point the evaluator did not assess counts as missing, as in the score.
    expect(html).toMatch(/data-status="missing"[^>]*>[^<]*Missing/);
    expect(html).toContain("Not assessed by the interviewer.");
    expect(html).toMatch(/Interviewer:[\s\S]*1 covered · 1 partial · 1 missing/);
  });

  it("quotes the candidate's words behind each assessment, or says nothing was found", () => {
    const html = render({
      keyPoints: [
        { id: "kp-a", evidence: "[Cache] Redis <hot links>", verbatim: true, status: "covered", reason: "Cached." },
        { id: "kp-b", evidence: "", status: "missing", reason: "Nothing on codes." },
        // Saved before evidence existed.
        { id: "kp-c", status: "partial", reason: "Mentioned." },
      ],
    });
    expect(html).toMatch(/You wrote:[\s\S]*“\[Cache\] Redis &lt;hot links&gt;”/);
    expect(html.split("The interviewer found nothing on this in your notes or diagram.").length - 1).toBe(1);
    expect(html.split("You wrote:").length - 1).toBe(1);
  });

  it("says nothing was found in the interview either when the evaluation graded one", () => {
    const html = render({ gradedInterview: true, keyPoints: [{ id: "kp-b", evidence: "", status: "missing", reason: "Nothing on codes." }] });
    expect(html).toContain("The interviewer found nothing on this in your notes, diagram or interview.");
    expect(html).not.toContain("in your notes or diagram");
  });

  it("labels a quote of what the candidate said in the interview “You said”", () => {
    const html = render({
      keyPoints: [
        { id: "kp-a", evidence: "Kafka, then Flink", verbatim: true, quotedFrom: "said", status: "covered", reason: "Said." },
      ],
    });
    expect(html).toMatch(/You said:[\s\S]*“Kafka, then Flink”/);
    expect(html).not.toContain("You wrote");
  });

  it("never says nothing was found beside a covered or partial status, and marks a non-verbatim quote as a paraphrase", () => {
    const html = render({
      keyPoints: [
        { id: "kp-a", evidence: "", status: "covered", reason: "Cached." },
        { id: "kp-b", evidence: "", status: "partial", reason: "Half." },
        { id: "kp-c", evidence: "links expire after a TTL", verbatim: false, status: "partial", reason: "Paraphrased." },
      ],
    });
    expect(html).not.toContain("The interviewer found nothing on this in your notes or diagram.");
    expect(html).not.toContain("You wrote");
    expect(html).toContain("Interviewer&#x27;s paraphrase:");
    expect(html).toContain("links expire after a TTL");
  });

  it("labels a key point the candidate addressed only after the interviewer's prompt, and no other", () => {
    const html = render({
      gradedInterview: true,
      keyPoints: [
        { id: "kp-a", status: "covered", prompted: true, reason: "Added once the interviewer asked about hot links." },
        { id: "kp-b", status: "partial", prompted: false, reason: "Their own." },
        // Saved before it was recorded.
        { id: "kp-c", status: "covered", reason: "Drawn." },
      ],
    });
    const labels = [...html.matchAll(/<span[^>]*data-prompted[^>]*>([^<]*)<\/span>/g)];
    expect(labels.map((m) => m[1])).toEqual(["After a prompt"]);
    // Beside the status it qualifies, with what it means for a pointer or a screen reader.
    expect(html).toMatch(/data-status="covered"[^>]*>Covered<\/span><span[^>]*data-prompted/);
    expect(labels[0][0]).toContain('title="Raised only after the interviewer pointed it out"');
  });

  it("shows only the self-check without an evaluation", () => {
    const html = render();
    expect(html).not.toContain("data-status");
    expect(html).not.toContain("Interviewer");
  });

  it("links the components found in the diagram to the library", () => {
    const html = renderToStaticMarkup(
      <KeypointChecklist
        slug="url-shortener"
        attemptId="20261218-100657-dlmu"
        keyPoints={keyPoints}
        selfCheck={{}}
        hints={{ "kp-a": ["cache"] }}
      />,
    );
    expect(html).toMatch(/Your diagram has:[\s\S]*<a[^>]*href="\/components#cache"[^>]*>[\s\S]*Cache<\/a>/);
  });

  it("keeps each half of the progress summary on one line", () => {
    const html = render();
    expect(html).toMatch(/<span class="[^"]*whitespace-nowrap[^"]*">0 of 1 essential covered<\/span>/);
    expect(html).toMatch(/<span class="[^"]*whitespace-nowrap[^"]*">0 of 3 in all<\/span>/);
  });

  it("has no stray text in the progress bar and keeps its accessible name and value", () => {
    const html = renderToStaticMarkup(
      <KeypointChecklist
        slug="url-shortener"
        attemptId="20261218-100657-dlmu"
        keyPoints={keyPoints}
        selfCheck={{ "kp-a": true }}
        hints={{}}
      />,
    );
    expect(html).not.toMatch(/>x</);
    expect(html).toMatch(/role="(meter|progressbar)"[^>]*aria-label="Key points covered"|aria-label="Key points covered"[^>]*role="(meter|progressbar)"/);
    expect(html).toContain('aria-valuenow="1"');
    expect(html).toContain('aria-valuemax="3"');
    expect(html).toContain('aria-valuetext="1 of 3 key points covered"');
  });
});
