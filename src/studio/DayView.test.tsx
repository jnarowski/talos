import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DayView } from "./DayView";
import type { TaskActions } from "./TaskList";
import { type DayPlan, type PlanTask, planDay } from "./weekPlan";

const DAY = "2026-12-28";
const hours = { start: 9, end: 15, includeWeekend: false };
const task = { id: "a", title: "Staffing plan", minutes: 120, guessed: false, comments: [], place: { day: DAY, start: null } } as unknown as PlanTask;
const html = (plan: DayPlan, calendar: "ready" | "loading" = "ready") =>
  renderToStaticMarkup(
    <DayView plan={plan} calendar={calendar} past={false} dragging={false} selected={null} onDrop={() => {}} look={{ today: DAY, colors: {}, goalTitle: () => undefined } as never} actions={{ canRemove: () => true } as unknown as TaskActions} />,
  );

describe("DayView", () => {
  it("says what untimed tasks still need, next to the open time", () => {
    const text = html(planDay(DAY, [], [task], hours, new Date(`${DAY}T13:45`)));
    expect(text).toContain("2h of untimed tasks still need to fit in 1.25h");
    expect(text).toContain("1.25h open");
  });
  it("says when no open time is left, and waits for the calendar", () => {
    const late = planDay(DAY, [], [task], hours, new Date(`${DAY}T16:00`));
    expect(html(late)).toContain("2h of untimed tasks, and no open time left");
    expect(html(late, "loading")).not.toContain("untimed tasks");
  });
});
