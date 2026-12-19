import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";
import { randomInt } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { designElements } from "@/lib/canvas/markers";
import { CorruptFileError, readJson, writeFileAtomic } from "@/lib/fs/atomic";
import { threadFileSchema } from "@/lib/interview/schema";
import type { Thread } from "@/lib/interview/types";
import { spokeInInterview } from "@/lib/review/empty-attempt";
import type { Attempt, EvaluationSummary, NoteSection, SceneSaveBase, StoredScene } from "./types";
import { computeProgress, type QuestionProgress } from "./progress";
import { nextSceneSavedAt, sceneSavedSince } from "./scene-version";

export { CorruptFileError };

/** A scene save from a tab that missed a newer drawing another tab saved since (see `saveScene`). */
export class SceneChangedError extends Error {
  constructor(slug: string, id: string) {
    super(`The drawing of ${slug}/${id} was changed in another tab`);
    this.name = "SceneChangedError";
  }
}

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

// The data folder of the background job whose code is running, if any (see `withDataDir`).
const jobDataDir = new AsyncLocalStorage<string>();

/** `DATA_DIR`, else `./data`; inside `withDataDir`, the folder given there. */
export function getDataDir(): string {
  return jobDataDir.getStore() ?? process.env.DATA_DIR ?? path.join(process.cwd(), "data");
}

/**
 * Runs `fn` with `getDataDir()` fixed to `dir`, for everything `fn` does and starts (awaits, timers,
 * promises): a background job resolves its folder once, when it starts, and a later change to
 * `DATA_DIR` (a test's teardown) never sends its reads or writes anywhere else.
 */
export function withDataDir<T>(dir: string, fn: () => T): T {
  return jobDataDir.run(dir, fn);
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
/** `interview.json` or `debrief.json` in the attempt's folder; both are optional (see interview/store.ts). */
export const threadFile = (slug: string, id: string, thread: Thread) => path.join(attemptDir(slug, id), `${thread}.json`);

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
  return withLock(`${slug}/${id}`, fn);
}

/** Serialises making and removing a question's folder (creating an attempt, deleting the last one). */
function withQuestionLock<T>(slug: string, fn: () => Promise<T>): Promise<T> {
  return withLock(`question:${slug}`, fn);
}

async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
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
    // The evaluator counts the clarifying questions asked, so a copy keeps the ones already revealed.
    // The timer starts again: the copy is a new timed session.
    revealedClarifications: source ? [...source.revealedClarifications] : [],
    selfCheck: {},
  };
  // Once its folder exists, the question folder is no longer empty, so a delete leaves it alone.
  await withQuestionLock(slug, () => writeAttempt(attempt));
  // Only the notes, the scene and the revealed questions carry over. The copy is a new interview, so
  // `interview.json` stays behind, and with it `interview-seen.json`: it is tied to a message of that
  // conversation and would tell a check-in about the wrong work.
  if (scene) await writeFileAtomic(sceneFile(slug, attempt.id), JSON.stringify(scene));
  return attempt;
}

