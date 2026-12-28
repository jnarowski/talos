import { type Task, addTask, fetchTasks, fetchTasksById, resolveTask } from "./todoist";

/**
 * Tasks suggested for you by your agents (such as the /action-items skill), waiting in Todoist
 * with the `suggested` label until you decide. They live on the Agent board's Review section and
 * carry no due date, so they stay out of your normal views. The description holds the context, then
 * an optional `Due: <natural language>` line and a `From [source](url)` line.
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
  /** Natural-language due date for the task once approved, e.g. "friday". */
  due?: string;
  /** 4 = p1 (most urgent) … 1 = p4. */
  priority?: number;
  labels: string[];
  /** The Todoist task it was read from. */
  task: Task;
};

export const SUGGESTED = "suggested";

/** A suggestion read back from its Todoist task. */
export function fromTask(t: Task): PendingTask {
  const lines = (t.description ?? "").split("\n");
  let meeting = "Suggested";
  let url: string | undefined;
  let due: string | undefined;
  // The Due and From lines sit at the end; everything above them is context.
  while (lines.length) {
    const line = lines[lines.length - 1].trim();
    const from = line.match(/^From \[(.+)\]\((\S+)\)$/) ?? line.match(/^From (.+)$/);
    const dueLine = line.match(/^Due: (.+)$/);
    if (from) [meeting, url] = [from[1], from[2]];
    else if (dueLine) due = dueLine[1];
    else if (line) break;
    lines.pop();
  }
  const context = lines.join("\n").trim() || undefined;
  return { id: t.id, content: t.content, meeting, url, context, due, priority: t.priority, labels: t.labels ?? [], task: t };
}

export async function loadPending(): Promise<PendingTask[]> {
  return (await fetchTasks(`@${SUGGESTED}`)).map(fromTask);
}

/** Close the suggestion and swap its `suggested` label for the outcome, so agents can learn from it. */
const resolve = (t: PendingTask, outcome: "approved" | "done" | "dismissed", ...note: string[]) =>
  resolveTask(t.id, [...t.labels.filter((l) => l !== SUGGESTED), outcome], ...note);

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
 * Create the real task in your Inbox (or optional target project/section), then close the suggestion as approved.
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
  const task: {
    content: string;
    description: string;
    priority?: number;
    project_id?: string;
    section_id?: string;
  } = {
    content: t.content,
    description: description(t.context, t),
    priority: t.priority,
  };
  if (options?.projectId) task.project_id = options.projectId;
  if (options?.sectionId) task.section_id = options.sectionId;
  let created: Task;
  try {
    created = await addTask({ ...task, due_string: dueString });
  } catch (e) {
    // Agents sometimes write a due Todoist can't parse ("start of next sprint"): add it undated, keeping the phrase.
    if (!dueString || !String(e).includes("Invalid date format")) throw e;
    created = await addTask({
      ...task,
      description: description(t.context, t).replace(/(From .*)$/, `Due: ${dueString}\n$1`),
    });
  }
  await Promise.all([resolve(t, "approved"), onCreated?.(created.id)]);
}
