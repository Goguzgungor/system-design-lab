import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { COMPONENT_CATEGORIES, DIFFICULTIES, type ComponentId } from "./constants";
import { parseComponent, parseQuestion, type ComponentDoc, type Question } from "./parse";

export type QuestionSummary = Pick<
  Question,
  "slug" | "title" | "difficulty" | "category" | "tags" | "summary" | "timeLimitMinutes"
>;

export function toSummary(q: Question): QuestionSummary {
  const { slug, title, difficulty, category, tags, summary, timeLimitMinutes } = q;
  return { slug, title, difficulty, category, tags, summary, timeLimitMinutes };
}

export function getContentDir(): string {
  return process.env.CONTENT_DIR ?? path.join(process.cwd(), "content");
}

async function loadDir<T>(
  sub: string,
  parse: (fileName: string, raw: string) => { value?: T; errors: string[] },
): Promise<T[]> {
  const dir = path.join(/*turbopackIgnore: true*/ getContentDir(), sub);
  let names: string[];
  try {
    names = await fs.readdir(/*turbopackIgnore: true*/ dir);
  } catch {
    console.warn(`content: cannot read ${dir}`);
    return [];
  }
  const out: T[] = [];
  for (const name of names.filter((n) => n.endsWith(".md") && !n.startsWith("_")).sort()) {
    try {
      const r = parse(name, await fs.readFile(path.join(/*turbopackIgnore: true*/ dir, name), "utf8"));
      if (r.value) out.push(r.value);
      else console.warn(`content: skipping ${sub}/${name}: ${r.errors.join("; ")}`);
    } catch (e) {
      console.warn(`content: skipping ${sub}/${name}: ${(e as Error).message}`);
    }
  }
  return out;
}

export async function getAllQuestions(): Promise<Question[]> {
  const questions = await loadDir("questions", parseQuestion);
  return questions.sort(
    (a, b) => DIFFICULTIES.indexOf(a.difficulty) - DIFFICULTIES.indexOf(b.difficulty) || a.title.localeCompare(b.title),
  );
}

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * Whether content has a question file for `slug`, without reading the other questions. The attempt API
 * checks this on every request (autosaves, polls); a question file that doesn't parse still counts, so
 * a content mistake can't stop its attempts from saving.
 */
export async function questionExists(slug: string): Promise<boolean> {
  if (!SLUG_RE.test(slug)) return false;
  try {
    const file = path.join(/*turbopackIgnore: true*/ getContentDir(), "questions", `${slug}.md`);
    return (await fs.stat(/*turbopackIgnore: true*/ file)).isFile();
  } catch {
    return false;
  }
}

export async function getQuestion(slug: string): Promise<Question | null> {
  return (await getAllQuestions()).find((q) => q.slug === slug) ?? null;
}

export async function getAllComponents(): Promise<ComponentDoc[]> {
  const comps = await loadDir("components", parseComponent);
  return comps.sort(
    (a, b) =>
      COMPONENT_CATEGORIES.indexOf(a.category) - COMPONENT_CATEGORIES.indexOf(b.category) || a.name.localeCompare(b.name),
  );
}

export async function getComponent(id: ComponentId): Promise<ComponentDoc | null> {
  return (await getAllComponents()).find((c) => c.id === id) ?? null;
}
