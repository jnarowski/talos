import { describe, expect, it, vi } from "vitest";
import { icons } from "lucide-react";
import { applyAction, completeHabits, fetchGrid, fetchHerds, completedDays, dayKey, fetchHabits, type Habit, habitColor, habitIcon, isDone, isDue, logFocusSession, sendAction, viewDays, weekLevels, weekOf, weeklyGoal } from "./habitherd";
import { httpJson, httpText } from "../sdk/http";

vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn() }));
vi.mock("../sdk/http", () => ({ httpJson: vi.fn(), httpText: vi.fn() }));

const habit = (over: Partial<Habit> = {}): Habit => ({
  id: "h1",
  name: "Run",
  icon: "biceps-flexed",
  color: "blue",
  currentStreak: 0,
  trackingMode: "BOOLEAN",
  dailyTarget: null,
  scheduleType: "DAILY",
  scheduleDays: [],
  scheduleTimesPerWeek: null,
  completionCounts: {},
  completionNotes: {},
  ...over,
});

const thursday = new Date(2026, 10, 5, 22, 30);
const sunday = new Date(2026, 10, 8);

describe("dayKey", () => {
  it("uses the local day", () => {
    expect(dayKey(new Date(2026, 10, 5, 23, 59))).toBe("2026-11-05");
    expect(dayKey(new Date(2026, 0, 1, 0, 0))).toBe("2026-01-01");
  });
});

describe("viewDays", () => {
  it("covers one day for today", () => {
    expect(viewDays("today", thursday).map(dayKey)).toEqual(["2026-11-05"]);
  });

  it("runs weeks Monday to Sunday", () => {
    const days = viewDays("week", thursday).map(dayKey);
    expect([days[0], days[6], days.length]).toEqual(["2026-11-02", "2026-11-08", 7]);
  });

  it("keeps Sunday in the week that just ended", () => {
    expect(dayKey(viewDays("week", sunday)[0])).toBe("2026-11-02");
  });

  it("crosses month boundaries", () => {
    const days = viewDays("week", new Date(2026, 11, 31)).map(dayKey);
    expect([days[0], days[6]]).toEqual(["2026-12-28", "2027-01-03"]);
  });

  it("covers the whole month", () => {
    expect(viewDays("month", thursday).length).toBe(30);
    expect(viewDays("month", new Date(2028, 1, 10)).length).toBe(29);
  });
});

describe("schedules", () => {
  const cases: [Partial<Habit>, number, boolean, boolean][] = [
    [{ scheduleType: "DAILY" }, 7, true, true],
    [{ scheduleType: "WEEKDAYS" }, 5, true, false],
    [{ scheduleType: "SPECIFIC_DAYS", scheduleDays: [0, 2] }, 2, false, true],
    [{ scheduleType: "X_PER_WEEK", scheduleTimesPerWeek: 3 }, 3, true, true],
  ];

  it.each(cases)("%o", (over, goal, dueThursday, dueSunday) => {
    expect(weeklyGoal(habit(over))).toBe(goal);
    expect(isDue(habit(over), thursday)).toBe(dueThursday);
    expect(isDue(habit(over), sunday)).toBe(dueSunday);
  });
});

describe("progress", () => {
  const counted = habit({ trackingMode: "COUNT", dailyTarget: 3, completionCounts: { "2026-11-02": 1, "2026-11-03": 3 } });

  it("needs the daily target to be done", () => {
    expect(isDone(counted, "2026-11-02")).toBe(false);
    expect(isDone(counted, "2026-11-03")).toBe(true);
  });

  it("needs one completion without a target", () => {
    expect(isDone(habit({ trackingMode: "COUNT" }), "2026-11-02")).toBe(false);
    expect(isDone(habit({ trackingMode: "COUNT", completionCounts: { "2026-11-02": 1 } }), "2026-11-02")).toBe(true);
  });

  it("counts days below the target toward the week, as HabitHerd does", () => {
    expect(completedDays(counted, viewDays("week", thursday))).toBe(2);
  });

  it("ignores completions outside the view", () => {
    // The grid returns 20 weeks of history before the requested range.
    expect(completedDays(habit({ completionCounts: { "2026-10-26": 1 } }), viewDays("week", thursday))).toBe(0);
  });
});

