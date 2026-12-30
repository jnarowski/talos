// @vitest-environment happy-dom
import { act } from "react";
import { type Root, createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import demoWeek from "../../demo/fixtures/week.json";
import type { Task } from "../widgets/todoist";
import { type WeekData, parseWeek } from "../widgets/week";
import RecapView from "./RecapView";
import { doneOutsideGoals, goalRows, goalsHeadline, measureStats, quarterWeeks } from "./recapUtils";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: { date: "2027-02-17" }, labels: [], project_id: "p", ...extra });
let completed: Task[] | Error = [];
vi.mock("../widgets/todoist", async (original) => ({
  ...(await original<typeof import("../widgets/todoist")>()),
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
async function show(w = week(), personalHidden = false, onPersonalHiddenChange = () => {}) {
  await act(async () => root.render(<RecapView week={w} personalHidden={personalHidden} onPersonalHiddenChange={onPersonalHiddenChange} />));
  await act(async () => {});
}
const text = () => host.textContent!;
const button = (label: string, within: string) => [...host.querySelectorAll(`${within} button`)].find((b) => b.textContent === label) as HTMLButtonElement;
const press = (label: string, within: string) => act(async () => button(label, within).click());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-02-19T15:30:00") });
  localStorage.clear();
  completed = [];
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
  it("lists other finished tasks once, without suggestions you approved or dismissed or delegated tasks", async () => {
    completed = [
      task("x1", { content: "Book the dentist" }),
      task("x2", { labels: ["Approved"] }),
      task("t4"),
      task("x3", { labels: ["dismissed"] }),
      task("x4", { content: "Already did it", labels: ["Suggested"] }),
      task("x5", { content: "Teammate finished it", labels: ["Delegated", "People - Joao"] }),
      task("x6", { content: "Delegated suggestion done", labels: ["Suggested", "Delegated", "People - Ben"] }),
    ];
    const w = week();
    expect(doneOutsideGoals(completed, goalRows(w, quarterWeeks(w.period.start))).map((t) => t.id)).toEqual(["x1", "x4"]);
    await show(w);
    expect(text()).toContain("2 more things done outside your goals.");
    expect(text()).not.toContain("Book the dentist");
    await press("See all 13", ".recap-done");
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
    expect(change()).toBe("8 h 30 min less than the week before");
    await act(async () => row()!.querySelector("button")!.click());
    expect(row()!.textContent).toContain("Week of Feb 15: mornings 15 min · evenings 0 min · Sunday 1 h");
    expect(host.querySelectorAll(".recap-protected-bar")).toHaveLength(2);
    await showWeeks([now, before]);
    expect(change()).toBe("8 h 30 min more than the week before");
    await showWeeks([now, { ...now, week: "2027-W08" }]);
    expect(change()).toBe("Same as the week before");
    await showWeeks([now]);
    expect(change()).toBeUndefined();
  });
  it("shows up to a year of weeks, with the months under them", async () => {
    await showWeeks(Array.from({ length: 60 }, (_, i) => ({ ...now, week: i < 53 ? `2026-W${String(i + 1).padStart(2, "0")}` : `2027-W0${i - 52}` })));
    await act(async () => row()!.querySelector("button")!.click());
    const bars = host.querySelectorAll(".recap-protected-bar");
    expect(bars).toHaveLength(52);
    expect(bars[0].getAttribute("aria-label")).toBe("Week of Feb 23: 1 h 15 min");
    expect(bars[51].getAttribute("aria-label")).toBe("Week of Feb 15: 1 h 15 min");
    expect(row()!.textContent).toContain("MarAprMayJunJulAugSepOctNovDecJanFeb");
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
    const coach = { ...base(), level: { score: 7.5, name: "Multi-agent", week: 7 }, history: base().history!.slice(-1) };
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
  it("says how the level moved and what holds it back, weakest first", async () => {
    const at = (week: string, level: number, strong: number, weak: number) => ({
      week,
      level,
      measures: [{ label: "Reused setup", hits: strong, chances: 10 }, { label: "Out of the middle", hits: weak, chances: 10 }],
    });
    // The latest week alone would put them the other way round.
    const history = [at("2026-W51", 5.3, 9, 0), at("2026-W52", 5.4, 2, 3)];
    const coach = { ...base(), level: { score: 5.4, name: "last four weeks" }, history, hits: 0, chances: 0 };
    await show(week((x) => (x.coaches = [coach])));
    expect(card(coach.slug).textContent).toContain("0.1 higher than the week before · most room: out of the middle");
    expect(card(coach.slug).textContent).not.toContain("Level 5");
    await open(coach.slug);
    const rows = [...card(coach.slug).querySelectorAll(".recap-coach-measure")].map((r) => r.textContent);
    expect(rows[1]).toContain("Out of the middle");
    expect(rows[2]).toContain("Reused setup");
    history[0].week = "2026-W49";
    history[0].level = 5.6;
    await show(week((x) => (x.coaches = [coach])));
    expect(card(coach.slug).textContent).toContain("0.2 lower than the last score");
  });
  it("explains the level and each measure once open", async () => {
    await show(week());
    await open(base().slug);
    const icons = [...card(base().slug).querySelectorAll<HTMLElement>(".recap-coach-history .recap-coach-about")];
    const about = [base().level!.about!, base().history!.slice(-1)[0].measures[0].about!];
    expect(icons).toHaveLength(2);
    for (const [i, text] of about.entries()) {
      expect(document.body.textContent).not.toContain(text);
      await act(async () => icons[i].focus());
      expect(document.querySelector('[role="tooltip"]')!.textContent).toBe(text);
      await act(async () => icons[i].blur());
    }
  });
  it("charts how much there was each week, with four-week averages", async () => {
    const weeks = [10, 20, 30, 40, 50, 60, 70, 30].map((count, i) => ({ week: `2026-W${45 + i}`, count }));
    const activity = { label: "Sessions", weeks };
    await show(week((x) => (x.coaches = [{ ...base(), activity }])));
    await open(base().slug);
    const chart = () => card(base().slug).querySelector(".recap-coach-activity")!;
    expect(chart().textContent).toContain("30this week · 53 a week over the last 4, 25 in the 4 before");
    const bars = chart().querySelectorAll(".recap-activity-bar");
    expect(bars).toHaveLength(8);
    expect(bars[7].getAttribute("aria-label")).toBe("Week of Dec 21: 30 sessions");
    await show(week((x) => (x.coaches = [{ ...base(), activity: { ...activity, weeks: weeks.slice(-7) } }])));
    expect(chart().textContent).not.toContain("a week over");
    expect(parseWeek(JSON.stringify(week((x) => (x.coaches = [{ ...base(), activity: { ...activity, weeks: [] } }]))))).toBeNull();
  });
  it("leaves out the best moment and miss when there are none", async () => {
    await show(week((x) => (x.coaches = [{ ...base(), best: null, miss: null, moments: [] }])));
    await open(base().slug);
    expect(card(base().slug).querySelector(".recap-coach-points")).toBeNull();
  });
  it("shows the moments with a miss first", async () => {
    const m = (date: string, hit: boolean) => ({ date, measure: "Clear brief", hit, whatHappened: `On ${date}` });
    await show(week((x) => (x.coaches = [{ ...base(), moments: [m("2027-02-15", true), m("2027-02-16", false), m("2027-02-17", true), m("2027-02-18", false)] }])));
    await open(base().slug);
    const shown = [...card(base().slug).querySelectorAll(".recap-coach-moment p")].map((p) => p.textContent);
    expect(shown).toEqual(["On 2027-02-16", "On 2027-02-18", "On 2027-02-15"]);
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
    expect(moments[0].textContent).toContain("Missed: Checked result · Hit: Clear brief");
  });
  it("calls a change only with 25 chances on both sides and a 25 point gap", () => {
    const run = (hits: number[], chances: number) => hits.map((h, i) => ({ week: `2026-W${40 + i}`, measures: [{ label: "x", hits: h, chances }] }));
    expect(measureStats(run([1, 1, 1, 1, 5, 5, 5, 5], 10), "x")!.change).toBe("up");
    expect(measureStats(run([3, 3, 3, 3, 4, 4, 4, 4], 10), "x")!.change).toBe("none");
    expect(measureStats(run([1, 1, 1, 1, 5, 5, 5, 5], 5), "x")!.change).toBeNull();
    expect(measureStats(run([1, 1], 5), "x")!.before).toBeNull();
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
