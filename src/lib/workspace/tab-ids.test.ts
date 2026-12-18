import { afterEach, describe, expect, it } from "vitest";
import { createTabIdRegistry, type TabIdRegistry } from "./tab-ids";

// Each registry stands for one open tab; they talk over a BroadcastChannel, as tabs of one site do.
let open: TabIdRegistry[] = [];
let channelCount = 0;

function tabs(count: number): TabIdRegistry[] {
  const name = `test-tab-ids-${++channelCount}`;
  const created = Array.from({ length: count }, () => createTabIdRegistry(name, 50));
  open.push(...created);
  return created;
}

afterEach(() => {
  open.forEach((registry) => registry.close());
  open = [];
});

describe("tab id registry", () => {
  it("finds an id free when no open tab holds it (the tab that wrote it was reloaded)", async () => {
    const [reloaded] = tabs(1);
    await expect(reloaded.isFree("tab-a")).resolves.toBe(true);
  });

  it("finds an id taken while another open tab holds it (a duplicated tab)", async () => {
    const [original, duplicate] = tabs(2);
    original.hold("tab-a");
    await expect(duplicate.isFree("tab-a")).resolves.toBe(false);
    await expect(duplicate.isFree("tab-b")).resolves.toBe(true);
  });

  it("finds an id free again once the tab holding it is gone", async () => {
    const [original, duplicate] = tabs(2);
    original.hold("tab-a");
    original.close();
    await expect(duplicate.isFree("tab-a")).resolves.toBe(true);
  });

  it("counts ids held in the same tab as taken", async () => {
    const [tab] = tabs(1);
    tab.hold("tab-a");
    await expect(tab.isFree("tab-a")).resolves.toBe(false);
  });
});
