// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demoWeek from "../../demo/fixtures/week.json";
import type { Task } from "../widgets/todoist";
import { type WeekData, parseWeek } from "../widgets/week";
import { practiceNow } from "../widgets/weekChange";
import RecapView from "./RecapView";
import { changeToTry } from "./planClaude";
import { onStoreEdited, readStore } from "./planStore";
import { doneOutsideGoals, goalRows, goalsHeadline, quarterWeeks } from "./recapUtils";
import { hasPlanChanges } from "./weekPlan";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NEXT = "2027-02-22";
const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: { date: "2027-02-17" }, labels: [], project_id: "p", ...extra });
let active: Task[] = [];
let completed: Task[] | Error = [];
let failTasks = false;
vi.mock("../widgets/todoist", async (original) => ({
  ...(await original<typeof import("../widgets/todoist")>()),
  fetchTasks: async () => {
    if (failTasks) throw new Error("offline");
    return active;
  },
  fetchProjects: async () => [{ id: "p", name: "Home" }, { id: "q", name: "Quarterly Focus" }],
  fetchSections: async () => [{ id: "s", project_id: "q", name: "Get stronger" }],
  fetchCompleted: async () => {
    if (completed instanceof Error) throw completed;
    return completed;
  },
}));

const week = (change: (w: WeekData) => void = () => {}): WeekData => {
  const w = structuredClone(parseWeek(JSON.stringify(demoWeek))!);
  change(w);
  return w;
};

let root: Root;
let host: HTMLElement;
const onPlan = vi.fn();
async function show(w = week(), personalHidden = false, onPersonalHiddenChange = () => {}) {
  await act(async () => root.render(<RecapView week={w} personalHidden={personalHidden} onPersonalHiddenChange={onPersonalHiddenChange} onPlan={onPlan} />));
  await act(async () => {});
}
const text = () => host.textContent!;
const button = (label: string, within: string) => [...host.querySelectorAll(`${within} button`)].find((b) => b.textContent === label) as HTMLButtonElement;
const press = (label: string, within: string) => act(async () => button(label, within).click());
const draft = () => readStore(NEXT).draft;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-02-19T15:30:00") });
  localStorage.clear();
  onPlan.mockClear();
  active = [];
  completed = [];
  failTasks = false;
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("the quarter", () => {
  it("has the weeks whose Friday falls in it", () => {
    const q4 = quarterWeeks("2026-12-21");
    expect([q4[0], q4[q4.length - 1], q4.length]).toEqual(["2026-09-28", "2026-12-21", 13]);
    // Friday is January 1.
    expect(quarterWeeks("2026-12-28")[0]).toBe("2026-12-28");
  });
  it("says what each goal got, and how long a quiet one has been quiet", () => {
    const w = week((x) => {
      x.goals![1].win = null;
      x.goals![2].win = null;
    });
    const rows = goalRows(w, quarterWeeks(w.period.start));
    expect(rows.map((r) => [r.state, r.line])).toEqual([
      ["moved", w.goals![0].win],
      ["moved", w.recap!.moved[1].detail],
      ["moved", `${w.goals![2].weeks[4].actions[0].title}, and 2 more`],
      ["quiet", "Nothing for three weeks"],
    ]);
    expect(rows[3].counts).toEqual([1, 2, 1, 2, 1, 0, 0, 0, null, null, null, null, null]);
    expect(goalsHeadline(rows)).toBe("Three of your four goals moved");
  });
  it("doesn't count a paused goal, or call one quiet that never started", () => {
    const w = week((x) => {
      x.goals = [x.goals![0], { ...x.goals![3], health: "paused" }];
    });
    const rows = goalRows(w, quarterWeeks(w.period.start));
    expect(rows[1].line).toBe("Paused");
    expect(goalsHeadline(rows)).toBe("Your goal moved");
    w.goals = [{ ...w.goals![1], health: null, weeks: [] }];
    expect(goalRows(w, quarterWeeks(w.period.start))[0].line).toBe("Nothing yet this quarter");
  });
});

describe("what's done", () => {
  it("lists other finished tasks once, without suggestions you answered", async () => {
    completed = [task("x1", { content: "Book the dentist" }), task("x2", { labels: ["approved"] }), task("t4"), task("x3", { labels: ["dismissed"] })];
    const w = week();
    expect(doneOutsideGoals(completed, goalRows(w, quarterWeeks(w.period.start))).map((t) => t.id)).toEqual(["x1"]);
    await show(w);
    expect(text()).toContain("1 more thing done outside your goals.");
    expect(text()).not.toContain("Book the dentist");
    await press("See all 12", ".recap-done");
    expect(text()).toContain("Book the dentist");
  });
  it("still shows the goals when Todoist doesn't answer", async () => {
    completed = new Error("offline");
    await show();
    expect(text()).toContain("Couldn’t load what else you finished: offline");
    expect(text()).toContain("See all 11");
  });
});

