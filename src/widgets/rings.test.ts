import { describe, expect, it, vi } from "vitest";
import { httpJson } from "../sdk/http";
import { dayKey } from "./habitherd";
import { type ActivityDay, DEFAULT_GOALS, dayStatus, fetchActivity, historyStart, isClosed, progress, shiftAnchor, streak, viewDays } from "./rings";

vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn() }));
vi.mock("../sdk/http", () => ({ httpJson: vi.fn(), httpText: vi.fn() }));

const day = (date: string, closed = true): ActivityDay =>
  closed ? { date, activeCalories: 520, exerciseMinutes: 31, steps: 10200 } : { date, activeCalories: 600, exerciseMinutes: 12, steps: 12000 };
const byDate = (days: ActivityDay[]) => new Map(days.map((d) => [d.date, d]));
const sat = new Date(2026, 11, 5, 15);

describe("progress and isClosed", () => {
  it("goes by the Exercise ring", () => {
    expect(progress(day("2026-12-05"), "move", DEFAULT_GOALS)).toBeCloseTo(1.04);
    expect(isClosed(day("2026-12-05"), DEFAULT_GOALS, "exercise")).toBe(true);
    expect(isClosed(day("2026-12-05", false), DEFAULT_GOALS, "exercise")).toBe(false);
    expect(isClosed(undefined, DEFAULT_GOALS, "exercise")).toBe(false);
    expect(isClosed({ date: "2026-12-05", activeCalories: 0, exerciseMinutes: 30, steps: 0 }, DEFAULT_GOALS, "exercise")).toBe(true);
  });

  it("goes by whichever ring is the key", () => {
    const d = { date: "2026-12-05", activeCalories: 0, exerciseMinutes: 0, steps: 10000 };
    expect(isClosed(d, DEFAULT_GOALS, "steps")).toBe(true);
    expect(isClosed(d, DEFAULT_GOALS, "exercise")).toBe(false);
  });
});

describe("dayStatus", () => {
  it("leaves today pending until Exercise closes", () => {
    const today = "2026-12-05";
    expect(dayStatus("2026-12-04", today, day("2026-12-04", false), DEFAULT_GOALS, "exercise")).toBe("missed");
    expect(dayStatus(today, today, day(today, false), DEFAULT_GOALS, "exercise")).toBe("pending");
    expect(dayStatus(today, today, day(today), DEFAULT_GOALS, "exercise")).toBe("closed");
    expect(dayStatus("2026-12-06", today, undefined, DEFAULT_GOALS, "exercise")).toBe("future");
  });
});

describe("streak", () => {
  it("counts closed days back from today", () => {
    expect(streak(byDate([day("2026-12-03", false), day("2026-12-04"), day("2026-12-05")]), DEFAULT_GOALS, "exercise", sat)).toBe(2);
  });

  it("doesn't break on an open today", () => {
    expect(streak(byDate([day("2026-12-03"), day("2026-12-04"), day("2026-12-05", false)]), DEFAULT_GOALS, "exercise", sat)).toBe(2);
  });

  it("is zero after a missed yesterday", () => {
    expect(streak(byDate([day("2026-12-03"), day("2026-12-04", false)]), DEFAULT_GOALS, "exercise", sat)).toBe(0);
  });
});

describe("viewDays", () => {
  it("runs weeks Monday to Sunday", () => {
    expect(viewDays("week", sat).map(dayKey)).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  });

  it("pads a month to whole weeks", () => {
    const days = viewDays("month", sat);
    expect(days.length % 7).toBe(0);
    expect(dayKey(days[0])).toBe("2026-11-30");
    expect(dayKey(days[days.length - 1])).toBe("2027-01-03");
  });
});

describe("shiftAnchor", () => {
  it("moves by days, weeks or months", () => {
    expect(dayKey(shiftAnchor("day", sat, -1))).toBe("2026-12-04");
    expect(dayKey(shiftAnchor("week", sat, -2))).toBe("2026-11-21");
    expect(dayKey(shiftAnchor("month", sat, -1))).toBe("2026-11-01");
    expect(dayKey(shiftAnchor("month", new Date(2026, 0, 31), -1))).toBe("2025-12-01");
  });
});

describe("fetchActivity", () => {
  it("asks for the range", async () => {
    vi.mocked(httpJson).mockResolvedValue({ data: [{ ...day("2026-12-05"), heartRate: 60 }] });
    expect(await fetchActivity(historyStart(sat), sat)).toEqual([day("2026-12-05")]);
    expect(vi.mocked(httpJson).mock.calls[0][0]).toBe("https://app.habitherd.com/api/health/monthly?from=2026-10-07&to=2026-12-05");
  });
});
