import { useEffect, useEffectEvent } from "react";
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import { inlineMarkdown } from "./inlineMarkdown";
import { setTaskDone, useLiveTask } from "./taskStore";
import { dayLabel, isoDay, taskUrl } from "./todoist";
import { openExternal } from "../sdk/openExternal";

// In markdown a task chip is a plain link, so the file still reads well in Obsidian.
const TASK_LINK = /^\[((?:\\.|[^\]\\\n])*)\]\(todoist:\/\/task\?id=([\w-]+)\)/;
const escapeLabel = (s: string) => s.replace(/[\\[\]]/g, "\\$&");
const unescapeLabel = (s: string) => s.replace(/\\(.)/g, "$1");

const openLink = (url: string) => void openExternal(url).catch(console.error);

function TaskChipView({ node, updateAttributes }: ReactNodeViewProps) {
  const id = String(node.attrs.id);
  const saved = String(node.attrs.content);
  const live = useLiveTask(id);

  // Keep the stored title current, so it reads right in the file and when the task is gone.
  const syncSaved = useEffectEvent(() => {
    if (live && live.content !== saved) updateAttributes({ content: live.content });
  });
  useEffect(() => syncSaved(), [live?.content]);

  const done = live === null || !!live?.checked;
  const day = live?.due?.date.slice(0, 10);
  const now = new Date();
  const prio = live ? 5 - live.priority : 4;

  return (
    <NodeViewWrapper as="span" className={`task-chip p${prio}${done ? " done" : ""}`} data-todoist-task={id}>
      <input
        type="checkbox"
        checked={done}
        title={done ? "Reopen in Todoist" : "Complete in Todoist"}
        onChange={() => void setTaskDone(id, !done).catch(console.error)}
      />
      <span className="task-chip-title" title="Open in Todoist" onClick={() => openLink(taskUrl(id))}>
        {inlineMarkdown(live?.content ?? saved, openLink)}
      </span>
      {day && !done && <span className={`task-chip-due${day < isoDay(now) ? " late" : ""}`}>{dayLabel(day, now)}</span>}
    </NodeViewWrapper>
  );
}

/** A Todoist task inline in a sticky, live: checkbox completes it, title opens it, due date shown. */
export const TaskMention = Node.create({
  name: "todoistTask",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes: () => ({ id: { default: "" }, content: { default: "" } }),

  parseHTML: () => [
    {
      tag: "a[data-todoist-task]",
      getAttrs: (el) => ({ id: el.getAttribute("data-todoist-task"), content: el.textContent ?? "" }),
    },
  ],

  // No href, so the Link mark doesn't also claim it when HTML is parsed back.
  renderHTML: ({ node }) => ["a", { "data-todoist-task": node.attrs.id, class: "task-chip" }, node.attrs.content],

  renderText: ({ node }) => node.attrs.content,

  markdownTokenizer: {
    name: "todoistTask",
    level: "inline",
    start: (src) => src.search(/\[[^\]\n]*\]\(todoist:\/\/task/),
    tokenize: (src) => {
      const m = src.match(TASK_LINK);
      if (m) return { type: "todoistTask", raw: m[0], content: unescapeLabel(m[1]), id: m[2] };
    },
  },

  parseMarkdown: (token, h) => h.createNode("todoistTask", { id: token.id, content: token.content }),

  renderMarkdown: (node) => `[${escapeLabel(String(node.attrs?.content ?? ""))}](${taskUrl(String(node.attrs?.id))})`,

  addNodeView() {
    return ReactNodeViewRenderer(TaskChipView, {
      as: "span",
      // Let the checkbox and title handle their own clicks instead of selecting the node.
      stopEvent: ({ event }) => !!(event.target as HTMLElement).closest?.("input, .task-chip-title"),
    });
  },
});
