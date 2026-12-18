import { z } from "zod";
import { GENERAL_GAP } from "@/lib/evaluation/types";
import {
  COMPONENT_CATEGORIES,
  COMPONENT_IDS,
  DIFFICULTIES,
  QUESTION_CATEGORIES,
} from "./constants";

const kebab = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "must be kebab-case (a-z, 0-9, -)");

export const componentIdSchema = z.enum(COMPONENT_IDS, {
  error: (iss) => `unknown component id "${String(iss.input)}" (see the fixed list in content/README.md)`,
});

export const componentFrontmatterSchema = z.object({
  id: componentIdSchema,
  name: z.string().min(2),
  category: z.enum(COMPONENT_CATEGORIES),
  shortLabel: z.string().min(1).max(14),
  icon: kebab,
  aliases: z.array(z.string().min(1)).default([]),
  examples: z.array(z.string().min(1)).default([]),
});
export type ComponentFrontmatter = z.infer<typeof componentFrontmatterSchema>;

export const questionFrontmatterSchema = z.object({
  slug: kebab,
  title: z.string().min(5),
  difficulty: z.enum(DIFFICULTIES),
  category: z.enum(QUESTION_CATEGORIES),
  tags: z.array(z.string().min(1)).min(1).max(10),
  summary: z.string().min(10).max(160),
  timeLimitMinutes: z.number().int().min(10).max(120),
});
export type QuestionFrontmatter = z.infer<typeof questionFrontmatterSchema>;

export const graphNodeSchema = z.object({
  id: kebab,
  type: componentIdSchema,
  label: z.string().min(1).max(60).optional(),
  note: z.string().min(1).max(40).optional(),
});

export const graphEdgeSchema = z.object({
  from: z.string().min(1),
  to: z.string().min(1),
  label: z.string().min(1).max(30).optional(),
  style: z.enum(["solid", "dashed"]).default("solid"),
});

export function graphSchema({ minNodes }: { minNodes: number }) {
  return z
    .object({
      title: z.string().min(1).max(80).optional(),
      direction: z.enum(["LR", "TB"]).default("LR"),
      nodes: z.array(graphNodeSchema).min(minNodes).max(22),
      edges: z.array(graphEdgeSchema).default([]),
    })
    .superRefine((g, ctx) => {
      const ids = new Set<string>();
      for (const n of g.nodes) {
        if (ids.has(n.id)) {
          ctx.addIssue({ code: "custom", message: `duplicate node id "${n.id}"` });
        }
        ids.add(n.id);
      }
      g.edges.forEach((e, i) => {
        for (const end of [e.from, e.to]) {
          if (!ids.has(end)) {
            ctx.addIssue({
              code: "custom",
              path: ["edges", i],
              message: `edge endpoint "${end}" is not a node id`,
            });
          }
        }
      });
    });
}
export type Graph = z.infer<ReturnType<typeof graphSchema>>;
export type GraphNode = z.infer<typeof graphNodeSchema>;
export type GraphEdge = z.infer<typeof graphEdgeSchema>;

export const keyPointSchema = z.object({
  id: kebab,
  title: z.string().min(3).max(90),
  description: z.string().min(10),
  weight: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  signals: z.array(componentIdSchema).default([]),
});
export type KeyPoint = z.infer<typeof keyPointSchema>;

export const keyPointsSchema = z
  .array(keyPointSchema)
  .min(6)
  .max(10)
  .superRefine((points, ctx) => {
    const ids = new Set<string>();
    for (const p of points) {
      // Gaps tied to no key point are tagged with this id, so a key point of the same id would be confused with them.
      if (p.id === GENERAL_GAP) {
        ctx.addIssue({ code: "custom", message: `key point id "${GENERAL_GAP}" is reserved (it tags interview-craft gaps)` });
      }
      if (ids.has(p.id)) ctx.addIssue({ code: "custom", message: `duplicate key point id "${p.id}"` });
      ids.add(p.id);
    }
    if (points.filter((p) => p.weight === 3).length < 3) {
      ctx.addIssue({ code: "custom", message: "needs at least 3 key points with weight 3" });
    }
  });
