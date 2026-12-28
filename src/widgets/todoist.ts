import { httpJson, httpText } from "../sdk/http";

const API = "https://api.todoist.com/api/v1";
const AUTH = { Authorization: "Bearer env:TODOIST_TOKEN" };

export type Due = { date: string; string?: string; is_recurring?: boolean; timezone?: string | null };

export type Task = {
  id: string;
  content: string;
  /** 4 = p1 (most urgent) … 1 = p4. */
  priority: number;
  /** `date` is YYYY-MM-DD, or YYYY-MM-DDTHH:MM:SS[Z] when the task has a time. */
  due: Due | null;
  /** Hard deadline, separate from the due date. */
  deadline?: { date: string } | null;
  labels?: string[];
  /** Markdown notes. */
  description?: string;
  checked?: boolean;
  project_id?: string;
  section_id?: string | null;
  parent_id?: string | null;
  duration?: { amount: number; unit: "minute" | "day" } | null;
  /** How many comments it has. */
  note_count?: number;
  added_at?: string;
};

export type TodoistComment = { id: string; content: string; posted_at: string; file_attachment?: unknown };

export type TodoistProject = {
  id: string;
  name: string;
  inbox_project?: boolean;
  /** The team or family workspace it's in. Personal projects have none. */
  workspace_id?: string | null;
  folder_id?: string | null;
  parent_id?: string | null;
  /** Its place among the projects beside it. */
  child_order?: number;
};

export type TodoistSection = {
  id: string;
  project_id: string;
  name: string;
  section_order?: number;
};

/** Preset views; "custom" uses the widget's own filter. */
export const VIEWS: Record<string, { label: string; filter: string }> = {
  today: { label: "Today & overdue", filter: "today | overdue" },
  week: { label: "Overdue + next 7 days", filter: "overdue | 7 days" },
  upcoming: { label: "Upcoming (7 days)", filter: "7 days & !today" },
  custom: { label: "Custom filter", filter: "" },
};

export function viewFilter(view: string, custom: string): string {
  return view === "custom" ? custom.trim() : (VIEWS[view] ?? VIEWS.today).filter;
}

export async function fetchTasks(filter: string): Promise<Task[]> {
  const url = `${API}/tasks/filter?limit=200&query=${encodeURIComponent(filter)}`;
  const tasks: Task[] = [];
  let cursor: string | null | undefined;
  do {
    const page = cursor ? `${url}&cursor=${encodeURIComponent(cursor)}` : url;
    // No proxy cache: after closing a task, the next refresh must not return the stale list.
    const res = await httpJson<{ results: Task[]; next_cursor?: string | null }>(page, { headers: AUTH, cacheSec: 0 });
    tasks.push(...res.results);
    cursor = res.next_cursor;
  } while (cursor);
  return tasks;
}

/** Todoist's named colors (labels, projects). */
export const TODOIST_COLORS: Record<string, string> = {
  berry_red: "#b8256f",
  red: "#db4035",
  orange: "#ff9933",
  yellow: "#fad000",
  olive_green: "#afb83b",
  lime_green: "#7ecc49",
  green: "#299438",
  mint_green: "#6accbc",
  teal: "#158fad",
  sky_blue: "#14aaf5",
  light_blue: "#96c3eb",
  blue: "#4073ff",
  grape: "#884dff",
  violet: "#af38eb",
  lavender: "#eb96eb",
  magenta: "#e05194",
  salmon: "#ff8d85",
  charcoal: "#808080",
  grey: "#b8b8b8",
  taupe: "#ccac93",
};

/** Label name → hex color. Unknown colors (and shared labels you don't own) are left out. */
export function labelColors(labels: { name: string; color: string }[]): Record<string, string> {
  return Object.fromEntries(labels.filter((l) => TODOIST_COLORS[l.color]).map((l) => [l.name, TODOIST_COLORS[l.color]]));
}

export async function fetchLabelColors(): Promise<Record<string, string>> {
  // Labels rarely change; share one fetch across widgets for 5 minutes.
  const res = await httpJson<{ results: { name: string; color: string }[] }>(`${API}/labels?limit=200`, {
    headers: AUTH,
    cacheSec: 300,
  });
  return labelColors(res.results);
}

export const closeTask = (id: string) => httpText(`${API}/tasks/${id}/close`, { method: "POST", headers: AUTH });

export const reopenTask = (id: string) => httpText(`${API}/tasks/${id}/reopen`, { method: "POST", headers: AUTH });

