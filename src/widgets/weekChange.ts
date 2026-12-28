import { type WeekData, weeklyPractice } from "./week";

/** The one change you picked in Recap, kept on this Mac. It starts as Claude's `recap.practice`. */

const STORE = "talos-week-change";

/** What you wrote for this recap. Null when you left Claude's as it was, empty when you cleared it. */
function edited(week: WeekData): string | null {
  try {
    const stored = JSON.parse(localStorage.getItem(STORE) ?? "null") as { week: string; text: string } | null;
    return stored?.week === week.period.start ? stored.text : null;
  } catch {
    return null;
  }
}

export const weekChange = (week: WeekData): string => (edited(week) ?? week.recap?.practice ?? "").trim();

export function saveWeekChange(week: WeekData, text: string) {
  try {
    localStorage.setItem(STORE, JSON.stringify({ week: week.period.start, text }));
  } catch (e) {
    console.error("saving the change to try:", e);
  }
}

/** For the Theme widget: yours if you wrote one, or the week's practice. */
export const practiceNow = (week: WeekData | null): string | null => (week && edited(week) !== null ? weekChange(week) || null : weeklyPractice(week));
