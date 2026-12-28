import type { CalEvent } from "../widgets/calendar";
import type { SyncCommand, Task, TodoistComment } from "../widgets/todoist";
import type { PlanContext, PlanData } from "./weekPlan";

/** What the Plan screen's tests share. Today is Saturday, so the week to plan starts on Monday the 28th. */

export const TODAY = "2026-12-26";
export const [MON, TUE, WED, THU, FRI] = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01"];
export const RECENT = "2026-12-20T10:00:00Z";
export const OLD = "2026-06-01T10:00:00Z";

export const PROJECTS = [
  { id: "in", name: "Inbox", inbox_project: true },
  { id: "work", name: "Work" },
  { id: "qf", name: "Quarterly Focus" },
  { id: "agent", name: "Agent" },
  { id: "team", name: "Team", workspace_id: "w1" },
];
export const SECTIONS = [
  { id: "admin", project_id: "work", name: "Admin" },
  { id: "ship", project_id: "qf", name: "Ship" },
];

export const task = (id: string, extra: Partial<Task> = {}): Task => ({ id, content: `Task ${id}`, priority: 1, due: null, labels: [], project_id: "work", section_id: null, added_at: RECENT, duration: null, ...extra });
export const minutes = (amount: number) => ({ amount, unit: "minute" as const });
export const event = (title: string, day: string, from: string, to: string, extra: Partial<CalEvent> = {}): CalEvent => ({
  id: title, title, start: new Date(`${day}T${from}`).getTime(), end: new Date(`${day}T${to}`).getTime(), allDay: false, calendar: "Work", color: "", optional: false, ...extra,
});
export const context = (tasks: Task[], extra: Partial<PlanData> = {}): PlanContext => ({
  data: { tasks, projects: PROJECTS, sections: SECTIONS, comments: {}, events: [], goals: [{ id: "ship", title: "Ship" }], ...extra },
  hours: { start: 9, end: 15, includeWeekend: false },
  now: new Date(`${TODAY}T10:00`),
});

/** Todoist's side of a save: runs commands on its tasks, and can refuse some. */
export class FakeTodoist {
  tasks = new Map<string, Task>();
  comments: Record<string, TodoistComment[]> = {};
  sent: SyncCommand[] = [];
  refuse: (c: SyncCommand) => boolean = () => false;
  private closed = new Map<string, Task>();
  private ran = new Set<string>();
  private next = 1;

  constructor(tasks: Task[] = [], comments: Record<string, TodoistComment[]> = {}) {
    for (const t of tasks) this.tasks.set(t.id, t);
    this.comments = structuredClone(comments);
  }

  list = () => [...this.tasks.values()].map((t) => ({ ...t, note_count: this.comments[t.id]?.length ?? 0 }));
  types = () => this.sent.map((c) => c.type);

  sync(commands: SyncCommand[]) {
    const ids: Record<string, string> = {};
    const real = (id: unknown) => ids[String(id)] ?? String(id);
    const status: Record<string, unknown> = {};
    for (const c of commands) {
      this.sent.push(c);
      status[c.uuid] = this.refuse(c) ? { error: "Nope" } : "ok";
      if (status[c.uuid] !== "ok" || this.ran.has(c.uuid)) continue;
      this.ran.add(c.uuid);
      const { type, args: a } = c;
      const id = real(a.id ?? a.item_id);
      const t = this.tasks.get(id);
      if (type === "item_add") {
        const added = `new${this.next++}`;
        ids[c.temp_id!] = added;
        this.tasks.set(added, task(added, a as Partial<Task>));
      } else if (type === "note_add") {
        const note = `note${this.next++}`;
        ids[c.temp_id!] = note;
        (this.comments[id] ??= []).push({ id: note, content: String(a.content), posted_at: new Date().toISOString() });
      } else if (type === "note_delete") for (const key of Object.keys(this.comments)) this.comments[key] = this.comments[key].filter((n) => n.id !== a.id);
      else if (type === "item_uncomplete") this.tasks.set(id, this.closed.get(id)!);
      else if (!t) status[c.uuid] = { error: "Item not found" };
      else if (type === "item_delete") this.tasks.delete(id);
      else if (type === "item_close") {
        this.closed.set(id, t);
        this.tasks.delete(id);
      } else if (type === "item_update") this.tasks.set(id, { ...t, ...(a as Partial<Task>), id });
      else if (type === "item_move") {
        const section = SECTIONS.find((s) => s.id === a.section_id);
        this.tasks.set(id, { ...t, project_id: section?.project_id ?? String(a.project_id), section_id: section?.id ?? null });
      }
    }
    return { sync_status: status, temp_id_mapping: ids };
  }
}
