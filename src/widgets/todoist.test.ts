import { describe, expect, it } from "vitest";
import { type Task, dayLabel, dayPhrase, deadlineInfo, groupTasks, labelColors, movedDue, nextDays, sidebarOrder, viewFilter, withEmptyDays } from "./todoist";

const task = (id: string, date: string | null, priority = 1): Task => ({
  id,
  content: id,
  priority,
  due: date ? { date } : null,
});

describe("dayLabel", () => {
  it("adds the year only when the day is far off", () => {
    const now = new Date(2026, 11, 26);
    expect(dayLabel("2027-01-04", now)).not.toContain("2027");
    expect(dayLabel("2027-11-08", now)).toContain("2027");
  });
});

describe("groupTasks", () => {
  const now = new Date(2026, 10, 3, 9, 0); // Tue Nov 3 2026, local

  it("orders Overdue, Today, Tomorrow, later days, No date", () => {
    const groups = groupTasks(
      [task("none", null), task("later", "2026-11-06"), task("tom", "2026-11-04"), task("today", "2026-11-03T10:00:00"), task("old", "2026-10-30")],
      now,
    );
    expect(groups.map((g) => g.label)).toEqual(["Overdue", "Today", "Tomorrow", expect.stringContaining("6"), "No date"]);
    expect(groups[0].overdue).toBe(true);
    expect(groups.map((g) => g.tasks.map((t) => t.id))).toEqual([["old"], ["today"], ["tom"], ["later"], ["none"]]);
  });

  it("sorts a day by priority, then time", () => {
    const [today] = groupTasks(
      [task("late", "2026-11-03T15:00:00"), task("early", "2026-11-03T08:00:00"), task("p1", "2026-11-03", 4)],
      now,
    );
    expect(today.tasks.map((t) => t.id)).toEqual(["p1", "early", "late"]);
  });
});

describe("viewFilter", () => {
  it("uses presets, or the custom filter for custom", () => {
    expect(viewFilter("today", "ignored")).toBe("today | overdue");
    expect(viewFilter("week", "")).toBe("overdue | 7 days");
    expect(viewFilter("custom", " #Work & p1 ")).toBe("#Work & p1");
    expect(viewFilter("bogus", "")).toBe("today | overdue");
  });
});

describe("deadlineInfo", () => {
  const now = new Date(2026, 10, 3, 9, 0);
  const withDeadline = (date: string | null): Task => ({ ...task("d", null), deadline: date ? { date } : null });

  it("flags passed and same-day deadlines", () => {
    expect(deadlineInfo(withDeadline("2026-11-02"), now)?.state).toBe("late");
    expect(deadlineInfo(withDeadline("2026-11-03"), now)).toEqual({ label: "Today", state: "soon" });
    expect(deadlineInfo(withDeadline("2026-11-04"), now)).toEqual({ label: "Tomorrow", state: "" });
    expect(deadlineInfo(withDeadline(null), now)).toBeNull();
  });
});

describe("labelColors", () => {
  it("maps Todoist color names to hex, skipping unknown ones", () => {
    expect(labelColors([{ name: "Next", color: "violet" }, { name: "Odd", color: "plaid" }])).toEqual({ Next: "#af38eb" });
  });
});

describe("rescheduling", () => {
  const now = new Date(2026, 10, 3, 9, 0); // Tue Nov 3 2026, local

  it("moves a due date, keeping time and recurrence", () => {
    expect(movedDue(null, "2026-11-05")).toEqual({ date: "2026-11-05" });
    expect(movedDue({ date: "2026-11-03", string: "Nov 3" }, "2026-11-05")).toEqual({ date: "2026-11-05" });
    expect(movedDue({ date: "2026-11-03T14:30:00", string: "Nov 3 2:30 PM" }, "2026-11-05")).toEqual({
      date: "2026-11-05T14:30:00",
    });
    expect(movedDue({ date: "2026-11-06", string: "every friday", is_recurring: true }, "2026-11-05")).toEqual({
      date: "2026-11-05",
      string: "every friday",
      is_recurring: true,
    });
  });

  it("keeps the local time for fixed-timezone (UTC) times", () => {
    const utc = new Date(2026, 10, 3, 14, 30).toISOString().replace(/\.\d{3}Z$/, "Z");
    const moved = movedDue({ date: utc, timezone: "America/Denver" }, "2026-11-05");
    expect(new Date(moved.date)).toEqual(new Date(2026, 10, 5, 14, 30));
    expect(moved.timezone).toBe("America/Denver");
  });

  it("phrases a day for quick add", () => {
    expect(dayPhrase("2026-11-03", now)).toBe("today");
    expect(dayPhrase("2026-11-04", now)).toBe("tomorrow");
    expect(dayPhrase("2026-11-06", now)).toBe("2026-11-06");
  });

  it("fills empty days among groups", () => {
    const groups = groupTasks([task("old", "2026-10-30"), task("fri", "2026-11-06")], now);
    const days = nextDays(now, 4);
    expect(days).toEqual(["2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"]);
    const filled = withEmptyDays(groups, days, now);
    expect(filled.map((g) => g.key)).toEqual(["0", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06"]);
    expect(filled.find((g) => g.key === "2026-11-06")!.tasks).toHaveLength(1);
  });
});

it("lists projects as Todoist's sidebar does", () => {
  const p = (id: string, child_order: number, extra = {}) => ({ id, name: id, child_order, ...extra });
  const shuffled = [p("agent", 5, { workspace_id: "w" }), p("talos", 5, { parent_id: "projects" }), p("work", 6), p("blog", 4, { parent_id: "projects" }), p("projects", 2), p("personal", 0), p("orphan", 9, { parent_id: "gone" })];
  expect(sidebarOrder(shuffled).map((x) => x.id)).toEqual(["personal", "projects", "blog", "talos", "work", "orphan", "agent"]);
});
