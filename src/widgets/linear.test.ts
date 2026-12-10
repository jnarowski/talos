import { describe, expect, it } from "vitest";
import { ago, projectSlugId, updateSummary } from "./linear";

describe("projectSlugId", () => {
  it("reads the slug id from project URLs, with or without a sub-page", () => {
    expect(projectSlugId("https://linear.app/sb/project/realtime-v2-0123456789ab")).toBe("0123456789ab");
    expect(projectSlugId("https://linear.app/sb/project/realtime-v2-0123456789ab/overview")).toBe("0123456789ab");
  });
  it("rejects other Linear links", () => {
    expect(projectSlugId("https://linear.app/sb/issue/SB-1")).toBeNull();
    expect(projectSlugId("https://example.com/sb/project/x-0123456789ab")).toBeNull();
  });
});

describe("updateSummary", () => {
  it("returns the first line of text, skipping headings and markers", () => {
    expect(updateSummary("\n## Summary\n- shipped it")).toBe("shipped it");
    expect(updateSummary("## Only a heading")).toBe("Only a heading");
    expect(updateSummary("- shipped it")).toBe("shipped it");
    expect(updateSummary("")).toBe("");
  });
});

describe("ago", () => {
  const now = new Date("2026-01-10T12:00:00Z");
  it("formats recent times compactly", () => {
    expect(ago("2026-01-10T11:59:30Z", now)).toBe("just now");
    expect(ago("2026-01-10T11:15:00Z", now)).toBe("45m ago");
    expect(ago("2026-01-10T07:00:00Z", now)).toBe("5h ago");
    expect(ago("2026-01-08T12:00:00Z", now)).toBe("2d ago");
  });
});
