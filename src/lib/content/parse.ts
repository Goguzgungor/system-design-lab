import matter from "gray-matter";
import YAML from "yaml";
import type { z } from "zod";
import {
  COMPONENT_CATEGORY_BY_ID,
  COMPONENT_NAME_BY_ID,
  COMPONENT_SECTIONS,
  QUESTION_SECTIONS,
  WORD_RANGES,
  type QuestionSection,
} from "./constants";
import {
  componentFrontmatterSchema,
  graphSchema,
  keyPointsSchema,
  questionFrontmatterSchema,
  type ComponentFrontmatter,
  type Graph,
  type KeyPoint,
  type QuestionFrontmatter,
} from "./schema";

export interface ParseResult<T> {
  value?: T;
  errors: string[];
  warnings: string[];
}

export interface Section {
  heading: string;
  body: string;
}

export interface QA {
  question: string;
  answer: string;
}

export interface Question extends QuestionFrontmatter {
  sections: Record<QuestionSection, string>;
  graph: Graph;
  keyPoints: KeyPoint[];
  clarifyingQuestions: QA[];
  followUpQuestions: QA[];
  deepDiveTitles: string[];
  wordCount: number;
}

export interface ComponentDoc extends ComponentFrontmatter {
  intro: string;
  sections: Record<(typeof COMPONENT_SECTIONS)[number], string>;
}

interface Fence {
  char: string;
  length: number;
}

function openingFence(line: string): (Fence & { info: string }) | null {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m) return null;
  return { char: m[1][0], length: m[1].length, info: m[2].trim() };
}

function isClosingFence(line: string, fence: Fence): boolean {
  const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return !!m && m[1][0] === fence.char && m[1].length >= fence.length;
}

/** Splits markdown into the text before the first `## ` heading and the `## ` sections. Ignores headings inside code fences. */
export function splitSections(markdown: string, level = 2): { intro: string; sections: Section[] } {
  const prefix = "#".repeat(level) + " ";
  const lines = markdown.split(/\r?\n/);
  const sections: Section[] = [];
  const intro: string[] = [];
  let current: { heading: string; lines: string[] } | null = null;
  let fence: Fence | null = null;

  for (const line of lines) {
    if (fence) {
      if (isClosingFence(line, fence)) fence = null;
    } else {
      const open = openingFence(line);
      if (open) {
        fence = open;
      } else if (line.startsWith(prefix)) {
        if (current) sections.push({ heading: current.heading, body: current.lines.join("\n").trim() });
        current = { heading: line.slice(prefix.length).trim(), lines: [] };
        continue;
      }
    }
    (current ? current.lines : intro).push(line);
  }
  if (current) sections.push({ heading: current.heading, body: current.lines.join("\n").trim() });
  return { intro: intro.join("\n").trim(), sections };
}

/** Returns the contents of every fenced block whose info string starts with `lang`. */
export function extractFencedBlocks(markdown: string, lang: string): string[] {
  const lines = markdown.split(/\r?\n/);
  const blocks: string[] = [];
  let fence: (Fence & { info: string }) | null = null;
  let buf: string[] = [];
  for (const line of lines) {
    if (fence) {
      if (isClosingFence(line, fence)) {
        if (fence.info.split(/\s+/)[0] === lang) blocks.push(buf.join("\n"));
        fence = null;
        buf = [];
      } else {
        buf.push(line);
      }
    } else {
      const open = openingFence(line);
      if (open) fence = open;
    }
  }
  return blocks;
}

/** Removes fenced blocks of the given languages (used for word counts). */
export function stripFencedBlocks(markdown: string, langs: string[]): string {
  const lines = markdown.split(/\r?\n/);
  const out: string[] = [];
  let fence: (Fence & { info: string }) | null = null;
  for (const line of lines) {
    if (fence) {
      const closing = isClosingFence(line, fence);
      if (!langs.includes(fence.info.split(/\s+/)[0])) out.push(line);
      if (closing) fence = null;
    } else {
      const open = openingFence(line);
      if (open) {
        fence = open;
        if (!langs.includes(open.info.split(/\s+/)[0])) out.push(line);
      } else {
        out.push(line);
      }
    }
  }
  return out.join("\n");
}

