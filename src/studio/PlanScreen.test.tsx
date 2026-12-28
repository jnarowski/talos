// @vitest-environment happy-dom
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import weekFixture from "../widgets/fixtures/week.json";
import type { SyncCommand, Task } from "../widgets/todoist";
import type { WeekData } from "../widgets/week";
import PlanScreen from "./PlanScreen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Saturday, so the week to plan starts Monday the 28th.
const MON = "2026-12-28";
const WED = "2026-12-30";
let tasks: Task[];
let closed: Task[] = [];
/** Where Todoist moves a repeating task when you complete it. */
let nextDue: string;
/** What was saved besides comments, and the comments by task. */
const changed = () => sent.filter((c) => c.type !== "note_add");
const said = () => Object.fromEntries(sent.filter((c) => c.type === "note_add").map((c) => [c.args.item_id, c.args.content]));
let sent: SyncCommand[];
let turns: { message: string; lines: string[] }[];
let claudeFound: boolean;
let claudeBusy: boolean;
let calendarFails: boolean;
let calendarHangs: boolean;
let calendarsRead: unknown;
let reply: unknown;
let closeFails: boolean;
let saveFails: boolean;
let sections: { id: string; project_id: string; name: string }[];

const task = (id: string, content: string, extra: Partial<Task> = {}): Task => ({ id, content, priority: 1, due: null, labels: [], project_id: "work", ...extra });

vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (cmd: string, args: any) => {
    if (cmd === "calendar_events") {
      calendarsRead = args.calendars;
      if (calendarFails) throw new Error("no access");
      if (calendarHangs) return new Promise(() => {});
      return [{ id: "m", title: "Standup", start: new Date(`${MON}T09:00`).getTime(), end: new Date(`${MON}T10:00`).getTime(), allDay: false, calendar: "Work", color: "", optional: false }];
    }
    if (cmd === "get_state") return { rev: 1, json: JSON.stringify({ widgets: { x: { type: "agenda", config: { calendars: ["mine"] } } } }) };
    if (cmd === "assistant_threads") return { threads: turns.length ? [{ id: `plan-${MON}`, title: "Plan", status: claudeBusy ? "working" : "replied" }] : [], folder: "/notes", folder_exists: true, claude_found: claudeFound };
    if (cmd === "assistant_send") {
      const text = `Done.\n\n\`\`\`talos-plan-patch\n${JSON.stringify(reply)}\n\`\`\``;
      return turns.push({ message: args.message, lines: [JSON.stringify({ type: "assistant", message: { id: `r${turns.length}`, content: [{ type: "text", text }] } })] });
    }
    if (cmd === "assistant_read") {
      const t = turns[args.turn - 1];
      if (t && claudeBusy) return { message: t.message, lines: [], offset: 0, status: "working", error: null };
      return t ? { message: t.message, lines: t.lines.slice(args.offset ?? 0), offset: t.lines.length, status: "replied", error: null } : null;
    }
    if (cmd !== "http_request") return undefined;
    const { url, method, body } = args.request as { url: string; method: string; body?: string };
    const answer = (value: unknown) => ({ status: 200, body: JSON.stringify(value) });
    if (url.endsWith("/sync")) {
      if (saveFails) return { status: 500, body: "nope" };
      const commands = JSON.parse(new URLSearchParams(body).get("commands")!) as SyncCommand[];
      sent.push(...commands);
      for (const { type, args: a } of commands) {
        tasks = type === "item_delete" || type === "item_close" ? tasks.filter((t) => t.id !== a.id) : tasks.map((t) => (t.id === a.id ? { ...t, ...a } : t));
      }
      return answer({ sync_status: Object.fromEntries(commands.map((c) => [c.uuid, "ok"])) });
    }
    if (url.endsWith("/close")) {
      if (closeFails) return { status: 500, body: "nope" };
      if (tasks.some((t) => url.includes(`/tasks/${t.id}/`) && t.due?.is_recurring)) {
        tasks = tasks.map((t) => (url.includes(`/tasks/${t.id}/`) ? { ...t, due: { ...t.due!, date: nextDue } } : t));
        return { status: 204, body: "" };
      }
      closed = tasks.filter((t) => url.includes(`/tasks/${t.id}/`));
      tasks = tasks.filter((t) => !closed.includes(t));
      return { status: 204, body: "" };
    }
    if (url.endsWith("/reopen")) {
      tasks = [...tasks, ...closed];
      return { status: 204, body: "" };
    }
    if (url.includes("/labels")) return answer({ results: [{ name: "quick", color: "green" }] });
    if (url.includes("/comments") && method === "POST") return answer({ id: "new", content: JSON.parse(body!).content, posted_at: "2026-12-26T10:00:00Z" });
    if (url.includes("/comments")) return answer({ results: [{ id: "c1", content: "Ask Tom first", posted_at: "2026-12-20T10:00:00Z" }] });
    if (url.includes("/projects")) return answer({ results: [{ id: "work", name: "Work" }, { id: "in", name: "Inbox", inbox_project: true }] });
    if (url.includes("/sections")) return answer({ results: sections });
    return answer({ results: tasks });
  },
}));