export const taskUrl = (id: string) => `todoist://task?id=${encodeURIComponent(id)}`;

/** A link to share or paste: it works in a browser too. */
export const taskWebUrl = (id: string) => `https://app.todoist.com/app/task/${encodeURIComponent(id)}`;

/** Opens Todoist's own Quick Add window with `text` filled in; nothing is added until you submit it there. */
export const quickAddUrl = (text: string) => `todoist://openquickadd?content=${encodeURIComponent(text)}`;

/** Up to `limit` active tasks matching `query` (today's and overdue when empty), for pickers. */
export async function searchTasks(query: string, limit = 6): Promise<Task[]> {
  // Filter syntax characters would turn the search into a different filter.
  const q = query.replace(/[&|!(),\\]/g, " ").trim();
  const filter = q ? `search: ${q}` : "today | overdue";
  const url = `${API}/tasks/filter?limit=${limit}&query=${encodeURIComponent(filter)}`;
  const res = await httpJson<{ results: Task[] }>(url, { headers: AUTH, cacheSec: 0 });
  return res.results;
}

/** Tasks completed from `since` up to `until` (local days). A repeating task's occurrences aren't included. */
export async function fetchCompleted(since: string, until: string): Promise<Task[]> {
  const at = (day: string) => encodeURIComponent(new Date(`${day}T00:00`).toISOString());
  const url = `${API}/tasks/completed/by_completion_date?limit=200&since=${at(since)}&until=${at(until)}`;
  const tasks: Task[] = [];
  let cursor: string | null | undefined;
  do {
    const page = cursor ? `${url}&cursor=${encodeURIComponent(cursor)}` : url;
    const res = await httpJson<{ items: Task[]; next_cursor?: string | null }>(page, { headers: AUTH, cacheSec: 0 });
    tasks.push(...res.items);
    cursor = res.next_cursor;
  } while (cursor);
  return tasks;
}

/** The active tasks among `ids`; completed or deleted ones are left out. */
export async function fetchTasksById(ids: string[]): Promise<Task[]> {
  const url = `${API}/tasks?limit=200&ids=${ids.map(encodeURIComponent).join(",")}`;
  const res = await httpJson<{ results: Task[] }>(url, { headers: AUTH, cacheSec: 0 });
  return res.results;
}

/**
 * Reschedule a task to `day`. Uses the Sync API with a full due object because the REST
 * `due_date` update drops recurrence.
 */
export async function rescheduleTask(t: Task, day: string): Promise<void> {
  const uuid = crypto.randomUUID();
  const res = await httpJson<{ sync_status: Record<string, unknown> }>(`${API}/sync`, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/x-www-form-urlencoded" },
    body: `commands=${encodeURIComponent(
      JSON.stringify([{ type: "item_update", uuid, args: { id: t.id, due: movedDue(t.due, day) } }]),
    )}`,
    cacheSec: 0,
  });
  // Sync answers 200 even when the command fails; the per-command status says.
  const status = res.sync_status[uuid];
  if (status !== "ok") throw new Error(`Reschedule failed: ${JSON.stringify(status)}`);
}

/** `due` moved to `day`, keeping its time (and timezone) and, for recurring tasks, the recurrence. */
export function movedDue(due: Due | null, day: string): Due {
  if (!due) return { date: day };
  let date = day;
  if (due.date.endsWith("Z")) {
    // Fixed-timezone times are UTC: keep the local time of day on the new local day.
    const t = new Date(due.date);
    const local = new Date(`${day}T00:00`);
    local.setHours(t.getHours(), t.getMinutes());
    date = local.toISOString().replace(/\.\d{3}Z$/, "Z");
  } else if (due.date.length > 10) date = day + due.date.slice(10);
  const moved: Due = { date };
  if (due.timezone) moved.timezone = due.timezone;
  if (due.is_recurring) Object.assign(moved, { string: due.string, is_recurring: true });
  return moved;
}

/** Create a task from exact fields; unlike quick-add, the content isn't parsed for dates or tags. */
export const addTask = (task: {
  content: string;
  description?: string;
  due_string?: string;
  priority?: number;
  project_id?: string;
  section_id?: string;
}) =>
  httpJson<Task>(`${API}/tasks`, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/json" },
    body: JSON.stringify(task),
    cacheSec: 0,
  });

