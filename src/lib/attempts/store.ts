import "server-only";
import { randomInt } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { CorruptFileError, readJson, writeFileAtomic } from "@/lib/fs/atomic";
import type { Attempt, EvaluationSummary, NoteSection, StoredScene } from "./types";
import { computeProgress, type QuestionProgress } from "./progress";

export { CorruptFileError };

export class AttemptNotFoundError extends Error {
  constructor(slug: string, id: string) {
    super(`Attempt not found: ${slug}/${id}`);
    this.name = "AttemptNotFoundError";
  }
}

export class AttemptFinishedError extends Error {
  constructor(id: string) {
    super(`Attempt ${id} is finished and read-only`);
    this.name = "AttemptFinishedError";
  }
}

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const ID_RE = /^\d{8}-\d{6}-[a-z0-9]{4}$/;
const ID_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

export function getDataDir(): string {
  return process.env.DATA_DIR ?? path.join(process.cwd(), "data");
}

export function isValidAttemptId(id: string): boolean {
  return ID_RE.test(id);
}

function assertSlug(slug: string): void {
  if (!SLUG_RE.test(slug)) throw new Error(`Invalid slug: ${slug}`);
}

export function newAttemptId(now: Date = new Date()): string {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const date = `${p(now.getFullYear(), 4)}${p(now.getMonth() + 1)}${p(now.getDate())}`;
  const time = `${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
  let suffix = "";
  for (let i = 0; i < 4; i++) suffix += ID_CHARS[randomInt(ID_CHARS.length)];
  return `${date}-${time}-${suffix}`;
}

/** Throws on an invalid slug or id, so no unvalidated segment reaches the filesystem. */
export function attemptDir(slug: string, id: string): string {
  assertSlug(slug);
  if (!isValidAttemptId(id)) throw new Error(`Invalid attempt id: ${id}`);
  return path.join(getDataDir(), "attempts", slug, id);
}

const attemptFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "attempt.json");
const sceneFile = (slug: string, id: string) => path.join(attemptDir(slug, id), "scene.excalidraw");

const emptyNotes = (): Attempt["notes"] => ({
  requirements: "",
  estimation: "",
  api: "",
  dataModel: "",
  deepDives: "",
});

async function writeAttempt(attempt: Attempt): Promise<void> {
  await writeFileAtomic(attemptFile(attempt.slug, attempt.id), JSON.stringify(attempt, null, 2));
}

// On globalThis, not module scope: route handlers may be bundled with their own copy of this module, and
// dev hot reloads re-run it, but there must be one lock per attempt for the whole process.
const lockHolder = globalThis as typeof globalThis & { __sdlAttemptLocks?: Map<string, Promise<void>> };
const locks = (lockHolder.__sdlAttemptLocks ??= new Map<string, Promise<void>>());

/** Serialises read-modify-write cycles per attempt (in-process; the app is a single local server). */
export async function withAttemptLock<T>(slug: string, id: string, fn: () => Promise<T>): Promise<T> {
  const key = `${slug}/${id}`;
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  locks.set(key, tail);
  try {
    return await run;
  } finally {
    if (locks.get(key) === tail) locks.delete(key);
  }
}

function isAttemptShape(a: unknown): a is Attempt {
  if (typeof a !== "object" || a === null) return false;
  const o = a as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.slug === "string" &&
    typeof o.createdAt === "string" &&
    typeof o.notes === "object" &&
    o.notes !== null
  );
}

async function requireAttempt(slug: string, id: string): Promise<Attempt> {
  const attempt = await getAttempt(slug, id);
  if (!attempt) throw new AttemptNotFoundError(slug, id);
  return attempt;
}

export async function createAttempt(
  slug: string,
  opts: { fromAttemptId?: string } = {},
): Promise<Attempt> {
  assertSlug(slug);
  const source = opts.fromAttemptId ? await requireAttempt(slug, opts.fromAttemptId) : null;
  const scene = source ? await getScene(slug, source.id) : null;
  const now = new Date();
  const attempt: Attempt = {
    id: newAttemptId(now),
    slug,
    status: "in-progress",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    elapsedSeconds: 0,
    notes: source ? { ...source.notes } : emptyNotes(),
    revealedClarifications: [],
    selfCheck: {},
  };
  await writeAttempt(attempt);
  if (scene) await writeFileAtomic(sceneFile(slug, attempt.id), JSON.stringify(scene));
  return attempt;
}

export async function getAttempt(slug: string, id: string): Promise<Attempt | null> {
  if (!SLUG_RE.test(slug) || !isValidAttemptId(id)) return null;
  return readJson<Attempt>(attemptFile(slug, id));
}

async function readDirNames(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw err;
  }
}

/** Newest first. Unreadable attempts are skipped with a warning. */
export async function listAttempts(slug?: string): Promise<Attempt[]> {
  const root = path.join(getDataDir(), "attempts");
  const slugs = slug ? (SLUG_RE.test(slug) ? [slug] : []) : await readDirNames(root);
  const out: Attempt[] = [];
  for (const s of slugs) {
    if (!SLUG_RE.test(s)) continue;
    for (const id of await readDirNames(path.join(root, s))) {
      if (!isValidAttemptId(id)) continue;
      try {
        const attempt = await readJson<Attempt>(attemptFile(s, id));
        if (!attempt) continue;
        if (!isAttemptShape(attempt)) throw new CorruptFileError(attemptFile(s, id));
        out.push(attempt);
      } catch (err) {
        console.warn(`attempts: skipping unreadable ${s}/${id}: ${(err as Error).message}`);
      }
    }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

export async function updateAttempt(
  slug: string,
  id: string,
  patch: Partial<Pick<Attempt, "elapsedSeconds" | "revealedClarifications" | "selfCheck">> & {
    notes?: Partial<Record<NoteSection, string>>;
  },
): Promise<Attempt> {
  return withAttemptLock(slug, id, async () => {
    const attempt = await requireAttempt(slug, id);
    if (attempt.status === "finished" && (patch.notes !== undefined || patch.elapsedSeconds !== undefined)) {
      throw new AttemptFinishedError(id);
    }
    const { notes, ...rest } = patch;
    const defined = Object.fromEntries(Object.entries(notes ?? {}).filter(([, v]) => v !== undefined));
    const next: Attempt = {
      ...attempt,
      ...rest,
      notes: { ...attempt.notes, ...defined },
      updatedAt: new Date().toISOString(),
    };
    await writeAttempt(next);
    return next;
  });
}

export async function finishAttempt(slug: string, id: string, elapsedSeconds: number): Promise<Attempt> {
  return withAttemptLock(slug, id, async () => {
    const attempt = await requireAttempt(slug, id);
    if (attempt.status === "finished") return attempt;
    const now = new Date().toISOString();
    const next: Attempt = { ...attempt, status: "finished", elapsedSeconds, finishedAt: now, updatedAt: now };
    await writeAttempt(next);
    return next;
  });
}

export async function deleteAttempt(slug: string, id: string): Promise<void> {
  const dir = attemptDir(slug, id);
  await withAttemptLock(slug, id, () => fs.rm(dir, { recursive: true, force: true }));
}

export async function getScene(slug: string, id: string): Promise<StoredScene | null> {
  if (!SLUG_RE.test(slug) || !isValidAttemptId(id)) return null;
  return readJson<StoredScene>(sceneFile(slug, id));
}

export async function saveScene(slug: string, id: string, scene: StoredScene): Promise<void> {
  await withAttemptLock(slug, id, async () => {
    const attempt = await requireAttempt(slug, id);
    if (attempt.status === "finished") throw new AttemptFinishedError(id);
    await writeFileAtomic(sceneFile(slug, id), JSON.stringify(scene));
    // Recorded after the drawing is written: whoever reads this time and then the drawing never sees a
    // time newer than the drawing it gets (the workspace compares it with an unsaved draft).
    await writeAttempt({ ...attempt, sceneSavedAt: new Date().toISOString() });
  });
}

export async function setEvaluationSummary(
  slug: string,
  id: string,
  summary: EvaluationSummary,
): Promise<Attempt> {
  return withAttemptLock(slug, id, async () => {
    const attempt = await requireAttempt(slug, id);
    const next: Attempt = { ...attempt, evaluation: summary, updatedAt: new Date().toISOString() };
    await writeAttempt(next);
    return next;
  });
}

export type { QuestionProgress };

/** Only questions with at least one attempt appear; solved = any finished attempt. See `computeProgress`. */
export async function getProgress(): Promise<Record<string, QuestionProgress>> {
  return computeProgress(await listAttempts());
}
