// @vitest-environment happy-dom
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import weekFixture from "../widgets/fixtures/week.json";
import type { Task } from "../widgets/todoist";
import type { WeekData } from "../widgets/week";
import PlanScreen from "./PlanScreen";
import { FakeTodoist, MON, OLD, PROJECTS, SECTIONS, TODAY, event, minutes, task } from "./testing";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let todoist: FakeTodoist;
let claude: { found: boolean; busy: boolean; fails: boolean; proposals: unknown; ideas: unknown };
let turns: { message: string; context: string; lines: string[] }[];
let todoistDown: boolean;
let calendar: "ok" | "fails" | "hangs";
const opened: string[] = [];

vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: any) => {
    if (cmd === "calendar_events") {
      if (calendar === "fails") throw new Error("no access");
      return calendar === "hangs" ? new Promise(() => {}) : [event("Standup", MON, "09:00", "10:00")];
    }
    if (cmd === "open_external") return void opened.push(args.url);
    if (cmd === "assistant_threads") return { threads: [], folder: "/notes", folder_exists: true, claude_found: claude.found };
    if (cmd === "assistant_new") return void (turns = []);
    if (cmd === "assistant_send") {
      const text = `\`\`\`talos-plan-patch\n${JSON.stringify({ proposals: claude.proposals, ideas: claude.ideas })}\n\`\`\``;
      return turns.push({ message: args.message, context: args.context, lines: [JSON.stringify({ type: "assistant", message: { id: "r", content: [{ type: "text", text }] } })] });
    }
    if (cmd === "assistant_read") {
      const t = turns[args.turn - 1];
      if (!t) return null;
      if (claude.busy) return { message: t.message, lines: [], offset: 0, status: "working", error: null };
      if (claude.fails) return { message: t.message, lines: [], offset: 0, status: "failed", error: "out of credit" };
      return { message: t.message, lines: t.lines.slice(args.offset), offset: t.lines.length, status: "replied", error: null };
    }
    if (cmd !== "http_request") return undefined;
    if (todoistDown) return { status: 500, body: "nope" };
    const { url, body } = args.request as { url: string; body?: string };
    const answer = (value: unknown) => ({ status: 200, body: JSON.stringify(value) });
    if (url.endsWith("/sync")) return answer(todoist.sync(JSON.parse(new URLSearchParams(body).get("commands")!)));
    if (url.includes("/labels")) return answer({ results: [{ name: "quick", color: "green" }] });
    if (url.includes("/comments")) return answer({ results: todoist.comments[url.split("task_id=")[1].split("&")[0]] ?? [] });
    if (url.includes("/projects")) return answer({ results: PROJECTS });
    if (url.includes("/sections")) return answer({ results: SECTIONS });
    return answer({ results: url.includes("ids=") ? todoist.list().filter((t) => url.split("ids=")[1].split(",").includes(t.id)) : todoist.list() });
  },
}));

