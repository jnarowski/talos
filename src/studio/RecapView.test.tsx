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
import { doneOutsideGoals, goalRows, goalsHeadline, measureStats, quarterWeeks } from "./recapUtils";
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
      for (const g of x.goals!.slice(1)) for (const wk of g.weeks) delete wk.summary;
    });
    const rows = goalRows(w, quarterWeeks(w.period.start));
    expect(rows.map((r) => [r.state, r.line])).toEqual([
      ["moved", w.goals![0].weeks[w.goals![0].weeks.length - 1].summary],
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
    expect([...host.querySelectorAll(".recap-patterns li")].map((li) => li.textContent)[0]).toContain("You slept better");
    expect(text()).toContain(w.recap!.patterns![0].title);
    await show(w, true);
    expect(text()).not.toContain((w.personal!.shifts as { text: string }[])[0].text);
    expect(text()).not.toContain("You slept better");
    expect(text()).toContain(w.recap!.patterns![0].title);
  });
});

describe("a goal over the weeks", () => {
  it("opens the earlier weeks' summaries, newest first", async () => {
    const w = week((x) => {
      const { weeks } = x.goals![0];
      weeks[weeks.length - 2].summary = "Three tenants moved.";
      weeks[weeks.length - 3].summary = "The index was rebuilt.";
    });
    await show(w);
    const goal = `[data-goal="${w.goals![0].id}"]`;
    expect(text()).not.toContain("Three tenants moved.");
    await press("Earlier weeks", goal);
    const earlier = [...host.querySelectorAll(`${goal} .recap-goal-earlier li`)].map((li) => li.textContent);
    expect(earlier).toEqual(["Week of Feb 8Three tenants moved.", "Week of Feb 1The index was rebuilt."]);
  });
});

describe("protected time", () => {
  const before = { week: "2027-W06", morning: 60, evening: 180, sunday: 345 };
  const now = { week: "2027-W07", morning: 15, evening: 0, sunday: 60 };
  const row = () => host.querySelector<HTMLElement>('[data-coach="protected-time"]');
  const showWeeks = (weeks: (typeof now)[]) => show(week((x) => (x.protectedTime = { title: "AI in family time", note: "All week: 40 prompts", weeks })));
  const change = () => host.querySelector(".recap-protected-change")?.textContent;

  it("shows this week's minutes, the change and the note, and the trend when opened", async () => {
    await showWeeks([before, now]);
    for (const part of ["AI in family time", "1 h 15 min", "All week: 40 prompts"]) expect(row()!.textContent).toContain(part);
    expect(change()).toBe("8 h 30 min less than last week");
    await act(async () => row()!.querySelector("button")!.click());
    expect(row()!.textContent).toContain("Mornings 15 min · Evenings 0 min · Sunday 1 h");
    expect(host.querySelectorAll(".recap-protected-bar")).toHaveLength(2);
    await showWeeks([now, before]);
    expect(change()).toBe("8 h 30 min more than last week");
    await showWeeks([now, { ...now, week: "2027-W08" }]);
    expect(change()).toBe("Same as last week");
    await showWeeks([now]);
    expect(change()).toBeUndefined();
  });
  it("keeps the trend to 12 weeks", async () => {
    await showWeeks(Array.from({ length: 14 }, (_, i) => ({ ...now, week: `2027-W${String(i + 1).padStart(2, "0")}` })));
    await act(async () => row()!.querySelector("button")!.click());
    const bars = host.querySelectorAll(".recap-protected-bar");
    expect(bars).toHaveLength(12);
    expect(bars[11].getAttribute("aria-label")).toBe("2027-W14: 1 h 15 min");
  });
  it("is left out when the week has none", async () => {
    await show(week((x) => delete x.protectedTime));
    expect(row()).toBeNull();
  });
});

describe("coaches", () => {
  const card = (slug: string) => host.querySelector<HTMLElement>(`[data-coach="${slug}"]`)!;
  const open = (slug: string) => act(async () => card(slug).querySelector("button")!.click());
  const base = () => week().coaches![0];

  it("leads with the level out of 10, the hits and the tip, and opens for the rest", async () => {
    const coach = { ...base(), level: { score: 7.5, name: "Multi-agent", week: 7 } };
    await show(week((x) => (x.coaches = [coach])));
    for (const part of ["7.5/10", "Level 7 · Multi-agent", `scored 7 this week · ${coach.hits}/${coach.chances} hits this week`, coach.tip!]) {
      expect(card(coach.slug).textContent).toContain(part);
    }
    expect(card(coach.slug).textContent).not.toContain(coach.miss!);
    await open(coach.slug);
    expect(card(coach.slug).textContent).toContain(coach.best!);
    expect(card(coach.slug).textContent).toContain(coach.miss!);
    expect(card(coach.slug).querySelectorAll(".recap-coach-measure")).toHaveLength(2);
  });
  it("leads with the first measure when there is no level, even in a week off", async () => {
    const history = [1, 1, 2, 3, 4, 3, 2, 5].map((hits, i) => ({ week: `2026-W${42 + i}`, measures: [{ label: "Asked first", hits, chances: 10 }] }));
    await show(week((x) => (x.coaches = [{ ...base(), level: null, history, hits: 0, chances: 0, moments: [] }])));
    expect(card(base().slug).textContent).toContain("35%");
    expect(card(base().slug).textContent).toContain("Asked first over 4 scored weeks · 18% in the 4 before · nothing to score this week");
    expect(card(base().slug).textContent).not.toContain("0/0");
  });
  it("shows one event once, with every measure it was scored on", async () => {
    const m = { date: "2027-02-15", hit: true, whatHappened: "Asked for a second check." };
    await show(week((x) => (x.coaches = [{ ...base(), moments: [{ ...m, measure: "Clear brief" }, { ...m, measure: "Checked result", hit: false }] }])));
    await open(base().slug);
    const moments = card(base().slug).querySelectorAll(".recap-coach-moment");
    expect(moments).toHaveLength(1);
    expect(moments[0].textContent).toContain("Clear briefChecked result");
    expect(moments[0].querySelectorAll('[aria-label="Miss"]')).toHaveLength(1);
  });
  it("calls a change only with 25 chances on both sides and a 25 point gap", () => {
    const run = (hits: number[], chances: number) => hits.map((h, i) => ({ week: `2026-W${40 + i}`, measures: [{ label: "x", hits: h, chances }] }));
    expect(measureStats(run([1, 1, 1, 1, 5, 5, 5, 5], 10), "x")!.change).toBe("up");
    expect(measureStats(run([3, 3, 3, 3, 4, 4, 4, 4], 10), "x")!.change).toBe("none");
    expect(measureStats(run([1, 1, 1, 1, 5, 5, 5, 5], 5), "x")!.change).toBeNull();
    expect(measureStats(run([1, 1], 5), "x")!.before).toBeNull();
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
    delete x.protectedTime;
  }));
  expect(text()).toContain("No recap written for this week yet");
  expect(host.querySelectorAll(".recap-goals, .recap-journal, .recap-patterns, .recap-coaches")).toHaveLength(0);
});
