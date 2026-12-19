import fs from "node:fs";
import path from "node:path";
import matter from "gray-matter";
import { describe, expect, it } from "vitest";
import { COMPONENT_IDS, type ComponentId } from "@/lib/content/constants";
import { COMPONENT_ICONS } from "./component-icons";

// The generated icon data (npm run icons:gen) against the real component cards.
const dir = path.resolve(import.meta.dirname, "../../../content/components");
const cards = fs
  .readdirSync(dir)
  .filter((f) => f.endsWith(".md") && !f.startsWith("_"))
  .map((f) => matter(fs.readFileSync(path.join(dir, f), "utf8")).data as { id: ComponentId; icon: string });

describe("COMPONENT_ICONS", () => {
  it("has an icon for exactly the fixed components", () => {
    expect(new Set(Object.keys(COMPONENT_ICONS))).toEqual(new Set(COMPONENT_IDS));
  });

  it.each(cards.map((card) => [card.id, card.icon]))("carries %s's card icon (%s)", (id, icon) => {
    expect(COMPONENT_ICONS[id as ComponentId].name).toBe(icon);
  });

  it("has drawing data for every icon, without React keys", () => {
    for (const { node } of Object.values(COMPONENT_ICONS)) {
      expect(node.length).toBeGreaterThan(0);
      for (const [tag, attrs] of node) {
        expect(tag).toMatch(/^[a-z]+$/);
        expect(Object.keys(attrs).length).toBeGreaterThan(0);
        expect(attrs).not.toHaveProperty("key");
      }
    }
  });

  it("gives every component its own icon", () => {
    const names = Object.values(COMPONENT_ICONS).map((icon) => icon.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
