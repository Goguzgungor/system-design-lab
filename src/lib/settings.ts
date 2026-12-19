import "server-only";
import path from "node:path";
import { z } from "zod";
import { getDataDir } from "@/lib/attempts/store";
import { FEEDBACK_LANGUAGES } from "@/lib/evaluation/types";
import { readJson, writeFileAtomic } from "@/lib/fs/atomic";
import { CHECK_IN_FREQUENCIES } from "@/lib/interview/types";

// Passed to `claude --model`: an alias or full model name; never something that reads as a flag.
const modelName = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^(?!-)[A-Za-z0-9._:[\]-]+$/, "use a model alias or name (letters, digits, . _ : [ ] -), not starting with -");

export const settingsSchema = z.object({
  evaluatorModel: modelName,
  feedbackLanguage: z.enum(FEEDBACK_LANGUAGES),
  /** The interviewer's replies, check-ins and gap finding; the evaluation keeps its own model. */
  interviewerModel: modelName,
  checkIns: z.enum(CHECK_IN_FREQUENCIES),
});
export type Settings = z.infer<typeof settingsSchema>;

/** Body of `PUT /api/settings`: any subset of the settings, nothing else. */
export const settingsPatchSchema = z.strictObject(settingsSchema.partial().shape);

export const DEFAULT_SETTINGS: Settings = {
  evaluatorModel: "opus",
  feedbackLanguage: "en",
  interviewerModel: "sonnet",
  checkIns: "occasional",
};

const settingsFile = () => path.join(getDataDir(), "settings.json");

/** The stored settings over the defaults. A corrupt file or invalid value falls back to the default, with a warning. */
export async function getSettings(): Promise<Settings> {
  let stored: unknown;
  try {
    stored = await readJson<unknown>(settingsFile());
  } catch (err) {
    console.warn(`settings: ignoring unreadable settings.json: ${(err as Error).message}`);
    return { ...DEFAULT_SETTINGS };
  }
  if (stored === null) return { ...DEFAULT_SETTINGS };
  const raw = typeof stored === "object" && !Array.isArray(stored) ? (stored as Record<string, unknown>) : {};
  const settings = { ...DEFAULT_SETTINGS };
  const invalid: string[] = [];
  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]) {
    if (raw[key] === undefined) continue;
    const parsed = settingsSchema.shape[key].safeParse(raw[key]);
    if (parsed.success) Object.assign(settings, { [key]: parsed.data });
    else invalid.push(key);
  }
  if (invalid.length) console.warn(`settings: ignoring invalid ${invalid.join(", ")} in settings.json`);
  return settings;
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const next = settingsSchema.parse({ ...(await getSettings()), ...patch });
  await writeFileAtomic(settingsFile(), JSON.stringify(next, null, 2));
  return next;
}
