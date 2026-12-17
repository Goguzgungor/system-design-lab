/**
 * Validates every Markdown file in content/ against content/README.md.
 * Usage: npm run content:check [-- <file or slug> ...]
 */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { icons } from "lucide-react";
import { COMPONENT_IDS } from "../src/lib/content/constants";
import { parseComponent, parseQuestion, type ParseResult } from "../src/lib/content/parse";

const root = path.resolve(import.meta.dirname, "..", "content");
const filters = process.argv.slice(2).map((a) => path.basename(a).replace(/\.md$/, ""));

function pascal(kebab: string): string {
  return kebab.replace(/(^|-)([a-z0-9])/g, (_, __, c: string) => c.toUpperCase());
}

function listMd(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
    .filter((f) => !filters.length || filters.includes(f.replace(/\.md$/, "")))
    .sort();
}

let errorCount = 0;
let warningCount = 0;

function report(label: string, r: ParseResult<unknown>, extraErrors: string[] = []) {
  const errors = [...r.errors, ...extraErrors];
  errorCount += errors.length;
  warningCount += r.warnings.length;
  const status = errors.length ? "✗" : r.warnings.length ? "!" : "✓";
  console.log(`${status} ${label}`);
  for (const e of errors) console.log(`    error: ${e}`);
  for (const w of r.warnings) console.log(`    warn:  ${w}`);
}

const componentDir = path.join(root, "components");
const componentFiles = listMd(componentDir);
console.log(`\nComponents (${componentFiles.length}/${COMPONENT_IDS.length})`);
for (const f of componentFiles) {
  const r = parseComponent(f, readFileSync(path.join(componentDir, f), "utf8"));
  const extra: string[] = [];
  if (r.value && !(pascal(r.value.icon) in icons)) extra.push(`icon "${r.value.icon}" is not a lucide icon`);
  report(`components/${f}`, r, extra);
}
if (!filters.length) {
  const present = new Set(componentFiles.map((f) => f.replace(/\.md$/, "")));
  const missing = COMPONENT_IDS.filter((id) => !present.has(id));
  if (missing.length) console.log(`  missing component files: ${missing.join(", ")}`);
}

const questionDir = path.join(root, "questions");
const questionFiles = listMd(questionDir);
console.log(`\nQuestions (${questionFiles.length})`);
for (const f of questionFiles) {
  const r = parseQuestion(f, readFileSync(path.join(questionDir, f), "utf8"));
  const label = r.value ? `questions/${f}  [${r.value.difficulty}, ${r.value.wordCount} words, ${r.value.graph.nodes.length} nodes]` : `questions/${f}`;
  report(label, r);
}

console.log(`\n${errorCount} error(s), ${warningCount} warning(s)`);
process.exit(errorCount ? 1 : 0);
