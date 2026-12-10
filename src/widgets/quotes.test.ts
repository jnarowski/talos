import { describe, expect, it } from "vitest";
import { LANDSCAPES, QUOTES, QUOTE_LINES, parseQuotes, pickDaily, rotationStep } from "./quotes";

describe("rotationStep", () => {
  it("holds within a local day and ticks at midnight", () => {
    const morning = rotationStep(new Date("2026-11-03T00:00"), "daily");
    expect(rotationStep(new Date("2026-11-03T23:59"), "daily")).toBe(morning);
    expect(rotationStep(new Date("2026-11-04T00:00"), "daily")).toBe(morning + 1);
  });

  it("ticks every hour when hourly, including across midnight", () => {
    const late = rotationStep(new Date("2026-11-03T23:10"), "hourly");
    expect(rotationStep(new Date("2026-11-03T23:59"), "hourly")).toBe(late);
    expect(rotationStep(new Date("2026-11-04T00:00"), "hourly")).toBe(late + 1);
  });
});

describe("pickDaily", () => {
  it("changes both the quote and the landscape on each step", () => {
    const a = pickDaily(20_000);
    const b = pickDaily(20_001);
    expect(b.quote).not.toBe(a.quote);
    expect(b.landscape).not.toBe(a.landscape);
  });

  it.each([1, 2, 31, 32, 33, 40, 64, QUOTES.length])("reaches every landscape with each of %i quotes", (count) => {
    expect(LANDSCAPES).toHaveLength(32);
    const quotes = Array.from({ length: count }, (_, i) => ({ text: `q${i}`, author: "" }));
    const pairs = new Set<string>();
    for (let step = 0; step < count * LANDSCAPES.length; step++) {
      const { quote, landscape } = pickDaily(step, quotes);
      pairs.add(`${quote.text}|${landscape}`);
    }
    expect(pairs.size).toBe(count * LANDSCAPES.length);
  });

  it("only picks from the list it is given", () => {
    const mine = [{ text: "Mine", author: "Me" }];
    expect(pickDaily(20_000, mine).quote).toBe(mine[0]);
  });
});

describe("parseQuotes", () => {
  it("round-trips the starting list through its editable lines", () => {
    expect(parseQuotes(QUOTE_LINES)).toEqual(QUOTES);
  });

  it("splits on the last separator and allows a missing author", () => {
    expect(parseQuotes(["One — two — Me", "No author"])).toEqual([
      { text: "One — two", author: "Me" },
      { text: "No author", author: "" },
    ]);
  });

  it("falls back to the starting list when nothing is saved", () => {
    expect(parseQuotes(undefined)).toBe(QUOTES);
    expect(parseQuotes([])).toBe(QUOTES);
  });
});

describe("QUOTES", () => {
  it("are unique and all attributed", () => {
    expect(new Set(QUOTES.map((q) => q.text)).size).toBe(QUOTES.length);
    for (const q of QUOTES) {
      expect(q.text.trim()).not.toBe("");
      expect(q.author.trim()).not.toBe("");
    }
  });
});
