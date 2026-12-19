import { describe, expect, it } from "vitest";
import type { NoteSection } from "@/lib/attempts/types";
import { hasChanges, workChanges, type WorkSnapshot } from "./work-changes";

const blank: Record<NoteSection, string> = { requirements: "", estimation: "", api: "", dataModel: "", deepDives: "" };
const work = (notes: Partial<Record<NoteSection, string>>, diagram = ""): WorkSnapshot => ({ notes: { ...blank, ...notes }, diagram });

const DIAGRAM = ["Components:", "- [Load Balancer] LB", "- [App Server] API", "", "Connections:", "- LB → API"].join("\n");

describe("workChanges", () => {
  it("finds nothing when the work is the same", () => {
    const same = work({ requirements: "Shorten links\nRedirect fast" }, DIAGRAM);
    const changes = workChanges(same, same);
    expect(changes).toEqual({ notes: [], diagram: { added: [], removed: [] } });
    expect(hasChanges(changes)).toBe(false);
  });

  it("lists the lines added (or changed) and removed in each note section, in order", () => {
    const before = work({ requirements: "Shorten links\nRedirect fast", api: "POST /shorten" });
    const after = work({ requirements: "Shorten links\nRedirect in under 50 ms\nCustom aliases", estimation: "100M links/month" });
    const changes = workChanges(before, after);
    expect(changes.notes).toEqual([
      { section: "requirements", added: ["Redirect in under 50 ms", "Custom aliases"], removed: ["Redirect fast"] },
      { section: "estimation", added: ["100M links/month"], removed: [] },
      { section: "api", added: [], removed: ["POST /shorten"] },
    ]);
    expect(hasChanges(changes)).toBe(true);
  });

  it("ignores blank lines, surrounding spaces and lines that only moved", () => {
    const before = work({ deepDives: "Cache hot links\nShard by code" });
    const after = work({ deepDives: "  Shard by code\n\n\nCache hot links  " });
    expect(hasChanges(workChanges(before, after))).toBe(false);
  });

  it("counts a repeated line once per time it is written", () => {
    const before = work({ api: "GET /{code}" });
    const after = work({ api: "GET /{code}\nGET /{code}" });
    expect(workChanges(before, after).notes).toEqual([{ section: "api", added: ["GET /{code}"], removed: [] }]);
  });

  it("lists the diagram's components and connections added and removed, without its headings", () => {
    const after = ["Components:", "- [Load Balancer] LB", "- [App Server] API", "- [Cache] Redis", "", "Connections:", "- LB → API", "- API → Redis (reads)"].join("\n");
    expect(workChanges(work({}, DIAGRAM), work({}, after)).diagram).toEqual({
      added: ["- [Cache] Redis", "- API → Redis (reads)"],
      removed: [],
    });
    expect(workChanges(work({}, after), work({}, "")).diagram).toEqual({
      added: [],
      removed: ["- [Load Balancer] LB", "- [App Server] API", "- [Cache] Redis", "- LB → API", "- API → Redis (reads)"],
    });
  });

  it("does not count the diagram's placeholders as content", () => {
    const empty = ["Components:", "- (none)", "", "Connections:", "- (none)"].join("\n");
    const first = ["Components:", "- [Client] App", "", "Connections:", "- (none)"].join("\n");
    expect(workChanges(work({}, empty), work({}, first)).diagram).toEqual({ added: ["- [Client] App"], removed: [] });
    expect(hasChanges(workChanges(work({}, ""), work({}, empty)))).toBe(false);
  });
});
