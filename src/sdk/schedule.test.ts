import { describe, expect, it } from "vitest";
import { MAX_BACKOFF_SEC, ago, isStale, nextDelaySec } from "./schedule";

describe("schedule", () => {
  it("uses the interval when healthy and backs off exponentially on failures", () => {
    expect(nextDelaySec(60, 0)).toBe(60);
    expect(nextDelaySec(60, 1)).toBe(60);
    expect(nextDelaySec(60, 2)).toBe(120);
    expect(nextDelaySec(60, 3)).toBe(240);
    expect(nextDelaySec(60, 20)).toBe(MAX_BACKOFF_SEC);
    expect(nextDelaySec(5, 2)).toBe(30); // short intervals still back off meaningfully
  });

  it("marks data stale after 3 intervals", () => {
    expect(isStale(null, 60, 0)).toBe(true);
    expect(isStale(0, 60, 180_000)).toBe(false);
    expect(isStale(0, 60, 180_001)).toBe(true);
  });

  it("formats relative times", () => {
    expect(ago(10_000)).toBe("just now");
    expect(ago(3 * 60_000)).toBe("3m ago");
    expect(ago(5 * 3_600_000)).toBe("5h ago");
  });
});