describe("weekLevels", () => {
  /** A habit needing one day a week, completed on the Monday `weeksAgo` of the Thursday above. */
  const doneWeeksAgo = (...weeksAgo: number[]) =>
    habit({
      scheduleType: "X_PER_WEEK",
      scheduleTimesPerWeek: 1,
      completionCounts: Object.fromEntries(weeksAgo.map((w) => [dayKey(new Date(2026, 10, 2 - w * 7)), 1])),
    });
  const level = (h: Habit) => weekLevels(h, viewDays("week", thursday), thursday).get(weekOf(thursday));

  it("starts at 0", () => {
    expect(level(doneWeeksAgo())).toBe(0);
  });

  it("rises with each met week and stops at 4", () => {
    expect(level(doneWeeksAgo(1, 2))).toBe(2);
    expect(level(doneWeeksAgo(1, 2, 3, 4, 5, 6))).toBe(4);
  });

  it("drops one level for a missed week, without resetting", () => {
    expect(level(doneWeeksAgo(2, 3, 4))).toBe(2);
    expect(level(doneWeeksAgo(3, 4, 5))).toBe(1);
  });

  it("never drops below 0", () => {
    expect(level(doneWeeksAgo(8))).toBe(0);
  });

  it("doesn't penalize the unfinished week, but rewards a met goal", () => {
    expect(level(doneWeeksAgo(1))).toBe(1);
    expect(level(doneWeeksAgo(0, 1))).toBe(2);
  });

  it("gives earlier weeks their own level", () => {
    const levels = weekLevels(doneWeeksAgo(1, 2), viewDays("month", thursday), thursday);
    expect(levels.get("2026-10-19")).toBe(1);
    expect(levels.get("2026-10-26")).toBe(2);
  });
});

describe("habitColor", () => {
  it("darkens with level", () => {
    expect(habitColor("blue", 0)).toBe("#bfdbfe");
    expect(habitColor("blue", 4)).toBe("#1e40af");
  });

  it("falls back for unknown colors", () => {
    expect(habitColor(null, 2)).toBe("var(--primary)");
    expect(habitColor("mauve", 2)).toBe("var(--primary)");
  });
});

describe("habitIcon", () => {
  it("finds icons by HabitHerd's names", () => {
    expect(habitIcon("biceps-flexed")).toBe(icons.BicepsFlexed);
    expect(habitIcon("flame-kindling")).toBe(icons.FlameKindling);
    expect(habitIcon("eye")).toBe(icons.Eye);
    expect(habitIcon("home")).toBe(icons.House);
  });

  it("falls back for missing and unknown icons", () => {
    expect(habitIcon(null)).toBe(icons.Check);
    expect(habitIcon("not-an-icon")).toBe(icons.Check);
  });
});

describe("applyAction", () => {
  const date = "2026-11-05";
  const done = habit({ completionCounts: { [date]: 2 }, completionNotes: { [date]: "Felt good" } });

  it("toggles on and off", () => {
    expect(applyAction(habit(), date, "toggle").completionCounts[date]).toBe(1);
    expect(applyAction(done, date, "toggle").completionCounts[date]).toBeUndefined();
  });

  it("changes the count", () => {
    expect(applyAction(done, date, "increment").completionCounts[date]).toBe(3);
    expect(applyAction(done, date, "decrement").completionCounts[date]).toBe(1);
  });

  it("drops the note with the completion", () => {
    const cleared = applyAction(done, date, "clear");
    expect(cleared.completionCounts).toEqual({});
    expect(cleared.completionNotes).toEqual({});
    expect(applyAction(habit({ completionCounts: { [date]: 1 }, completionNotes: { [date]: "x" } }), date, "decrement").completionNotes).toEqual({});
  });

  it("sets and removes notes", () => {
    expect(applyAction(done, date, "update-note", "  New  ").completionNotes[date]).toBe("New");
    expect(applyAction(done, date, "update-note", "  ").completionNotes).toEqual({});
  });
});