let el: HTMLElement;
let unmount: () => void;
const wait = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
/** In StrictMode, like the app: it mounts everything twice in development. */
async function render() {
  el = document.createElement("div");
  document.body.appendChild(el);
  const root = createRoot(el);
  await act(async () => root.render(<StrictMode><PlanScreen week={{ ...weekFixture, goals: [] } as unknown as WeekData} personalHidden active /></StrictMode>));
  await wait();
  unmount = () => {
    act(() => root.unmount());
    el.remove();
  };
}
const $ = <T extends HTMLElement = HTMLElement>(s: string) => el.querySelector<T>(s)!;
const click = (s: string) => act(async () => $(s).click());
const button = (text: string) => [...el.querySelectorAll("button")].find((b) => b.textContent?.trim() === text)!;
async function type(s: string, text: string) {
  const input = $<HTMLInputElement>(s);
  const proto = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => void input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
}
async function drop(id: string, target: string) {
  const event = new Event("drop", { bubbles: true, cancelable: true });
  Object.assign(event, { dataTransfer: { getData: () => id } });
  await act(async () => void $(target).dispatchEvent(event));
}
const row = (id: string) => `[data-task="${id}"]`;
const where = (id: string) => $(`${row(id)} .plan-where`)?.textContent;
const tasksOn = (view: string) => $(`[data-view="${view}"] .tabular-nums`)?.textContent ?? "0";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-26T10:00"));
  localStorage.clear();
  tasks = [task("a", "Review the brief", { due: { date: "2026-12-22" }, note_count: 1 }), task("b", "Call Sam", { due: { date: "2026-12-31" } })];
  sent = [];
  turns = [];
  claudeFound = false;
  claudeBusy = false;
  calendarFails = false;
  calendarHangs = false;
  closeFails = false;
  saveFails = false;
  sections = [];
  reply = {};
});
afterEach(() => {
  unmount();
  vi.useRealTimers();
});

