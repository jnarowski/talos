import { describe, expect, it } from "vitest";
import {
  createSnippet,
  filterSnippets,
  mergeSnippets,
  parseKnowledgeFeed,
  parseManualSnippets,
  parseRotation,
  pickSnippet,
  removeSnippet,
  rotationStep,
  skipForIndex,
  splitParagraphs,
  updateSnippet,
} from "./knowledge";

describe("parseKnowledgeFeed", () => {
  it("accepts a valid feed with optional updatedAt, sourceNote, title, and source", () => {
    const raw = JSON.stringify({
      version: 1,
      updatedAt: "2026-11-18T09:00:00-07:00",
      sourceNote: "learning/knowledge-snippets",
      snippets: [
        { id: "a", title: "Start Simple", body: "One.\n\nTwo.", source: "Book: Example" },
        { id: "b", body: "No title or source." },
      ],
    });
    expect(parseKnowledgeFeed(raw)).toEqual({
      version: 1,
      updatedAt: "2026-11-18T09:00:00-07:00",
      sourceNote: "learning/knowledge-snippets",
      snippets: [
        { id: "a", title: "Start Simple", body: "One.\n\nTwo.", source: "Book: Example" },
        { id: "b", body: "No title or source.", source: "" },
      ],
    });
  });

  it("rejects malformed JSON, bad version, duplicate IDs, invalid dates, and unknown keys", () => {
    expect(parseKnowledgeFeed(undefined)).toBeNull();
    expect(parseKnowledgeFeed("{nope")).toBeNull();
    expect(parseKnowledgeFeed(JSON.stringify({ version: 2, snippets: [] }))).toBeNull();
    expect(parseKnowledgeFeed(JSON.stringify({ version: 1, updatedAt: "2026-02-30T10:00:00Z", snippets: [] }))).toBeNull();
    expect(parseKnowledgeFeed(JSON.stringify({ version: 1, sourceNote: "", snippets: [] }))).toBeNull();
    expect(parseKnowledgeFeed(JSON.stringify({ version: 1, extra: true, snippets: [] }))).toBeNull();
    expect(
      parseKnowledgeFeed(JSON.stringify({ version: 1, snippets: [{ id: "x", body: "1" }, { id: "x", body: "2" }] })),
    ).toBeNull();
    expect(parseKnowledgeFeed(JSON.stringify({ version: 1, snippets: [{ id: "x", body: "" }] }))).toBeNull();
    expect(parseKnowledgeFeed(JSON.stringify({ version: 1, snippets: [{ id: "x", body: "ok", extra: 1 }] }))).toBeNull();
  });
});

describe("manual snippets and merging", () => {
  it("normalizes manual snippets and skips blank entries", () => {
    expect(parseManualSnippets(undefined)).toEqual([]);
    expect(
      parseManualSnippets([
        { id: "m1", title: "  Note ", body: "  Keep it small. ", source: "  Me " },
        { body: "   " },
        { body: "Generated id." },
      ]),
    ).toEqual([
      { id: "m1", title: "Note", body: "Keep it small.", source: "Me" },
      { id: "manual-2", body: "Generated id.", source: "" },
    ]);
  });

  it("merges feed and manual snippets while deduplicating by id in favor of feed", () => {
    const feed = [
      { id: "shared", body: "From feed", source: "Feed" },
      { id: "f2", body: "Second feed", source: "" },
    ];
    const manual = [
      { id: "shared", body: "From manual", source: "Manual" },
      { id: "m1", body: "Only manual", source: "Me" },
    ];
    expect(mergeSnippets(feed, manual)).toEqual([
      { id: "shared", body: "From feed", source: "Feed", origin: "feed" },
      { id: "f2", body: "Second feed", source: "", origin: "feed" },
      { id: "m1", body: "Only manual", source: "Me", origin: "manual" },
    ]);
  });

  it("creates, updates (preserving existing title), and removes snippets immutably", () => {
    const created = createSnippet("  Hello\r\n\r\nWorld  ", "  Author  ", "  Title  ", "id-1");
    expect(created).toEqual({ id: "id-1", title: "Title", body: "Hello\n\nWorld", source: "Author" });

    const updated = updateSnippet([created], "id-1", { body: "Updated body", source: "New Source" });
    expect(updated).toEqual([{ id: "id-1", title: "Title", body: "Updated body", source: "New Source" }]);
    expect(created.body).toBe("Hello\n\nWorld");

    expect(removeSnippet(updated, "id-1")).toEqual([]);
  });
});

describe("rotation and selection helpers", () => {
  it("parses rotation values with daily default", () => {
    expect(parseRotation("hourly")).toBe("hourly");
    expect(parseRotation("manual")).toBe("manual");
    expect(parseRotation("daily")).toBe("daily");
    expect(parseRotation("weekly")).toBe("daily");
    expect(parseRotation(undefined)).toBe("daily");
  });

  it("ticks daily, hourly, or stays 0 for manual", () => {
    const morning = new Date("2026-11-03T08:00");
    const evening = new Date("2026-11-03T20:00");
    const nextDay = new Date("2026-11-04T00:00");

    expect(rotationStep(evening, "daily")).toBe(rotationStep(morning, "daily"));
    expect(rotationStep(nextDay, "daily")).toBe(rotationStep(morning, "daily") + 1);
    expect(rotationStep(evening, "hourly")).toBe(rotationStep(morning, "hourly") + 12);
    expect(rotationStep(morning, "manual")).toBe(0);
    expect(rotationStep(nextDay, "manual")).toBe(0);
  });

  it("wraps positive and negative steps and handles empty lists", () => {
    const items = [
      { id: "a", body: "Alpha", source: "" },
      { id: "b", body: "Beta", source: "" },
      { id: "c", body: "Gamma", source: "" },
    ];
    expect(pickSnippet(0, [])).toBeNull();
    expect(pickSnippet(-1, items)?.index).toBe(2);
    expect(pickSnippet(4, items)?.index).toBe(1);

    const base = 20_100;
    const skip = skipForIndex(base, 2, items.length);
    expect(pickSnippet(base + skip, items)?.snippet.id).toBe("c");
    expect(pickSnippet(base + 1 + skip, items)?.snippet.id).toBe("a");
  });

  it("splits paragraphs on blank lines while keeping single newlines", () => {
    expect(splitParagraphs("Line 1\nLine 2\r\n\r\nPara 2  ")).toEqual(["Line 1\nLine 2", "Para 2"]);
  });

  it("filters by title, body, or source", () => {
    const items = [
      { id: "1", title: "Start Simple", body: "Small versions evolve.", source: "Book: Field Notes" },
      { id: "2", body: "Map is not the territory.", source: "Alfred Korzybski" },
    ];
    expect(filterSnippets(items, "simple")).toHaveLength(1);
    expect(filterSnippets(items, "territory")[0].id).toBe("2");
    expect(filterSnippets(items, "field notes")[0].id).toBe("1");
    expect(filterSnippets(items, "  ")).toHaveLength(2);
  });
});