describe("journal", () => {
  it("shows one note and keeps the rest a click away", async () => {
    const w = week();
    await show(w);
    const [first, second] = w.personal!.shifts as { text: string }[];
    expect(text()).toContain(first.text);
    expect(text()).not.toContain(second.text);
    await press("3 more", ".recap-journal");
    expect(text()).toContain(second.text);
  });
  it("takes everything personal off the page when hidden", async () => {
    const w = week((x) => (x.personal!.insight = { title: "You slept better", detail: "On run days." }));
    await show(w);
    expect(text()).toContain("You slept better");
    expect(text()).not.toContain(w.recap!.insight!.title);
    await show(w, true);
    expect(text()).not.toContain((w.personal!.shifts as { text: string }[])[0].text);
    expect(text()).not.toContain("You slept better");
    expect(text()).toContain(w.recap!.insight!.title);
  });
});

describe("protected time", () => {
  const before = { week: "2027-W06", morning: 60, evening: 180, sunday: 345 };
  const now = { week: "2027-W07", morning: 15, evening: 0, sunday: 60 };
  const showWeeks = (weeks: (typeof now)[]) => show(week((x) => (x.protectedTime = { title: "AI in family time", note: "All week: 40 prompts", weeks })));
  const change = () => host.querySelector(".recap-protected-change")?.textContent;

  it("shows this week's minutes, the change, the trend and the note", async () => {
    await showWeeks([before, now]);
    const section = host.querySelector(".recap-protected-time")!;
    expect(section.textContent).toContain("AI in family time");
    expect(section.textContent).toContain("1 h 15 min");
    expect(section.textContent).toContain("Mornings 15 min · Evenings 0 min · Sunday 1 h");
    expect(section.textContent).toContain("All week: 40 prompts");
    expect(section.querySelectorAll(".recap-protected-bar")).toHaveLength(2);
    expect(change()).toBe("8 h 30 min less than last week");
    await showWeeks([now, before]);
    expect(change()).toBe("8 h 30 min more than last week");
    await showWeeks([now, { ...now, week: "2027-W08" }]);
    expect(change()).toBe("Same as last week");
    await showWeeks([now]);
    expect(change()).toBeUndefined();
  });
  it("keeps the trend to 12 weeks", async () => {
    await showWeeks(Array.from({ length: 14 }, (_, i) => ({ ...now, week: `2027-W${String(i + 1).padStart(2, "0")}` })));
    const bars = host.querySelectorAll(".recap-protected-bar");
    expect(bars).toHaveLength(12);
    expect(bars[11].getAttribute("aria-label")).toBe("2027-W14: 1 h 15 min");
  });
  it("is left out when the week has none", async () => {
    await show(week((x) => delete x.protectedTime));
    expect(host.querySelector(".recap-protected-time")).toBeNull();
  });
});

describe("coaches", () => {
  it("shows each coach's score, tip, best moment and miss", async () => {
    await show();
    expect(host.querySelector(".recap-coaches h2")!.textContent).toBe("What your AI coaches saw");
    expect(host.querySelectorAll(".recap-coach-card")).toHaveLength(week().coaches!.length);
    const [coach] = week().coaches!;
    const card = host.querySelector(`[data-coach="${coach.slug}"]`)!;
    for (const part of [coach.label, `${coach.hits}/${coach.chances}`, coach.tip!, coach.best!, coach.miss!]) {
      expect(card.textContent).toContain(part);
    }
    expect(card.querySelector('[aria-label="Trending up"]')).not.toBeNull();
  });
  it("lists the moments when asked", async () => {
    const [coach] = week().coaches!;
    await show();
    const moments = () => host.querySelectorAll(`[data-coach="${coach.slug}"] .recap-coach-moment`);
    expect(moments()).toHaveLength(0);
    await press("See 4 moments", `[data-coach="${coach.slug}"]`);
    expect(moments()).toHaveLength(4);
  });
  it("leaves out the score when there was nothing to score", async () => {
    const [coach] = week().coaches!;
    await show(week((x) => (x.coaches = [{ ...coach, hits: 0, chances: 0, moments: [] }])));
    const card = host.querySelector(".recap-coach-card")!;
    expect(card.textContent).not.toContain("0/0");
    expect(card.textContent).toContain(coach.best!);
    expect(card.querySelector("button")).toBeNull();
  });
});

