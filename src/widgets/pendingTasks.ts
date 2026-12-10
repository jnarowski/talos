import { type Task, addTask, createTask, describeAndMove, fetchTasks, fetchTasksById, resolveTask } from "./todoist";

/**
 * Tasks suggested for JP by his agents (Claude's daily-action-items skill, Orin), waiting in Todoist
 * with the `suggested` label until he decides. They live on the Agent board's Review section and
 * carry no due date, so they stay out of his normal views. The description holds the context, then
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
  return { id: t.id, content: t.content, meeting, url, context, due, priority: t.priority, labels: t.labels ?? [] };
}

export async function loadPending(): Promise<PendingTask[]> {
  return (await fetchTasks(`@${SUGGESTED}`)).map(fromTask);
}

/** Close the suggestion and swap its `suggested` label for the outcome, so agents can learn from it. */
const resolve = (t: PendingTask, outcome: "approved" | "done" | "dismissed") =>
  resolveTask(t.id, [...t.labels.filter((l) => l !== SUGGESTED), outcome]);

export const dismissPending = (t: PendingTask) => resolve(t, "dismissed");

/** JP already did it: close the suggestion without creating a task. */
export const donePending = (t: PendingTask) => resolve(t, "done");

/** The suggestion as a quick-add line ("Send the deck friday p2"), for editing before approval. */
export const quickAddText = (t: PendingTask) =>
  [t.content, t.due, t.priority && t.priority > 1 ? `p${5 - t.priority}` : ""].filter(Boolean).join(" ");

const description = (context: string | undefined, t: PendingTask) => {
  const source = t.url ? `From [${t.meeting}](${t.url})` : `From ${t.meeting}`;
  return context ? `${context}\n\n${source}` : source;
};

/**
 * Create the real task in JP's Inbox (or the chosen project), then close the suggestion as approved.
 * With `edited`, the line goes to Todoist's quick-add as typed (it parses due, @label, p1), then the
 * edited description and project are set.
 */
export type PendingEdits = { text: string; context: string; projectId?: string };

export async function approvePending(t: PendingTask, edited?: PendingEdits) {
  // Another widget, the Todoist app or an agent may have resolved it since this one last refreshed.
  if (!(await fetchTasksById([t.id])).length) return;
  if (!edited) {
    const task = { content: t.content, description: description(t.context, t), priority: t.priority };
    try {
      await addTask({ ...task, due_string: t.due });
    } catch (e) {
      // Agents sometimes write a due Todoist can't parse ("start of next sprint"): add it undated, keeping the phrase.
      if (!t.due || !String(e).includes("Invalid date format")) throw e;
      await addTask({ ...task, description: description(t.context, t).replace(/(From .*)$/, `Due: ${t.due}\n$1`) });
    }
    return resolve(t, "approved");
  }
  // Quick-add can't set a description, so it's added (and the project set) once the task exists.
  const task = await createTask(edited.text);
  await resolve(t, "approved");
  await describeAndMove(task.id, description(edited.context.trim(), t), edited.projectId);
}
