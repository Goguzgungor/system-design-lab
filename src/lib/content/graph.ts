// Graph-block parsing without gray-matter, so client components (the diagram) can import it.
import YAML from "yaml";
import type { z } from "zod";
import { graphSchema, type Graph } from "./schema";

export interface ParseResult<T> {
  value?: T;
  errors: string[];
  warnings: string[];
}

export function zodMessages(prefix: string, error: z.ZodError): string[] {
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
