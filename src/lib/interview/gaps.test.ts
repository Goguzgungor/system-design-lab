import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAttempt, finishAttempt, saveScene } from "@/lib/attempts/store";
import { saveSettings } from "@/lib/settings";
import { restoreSafeEnv } from "@/test/safe-env";
import { GAP_QUESTION_MAX, GAP_QUESTION_SHOWN_MAX, GapsBusyError, GapsConflictError, findGaps, shownQuestion } from "./gaps";
import { appendMessages } from "./store";

const SLUG = "url-shortener";
const FAKE = path.resolve(import.meta.dirname, "../evaluation/__fixtures__/fake-claude-interviewer.mjs");
const FAKE_ENV = ["CONTENT_DIR", "FAKE_RECORD", "FAKE_STRUCTURED", "FAKE_SLOW_MS", "FAKE_FAIL"];
let dir: string;
let record: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "sdl-gaps-"));
  record = path.join(dir, "record.json");
  process.env.DATA_DIR = dir;
  process.env.CONTENT_DIR = path.resolve(import.meta.dirname, "../content/__fixtures__/content");
  process.env.CLAUDE_BIN = FAKE;
  process.env.FAKE_RECORD = record;
});

afterEach(async () => {
  restoreSafeEnv();
  for (const k of FAKE_ENV) delete process.env[k];
  await fs.rm(dir, { recursive: true, force: true });
});

const recorded = async () =>
  JSON.parse(await fs.readFile(record, "utf8")) as { args: string[]; stdin: string; cwd: string };

const component = (id: string, componentId: string, label: string, x: number) => [
  { id, type: "rectangle", x, y: 0, width: 180, height: 72, customData: { componentId } },
  { id: `${id}-label`, type: "text", containerId: id, text: label, originalText: label },
];

/** An open attempt whose drawing has a client, an API and a cache (N1, N2, N3), and an old ? note. */
async function drawnAttempt(): Promise<string> {
  const { id } = await createAttempt(SLUG);
  await saveScene(SLUG, id, {
    elements: [
      ...component("client", "client", "Mobile app", 0),
      ...component("api", "service", "Shortener API", 300),
      { id: "old-note", type: "rectangle", x: 0, y: 200, width: 220, height: 60, customData: { sdlMarker: true } },
      { id: "old-note-text", type: "text", containerId: "old-note", text: "? An old question", originalText: "? An old question" },
      ...component("cache", "cache", "Redis", 600),
    ],
    appState: {},
    files: {},
  });
  return id;
}

const long = "Does your read-to-write assumption match what we agreed, and what does it do to your sizing estimate?";