/** Parses `- **Question?** Answer` bullets; continuation lines are appended to the answer. */
export function parseQAList(body: string): QA[] {
  const items: QA[] = [];
  for (const line of body.split(/\r?\n/)) {
    const m = /^\s*[-*]\s+\*\*(.+?)\*\*\s*(.*)$/.exec(line);
    if (m) {
      items.push({ question: m[1].trim(), answer: m[2].trim() });
    } else if (items.length && line.trim()) {
      const last = items[items.length - 1];
      last.answer = `${last.answer}\n${line.trim()}`.trim();
    }
  }
  return items;
}

export function countWords(markdown: string): number {
  return (stripFencedBlocks(markdown, ["graph"]).match(/[A-Za-z0-9][\w'’.-]*/g) ?? []).length;
}

function zodMessages(prefix: string, error: z.ZodError): string[] {
  return error.issues.map((i) => `${prefix}${i.path.length ? ` ${i.path.join(".")}` : ""}: ${i.message}`);
}

export function parseGraphBlock(yamlText: string, minNodes: number): ParseResult<Graph> {
  let data: unknown;
  try {
    data = YAML.parse(yamlText);
  } catch (e) {
    return { errors: [`graph YAML: ${(e as Error).message.split("\n")[0]}`], warnings: [] };
  }
  const r = graphSchema({ minNodes }).safeParse(data);
  if (!r.success) {
    const errors = zodMessages("graph", r.error);
    // Refinements do not run when the base shape fails; report dangling edges anyway.
    const raw = data as { nodes?: { id?: unknown }[]; edges?: { from?: unknown; to?: unknown }[] } | null;
    if (raw && Array.isArray(raw.nodes) && Array.isArray(raw.edges)) {
      const ids = new Set(raw.nodes.map((n) => n?.id));
      raw.edges.forEach((e, i) => {
        for (const end of [e?.from, e?.to]) {
          if (!ids.has(end)) errors.push(`graph edges.${i}: edge endpoint "${String(end)}" is not a node id`);
        }
      });
    }
    return { errors, warnings: [] };
  }
  return { value: r.data, errors: [], warnings: [] };
}

export function parseQuestion(fileName: string, raw: string): ParseResult<Question> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { data, content } = matter(raw);

  const fm = questionFrontmatterSchema.safeParse(data);
  if (!fm.success) errors.push(...zodMessages("frontmatter", fm.error));
  const expectedSlug = fileName.replace(/\.md$/, "");
  if (fm.success && fm.data.slug !== expectedSlug) {
    errors.push(`frontmatter slug "${fm.data.slug}" does not match file name "${expectedSlug}"`);
  }

  const { sections } = splitSections(content);
  const headings = sections.map((s) => s.heading);
  const expected = [...QUESTION_SECTIONS];
  if (headings.join("|") !== expected.join("|")) {
    const missing = expected.filter((h) => !headings.includes(h));
    const extra = headings.filter((h) => !(expected as string[]).includes(h));
    if (missing.length) errors.push(`missing sections: ${missing.join(", ")}`);
    if (extra.length) errors.push(`unexpected sections: ${extra.join(", ")}`);
    if (!missing.length && !extra.length) errors.push(`sections out of order; expected: ${expected.join(" → ")}`);
  }
  const byHeading = Object.fromEntries(sections.map((s) => [s.heading, s.body])) as Record<QuestionSection, string>;
  for (const h of expected) {
    if (byHeading[h] !== undefined && !byHeading[h].trim()) errors.push(`section "${h}" is empty`);
  }

  // Main graph: exactly one in High-Level Design.
  let graph: Graph | undefined;
  const hld = byHeading["High-Level Design"] ?? "";
  const hldGraphs = extractFencedBlocks(hld, "graph");
  if (hldGraphs.length !== 1) {
    errors.push(`High-Level Design must contain exactly one graph block (found ${hldGraphs.length})`);
  } else {
    const g = parseGraphBlock(hldGraphs[0], 5);
    errors.push(...g.errors.map((e) => `High-Level Design ${e}`));
    graph = g.value;
  }

  // Optional graphs elsewhere (deep dives).
  for (const h of expected) {
    if (h === "High-Level Design") continue;
    for (const block of extractFencedBlocks(byHeading[h] ?? "", "graph")) {
      const g = parseGraphBlock(block, 2);
      errors.push(...g.errors.map((e) => `${h} ${e}`));
    }
  }

  // Key points.
  let keyPoints: KeyPoint[] | undefined;
  const kpBlocks = extractFencedBlocks(byHeading["Key Points"] ?? "", "keypoints");
  if (kpBlocks.length !== 1) {
    errors.push(`Key Points must contain exactly one keypoints block (found ${kpBlocks.length})`);
  } else {
    try {
      const r = keyPointsSchema.safeParse(YAML.parse(kpBlocks[0]));
      if (r.success) keyPoints = r.data;
      else errors.push(...zodMessages("keypoints", r.error));
    } catch (e) {
      errors.push(`keypoints YAML: ${(e as Error).message.split("\n")[0]}`);
    }
  }

  const clarifyingQuestions = parseQAList(byHeading["Clarifying Questions"] ?? "");
  if (clarifyingQuestions.length < 5 || clarifyingQuestions.length > 8) {
    errors.push(`Clarifying Questions needs 5–8 "- **Question?** Answer" bullets (found ${clarifyingQuestions.length})`);
  }
  const followUpQuestions = parseQAList(byHeading["Follow-up Questions"] ?? "");
  if (followUpQuestions.length < 5 || followUpQuestions.length > 8) {
    errors.push(`Follow-up Questions needs 5–8 "- **Question?** Answer" bullets (found ${followUpQuestions.length})`);
  }
  const deepDiveTitles = splitSections(byHeading["Deep Dives"] ?? "", 3).sections.map((s) => s.heading);
  if (deepDiveTitles.length < 3 || deepDiveTitles.length > 5) {
    errors.push(`Deep Dives needs 3–5 ### subsections (found ${deepDiveTitles.length})`);
  }

  const wordCount = countWords(content);
  if (fm.success) {
    const [min, max] = WORD_RANGES[fm.data.difficulty];
    if (wordCount < min || wordCount > max) {
      warnings.push(`word count ${wordCount} is outside ${min}–${max} for ${fm.data.difficulty}`);
    }
  }

  if (errors.length || !fm.success || !graph || !keyPoints) return { errors, warnings };
  return {
    value: {
      ...fm.data,
      sections: byHeading,
      graph,
      keyPoints,
      clarifyingQuestions,
      followUpQuestions,
      deepDiveTitles,
      wordCount,
    },
    errors,
    warnings,
  };
}

export function parseComponent(fileName: string, raw: string): ParseResult<ComponentDoc> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { data, content } = matter(raw);
  const fm = componentFrontmatterSchema.safeParse(data);
  if (!fm.success) errors.push(...zodMessages("frontmatter", fm.error));
  const expectedId = fileName.replace(/\.md$/, "");
  if (fm.success) {
    if (fm.data.id !== expectedId) errors.push(`frontmatter id "${fm.data.id}" does not match file name`);
    if (COMPONENT_CATEGORY_BY_ID[fm.data.id] !== fm.data.category) {
      errors.push(`category "${fm.data.category}" should be "${COMPONENT_CATEGORY_BY_ID[fm.data.id]}"`);
    }
    if (COMPONENT_NAME_BY_ID[fm.data.id] !== fm.data.name) {
      errors.push(`name "${fm.data.name}" should be "${COMPONENT_NAME_BY_ID[fm.data.id]}"`);
    }
  }
  const { intro, sections } = splitSections(content);
  if (!intro) errors.push("missing intro paragraph before the first ## heading");
  const headings = sections.map((s) => s.heading);
  if (headings.join("|") !== COMPONENT_SECTIONS.join("|")) {
    errors.push(`sections must be exactly: ${COMPONENT_SECTIONS.join(" → ")} (found: ${headings.join(" → ") || "none"})`);
  }
  const words = countWords(content);
  if (words < 120 || words > 300) warnings.push(`word count ${words} is outside 120–300`);
  if (errors.length || !fm.success) return { errors, warnings };
  const byHeading = Object.fromEntries(sections.map((s) => [s.heading, s.body])) as ComponentDoc["sections"];
  return { value: { ...fm.data, intro, sections: byHeading }, errors, warnings };
}