describe("PlanScreen", () => {
  it("adds, moves, removes and undoes, and always shows where a task is", async () => {
    await render();
    expect(where("a")).toBeUndefined();
    await click(`${row("a")} [aria-label="Add Review the brief to Mon"]`);
    expect(where("a")).toBe("Mon 10:00");
    expect(tasksOn(MON)).toBe("1");
    expect($(".plan-notice").textContent).toContain("“Review the brief” is on Mon at 10:00.");

    await drop("a", `[data-view="${WED}"]`);
    expect(where("a")).toBe("Wed 9:00");
    expect([tasksOn(MON), tasksOn(WED)]).toEqual(["0", "1"]);
    expect($('[data-card="a"]')).toBeNull();

    await click(`${row("a")} [aria-label="Remove Review the brief from the plan"]`);
    expect(where("a")).toBeUndefined();
    expect($(".plan-notice").textContent).toContain("still in Todoist");
    await act(async () => button("Undo").click());
    expect(where("a")).toBe("Wed 9:00");

    await drop("a", '[aria-label="Tasks"]');
    expect(where("a")).toBeUndefined();
    expect(sent).toEqual([]);
  });

  it("shows what Todoist knows on each task, and Claude's reasoning apart from it", async () => {
    claudeFound = true;
    reply = { summary: "Drafted.", tasks: [{ id: "a", day: MON, why: "Sam is waiting" }] };
    tasks = [task("a", "Review the brief", { due: { date: "2026-12-22" }, deadline: { date: "2026-12-31" }, labels: ["quick"], note_count: 1 })];
    await render();
    await wait(150);
    for (const place of [row("a"), '[data-card="a"]']) {
      const text = $(place).textContent;
      for (const part of ["⚑ Thu, Dec 31", "# Work", "quick", "Sam is waiting"]) expect(text).toContain(part);
      expect($(`${place} .todoist-tag`).style.color).not.toBe("");
      expect($(`${place} .todoist-meta`).textContent).not.toContain("Sam is waiting");
    }
    // Its new day takes the place of the old date.
    expect(where("a")).toContain("Mon");
    expect($(`${row("a")} .plan-where`).title).toBe("Planned. It was due Tue, Dec 22.");
  });

  it("shows a missed day as late, ready to be planned again", async () => {
    vi.setSystemTime(new Date(`${WED}T10:00`));
    tasks = [task("a", "Review the brief", { due: { date: MON } })];
    await render();
    expect(where("a")).toBeUndefined();
    expect($(`${row("a")} .task-due`).className).toContain("ec8678");
    await click(`${row("a")} [aria-label="Add Review the brief to Wed"]`);
    expect(where("a")).toBe("Wed 10:00");
  });

  it("completes a task in Todoist, and reopens it with Undo", async () => {
    await render();
    await click(`${row("a")} input[type=checkbox]`);
    await wait();
    expect($(row("a"))).toBeNull();
    expect(tasks.map((t) => t.id)).toEqual(["b"]);
    await act(async () => button("Undo").click());
    await wait();
    expect($(row("a"))).not.toBeNull();
    closeFails = true;
    await click(`${row("a")} input[type=checkbox]`);
    await wait();
    expect($(row("a"))).not.toBeNull();
    expect($(".plan-notice").textContent).toContain("Couldn’t complete");
  });

  it("keeps a repeating task you completed out of Recommended until it's due again", async () => {
    tasks = [task("r", "Call Dad", { due: { date: "2026-12-29", is_recurring: true, string: "every day" } }), task("b", "Call Sam", { due: { date: "2026-12-31" } })];
    nextDue = "2026-12-31";
    await render();
    await drop("r", `[data-view="${WED}"]`);
    expect(where("r")).toContain("Wed");
    await click(`${row("r")} input[type=checkbox]`);
    await wait();
    expect($(row("r"))).toBeNull();
    expect($(row("b"))).not.toBeNull();
    // The old day must not come back and overwrite the next date.
    expect($(".plan-save").textContent).toBe("Save plan");
    unmount();
    await render();
    expect($(row("r"))).toBeNull();
    unmount();
    vi.setSystemTime(new Date("2026-12-31T10:00"));
    await render();
    expect($(row("r"))).not.toBeNull();
  });

  it("counts the same calendars as the Agenda, and shows the free time left", async () => {
    await render();
    expect(calendarsRead).toEqual(["mine"]);
    expect($(".plan-screen").textContent).toContain("30m planned, 28.5h free");
  });

  it("says it's waiting when the calendar doesn't answer", async () => {
    calendarHangs = true;
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setSystemTime(new Date("2026-12-26T10:00"));
    el = document.createElement("div");
    const root = createRoot(el);
    unmount = () => act(() => root.unmount());
    await act(async () => root.render(<PlanScreen week={null} personalHidden active />));
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_100)));
    expect($(".plan-notice").textContent).toContain("Waiting for your calendar");
  });

  it("types a new task onto the open day", async () => {
    await render();
    await click(`[data-view="${WED}"]`);
    await type('[aria-label="New task"]', "Book flights");
    expect($(`[data-day="${WED}"] [data-card]`).textContent).toContain("Book flights");
  });

  it("takes a typed estimate, and saves it with the plan", async () => {
    await render();
    await click(`${row("a")} [aria-label="Add Review the brief to Mon"]`);
    await click(`${row("a")} [aria-label="Time for Review the brief"]`);
    await type(`${row("a")} [role=listbox] input`, "soon");
    expect($(`${row("a")} [role=listbox]`).textContent).toContain("Try 45m");
    await type(`${row("a")} [role=listbox] input`, "1h 15m");
    expect(el.querySelector("[role=listbox]")).toBeNull();
    expect($('[data-card="a"]').textContent).toContain("1.25h");
    await click(".plan-save");
    await wait();
    expect(sent[0].args).toEqual({ id: "a", due: { date: `${MON}T10:00:00` }, duration: { amount: 75, unit: "minute" } });
    expect($(".plan-notice").textContent).toContain("Saved 1 task to Todoist.");
    expect(where("a")).toBe("Mon 10:00");
    expect($<HTMLButtonElement>(".plan-save").disabled).toBe(true);
  });

  it("picks a time from a menu, on a row and in the details", async () => {
    await render();
    await click(`${row("a")} [aria-label="Time for Review the brief"]`);
    const options = () => [...el.querySelectorAll<HTMLElement>("[role=option]")];
    expect(options().map((o) => o.textContent!.replace("✓", ""))).toEqual(["15m", "30m", "45m", "1h", "1.5h", "2h"]);
    await act(async () => options()[2].click());
    expect($(`${row("a")} [aria-label="Time for Review the brief"]`).textContent).toBe("45m");
    expect(el.querySelector(".plan-detail")).toBeNull();
    await click(`${row("a")} .task-body`);
    await click('.plan-detail [aria-label="Time for Review the brief"]');
    await act(async () => options()[4].click());
    expect($('.plan-detail [aria-label="Time for Review the brief"]').textContent).toBe("1.5h");
  });

  it("makes a task due by Friday, also one saved as any day in an older draft", async () => {
    localStorage.setItem("talos-week-plan", JSON.stringify({ week: MON, draft: { places: { b: { day: null, start: null, picked: true } } } }));
    await render();
    expect(where("b")).toBe("Fri");
    await click(`${row("a")} .task-body`);
    await act(async () => button("By Friday").click());
    expect($(".plan-notice").textContent).toContain("“Review the brief” is due by Friday.");
    expect(button("By Friday").getAttribute("aria-pressed")).toBe("true");
    await click(".plan-save");
    await wait();
    expect(sent.map((c) => c.args)).toEqual([{ id: "a", due: { date: "2027-01-01" } }, { id: "b", due: { date: "2027-01-01" } }]);
  });

  it("says what was saved, and offers Undo, while Claude is still working", async () => {
    claudeFound = true;
    claudeBusy = true;
    turns = [{ message: "Draft my week.", lines: [] }];
    await render();
    expect($(".plan-notice").textContent).toContain("Claude is drafting your week.");
    await click(`${row("a")} [aria-label="Add Review the brief to Mon"]`);
    expect($(".plan-notice").textContent).toContain("is on Mon at 10:00.");
    expect($(".plan-notice").textContent).toContain("Claude is working…");
    expect(button("Undo")).toBeDefined();
    await click(".plan-save");
    await wait();
    expect($(".plan-notice").textContent).toContain("Saved 1 task to Todoist.");
  });

  it("shows a task's details, saves a note right away, and Esc goes back", async () => {
    await render();
    await click(`${row("a")} button`);
    expect($(".plan-detail").textContent).toContain("Ask Tom first");
    await type('[aria-label="Add a note"]', "Tom said yes");
    await wait();
    expect($(".plan-detail").textContent).toContain("Tom said yes");
    await act(async () => button("Wed").click());
    expect($(".plan-detail")).not.toBeNull();
    await act(async () => void (document.activeElement as HTMLElement | null)?.blur());
    await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true })));
    expect($(".plan-detail")).toBeNull();
    expect($(`[data-day="${WED}"] [data-card="a"]`)).not.toBeNull();
  });

  it("opens a task beside the list and the calendar", async () => {
    await render();
    await click(`${row("a")} .task-body`);
    expect($('[aria-label="Task details"] .plan-detail h2').textContent).toBe("Review the brief");
    expect($(row("a")).dataset.selected).toBe("true");
    await click(`${row("b")} .task-body`);
    expect($(row("a")).dataset.selected).toBe("false");
    expect($(row("b")).dataset.selected).toBe("true");
    await click(`[data-view="${WED}"]`);
    expect($(`[aria-label="Week"] [data-day="${WED}"]`)).not.toBeNull();
    expect($(".plan-detail h2").textContent).not.toBe("Review the brief");
    await click('.plan-detail [aria-label="Close"]');
    expect(el.querySelector(".plan-detail")).toBeNull();
  });

  it("drafts an empty week once, and clears the draft in one click", async () => {
    claudeFound = true;
    reply = { summary: "Drafted.", tasks: [{ id: "a", day: WED, minutes: 45, why: "Overdue" }] };
    await render();
    await wait(150);
    expect(turns.map((t) => t.message)).toEqual(["Draft my week."]);
    expect(where("a")).toBe("Wed 9:00");
    expect($(row("a")).textContent).toContain("~45m");
    await act(async () => button("See why").click());
    expect($(".plan-chat").className).not.toContain("hidden");
    expect($(".plan-chat").textContent).toContain("Plan updated.");
    unmount();
    await render();
    await wait(150);
    expect(turns).toHaveLength(1);
    expect(where("a")).toBe("Wed 9:00");
    await act(async () => button("Clear draft").click());
    await wait();
    expect(where("a")).toBeUndefined();
    expect(turns).toHaveLength(1);
  });

  it("drafts again when the window closed before the request went out", async () => {
    claudeFound = true;
    localStorage.setItem("talos-week-plan", JSON.stringify({ week: MON, draft: { draftedWeek: MON }, seen: [] }));
    await render();
    await wait(150);
    expect(turns.map((t) => t.message)).toEqual(["Draft my week."]);
  });

  it("doesn't draft over a saved plan, or without the calendar", async () => {
    claudeFound = true;
    calendarFails = true;
    await render();
    expect($(".plan-notice").textContent).toContain("calendar didn’t load");
    expect($("[data-day]").textContent).toContain("Meetings didn’t load.");
    unmount();
    calendarFails = false;
    // A plan that's already saved isn't drafted again.
    localStorage.setItem("talos-week-plan", JSON.stringify({ week: MON, draft: {}, planSaved: true }));
    await render();
    await wait(100);
    expect(turns).toEqual([]);
  });

  describe("tidying up", () => {
    const suggestion = () => task("s", "Send Tom the budget", { labels: ["suggested"], description: "He asked twice.\n\nFrom Sync" });
    const key = (k: string) => act(async () => void document.body.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true })));
    beforeEach(() => {
      tasks = [task("a", "Review the brief", { due: { date: "2026-12-22" } }), task("i", "Buy a rack", { project_id: "in" }), task("j", "That thing", { project_id: "in" }), suggestion()];
    });

    it("doesn't come first without suggestions or inbox tasks, but is there whenever you want it", async () => {
      tasks = [task("a", "Review the brief", { due: { date: "2026-10-01" } })];
      await render();
      expect($(".tidy-view")).toBeNull();
      expect($("[aria-label=Week]")).not.toBeNull();
      await click('[data-source="tidy"]');
      expect($(".tidy-view").textContent).toContain("Review the brief");
      unmount();
      tasks = [];
      await render();
      expect($(".tidy-view")).toBeNull();
      await click('[data-source="tidy"]');
      expect($(".tidy-view").textContent).toContain("Everything is tidy.");
    });

    it("comes first, and stays skipped for the week but in reach", async () => {
      await render();
      expect($(".tidy-count").textContent).toBe("3 to go");
      expect($("[aria-label=Week]")).toBeNull();
      await click(".tidy-skip");
      expect($("[aria-label=Week]")).not.toBeNull();
      unmount();
      await render();
      expect($(".tidy-view")).toBeNull();
      await click('[data-source="tidy"]');
      expect($(".tidy-view")).not.toBeNull();
      expect(sent).toEqual([]);
    });

    it("doesn't come first once the week is planned", async () => {
      await render();
      await click(".tidy-skip");
      await click(`${row("a")} [aria-label^="Add "]`);
      await click(".plan-save");
      await wait();
      expect(JSON.parse(localStorage.getItem("talos-week-plan")!).planSaved).toBe(true);
      // Even if it wasn't skipped.
      localStorage.setItem("talos-week-plan", JSON.stringify({ ...JSON.parse(localStorage.getItem("talos-week-plan")!), tidySkipped: false }));
      unmount();
      await render();
      expect($(".tidy-view")).toBeNull();
      expect($('[data-source="tidy"]')).not.toBeNull();
    });

    it("has Claude sort once, drafts the week only after you leave, and saves what you accepted", async () => {
      claudeFound = true;
      reply = { summary: "Sorted.", tidy: [{ id: "i", place: "work", priority: 2, minutes: 30, why: "For the garage" }, { id: "s", place: "work" }] };
      await render();
      await wait(150);
      expect(turns.map((t) => t.message)).toEqual(["Tidy up my tasks."]);
      expect($(row("i")).textContent).toContain("For the garage");
      expect($<HTMLButtonElement>(".plan-save").disabled).toBe(true);
      await act(async () => [...$(row("i")).querySelectorAll("button")].find((b) => b.textContent === "Accept")!.click());
      expect($(".tidy-count").textContent).toBe("2 to go, 1 done");
      expect($('[data-decided="i"]').textContent).toContain("Work");
      await click(".plan-save");
      await wait();
      expect(said()).toEqual({ i: "Reviewed: filed in Work. Claude’s reason: For the garage" });
      expect(changed().map((c) => [c.type, c.args])).toEqual([
        ["item_move", { id: "i", project_id: "work" }],
        ["item_update", { id: "i", priority: 3, duration: { amount: 30, unit: "minute" } }],
      ]);
      await wait(150);
      expect(turns).toHaveLength(1);
      reply = {};
      await click(".tidy-skip");
      await wait(150);
      expect(turns.map((t) => t.message)).toEqual(["Tidy up my tasks.", "Draft my week."]);
    });

    it("sorts while the calendar hangs, and says so when Claude sorted nothing", async () => {
      claudeFound = true;
      calendarHangs = true;
      reply = { tidy: [{ id: "i", place: "work", why: "For the garage" }] };
      await render();
      await wait(150);
      expect($(row("i")).textContent).toContain("For the garage");
      expect($(".plan-notice").textContent).toContain("Claude sorted 1 task.");
      reply = { tidy: [] };
      await act(async () => button("AI sort").click());
      await wait(150);
      expect($(".plan-notice").textContent).toContain("Claude answered without sorting anything.");
    });

    it("shows every change Accept makes, and doesn't push deleting when Claude is unsure", async () => {
      claudeFound = true;
      tasks.push(task("late", "Order the adapter", { project_id: "in", due: { date: "2026-12-24" } }));
      reply = { tidy: [{ id: "late", when: "any" }, { id: "i", duplicateOf: "a", ask: "Is it the same one?" }, { id: "j", duplicateOf: "a" }] };
      await render();
      await wait(150);
      expect($(`${row("late")} [aria-label="Date for Order the adapter"]`).textContent).toBe("By Friday");
      const buttons = (id: string) => [...$(row(id)).querySelectorAll("button:not([role=radio])")].map((b) => b.textContent).filter((s) => /^(Keep|Delete|Merge)/.test(s ?? ""));
      // The main button is the last one.
      expect(buttons("i")).toEqual(["Merge", "Keep both"]);
      expect(buttons("j")).toEqual(["Keep both", "Merge"]);
    });

    it("works from the keyboard, and asks before deleting", async () => {
      await render();
      await key("ArrowDown");
      await key("Enter");
      expect($(".plan-notice").textContent).toContain("Accepted “Send Tom the budget”.");
      await key("Backspace");
      expect($('[data-decided="i"]').textContent).toContain("Delete");
      await key("e");
      await type('[aria-label="Title"]', "Email Sam about Tuesday");
      expect($(`${row("j")} .tidy-title`).textContent).toBe("Email Sam about Tuesday");
      await click(".plan-save");
      expect(sent).toEqual([]);
      expect($(".tidy-confirm").textContent).toContain("Buy a rack");
      await act(async () => button("Keep it").click());
      expect($(row("i"))).not.toBeNull();
      await click(`${row("i")} [aria-label="More for Buy a rack"]`);
      await act(async () => button("Delete").click());
      await click(".plan-save");
      await act(async () => button("Delete and save").click());
      await wait();
      expect(sent.filter((c) => c.type === "item_delete").map((c) => c.args.id)).toEqual(["i"]);
    });

    it("rescans: reloads Todoist and replaces Claude's suggestions, but keeps what you chose", async () => {
      claudeFound = true;
      reply = { tidy: [{ id: "i", place: "work", why: "Old idea" }, { id: "j", why: "Old too" }] };
      await render();
      await wait(150);
      await click(`${row("j")} [aria-label^="Date for"]`);
      await act(async () => button("Tomorrow").click());
      const chosen = $(`${row("j")} [aria-label^="Date for"]`).textContent;
      tasks.push(task("n", "Brand new", { project_id: "in" }));
      reply = { tidy: [{ id: "i", why: "New idea" }, { id: "n", why: "Just in" }] };
      const before = turns.length;
      await click(".tidy-rescan");
      await wait(200);
      expect(turns.slice(before).map((t) => t.message)).toEqual(["Tidy up my tasks again, from scratch."]);
      expect($(row("i")).textContent).toContain("New idea");
      expect($(".tidy-view").textContent).not.toContain("Old");
      expect($(row("n")).textContent).toContain("Just in");
      expect($(`${row("j")} [aria-label^="Date for"]`).textContent).toBe(chosen);
    });

    it("opens a task on the right, where everything about it can change, and Esc closes it", async () => {
      await render();
      expect($(".tidy-detail")).toBeNull();
      await click(`${row("i")} .tidy-title`);
      expect($("[aria-label='Task details']").textContent).toContain("Buy a rack");
      expect($(row("i"))).not.toBeNull();
      await click(".tidy-detail [aria-label=Labels] button");
      expect($(".tidy-detail [aria-label=Labels] button").getAttribute("aria-pressed")).toBe("true");
      const field = $<HTMLTextAreaElement>(".tidy-detail [aria-label=Description]");
      await act(async () => {
        field.focus();
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "For the garage");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () => field.blur());
      await key("Escape");
      expect($(".tidy-detail")).toBeNull();
      await click(".plan-save");
      await wait();
      expect(sent.map((c) => c.args)).toEqual([{ id: "i", labels: ["quick"], description: "For the garage" }]);
    });

    it("accepts from the list without opening the task, and keeps the open one", async () => {
      await render();
      await click(`${row("j")} .tidy-title`);
      await act(async () => [...$(row("i")).querySelectorAll("button")].find((b) => b.textContent === "Keep in Inbox")!.click());
      expect($(row("i"))).toBeNull();
      expect($(".tidy-detail").textContent).toContain("That thing");
    });

    it("finds a task you have twice without Claude, and merges it when you save", async () => {
      tasks.push(task("twin", "Review the brief!", { description: "Page 3 first", priority: 3 }));
      await render();
      const side = (which: string) => $(`${row("twin")} [data-merge=${which}]`).textContent;
      expect(side("keep")).toContain("Review the brief# Work");
      expect(side("drop")).toContain("Review the brief!# WorkP2");
      expect($(`${row("twin")} .tidy-merge`).textContent).toContain("Carried over: description, priority P2.");
      await act(async () => [...$(row("twin")).querySelectorAll("button")].find((b) => b.textContent === "Merge")!.click());
      expect($('[data-decided="twin"]').textContent).toContain("Merge into “Review the brief”");
      await click(".plan-save");
      expect($(".tidy-confirm")).toBeNull();
      await wait();
      expect(sent.map((c) => [c.type, c.args.id])).toEqual([["item_update", "a"], ["item_delete", "twin"]]);
      expect(sent[0].args.description).toContain("Page 3 first");
    });

    it("lets you choose which of the two stays", async () => {
      tasks.push(task("twin", "Review the brief!", { description: "Page 3 first" }));
      await render();
      await click(`${row("twin")} [data-merge=drop]`);
      expect($(`${row("twin")} [data-merge=keep]`).textContent).toContain("Review the brief!");
      expect($(".tidy-detail [data-merge=keep]").textContent).toContain("This task");
      await act(async () => [...$(row("twin")).querySelectorAll("button")].find((b) => b.textContent === "Merge")!.click());
      expect($(".plan-notice").textContent).toContain("Merged “Review the brief” into “Review the brief!” in Work. It’s deleted when you save.");
      await click(".plan-save");
      await wait();
      expect(sent.map((c) => [c.type, c.args.id])).toEqual([["item_update", "twin"], ["item_delete", "a"]]);
      expect(sent[0].args.due).toEqual({ date: "2026-12-22" });
    });

    it("remembers a pair you keep, and brings it back with Undo", async () => {
      tasks.push(task("twin", "Review the brief!"));
      await render();
      expect($('[aria-label="Duplicates"]').textContent).toContain("Duplicates 1");
      const press = async (name: string) => act(async () => [...$(row("twin")).querySelectorAll("button")].find((b) => b.textContent === name)!.click());
      await press("Keep both");
      expect($(row("twin"))).toBeNull();
      expect($(".plan-notice").textContent).toContain("Kept both “Review the brief!” and “Review the brief”.");
      await act(async () => button("Undo").click());
      await press("Keep both");
      expect(JSON.parse(localStorage.getItem("talos-tidy-reviews")!).apart).toEqual(["a|twin"]);
      expect(sent).toEqual([]);
      expect($('[data-decided="twin"] .tidy-comment').textContent).toBe("Not the same as “Review the brief”.");
      await click('[aria-label="Undo Review the brief!"]');
      expect($(row("twin"))).not.toBeNull();
    });

    it("copies a link to the open task", async () => {
      const write = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValueOnce().mockRejectedValueOnce(new Error("no"));
      vi.spyOn(console, "error").mockImplementationOnce(() => {});
      await render();
      await click(`${row("i")} .tidy-title`);
      await click(".todoist-copy");
      expect(write).toHaveBeenCalledWith("https://app.todoist.com/app/task/i");
      expect($(".todoist-copy").textContent).toContain("Copied");
      await click(".todoist-copy");
      expect($(".todoist-copy").textContent).toContain("Couldn’t copy");
      write.mockRestore();
    });

    it("lets you add your own reason to a decision, and saves it as a comment", async () => {
      await render();
      await act(async () => [...$(row("i")).querySelectorAll("button")].find((b) => b.textContent === "Keep in Inbox")!.click());
      await click('[data-decided="i"] .tidy-comment');
      const field = $('[aria-label="Todoist comment"]') as HTMLTextAreaElement;
      expect(field.value).toBe("Reviewed: kept.");
      await act(async () => {
        field.value = "Reviewed: kept. Tom needs it in January.";
        field.focus();
        field.blur();
      });
      await click(".plan-save");
      await wait();
      expect(sent.map((c) => [c.type, c.args])).toEqual([["note_add", { item_id: "i", content: "Reviewed: kept. Tom needs it in January." }]]);
    });

    it("merges every pair with the same title at once", async () => {
      tasks.push(task("twin", "Review the brief!"), task("x", "Renew the domain"), task("y", "Renew domain"));
      await render();
      await click(".tidy-merges");
      expect($('[aria-label="Duplicates"]')).toBeNull();
      await click(".plan-save");
      await wait();
      expect(sent.map((c) => [c.type, c.args.id])).toEqual([["item_delete", "twin"], ["item_delete", "y"]]);
    });

    it("sets a date from the menu or its calendar, and saves it", async () => {
      tasks.push(task("old", "Renew the domain", { due: { date: "2026-10-01" } }));
      await render();
      const date = (id: string) => $(`${row(id)} [aria-label^="Date for"]`);
      expect(date("i").textContent).toBe("+ date");
      await click(`${row("i")} [aria-label^="Date for"]`);
      await click('[aria-label="Next month"]');
      await click('[aria-label="January 20, 2027"]');
      expect($("[role=listbox]")).toBeNull();
      expect(date("i").textContent).toBe("Wed, Jan 20");
      await act(async () => [...$(row("i")).querySelectorAll("button")].find((b) => b.textContent === "Accept")!.click());
      expect($('[data-decided="i"]').textContent).toContain("Inbox, Wed, Jan 20");
      // A late task only needed a date.
      await click(`${row("old")} [aria-label^="Date for"]`);
      await click('[aria-label="Next month"]');
      await click('[aria-label="January 21, 2027"]');
      expect($(".plan-notice").textContent).toContain("“Renew the domain” is due Thu, Jan 21.");
      expect($('[data-decided="old"]').textContent).toContain("Thu, Jan 21");
      await click(".plan-save");
      await wait();
      expect(changed().map((c) => c.args)).toEqual([
        { id: "i", due: { date: "2027-01-20" } },
        { id: "old", due: { date: "2027-01-21" } },
      ]);
    });

    it("changes a value from its menu, and Esc closes only the menu", async () => {
      await render();
      const studio = vi.fn();
      window.addEventListener("keydown", studio);
      await click(`${row("i")} [aria-label="Priority for Buy a rack"]`);
      await act(async () => void $("[role=listbox]").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      window.removeEventListener("keydown", studio);
      expect($("[role=listbox]")).toBeNull();
      expect(studio).not.toHaveBeenCalled();
      await click(`${row("i")} [aria-label="Project for Buy a rack"]`);
      await type('[aria-label="Find a project or section"]', "wor");
      expect($(`${row("i")} [aria-label="Project for Buy a rack"]`).textContent).toBe("Work");
    });
  });

  describe("reviewing old tasks", () => {
    const OLD = "2026-06-01T10:00:00Z";
    const old = (id: string, extra: Partial<Task> = {}) => task(id, `Old ${id}`, { added_at: OLD, ...extra });
    const many = (n: number, extra: Partial<Task> = {}) => Array.from({ length: n }, (_, i) => old(`o${i}`, extra));
    const press = (id: string, text: string) => act(async () => [...$(row(id)).querySelectorAll("button")].find((b) => b.textContent === text)!.click());
    const shown = () => [...el.querySelectorAll<HTMLElement>("[data-task]")].map((r) => r.dataset.task);
    const reviewed = () => Object.keys(JSON.parse(localStorage.getItem("talos-tidy-reviews")!).reviewed);

    it("picks a few to decide on, without filing chips, and sums up before planning", async () => {
      tasks = many(3);
      await render();
      expect($(".tidy-count").textContent).toBe("3 to go");
      expect($(row("o0")).textContent).toContain("Added 208 days ago");
      expect($(`${row("o0")} [aria-label^="Project for"]`)).toBeNull();
      await press("o0", "Someday");
      await press("o1", "Keep");
      expect(reviewed()).toEqual(["o1"]);
      await click(`${row("o2")} [aria-label^="Date for"]`);
      await act(async () => [...el.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.textContent!.startsWith("By Friday"))!.click());
      expect($(".tidy-summary").textContent).toBe("3 decided: 1 to Someday, 1 this week, 1 kept");
      await click(".plan-save");
      await wait();
      expect(said()).toEqual({ o0: "Reviewed: moved to Someday.", o1: "Reviewed: kept.", o2: "Reviewed: given a date." });
      expect(changed().map((c) => c.args)).toEqual([{ id: "o0", labels: ["Someday"] }, { id: "o2", due: { date: "2027-01-01" } }]);
      expect(reviewed().sort()).toEqual(["o0", "o1", "o2"]);
      await act(async () => [...$(".tidy-view").querySelectorAll("button")].find((b) => b.textContent === "Plan the week")!.click());
      expect($("[aria-label=Week]")).not.toBeNull();
    });

    it("stops at ten from the backlog, and doesn't bring in more when they're done", async () => {
      tasks = many(20);
      await render();
      expect(shown()).toHaveLength(10);
      await press("o0", "Keep");
      expect(shown()).toHaveLength(9);
      unmount();
      await render();
      expect(shown()).toHaveLength(9);
    });

    it("forgets a decision you undo, and waits for the save to count a change", async () => {
      tasks = many(2);
      await render();
      await press("o0", "Keep");
      await act(async () => button("Undo").click());
      expect(reviewed()).toEqual([]);
      expect(shown()).toEqual(["o0", "o1"]);
      await press("o0", "Someday");
      saveFails = true;
      await click(".plan-save");
      await wait();
      expect(reviewed()).toEqual([]);
      expect($('[data-decided="o0"]')).not.toBeNull();
      saveFails = false;
      await click(".plan-save");
      await wait();
      expect(reviewed()).toEqual(["o0"]);
    });

    it("cleans up a project a list at a time, starting from what Claude would let go", async () => {
      claudeFound = true;
      sections = [{ id: "wish", project_id: "work", name: "Wishes" }];
      tasks = [...many(14), old("w1", { section_id: "wish" }), old("w2", { section_id: "wish" }), task("sub", "Part of it", { parent_id: "o1" })];
      reply = { tidy: [{ id: "o0", remove: "someday", priority: 1, minutes: 30, why: "No goal needs it" }, { id: "o1", remove: "someday" }, { id: "o2", title: "Email Sam the draft" }] };
      await render();
      await wait(150);
      expect($(".tidy-backlog").textContent).toContain("16 older tasks");
      await act(async () => button("Clean up").click());
      await wait(150);
      expect(turns[turns.length - 1].message).toBe("Clean up my old tasks in Work.");
      expect($("h2").textContent).toBe("Clean up Work");
      const box = (id: string) => $<HTMLInputElement>(`${row(id)} input[type=checkbox]`);
      // The one with a subtask is yours to check.
      expect([box("o0").checked, box("o1").checked, box("o3").checked]).toEqual([true, false, false]);
      expect($(row("o0")).textContent).toContain("No goal needs it");
      await act(async () => box("o3").click());
      await act(async () => button("Move 2 to Someday").click());
      expect(shown()).not.toContain("o0");
      await act(async () => button("Undo").click());
      expect(shown()).toContain("o0");
      await act(async () => button("Move 2 to Someday").click());
      await act(async () => button("Leave this list alone").click());
      expect(shown()).not.toContain("w1");
      expect($(".tidy-ignored").textContent).toContain("Wishes");
      // Claude has something to say about o1 and o2, so they stay.
      await act(async () => $(".tidy-keep").click());
      expect(shown()).toEqual(["o1", "o2"]);
      await press("o2", "Rename");
      await click(".plan-save");
      await wait();
      expect(said()).toMatchObject({ o0: "Reviewed: moved to Someday. Claude’s reason: No goal needs it", o2: "Reviewed: renamed, was “Old o2”.", o4: "Reviewed: kept." });
      expect(changed().map((c) => c.args)).toEqual([{ id: "o0", labels: ["Someday"] }, { id: "o2", content: "Email Sam the draft" }, { id: "o3", labels: ["Someday"] }]);
      await click('[aria-label="Include Wishes again"]');
      expect(shown()).toEqual(["o1", "w1", "w2"]);
    });

    it("cleans up without Claude, with nothing checked", async () => {
      tasks = many(16);
      await render();
      await act(async () => button("Clean up").click());
      expect(el.querySelectorAll(".tidy-row input:checked")).toHaveLength(0);
      expect($(".tidy-park")).toBeNull();
      await act(async () => button("Keep 16").click());
      expect($(".tidy-view").textContent).toContain("Nothing old is left here.");
      expect(sent).toEqual([]);
      await click(".tidy-back");
      expect($(".tidy-view").textContent).toContain("Everything is tidy.");
    });

    it("asks about tasks that sat in Someday, and brings one back", async () => {
      tasks = [old("k", { labels: ["Someday"] }), old("b", { labels: ["Someday", "quick"] }), old("d", { labels: ["Someday"] })];
      await render();
      await click('[data-source="tidy"]');
      expect($('[aria-label="Still want these?"]')).not.toBeNull();
      await press("k", "Keep in Someday");
      await press("b", "Bring back");
      await press("d", "Delete");
      await click(".plan-save");
      expect($(".tidy-confirm").textContent).toContain("Old d");
      await act(async () => button("Delete and save").click());
      await wait();
      expect(said()).toEqual({ k: "Reviewed: stays in Someday.", b: "Reviewed: taken out of Someday." });
      expect(changed().map((c) => [c.type, c.args])).toEqual([["item_update", { id: "b", labels: ["quick"] }], ["item_delete", { id: "d" }]]);
      unmount();
      await render();
      await click('[data-source="tidy"]');
      expect($(row("k"))).toBeNull();
    });

    it("finds a time before each deadline, and plans it", async () => {
      tasks = [task("x", "Send the report", { deadline: { date: WED }, duration: { amount: 60, unit: "minute" } }), task("y", "Pay the invoice", { deadline: { date: "2026-12-31" } }), task("p", "Fix the gate", { priority: 4 })];
      await render();
      await click('[data-source="tidy"]');
      expect(shown()).toEqual(["x", "y", "p"]);
      const time = (id: string) => $(`${row(id)} .tidy-slot`).textContent;
      expect([time("x"), time("y")]).toEqual(["Mon 10:00–11:00", "Mon 11:00–11:30"]);
      await press("x", "Plan it");
      expect($(".plan-notice").textContent).toContain("“Send the report” is on Mon, Dec 28 at 10:00.");
      await click(`${row("y")} .tidy-slot`);
      await act(async () => [...el.querySelectorAll<HTMLElement>("[role=option]")].find((o) => o.textContent!.startsWith("Tue"))!.click());
      await press("p", "Not now");
      await click(".plan-save");
      await wait();
      expect(said()).toEqual({ x: "Reviewed: planned.", y: "Reviewed: planned.", p: "Reviewed: not planned this week." });
      expect(changed().map((c) => c.args)).toEqual([{ id: "x", due: { date: `${MON}T10:00:00` } }, { id: "y", due: { date: "2026-12-29T09:00:00" } }]);
    });

    it("suggests no time without the calendar, but still a day", async () => {
      calendarFails = true;
      tasks = [task("x", "Send the report", { deadline: { date: WED } })];
      await render();
      await click('[data-source="tidy"]');
      expect($(".tidy-view").textContent).toContain("Your calendar didn’t load, so no times are suggested.");
      await press("x", "Wed, no time");
      await click(".plan-save");
      await wait();
      expect(changed().map((c) => c.args)).toEqual([{ id: "x", due: { date: WED } }]);
    });
  });
});