/** Null when there is no such attempt; throws CorruptFileError when its file isn't an attempt. */
export async function getAttempt(slug: string, id: string): Promise<Attempt | null> {
  if (!SLUG_RE.test(slug) || !isValidAttemptId(id)) return null;
  const file = attemptFile(slug, id);
  const attempt = await readJson<unknown>(file);
  if (attempt !== null && !isAttemptShape(attempt)) throw new CorruptFileError(file);
  return attempt;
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
        const attempt = await getAttempt(s, id);
        if (attempt) out.push(attempt);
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

/**
 * Whether the stored drawing has anything on it ("?" notes from Find gaps aren't part of the design); an
 * unreadable one counts as drawn (it can't be told).
 */
async function hasDrawing(slug: string, id: string): Promise<boolean> {
  let scene: StoredScene | null;
  try {
    scene = await getScene(slug, id);
  } catch (err) {
    if (err instanceof CorruptFileError) return true;
    throw err;
  }
  return designElements(scene?.elements ?? []).length > 0;
}

/**
 * Whether the candidate typed anything to the interviewer (see `spokeInInterview`); an unreadable interview
 * counts as said (it can't be told), as an unreadable drawing counts as drawn.
 */
async function spoke(slug: string, id: string): Promise<boolean> {
  let raw: unknown;
  try {
    raw = await readJson<unknown>(threadFile(slug, id, "interview"));
  } catch (err) {
    if (err instanceof CorruptFileError) return true;
    throw err;
  }
  if (raw === null) return false;
  const parsed = threadFileSchema.safeParse(raw);
  return !parsed.success || spokeInInterview(parsed.data.messages);
}

/** Finishes the attempt (once), recording whether it was empty (see `Attempt.finishedEmpty`). */
export async function finishAttempt(slug: string, id: string, elapsedSeconds: number): Promise<Attempt> {
  return withAttemptLock(slug, id, async () => {
    const attempt = await requireAttempt(slug, id);
    if (attempt.status === "finished") return attempt;
    const noNotes = Object.values(attempt.notes).every((text) => typeof text !== "string" || !text.trim());
    const finishedEmpty = noNotes && !(await hasDrawing(slug, id)) && !(await spoke(slug, id));
    const now = new Date().toISOString();
    const next: Attempt = {
      ...attempt,
      status: "finished",
      elapsedSeconds,
      finishedAt: now,
      finishedEmpty,
      updatedAt: now,
    };
    await writeAttempt(next);
    return next;
  });
}

/** Deletes the attempt's folder, and the question's folder too once no attempt is left in it. */
export async function deleteAttempt(slug: string, id: string): Promise<void> {
  const dir = attemptDir(slug, id);
  await withAttemptLock(slug, id, () => fs.rm(dir, { recursive: true, force: true }));
  // Not while an attempt of the question is being created: its folder may not be made yet.
  await withQuestionLock(slug, async () => {
    try {
      await fs.rmdir(path.dirname(dir));
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      // Other attempts are left (or the folder is already gone).
      if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "ENOENT") throw err;
    }
  });
}

export async function getScene(slug: string, id: string): Promise<StoredScene | null> {
  if (!SLUG_RE.test(slug) || !isValidAttemptId(id)) return null;
  return readJson<StoredScene>(sceneFile(slug, id));
}

/**
 * Stores the drawing and returns its new `sceneSavedAt`.
 *
 * With a `base` (what the saving tab last saw), a tab that missed a newer drawing is refused with a
 * SceneChangedError instead of putting its out-of-date drawing over it: a tab left open on the attempt
 * would otherwise save its old drawing back as soon as it is panned. A newer drawing this same tab saved
 * (a beacon, whose answer the page never sees) doesn't count. Without a base (a page from before bases
 * were sent) the save is accepted, as it always was.
 */
export async function saveScene(slug: string, id: string, scene: StoredScene, base?: SceneSaveBase): Promise<string> {
  return withAttemptLock(slug, id, async () => {
    const attempt = await requireAttempt(slug, id);
    if (attempt.status === "finished") throw new AttemptFinishedError(id);
    if (
      base &&
      sceneSavedSince(attempt.sceneSavedAt, base.baseSceneSavedAt) &&
      attempt.sceneSavedBy !== base.tabId
    ) {
      throw new SceneChangedError(slug, id);
    }
    await writeFileAtomic(sceneFile(slug, id), JSON.stringify(scene));
    // Recorded after the drawing is written: whoever reads this time and then the drawing never sees a
    // time newer than the drawing it gets (the workspace compares it with an unsaved draft).
    const sceneSavedAt = nextSceneSavedAt(attempt.sceneSavedAt, Date.now());
    await writeAttempt({ ...attempt, sceneSavedAt, sceneSavedBy: base?.tabId });
    return sceneSavedAt;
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

/** Only questions with at least one attempt appear; see `computeProgress` for what counts as solved. */
export async function getProgress(): Promise<Record<string, QuestionProgress>> {
  return computeProgress(await listAttempts());
}
