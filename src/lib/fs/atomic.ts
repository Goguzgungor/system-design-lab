import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

export class CorruptFileError extends Error {
  constructor(
    public readonly file: string,
    cause?: unknown,
  ) {
    super(`Corrupt file: ${file}`, { cause });
    this.name = "CorruptFileError";
  }
}

/**
 * Writes to `<file>.tmp-<random>`, flushes it to disk, then renames, so readers never see a half-written
 * file, and a crash or power loss right after leaves the old file or the new one, not an empty one.
 */
export async function writeFileAtomic(file: string, data: string): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${randomBytes(6).toString("hex")}`;
  try {
    const handle = await fs.open(tmp, "w");
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (err) {
    await fs.rm(tmp, { force: true });
    throw err;
  }
}

/** Returns null when the file does not exist; throws CorruptFileError on invalid JSON. */
export async function readJson<T>(file: string): Promise<T | null> {
  let raw: string;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
  try {
    return JSON.parse(raw) as T;
  } catch (err) {
    throw new CorruptFileError(file, err);
  }
}