let el: HTMLElement;
let unmount = () => {};
const realWait = (ms = 60) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
let wait = realWait;
/** In StrictMode, like the app: it mounts everything twice in development. */
async function render() {
  unmount();
  el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(<StrictMode><PlanScreen week={{ ...weekFixture, goals: [] } as unknown as WeekData} personalHidden active /></StrictMode>));
  await wait();
  unmount = () => {
    act(() => root.unmount());
    el.remove();
    unmount = () => {};
  };
}
const text = (s: string) => [...el.querySelectorAll(s)].map((x) => x.textContent);
const cards = () => text(".plan-card");
const decided = () => text(".plan-decided");
const alerts = () => text('[role="alert"]').join(" ");
const press = async (keys: string) => {
  for (const key of keys) await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key })));
  await wait();
};
const click = async (label: string) => {
  const found = [...el.querySelectorAll("button")].find((b) => b.textContent!.startsWith(label))!;
  await act(async () => found.click());
  await wait();
};
const start = (tasks: Task[], proposals: unknown = []) => {
  todoist = new FakeTodoist(tasks);
  claude.proposals = proposals;
};
const get = (id: string) => todoist.tasks.get(id);
const count = () => text(".plan-count")[0];
const HOLD = 10_000;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${TODAY}T10:00`));
  localStorage.clear();
  todoist = new FakeTodoist();
  turns = [];
  claude = { found: true, busy: false, fails: false, proposals: [], ideas: [] };
  todoistDown = false;
  calendar = "ok";
  opened.length = 0;
});
afterEach(() => {
  unmount();
  wait = realWait;
  vi.useRealTimers();
});

const inbox = [task("a", { project_id: "in", labels: ["quick"] }), task("b", { project_id: "in" }), task("c", { project_id: "in" })];
const answers = [{ id: "a", place: "admin", minutes: 30, day: MON, why: "Sam is waiting." }, { id: "b", priority: 2 }];

/** Has all that a task needs. */
const ok = task("ok", { duration: minutes(30), deadline: { date: "2027-02-01" } });

describe("PlanScreen", () => {
  it("shows what Todoist has, what would change and why, and asks Claude once", async () => {
    start(inbox, answers);
    await render();
    expect(cards()[0]).toMatch(/Task a↗#Inboxquickno estimateno date→#Work \/ Admin30mMonSam is waiting\./);
    expect(cards()[2]).toContain("Claude has nothing to propose");
    expect(text(".plan-day")[0]).toBe("Mon30m of 5h");
    expect(count()).toBe("0 of 3 decided");
    window.dispatchEvent(new Event("focus"));
    await wait();
    expect(turns).toHaveLength(1);
    expect(turns[0].context).toContain("## Propose: inbox\n- [a] Task a");
  });

  it("writes an approval right away, leaves a rejection alone, and undoes either", async () => {
    start(inbox, answers);
    await render();
    await press("a");
    expect(get("a")).toMatchObject({ section_id: "admin", duration: minutes(30), due: { date: MON } });
    expect(get("b")).toEqual(inbox[1]);
    await press("x");
    expect(todoist.sent).toHaveLength(2);
    expect(decided()).toEqual(["✓Task a#Work / Admin · 30m · MonOpen ↗Undo", "✕Task bleft as it isOpen ↗Undo"]);
    // There's nothing to approve on the last one.
    await press("a");
    expect(count()).toBe("2 of 3 decided");
    await press("zz");
    expect(decided()).toEqual([]);
    expect(get("a")).toMatchObject({ project_id: "in", section_id: null, duration: null, due: null });
    expect(cards()[0]).toContain("Task a");
  });

  it("remembers what you decided and what Claude said when you come back", async () => {
    start(inbox, answers);
    await render();
    await press("ax");
    await render();
    expect(count()).toBe("2 of 3 decided");
    expect(turns).toHaveLength(1);
    await click("Undo");
    expect(get("a")).toMatchObject({ project_id: "in", due: null });
    await press("x");
    vi.setSystemTime(new Date("2027-01-02T10:00"));
    await render();
    expect(count()).toBe("0 of 3 decided");
  });

  it("says so when a save fails, and brings the card back", async () => {
    start(inbox, answers);
    await render();
    todoist.refuse = (c) => c.type === "item_update";
    await press("a");
    expect(alerts()).toContain("Couldn’t save “Task a”: Nope");
    expect(decided()).toEqual([]);
    expect(get("a")).toMatchObject({ project_id: "in", section_id: null });
  });

  it("approves a whole section, and takes it back in one step", async () => {
    start(inbox, answers);
    await render();
    await click("Approve all 2");
    await wait();
    expect([get("a")!.section_id, get("b")!.priority]).toEqual(["admin", 3]);
    expect(count()).toBe("2 of 3 decided");
    await press("z");
    await wait();
    expect([get("a")!.section_id, get("b")!.priority]).toEqual([null, 1]);
    expect(cards()).toHaveLength(3);
  });

  it("turns a suggestion into a task, dismisses it, or takes it as done", async () => {
    const s = (id: string) => task(id, { project_id: "agent", labels: ["Suggested"], description: `Context\n\nFrom [Sync ${id}](https://example.com/${id})` });
    start([s("s1"), s("s2"), s("s3")], [{ id: "s1", place: "admin", day: MON }]);
    await render();
    expect(cards()[0]).toContain("From Sync s1");
    await click("Sync s1");
    expect(opened).toEqual(["https://example.com/s1"]);
    await press("axd");
    expect(todoist.list()).toMatchObject([{ content: "Task s1", section_id: "admin", labels: [], due: { date: MON } }]);
    expect(todoist.sent.flatMap((c) => (c.type === "item_update" ? [c.args.labels] : []))).toEqual([["Approved"], ["Dismissed"], ["Done"]]);
    // The new task was decided on already.
    expect([cards(), text(".plan-finished")]).toEqual([[], ["Week planned. 1 approved, 2 turned down."]]);
  });

  it("holds what Todoist can't undo for ten seconds", async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: new Date(`${TODAY}T10:00`) });
    wait = (ms = 60) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    start([task("a", { content: "Book dentist", labels: ["quick"] }), task("b", { content: "Book the dentist", duration: minutes(20) })]);
    await render();
    expect(cards()[0]).toContain("+ 20m");
    await press("s");
    expect(cards()[0]).toContain("+ quick");
    await press("a");
    expect(decided()[0]).toContain("Book dentistmerged into “Book the dentist”");
    await press("z");
    expect(cards()).toHaveLength(1);
    await press("a");
    await wait(HOLD - 500);
    expect(todoist.sent).toEqual([]);
    await wait(1000);
    expect(todoist.list()).toMatchObject([{ id: "b", labels: ["quick"], duration: minutes(20) }]);
    expect(decided()[0]).not.toContain("Undo");
    // Nothing left to take back.
    await press("z");
    expect(decided()).toHaveLength(1);
  });

  it("keeps two tasks apart for good once you say so", async () => {
    start([task("a", { content: "Book dentist" }), task("b", { content: "Book the dentist" })]);
    await render();
    await press("x");
    expect(todoist.comments).toMatchObject({ a: [{ content: "Not the same as “Book the dentist”." }] });
    localStorage.removeItem("talos-plan-queue");
    await render();
    expect(cards()).toEqual([]);
    await render();
    await press("z");
    expect(cards()).toEqual([]);
  });

  it("ignores a task for good, and forgets that when you undo", async () => {
    start([task("late", { due: { date: "2026-12-10" } })], [{ id: "late", day: null }]);
    await render();
    const before = get("late");
    await press("x");
    expect([get("late"), todoist.comments.late[0].content]).toEqual([before, "Reviewed: fine where it is."]);
    const reviewed = () => JSON.parse(localStorage.getItem("talos-tidy-reviews")!).reviewed;
    expect(reviewed()).toEqual({ late: TODAY });
    await press("z");
    expect([todoist.comments.late, reviewed()]).toEqual([[], {}]);
    expect(cards()).toHaveLength(1);
  });

  it("tidies up and keeps score", async () => {
    const old = (id: string) => task(id, { added_at: OLD });
    start([old("a"), old("b"), task("r", { content: "Garage", added_at: OLD, duration: minutes(60) })], [{ id: "a", title: "Sell the bike", minutes: 30, deadline: "2027-01-15", why: "It’s in the way." }, { id: "b", remove: "delete" }, { id: "r" }]);
    await render();
    const tidy = () => el.querySelector('[aria-label="Tidy up"]')!;
    const score = () => tidy().querySelector("[title$='cleared this week']")!;
    expect(cards()[0]).toMatch(/208 days old with nothing coming up, needs an estimate and a deadline.*“Sell the bike”30mdeadline Jan 15It’s in the way\./);
    expect(score().getAttribute("title")).toBe("0 of 3 cleared this week");
    await press("a");
    expect(get("a")).toMatchObject({ content: "Sell the bike", duration: minutes(30), deadline: { date: "2027-01-15" } });
    expect(todoist.comments.a).toBeUndefined();
    await click("Someday");
    expect(get("b")!.labels).toEqual(["Someday"]);
    expect(score().getAttribute("title")).toBe("2 of 3 cleared this week");
    expect(tidy().textContent).toContain("1 to tidy up in all.");
    // Rewritten in Todoist.
    todoist.tasks.set("r", { ...get("r")!, content: "Clear one shelf in the garage" });
    window.dispatchEvent(new Event("focus"));
    await wait();
    expect(score().textContent).toContain("Streak: 1 week");
    expect(cards()).toEqual([]);
  });

  it("loads the next ten to tidy up when you ask", async () => {
    start(Array.from({ length: 13 }, (_, i) => task(`t${i}`)));
    await render();
    expect(cards()).toHaveLength(10);
    await click("Load 3 more");
    await wait();
    expect(cards()).toHaveLength(13);
    // It only asks about the new ones.
    expect(turns[0].context).toMatch(/## Propose: tidy up\n- \[t10\]/);
    expect(el.textContent).not.toMatch(/Load \d+ more/);
    expect(count()).toBe("0 of 13 decided");
  });

  it("proposes afresh for what's left", async () => {
    start(inbox, answers);
    await render();
    await press("x");
    claude.proposals = [{ id: "b", day: MON }];
    await click("Re-propose");
    expect(turns[0].context).toContain("don't propose it again\n- Task a");
    expect(turns[0].context).not.toContain("inbox\n- [a]");
    expect(cards()[0]).toMatch(/Task b.*Mon/);
    expect(count()).toBe("1 of 3 decided");
  });

  it("waits for Claude, and picks up its answer after closing the window", async () => {
    start(inbox, answers);
    claude.busy = true;
    await render();
    expect(text(".plan-asking")[0]).toMatch(/Claude is looking at 3 tasks and your goals.*0:00/);
    vi.setSystemTime(new Date(`${TODAY}T10:01:05`));
    await wait(1100);
    expect(text(".plan-asking")[0]).toContain("1:05");
    expect(cards()).toEqual([]);
    unmount();
    claude.busy = false;
    await render();
    expect(turns).toHaveLength(1);
    expect(cards()).toHaveLength(3);
  });

  it("moves the highlight with the arrow keys, for the other keys to act on", async () => {
    start(inbox, answers);
    await render();
    const arrow = (key: string) => act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key })));
    const at = () => el.querySelector("[data-focused]")!.textContent;
    await arrow("ArrowDown");
    await arrow("ArrowDown");
    await arrow("ArrowDown");
    expect(at()).toContain("Task c");
    await arrow("ArrowUp");
    expect(at()).toContain("Task b");
    await press("a");
    expect([get("a")!.priority, get("b")!.priority]).toEqual([1, 3]);
    expect(at()).toContain("Task c");
  });

  it("opens the task in Todoist from any card, and after you decided", async () => {
    const link = (id: string) => `todoist://task?id=${id}`;
    const titles = async () => {
      for (const b of el.querySelectorAll<HTMLElement>(".plan-open")) await act(async () => b.click());
      return opened.splice(0);
    };
    start([task("s", { project_id: "agent", labels: ["Suggested"] }), task("a", { content: "Book dentist" }), task("b", { content: "Book the dentist" }), task("old", { content: "Garage", added_at: OLD })], [{ id: "s", place: "admin" }, { id: "old", title: "Clear one shelf" }]);
    await render();
    expect((await titles()).sort()).toEqual(["a", "b", "old", "s"].map(link));
    await press("o");
    expect(opened.splice(0)).toEqual([link("s")]);
    // The suggestion is closed by now, so this is the task it became.
    await press("a");
    await click("Open ↗");
    await press("ko");
    expect(opened).toEqual([link("new1"), link("new1")]);
  });

  it("still works when Claude can't answer, and tries again when asked", async () => {
    start([...inbox, task("dl", { deadline: { date: MON } })], answers);
    claude.fails = true;
    await render();
    expect(alerts()).toContain("Claude couldn’t propose anything: out of credit");
    expect(cards()).toHaveLength(4);
    expect(cards()[3]).toContain("The deadline is Mon.");
    claude.fails = false;
    await click("Try again");
    expect(cards()[0]).toContain("Sam is waiting.");
    unmount();
    localStorage.clear();
    claude.found = false;
    await render();
    expect(alerts()).toContain("Install Claude Code");
    expect(cards()).toHaveLength(4);
  });

  it("plans without a calendar, and says so", async () => {
    start(inbox, answers);
    calendar = "fails";
    await render();
    expect(alerts()).toContain("Your calendar didn’t load");
    expect(text(".plan-day")[0]).toBe("Mon30m");
    expect(turns[0].context).toContain("open time is unknown");
  });

  it("says when Todoist doesn't answer, and loads once it does", async () => {
    start(inbox, answers);
    todoistDown = true;
    await render();
    expect(alerts()).toContain("Couldn’t load your tasks");
    todoistDown = false;
    window.dispatchEvent(new Event("focus"));
    await wait(120);
    expect(alerts()).toBe("");
    expect(cards()).toHaveLength(3);
  });

  it("has nothing to do when everything is in place", async () => {
    start([ok]);
    await render();
    expect(text(".plan-finished")).toEqual(["Nothing to decide. Todoist is tidy and the week is planned."]);
    // Only asked about your goals.
    expect(turns).toHaveLength(1);
    await render();
    expect(turns).toHaveLength(1);
  });

  it("proposes new tasks for your goals, and never the same one twice", async () => {
    start([ok]);
    const idea = (title: string) => ({ goal: "ship", title, minutes: 15, day: MON, why: "Nothing covers it." });
    claude.ideas = [idea("Ask Ana to test it"), idea("Pick a date")];
    await render();
    expect(el.querySelector('[aria-label="AI proposed"]')).not.toBeNull();
    expect(cards()[0]).toMatch(/^Ask Ana to test it→#Quarterly Focus \/ Ship15mMonGoal: ShipNothing covers it\./);
    expect(text(".plan-day")[0]).toBe("Mon30m of 5h");
    // It isn't in Todoist, so there's nothing to open or write yet.
    await press("o");
    expect([opened, todoist.sent]).toEqual([[], []]);
    await press("ax");
    expect(todoist.list()).toMatchObject([{ id: "ok" }, { content: "Ask Ana to test it", section_id: "ship", due: { date: MON }, duration: minutes(15) }]);
    expect(decided()).toEqual(["✓Ask Ana to test it#Quarterly Focus / Ship · 15m · MonOpen ↗Undo", "✕Pick a datenot addedUndo"]);
    await press("z");
    expect(cards()[0]).toContain("Pick a date");
    await press("x");
    await click("Re-propose");
    expect(turns[0].context).toContain("don't suggest them again\n- Ask Ana to test it\n- Pick a date");
    expect(cards()).toEqual([]);
    await click("Undo");
    expect(todoist.list()).toHaveLength(1);
  });
});