describe("findGaps", () => {
  it("maps node names back to element ids, drops unknown ones, keeps longer questions whole and keeps at most 4", async () => {
    process.env.FAKE_STRUCTURED = JSON.stringify({
      markers: [
        { anchor: "N2", question: "  What happens   when this fails? " },
        { anchor: "N9", question: "How do links expire?" },
        { anchor: null, question: long },
        { anchor: "none", question: "What are the read and write rates?" },
        { anchor: "N1", question: "One too many?" },
      ],
    });
    await saveSettings({ interviewerModel: "haiku" });
    const id = await drawnAttempt();
    const { markers } = await findGaps(SLUG, id);
    expect(markers).toHaveLength(4);
    expect(markers[0]).toEqual({ anchorId: "api", question: "What happens when this fails?" });
    expect(markers[1]).toEqual({ anchorId: null, question: "How do links expire?" });
    // Asked for at most 90 characters, a longer question (here 101) is still shown whole: never cut.
    expect(long.length).toBeGreaterThan(GAP_QUESTION_MAX);
    expect(markers[2]).toEqual({ anchorId: null, question: long });
    expect(markers[3]).toEqual({ anchorId: null, question: "What are the read and write rates?" });

    // A one-off call on the interviewer's model, in its own empty folder, the old note left out.
    const call = await recorded();
    expect(call.args).toEqual(expect.arrayContaining(["--no-session-persistence", "--model", "haiku", "--json-schema"]));
    expect(call.cwd).toBe(await fs.realpath(path.join(dir, ".interviewer")));
    expect(call.stdin).toContain("- N2 [Microservice] Shortener API");
    expect(call.stdin).toContain("- N3 [Cache] Redis");
    expect(call.stdin).not.toContain("An old question");
  });

  it("cuts a question past 160 characters at a word, with an ellipsis", async () => {
    const rambling = `${"Where does a guest far from the primary write, and how long do they wait for the confirmation ".repeat(2).trim()}?`;
    process.env.FAKE_STRUCTURED = JSON.stringify({ markers: [{ anchor: "N1", question: rambling }] });
    const id = await drawnAttempt();
    const [marker] = (await findGaps(SLUG, id)).markers;
    expect(rambling.length).toBeGreaterThan(GAP_QUESTION_SHOWN_MAX);
    expect(marker.question.length).toBeLessThanOrEqual(GAP_QUESTION_SHOWN_MAX);
    expect(marker.question).toMatch(/\S…$/);
    expect(rambling.startsWith(marker.question.slice(0, -1))).toBe(true);
    // Cut between words, never in one.
    expect(rambling.slice(marker.question.length - 1)).toMatch(/^[\s,;:]/);
  });

  it("puts the interview so far in the prompt", async () => {
    process.env.FAKE_STRUCTURED = JSON.stringify({ markers: [] });
    const id = await drawnAttempt();
    await appendMessages(SLUG, id, "interview", [
      { id: "m1", role: "candidate", text: "I'll add replicas later.", at: "2026-12-19T10:00:00.000Z" },
    ]);
    expect(await findGaps(SLUG, id)).toEqual({ markers: [] });
    expect((await recorded()).stdin).toContain("I'll add replicas later.");
  });

  it("refuses a second run for the same attempt while one is running", async () => {
    process.env.FAKE_STRUCTURED = JSON.stringify({ markers: [] });
    process.env.FAKE_SLOW_MS = "300";
    const id = await drawnAttempt();
    const first = findGaps(SLUG, id);
    await vi.waitFor(() => fs.stat(record), { timeout: 10_000 });
    await expect(findGaps(SLUG, id)).rejects.toBeInstanceOf(GapsBusyError);
    await expect(first).resolves.toEqual({ markers: [] });
    // Free again once it is done.
    delete process.env.FAKE_SLOW_MS;
    await expect(findGaps(SLUG, id)).resolves.toEqual({ markers: [] });
  });

  it("refuses a finished attempt (409) without calling the CLI", async () => {
    const id = await drawnAttempt();
    await finishAttempt(SLUG, id, 600);
    const run = findGaps(SLUG, id);
    await expect(run).rejects.toBeInstanceOf(GapsConflictError);
    await expect(run).rejects.not.toBeInstanceOf(GapsBusyError);
    await expect(fs.stat(record)).rejects.toThrow();
  });

  it("passes on why the CLI failed, and frees the attempt for a retry", async () => {
    process.env.FAKE_FAIL = "1";
    const id = await drawnAttempt();
    await expect(findGaps(SLUG, id)).rejects.toThrow(/Please run \/login/);
    delete process.env.FAKE_FAIL;
    process.env.FAKE_STRUCTURED = JSON.stringify({ markers: [] });
    await expect(findGaps(SLUG, id)).resolves.toEqual({ markers: [] });
  });

  it("rejects an answer of the wrong shape", async () => {
    process.env.FAKE_STRUCTURED = JSON.stringify({ gaps: ["no markers here"] });
    const id = await drawnAttempt();
    await expect(findGaps(SLUG, id)).rejects.toThrow(/expected format/);
  });
});

describe("shownQuestion", () => {
  it("keeps a question up to 160 characters whole, on one line", () => {
    const question = `${"x".repeat(70)} ${"y".repeat(89)}`;
    expect(question.length).toBe(GAP_QUESTION_SHOWN_MAX);
    expect(shownQuestion(question)).toBe(question);
    expect(shownQuestion("  What happens\n when   it fails? ")).toBe("What happens when it fails?");
  });

  it("past 160 characters cuts after the last whole sentence when that keeps most of the room", () => {
    const first = "You resolve to the nearest region, but there's one primary. Where do far-away guests write, and how long do they wait?";
    const question = `${first} And what happens to their booking if that region fails in the middle of it?`;
    expect(question.length).toBeGreaterThan(GAP_QUESTION_SHOWN_MAX);
    expect(shownQuestion(question)).toBe(`${first} …`);
  });

  it("cuts at the last word when no sentence ends late enough, never inside a word", () => {
    const question = `Short one? ${"word ".repeat(40).trim()}`;
    const shown = shownQuestion(question);
    expect(shown.length).toBeLessThanOrEqual(GAP_QUESTION_SHOWN_MAX);
    expect(shown).toMatch(/ word…$/);
  });

  it("cuts a single overlong word where it must", () => {
    expect(shownQuestion("x".repeat(400))).toBe(`${"x".repeat(GAP_QUESTION_SHOWN_MAX - 1)}…`);
  });
});
