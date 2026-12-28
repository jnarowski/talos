import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { type Task, deadlineInfo } from "./todoist";

type Props = {
  title: ReactNode;
  deadline?: Task["deadline"];
  labels?: string[];
  colors: Record<string, string>;
  now: Date;
  check?: ReactNode;
  /** Its project, where the list doesn't already say so. */
  project?: ReactNode;
  /** More for the quiet line. */
  facts?: ReactNode;
  /** At the end of the row, such as its time. */
  end?: ReactNode;
  onOpen?: () => void;
  /** Below the quiet line. */
  children?: ReactNode;
};

/**
 * The one way to draw a Todoist task, in every widget and in the Weekly Studio: checkbox, title, a quiet line with
 * its deadline, project and labels, then what's at the end. The row around it (a flex box) adds clicks and dragging.
 */
export function TaskLine({ title, deadline, labels = [], colors, now, check, project, facts, end, onOpen, children }: Props) {
  const due = deadline && deadlineInfo({ deadline }, now);
  return (
    <>
      {check}
      <div className={cn("todoist-body", onOpen && "task-body cursor-pointer")} onClick={onOpen}>
        <span className="todoist-content">{title}</span>
        {(due || project || labels.length > 0 || facts) && (
          <div className="todoist-meta text-muted-foreground">
            {due && <span title="Deadline" className={cn("todoist-deadline", due.state)}>⚑ {due.label}</span>}
            {project && <span className="task-project">{project}</span>}
            <Labels labels={labels} colors={colors} />
            {facts}
          </div>
        )}
        {children}
      </div>
      {end}
    </>
  );
}

/** Each label's name after a tag icon, both in its Todoist color, as in Todoist. */
export function Labels({ labels, colors }: { labels: string[]; colors: Record<string, string> }) {
  return labels.map((l) => (
    <span key={l} className="todoist-tag" style={colors[l] ? { color: colors[l] } : undefined}>
      <svg className="todoist-tag-icon" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M8.6 2.5H13a.5.5 0 0 1 .5.5v4.4a1 1 0 0 1-.3.7l-5.6 5.6a1 1 0 0 1-1.4 0L2.3 9.8a1 1 0 0 1 0-1.4l5.6-5.6a1 1 0 0 1 .7-.3Z" />
        <circle cx="10.75" cy="5.25" r="1" />
      </svg>
      {l}
    </span>
  ));
}
