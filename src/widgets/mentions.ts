import { linkTarget, loadNotes, noteName, rankNotes } from "./obsidianSearch";
import { type PickerSource, createPicker } from "./picker";
import { createTask, dayLabel, searchTasks } from "./todoist";
import { searchProjects } from "./linear";

/** Obsidian notes; picking one inserts a `[[wikilink]]`. */
const notesSource: PickerSource = {
  label: "Notes",
  search: async (query) => {
    const all = await loadNotes();
    return rankNotes(all, query).map((n) => {
      const dir = n.path.slice(0, n.path.length - noteName(n.path).length - 1);
      return {
        key: `${n.vault}/${n.path}`,
        label: noteName(n.path),
        detail: dir || undefined,
        insert: { type: "wikilink", attrs: { raw: linkTarget(n, all) } },
      };
    });
  },
};

/** Active Todoist tasks (today's when nothing is typed); picking one inserts a live task chip. */
const tasksSource: PickerSource = {
  label: "Tasks",
  search: async (query) =>
    (await searchTasks(query)).map((t) => ({
      key: t.id,
      label: t.content,
      detail: t.due ? dayLabel(t.due.date.slice(0, 10), new Date()) : undefined,
      insert: { type: "todoistTask", attrs: { id: t.id, content: t.content } },
    })),
  // Quick Add, so "call Sam tomorrow p1 #Work" sets the date, priority and project.
  create: {
    noun: "task",
    run: async (text) => {
      const t = await createTask(text);
      return { type: "todoistTask", attrs: { id: t.id, content: t.content } };
    },
  },
};

/** Linear projects (recently updated ones when nothing is typed); picking one inserts a live project card. */
const projectsSource: PickerSource = {
  label: "Projects",
  search: async (query) =>
    (await searchProjects(query)).map((p) => ({
      key: p.slugId,
      label: p.name,
      detail: p.status?.name,
      insert: { type: "linearProject", attrs: { slugId: p.slugId, name: p.name, url: p.url } },
    })),
};

/**
 * `@@` searches everything that can go in a sticky. Doubled so a single `@` (a Todoist label in
 * Quick Add text, an email) never opens or ends it. Needs the Wikilink, TaskMention and ProjectEmbed nodes.
 */
export const MentionPicker = createPicker({
  name: "mentionPicker",
  char: "@@",
  sources: [tasksSource, projectsSource, notesSource],
  debounce: 150,
});

/** `[[` searches notes only, like Obsidian; allowed mid-word. Needs the Wikilink node. */
export const WikilinkPicker = createPicker({ name: "wikilinkPicker", char: "[[", sources: [notesSource], allowedPrefixes: null });

/** `@@` for Todoist tasks only, for stickies without Obsidian links. Needs the TaskMention node. */
export const TaskPicker = createPicker({ name: "taskPicker", char: "@@", sources: [tasksSource], debounce: 150 });