describe("api", () => {
  it("reads the grid with the key placeholder and no cache", async () => {
    vi.mocked(httpJson).mockResolvedValue({ data: [habit()] });
    expect(await fetchHabits("2026-11-02", "2026-11-08")).toHaveLength(1);
    expect(httpJson).toHaveBeenCalledWith("https://app.habitherd.com/api/habits/grid?from=2026-11-02&to=2026-11-08", {
      headers: { "x-api-key": "env:HABITHERD_API_KEY" },
      cacheSec: 0,
    });
  });

  it("completes habits without undoing ones already done", async () => {
    const date = "2026-11-05";
    vi.mocked(httpText).mockClear();
    vi.mocked(httpJson).mockResolvedValue({
      data: [
        habit({ id: "open" }),
        habit({ id: "done", completionCounts: { [date]: 1 } }),
        habit({ id: "counted", trackingMode: "COUNT", dailyTarget: 3, completionCounts: { [date]: 1 } }),
        habit({ id: "other" }),
      ],
    });
    await completeHabits(["open", "done", "counted", "gone"], date);
    const sent = vi.mocked(httpText).mock.calls.map(([url, opts]) => [url.split("/")[5], JSON.parse(opts!.body!).action]);
    expect(sent).toEqual([["open", "toggle"], ["counted", "increment"]]);
  });

  it("logs a focus session by creating then completing it", async () => {
    vi.mocked(httpText).mockReset();
    vi.mocked(httpJson).mockResolvedValue({ data: { id: "f1" } });
    await logFocusSession(1_500_000);
    expect(httpJson).toHaveBeenLastCalledWith("https://app.habitherd.com/api/focus", expect.objectContaining({ method: "POST", body: '{"durationMs":1500000}' }));
    expect(httpText).toHaveBeenCalledTimes(1);
    expect(httpText).toHaveBeenCalledWith("https://app.habitherd.com/api/focus/f1", expect.objectContaining({ method: "PATCH", body: '{"status":"COMPLETED"}' }));
  });

  it("removes a focus session it couldn't complete", async () => {
    vi.mocked(httpText).mockReset();
    vi.mocked(httpJson).mockResolvedValue({ data: { id: "f1" } });
    vi.mocked(httpText).mockRejectedValueOnce(new Error("HTTP 500")).mockResolvedValueOnce("");
    await expect(logFocusSession(1_500_000)).rejects.toThrow("HTTP 500");
    expect(httpText).toHaveBeenLastCalledWith("https://app.habitherd.com/api/focus/f1", expect.objectContaining({ method: "DELETE" }));
  });

  it("posts actions as JSON", async () => {
    await sendAction("h1", "2026-11-05", "update-note", "Hi");
    expect(httpText).toHaveBeenCalledWith("https://app.habitherd.com/api/habits/h1/completions", {
      method: "POST",
      headers: { "x-api-key": "env:HABITHERD_API_KEY", "Content-Type": "application/json" },
      body: JSON.stringify({ date: "2026-11-05", action: "update-note", note: "Hi" }),
    });
  });
});

describe("herd grid", () => {
  const herds = { data: [{ id: "new", name: "Work" }, { id: "old", name: "Home" }] };
  const team = { data: { members: [{ userId: "me", name: "Me", image: null, isCurrentUser: true, habits: [habit()] }, { userId: "u2", name: "Sam", image: null, isCurrentUser: false, habits: [] }] } };

  it("lists herds for the settings form", async () => {
    vi.mocked(httpJson).mockResolvedValueOnce(herds);
    expect(await fetchHerds()).toEqual([{ value: "new", label: "Work" }, { value: "old", label: "Home" }]);
  });

  it("splits a herd's grid into mine and my teammates'", async () => {
    vi.mocked(httpJson).mockResolvedValueOnce(herds).mockResolvedValueOnce(team);
    const grid = await fetchGrid("2026-12-07", "2026-12-13", "old");
    expect(httpJson).toHaveBeenLastCalledWith("https://app.habitherd.com/api/habits/grid?from=2026-12-07&to=2026-12-13&herdId=old", expect.anything());
    expect(grid.mine).toEqual([habit()]);
    expect(grid.teammates).toEqual([{ userId: "u2", name: "Sam", image: null, habits: [] }]);
    expect(grid.herds.map((h) => h.label)).toEqual(["Work", "Home"]);
    expect(grid.herd).toBe("old");
  });

  it("falls back to the newest herd when the chosen one is gone", async () => {
    vi.mocked(httpJson).mockResolvedValueOnce(herds).mockResolvedValueOnce(team);
    expect((await fetchGrid("2026-12-07", "2026-12-13", "left")).herd).toBe("new");
  });

  it("uses the newest herd when none is chosen, and only mine for Just me", async () => {
    vi.mocked(httpJson).mockResolvedValueOnce(herds).mockResolvedValueOnce(team);
    await fetchGrid("2026-12-07", "2026-12-13", undefined);
    expect(httpJson).toHaveBeenLastCalledWith(expect.stringContaining("herdId=new"), expect.anything());
    vi.mocked(httpJson).mockResolvedValueOnce({ data: [habit()] });
    expect(await fetchGrid("2026-12-07", "2026-12-13", "none")).toEqual({ mine: [habit()], teammates: [], herds: [], herd: null });
    expect(httpJson).toHaveBeenLastCalledWith("https://app.habitherd.com/api/habits/grid?from=2026-12-07&to=2026-12-13", expect.anything());
  });
});