describe("before next week", () => {
  const bare = () => week((x) => (x.recap!.suggestion = null));
  it("lists what was due and isn't done", async () => {
    active = [
      task("a", { section_id: "s", project_id: "q" }),
      task("early", { due: { date: "2027-02-12" } }),
      task("sunday", { due: { date: "2027-02-21" } }),
      task("daily", { due: { date: "2027-02-18", is_recurring: true } }),
      task("idea", { labels: ["suggested"] }),
      task("none", { due: null }),
    ];
    await show(bare());
    expect([...host.querySelectorAll("[data-left]")].map((e) => e.getAttribute("data-left"))).toEqual(["a"]);
    expect(text()).toContain("One task didn’t get done.");
    expect(host.querySelector('[data-left="a"]')!.textContent).toContain("Get stronger");
  });
  it("puts each choice in the unsaved plan, and takes it back", async () => {
    active = [task("a"), task("b"), task("c")];
    const edited = vi.fn();
    const stop = onStoreEdited(edited);
    await show(bare());
    expect(text()).toContain("3 still to decide");
    await press("Next week", '[data-left="a"]');
    await press("Backlog", '[data-left="b"]');
    await press("Drop", '[data-left="c"]');
    expect(draft().places).toEqual({ a: { day: "2027-02-26", start: null }, b: { day: null, start: null } });
    expect(draft().outcomes).toEqual({ c: "deleted" });
    // Claude only drafts a week nobody has started on.
    expect(hasPlanChanges(draft())).toBe(false);
    expect(text()).toContain("All decided.");
    expect(edited).toHaveBeenCalledTimes(3);
    await press("Backlog", '[data-left="c"]');
    expect(draft().outcomes).toEqual({});
    await press("Next week", '[data-left="a"]');
    expect(draft().places.a).toBeUndefined();
    expect(text()).toContain("1 still to decide");
    stop();
  });
  it("adds the suggested task, or remembers you said not now", async () => {
    await show();
    await press("Add to next week", '[data-left="suggestion"]');
    const [added] = Object.values(draft().added);
    expect(added).toMatchObject({ title: "Read for 30 minutes", goalId: "read-more-books" });
    expect(draft().places[added.id].day).toBe("2027-02-26");
    expect(draft().minutes[added.id].value).toBe(30);
    await press("Not now", '[data-left="suggestion"]');
    expect(draft()).toMatchObject({ added: {}, places: {}, minutes: {} });
    expect(readStore(NEXT).notNow).toEqual(["Read for 30 minutes"]);
    active = [task("made", { content: "Read for 30 minutes", due: null })];
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(host.querySelector('[data-left="suggestion"]')).toBeNull();
  });
  it("says when tasks didn't load, and tries again", async () => {
    failTasks = true;
    await show(bare());
    expect(text()).toContain("Couldn’t load your tasks: offline");
    failTasks = false;
    await press("Try again", ".recap-left");
    expect(text()).toContain("Nothing due this week is left over.");
  });
  it("goes to Plan", async () => {
    await show();
    await press("Plan next week", ".recap-next");
    expect(onPlan).toHaveBeenCalled();
  });
});

describe("one change to try", () => {
  const type = (value: string) =>
    act(async () => {
      const box = host.querySelector("textarea")!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(box, value);
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
  it("starts as Claude's, and yours goes to Plan and the Theme widget", async () => {
    const w = week();
    await show(w);
    expect(host.querySelector("textarea")!.value).toBe(w.recap!.practice);
    await type("Walk first");
    expect(changeToTry(w, NEXT)).toBe("Walk first");
    expect(practiceNow(w)).toBe("Walk first");
    // Only the week it's for.
    expect(changeToTry(w, "2027-03-01")).toBe("");
    await type("");
    expect(changeToTry(w, NEXT)).toBe("");
    expect(practiceNow(w)).toBeNull();
  });
});

it("copes with a week that has no recap, goals, coaches or journal", async () => {
  await show(week((x) => {
    x.recap = null;
    x.goals = x.effortByWeek = x.coaches = undefined;
    x.personal = null;
  }));
  expect(text()).toContain("No recap written for this week yet");
  expect(host.querySelectorAll(".recap-goals, .recap-journal, .recap-insight, .recap-coaches")).toHaveLength(0);
});
