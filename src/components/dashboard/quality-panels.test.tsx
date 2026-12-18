import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RevisitItem } from "@/lib/dashboard/quality";
import { RevisitPanel } from "./quality-panels";

const item = (slug: string, title: string): RevisitItem =>
  ({
    question: { slug, title, difficulty: "hard", category: "ai", tags: [], summary: "", timeLimitMinutes: 60 },
    bestScore: 42,
    bestVerdict: "no-hire",
  }) as RevisitItem;

describe("RevisitPanel", () => {
  it("gives each truncated title link its full title as a tooltip", () => {
    const html = renderToStaticMarkup(
      <RevisitPanel items={[item("llm-inference-platform", "Design an LLM Inference Platform with Batching")]} />,
    );
    expect(html).toMatch(/<a[^>]*title="Design an LLM Inference Platform with Batching"/);
  });
});
