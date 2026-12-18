import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CorruptFileError, readJson, writeFileAtomic } from "./atomic";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-atomic-"));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

describe("writeFileAtomic", () => {
  it("writes the file (creating its folder) and leaves no temporary file", async () => {
    const file = path.join(dir, "a", "b.json");
    await writeFileAtomic(file, '{"x":1}');
    expect(await fs.readFile(file, "utf8")).toBe('{"x":1}');
    expect(await fs.readdir(path.dirname(file))).toEqual(["b.json"]);
  });

  it("flushes the data to disk before the rename makes it visible", async () => {
    const steps: string[] = [];
    const open = fs.open.bind(fs);
    vi.spyOn(fs, "open").mockImplementation(async (...args: Parameters<typeof fs.open>) => {
      const handle = await open(...args);
      const sync = handle.sync.bind(handle);
      const close = handle.close.bind(handle);
      handle.sync = async () => {
        steps.push("sync");
        return sync();
      };
      handle.close = async () => {
        steps.push("close");
        return close();
      };
      return handle;
    });
    const rename = fs.rename.bind(fs);
    vi.spyOn(fs, "rename").mockImplementation(async (...args: Parameters<typeof fs.rename>) => {
      steps.push("rename");
      return rename(...args);
    });

    await writeFileAtomic(path.join(dir, "f.json"), "data");
    expect(steps).toEqual(["sync", "close", "rename"]);
  });

  it("removes the temporary file when the write fails", async () => {
    vi.spyOn(fs, "rename").mockRejectedValue(new Error("disk on fire"));
    await expect(writeFileAtomic(path.join(dir, "f.json"), "data")).rejects.toThrow("disk on fire");
    expect(await fs.readdir(dir)).toEqual([]);
  });
});

describe("readJson", () => {
  it("returns null for a missing file and throws CorruptFileError for invalid JSON", async () => {
    expect(await readJson(path.join(dir, "missing.json"))).toBeNull();
    await fs.writeFile(path.join(dir, "bad.json"), "{");
    await expect(readJson(path.join(dir, "bad.json"))).rejects.toBeInstanceOf(CorruptFileError);
  });
});
