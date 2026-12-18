import type { QuestionSection } from "@/lib/content/constants";

/**
 * The reference solution's sections, grouped into tabs. The problem and clarifying questions show
 * above the tabs, follow-ups come from their parsed list, and Key Points is the checklist.
 */
export const REFERENCE_TABS = [
  { value: "requirements", label: "Requirements", sections: ["Functional Requirements", "Non-Functional Requirements"] },
  { value: "estimation", label: "Estimation", sections: ["Capacity Estimation"] },
  { value: "api-data-model", label: "API & Data Model", sections: ["API Design", "Data Model"] },
  { value: "architecture", label: "Architecture", sections: ["High-Level Design"] },
  { value: "deep-dives", label: "Deep Dives", sections: ["Deep Dives"] },
  { value: "trade-offs", label: "Trade-offs & Mistakes", sections: ["Trade-offs and Alternatives", "Common Mistakes"] },
  { value: "follow-ups", label: "Follow-ups", sections: [] },
] as const satisfies readonly { value: string; label: string; sections: readonly QuestionSection[] }[];

export type ReferenceTab = (typeof REFERENCE_TABS)[number]["value"];
export type ReferenceSection = (typeof REFERENCE_TABS)[number]["sections"][number];
export type ReferenceSections = Record<ReferenceSection, string>;

/** Only the sections the tabs show, so the page sends nothing else to the browser. */
export function pickReferenceSections(sections: Record<QuestionSection, string>): ReferenceSections {
  const names: ReferenceSection[] = REFERENCE_TABS.flatMap((tab) => tab.sections);
  return Object.fromEntries(names.map((name) => [name, sections[name]])) as ReferenceSections;
}