/** Projects as Todoist's sidebar lists them: your own, then each workspace's, with subprojects under their parent. */
export function sidebarOrder(projects: TodoistProject[]): TodoistProject[] {
  const ids = new Set(projects.map((p) => p.id));
  const under = (parent: string | null): TodoistProject[] =>
    projects
      .filter((p) => (p.parent_id && ids.has(p.parent_id) ? p.parent_id : null) === parent)
      .sort((a, b) => (a.workspace_id ?? "").localeCompare(b.workspace_id ?? "") || (a.folder_id ?? "").localeCompare(b.folder_id ?? "") || (a.child_order ?? 0) - (b.child_order ?? 0))
      .flatMap((p) => [p, ...under(p.id)]);
  return under(null);
}

export async function fetchProjects(): Promise<TodoistProject[]> {
  const res = await httpJson<{ results: TodoistProject[] }>(`${API}/projects?limit=200`, {
    headers: AUTH,
    cacheSec: 120,
  });
  return sidebarOrder(res.results ?? []);
}

export async function fetchSections(projectId?: string): Promise<TodoistSection[]> {
  const query = projectId ? `&project_id=${encodeURIComponent(projectId)}` : "";
  const res = await httpJson<{ results: TodoistSection[] }>(`${API}/sections?limit=200${query}`, {
    headers: AUTH,
    cacheSec: 120,
  });
  return [...(res.results ?? [])].sort((a, b) => (a.section_order ?? 0) - (b.section_order ?? 0));
}

/** Move a task to a project and/or section via the Sync API. */
export async function moveTask(id: string, target: { project_id?: string; section_id?: string }): Promise<void> {
  if (!target.project_id && !target.section_id) return;
  const uuid = crypto.randomUUID();
  const args: Record<string, string> = { id };
  if (target.section_id) args.section_id = target.section_id;
  else if (target.project_id) args.project_id = target.project_id;
  const res = await httpJson<{ sync_status: Record<string, unknown> }>(`${API}/sync`, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/x-www-form-urlencoded" },
    body: `commands=${encodeURIComponent(JSON.stringify([{ type: "item_move", uuid, args }]))}`,
    cacheSec: 0,
  });
  const status = res.sync_status[uuid];
  if (status !== "ok") throw new Error(`Move task failed: ${JSON.stringify(status)}`);
}

/** A write for Todoist's Sync API. Todoist ignores a `uuid` it has already run, so retrying one is safe. */
export type SyncCommand = { type: string; uuid: string; temp_id?: string; args: Record<string, unknown> };

const SYNC_BATCH = 50;

/** Run `commands` in order. Returns what failed, by command uuid, and the real ids of anything created, by temp id. */
export async function syncCommands(
  commands: SyncCommand[],
): Promise<{ failed: Map<string, string>; ids: Record<string, string> }> {
  const failed = new Map<string, string>();
  const ids: Record<string, string> = {};
  for (let i = 0; i < commands.length; i += SYNC_BATCH) {
    const batch = commands.slice(i, i + SYNC_BATCH);
    try {
      const res = await httpJson<{ sync_status: Record<string, unknown>; temp_id_mapping?: Record<string, string> }>(
        `${API}/sync`,
        {
          method: "POST",
          headers: { ...AUTH, "Content-Type": "application/x-www-form-urlencoded" },
          body: `commands=${encodeURIComponent(JSON.stringify(batch))}`,
          cacheSec: 0,
        },
      );
      Object.assign(ids, res.temp_id_mapping);
      // Sync answers 200 even when a command fails; the per-command status says.
      for (const { uuid } of batch) {
        const status = res.sync_status[uuid];
        if (status === "ok") continue;
        const error = (status as { error?: unknown } | undefined)?.error;
        failed.set(uuid, typeof error === "string" ? error : JSON.stringify(status ?? "no answer"));
      }
    } catch (e) {
      for (const { uuid } of batch) failed.set(uuid, e instanceof Error ? e.message : String(e));
    }
  }
  return { failed, ids };
}

/** A task's comments, oldest first. */
export async function fetchComments(taskId: string): Promise<TodoistComment[]> {
  const res = await httpJson<{ results: TodoistComment[] }>(
    `${API}/comments?limit=200&task_id=${encodeURIComponent(taskId)}`,
    { headers: AUTH, cacheSec: 0 },
  );
  return [...(res.results ?? [])].sort((a, b) => a.posted_at.localeCompare(b.posted_at));
}

export const addComment = (taskId: string, content: string) =>
  httpJson<TodoistComment>(`${API}/comments`, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/json" },
    body: JSON.stringify({ task_id: taskId, content }),
    cacheSec: 0,
  });

