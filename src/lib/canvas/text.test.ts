import { describe, expect, it } from "vitest";
import { LINE_HEIGHT, textWidth, wrapText } from "./text";

describe("textWidth", () => {
  it("adds up Excalifont advances and scales with the font size", () => {
    expect(textWidth("", 16)).toBe(0);
    expect(textWidth("API Gateway", 16)).toBeCloseTo(105, 0);
    expect(textWidth("API Gateway", 32)).toBeCloseTo(2 * textWidth("API Gateway", 16));
  });

  it("assumes a full em for characters outside the measured set", () => {
    expect(textWidth("→", 16)).toBe(16);
  });
});

describe("wrapText", () => {
  it("wraps between words so no line is wider than the limit", () => {
    const t = wrapText("Kafka: profile-updates, swipes, matches", 16, 126);
    const lines = t.text.split("\n");
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(" ")).toBe("Kafka: profile-updates, swipes, matches");
    for (const line of lines) expect(textWidth(line, 16)).toBeLessThanOrEqual(126);
    expect(t.width).toBe(Math.max(...lines.map((l) => textWidth(l, 16))));
    expect(t.height).toBe(lines.length * 16 * LINE_HEIGHT);
  });

  it("keeps existing line breaks and short text as is", () => {
    expect(wrapText("Edge LB\n(L7)", 16, 126).text).toBe("Edge LB\n(L7)");
  });

  it("moves a word that does not fit to the next line whole", () => {
    expect(wrapText("Kafka: profile-updates, swipes", 16, 126).text).toBe("Kafka:\nprofile-updates,\nswipes");
  });

  it("breaks a word too wide for any line after _ - or /, never between letters", () => {
    const t = wrapText("user_conversations conns/host", 16, 110);
    expect(t.text).toBe("user_\nconversations\nconns/host");
    const single = wrapText("asynchronously", 16, 60);
    expect(single.text).toBe("asynchronously");
    expect(single.width).toBeGreaterThan(60);
  });
});
