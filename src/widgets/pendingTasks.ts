import { type Outcome, SUGGESTED, decidedLabels, sameLabel } from "./agentLabels";
import { type Task, type TodoistProject, type TodoistSection, addTask, fetchProjects, fetchSections, fetchTasks, fetchTasksById, resolveTask } from "./todoist";

/**
 * Tasks suggested for you by your agents (such as the /action-items skill), waiting in Todoist
 * with the `Suggested` label until you decide. They live in the Agent board's Review section and
 * carry no due date, so they stay out of your normal views. Priority, deadline and labels are set on
 * the suggestion itself. The description holds the context, then an optional
 * `Where: <Project> / <Section>` line, an optional `Due: <natural language>` line and a `From [source](url)` line.
 */
export type PendingTask = {
  /** The suggestion's Todoist task id. */
  id: string;
  content: string;
  /** Where it came from, e.g. a meeting title or "Slack: #channel". */
  meeting: string;
  /** Link back to the source. */
  url?: string;
  /** Why it's suggested; becomes the new task's description. */
  context?: string;
  /** Where the task goes once approved: "Project" or "Project / Section". */
  where?: string;
  /** Natural-language due date for the task once approved, e.g. "friday". */
  due?: string;
  /** 4 = p1 (most urgent) … 1 = p4. */
  priority?: number;
  labels: string[];
  /** The Todoist task it was read from. */
  task: Task;
};

/** A suggestion read back from its Todoist task. */
export function fromTask(t: Task): PendingTask {
  const lines = (t.description ?? "").split("\n");
  let meeting = "Suggested";
  let url: string | undefined;
  let due: string | undefined;
  let where: string | undefined;
  // The Where, Due and From lines sit at the end; everything above them is context.
  while (lines.length) {
    const line = lines[lines.length - 1].trim();
    const from = line.match(/^From \[(.+)\]\((\S+)\)$/) ?? line.match(/^From (.+)$/);
    const dueLine = line.match(/^Due: (.+)$/);
    const whereLine = line.match(/^Where: (.+)$/);
    if (from) [meeting, url] = [from[1], from[2]];
    else if (dueLine) due = dueLine[1];
    else if (whereLine) where = whereLine[1];
    else if (line) break;
    lines.pop();
  }
  const context = lines.join("\n").trim() || undefined;
  return { id: t.id, content: t.content, meeting, url, context, where, due, priority: t.priority, labels: t.labels ?? [], task: t };
}

export async function loadPending(): Promise<PendingTask[]> {
  // Suggested cards in the board's other sections are your agents' ideas for their own work.
  return (await fetchTasks(`@${SUGGESTED} & /Review`)).map(fromTask);
}

/** The project and section a `Where:` line names, or undefined when there's no such place. */
export function findPlace(
  where: string | undefined,
  projects: TodoistProject[],
  sections: TodoistSection[],
): { projectId: string; sectionId: string | null } | undefined {
  if (!where) return undefined;
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const whole = projects.find((p) => same(p.name, where));
  if (whole) return { projectId: whole.id, sectionId: null };
  for (const p of projects) {
    const section = sections.find((s) => s.project_id === p.id && same(`${p.name} / ${s.name}`, where));
    if (section) return { projectId: p.id, sectionId: section.id };
  }
  return undefined;
}

/** Close the suggestion with its outcome in the labels, so agents can learn from it. */
const resolve = (t: PendingTask, outcome: Outcome, ...note: string[]) =>
  resolveTask(t.id, decidedLabels(t.labels, outcome), ...note);

export const dismissPending = (t: PendingTask) => resolve(t, "dismissed", "Dismissed.");

/** Close an already-created suggestion as approved without creating a second task (retry-safe). */
export const finalizeApprovedPending = (t: PendingTask) => resolve(t, "approved");

/** You already did it: close the suggestion without creating a task. */
export const donePending = (t: PendingTask) => resolve(t, "done", "Already done.");

const description = (context: string | undefined, t: PendingTask) => {
  const source = t.url ? `From [${t.meeting}](${t.url})` : `From ${t.meeting}`;
  return context ? `${context}\n\n${source}` : source;
};

export type ApprovePendingOptions = {
  projectId?: string;
  sectionId?: string;
  dueString?: string;
};

/**
 * Create the real task with everything the suggestion says about it, then close the suggestion as approved.
 * It goes to the place in `options`, else the one the suggestion names, else your Inbox.
 * `onCreated` gets the new task's id as soon as it exists, without waiting for the suggestion to close.
 */
export async function approvePending(
  t: PendingTask,
  onCreated?: (id: string) => Promise<unknown>,
  options?: ApprovePendingOptions,
): Promise<void> {
  // Another widget, the Todoist app or an agent may have resolved it since this one last refreshed.
  if (!(await fetchTasksById([t.id])).length) return;
  const dueString = options?.dueString ?? t.due;
  const asked = options?.projectId || options?.sectionId;
  const place = t.where && !asked ? findPlace(t.where, ...(await Promise.all([fetchProjects(), fetchSections()]))) : undefined;
  // A place that isn't there stays readable on the task, which lands in the Inbox.
  const context = t.where && !asked && !place ? [t.context, `Where: ${t.where}`].filter(Boolean).join("\n\n") : t.context;
  const projectId = options?.projectId ?? place?.projectId;
  const sectionId = options?.sectionId ?? place?.sectionId;
  const labels = t.labels.filter((l) => !sameLabel(l, SUGGESTED));
  const task = {
    content: t.content,
    description: description(context, t),
    priority: t.priority,
    ...(labels.length > 0 && { labels }),
    ...(t.task.deadline && { deadline_date: t.task.deadline.date.slice(0, 10) }),
    ...(projectId && { project_id: projectId }),
    ...(sectionId && { section_id: sectionId }),
  };
  let created: Task;
  try {
    created = await addTask({ ...task, due_string: dueString });
  } catch (e) {
    // Agents sometimes write a due Todoist can't parse ("start of next sprint"): add it undated, keeping the phrase.
    if (!dueString || !String(e).includes("Invalid date format")) throw e;
    created = await addTask({
      ...task,
      description: task.description.replace(/(From .*)$/, `Due: ${dueString}\n$1`),
    });
  }
  await Promise.all([resolve(t, "approved"), onCreated?.(created.id)]);
}