/** Replace a task's labels and complete it, in one Sync call. `note` is added as a comment first. */
export async function resolveTask(id: string, labels: string[], note?: string): Promise<void> {
  const commands = [
    ...(note ? [{ type: "note_add", uuid: crypto.randomUUID(), temp_id: crypto.randomUUID(), args: { item_id: id, content: note } }] : []),
    { type: "item_update", uuid: crypto.randomUUID(), args: { id, labels } },
    { type: "item_close", uuid: crypto.randomUUID(), args: { id } },
  ];
  const res = await httpJson<{ sync_status: Record<string, unknown> }>(`${API}/sync`, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/x-www-form-urlencoded" },
    body: `commands=${encodeURIComponent(JSON.stringify(commands))}`,
    cacheSec: 0,
  });
  // Sync answers 200 even when a command fails; the per-command status says.
  const failed = commands.map((c) => res.sync_status[c.uuid]).filter((st) => st !== "ok");
  if (failed.length) throw new Error(`Task update failed: ${JSON.stringify(failed)}`);
}

/** Create a task from natural language, e.g. "call mom tomorrow 5pm p1 #Home". */
export const quickAdd = (text: string) =>
  httpText(`${API}/tasks/quick`, {
    method: "POST",
    headers: { ...AUTH, "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });

/** Quick-add a task (natural language, as above) and return it. */
export const createTask = async (text: string): Promise<Task> => JSON.parse(await quickAdd(text)) as Task;

/** Local calendar date as YYYY-MM-DD. */
export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** The `count` local days starting today, as YYYY-MM-DD. */
export const nextDays = (now: Date, count = 7) =>
  Array.from({ length: count }, (_, i) => isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + i)));

/** Words to append to a quick-add so the task lands on `day`. */
export function dayPhrase(day: string, now: Date): string {
  const label = dayLabel(day, now);
  return label === "Today" || label === "Tomorrow" ? label.toLowerCase() : day;
}

/** "Today", "Tomorrow", else e.g. "Fri, Nov 6", for a YYYY-MM-DD day. With the year when it's over half a year away. */
export function dayLabel(day: string, now: Date): string {
  if (day === isoDay(now)) return "Today";
  if (day === isoDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))) return "Tomorrow";
  const date = new Date(`${day}T00:00`);
  const far = Math.abs(date.getTime() - now.getTime()) > 183 * 86_400_000;
  return date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", ...(far && { year: "numeric" }) });
}

/** Deadline display: label plus whether it's passed ("late") or is today ("soon"). */
export function deadlineInfo(t: Pick<Task, "deadline">, now: Date): { label: string; state: "late" | "soon" | "" } | null {
  const day = t.deadline?.date.slice(0, 10);
  if (!day) return null;
  const today = isoDay(now);
  return { label: dayLabel(day, now), state: day < today ? "late" : day === today ? "soon" : "" };
}

export type Group = { key: string; label: string; overdue: boolean; tasks: Task[] };

/**
 * Group tasks by day: Overdue, Today, Tomorrow, then dated days, then No date. Within a day,
 * higher priority first, then by time.
 */
export function groupTasks(tasks: Task[], now: Date): Group[] {
  const today = isoDay(now);
  const groups = new Map<string, Group>();
  for (const t of tasks) {
    const day = t.due?.date.slice(0, 10);
    const [key, label] = !day
      ? ["~", "No date"] // sorts after all dates
      : day < today
        ? ["0", "Overdue"]
        : [day, dayLabel(day, now)];
    if (!groups.has(key)) groups.set(key, { key, label, overdue: key === "0", tasks: [] });
    groups.get(key)!.tasks.push(t);
  }
  const byUrgency = (a: Task, b: Task) => b.priority - a.priority || (a.due?.date ?? "").localeCompare(b.due?.date ?? "");
  return [...groups.values()]
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((g) => ({ ...g, tasks: g.tasks.sort(byUrgency) }));
}

/** `groups` plus empty groups for any of `days` that have none, in order (drop targets while dragging). */
export function withEmptyDays(groups: Group[], days: string[], now: Date): Group[] {
  const have = new Set(groups.map((g) => g.key));
  const empty = days.filter((d) => !have.has(d)).map((d) => ({ key: d, label: dayLabel(d, now), overdue: false, tasks: [] }));
  return [...groups, ...empty].sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** Local "2:30 PM" for timed tasks, else "". Date-times without a Z are already local. */
export const dueTime = (t: Task) =>
  t.due && t.due.date.length > 10 ? new Date(t.due.date).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "";
