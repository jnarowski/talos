import { useEffect, useEffectEvent, useState } from "react";
import { Node } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react";
import { inlineMarkdown } from "./inlineMarkdown";
import { HEALTH_LABEL, ago, projectSlugId, updateSummary } from "./linear";
import { useLiveProject } from "./projectStore";
import { dayLabel, isoDay } from "./todoist";
import { openExternal } from "../sdk/openExternal";

// In markdown a project card is a link on its own line, so the file still reads well in Obsidian.
const PROJECT_LINE = /^\[((?:\\.|[^\]\\\n])*)\]\((https:\/\/linear\.app\/[^)\s]+)\)[ \t]*(?:\n|$)/;
const escapeLabel = (s: string) => s.replace(/[\\[\]]/g, "\\$&");
const unescapeLabel = (s: string) => s.replace(/\\(.)/g, "$1");

const openLink = (url: string) => void openExternal(url).catch(console.error);

/** A status update's full text, one line per block: headings bold, list items bulleted, inline markdown kept. */
function FullUpdate({ body }: { body: string }) {
  return (
    <>
      {body
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((line, i) => {
          const heading = line.match(/^#+\s*(.*)$/);
          const item = line.match(/^(?:[-*]|\d+\.)\s+(.*)$/);
          const text = heading?.[1] ?? item?.[1] ?? line.replace(/^>\s*/, "");
          return (
            <div key={i} className={heading ? "project-card-line heading" : "project-card-line"}>
              {item && "• "}
              {inlineMarkdown(text, openLink)}
            </div>
          );
        })}
    </>
  );
}

function ProjectCardView({ node, updateAttributes }: ReactNodeViewProps) {
  const slugId = String(node.attrs.slugId);
  const saved = { name: String(node.attrs.name), url: String(node.attrs.url) };
  const { project: live, error } = useLiveProject(slugId);
  // View-only: not saved, so a sticky always reloads collapsed.
  const [expanded, setExpanded] = useState(false);

  // Keep the stored name and URL current, so the link reads right in the file and when the project is gone.
  const syncSaved = useEffectEvent(() => {
    if (live && (live.name !== saved.name || live.url !== saved.url)) updateAttributes({ name: live.name, url: live.url });
  });
  useEffect(() => syncSaved(), [live?.name, live?.url]);

  const now = new Date();
  const closed = live?.status?.type === "completed" || live?.status?.type === "canceled";
  const due = live?.targetDate;
  const pct = live ? Math.round(live.progress * 100) : 0;
  const update = live?.lastUpdate;

  return (
    <NodeViewWrapper className="project-card" data-linear-project={slugId}>
      <div className="project-card-head">
        <span className="project-card-name" title="Open in Linear" onClick={() => openLink(live?.url ?? saved.url)}>
          {live?.name ?? saved.name}
        </span>
        {live?.status && (
          <span className="project-card-status" style={{ "--status": live.status.color } as React.CSSProperties}>
            {live.status.name}
          </span>
        )}
      </div>
      {live ? (
        <>
          <div className="project-card-progress">
            <div className="project-card-bar">
              <div style={{ width: `${pct}%` }} />
            </div>
            <span>{pct}%</span>
            {due && (
              <span className={`project-card-due${!closed && due < isoDay(now) ? " late" : ""}`}>Due {dayLabel(due, now)}</span>
            )}
          </div>
          {update ? (
            <div className="project-card-update">
              <span className={`project-card-health ${update.health}`}>{HEALTH_LABEL[update.health]}</span>
              <span className="project-card-ago"> · {ago(update.createdAt, now)}</span>
              <div
                className={`project-card-body${expanded ? " expanded" : ""}`}
                title={expanded ? "Show less" : "Show the full update"}
                onClick={(e) => !(e.target as HTMLElement).closest("a") && setExpanded(!expanded)}
              >
                {expanded ? <FullUpdate body={update.body} /> : updateSummary(update.body)}
              </div>
            </div>
          ) : (
            <div className="project-card-muted">No status updates yet</div>
          )}
        </>
      ) : (
        <div className="project-card-muted">
          {live === null ? "Project not found in Linear" : error ? `Couldn't load: ${error}` : "Loading…"}
        </div>
      )}
    </NodeViewWrapper>
  );
}

/** A Linear project as a live card in a sticky: status, progress, target date and latest status update. */
export const ProjectEmbed = Node.create({
  name: "linearProject",
  group: "block",
  atom: true,
  selectable: true,
  draggable: true,

  addAttributes: () => ({ slugId: { default: "" }, name: { default: "" }, url: { default: "" } }),

  parseHTML: () => [
    {
      tag: "div[data-linear-project]",
      getAttrs: (el) => ({
        slugId: el.getAttribute("data-linear-project"),
        url: el.getAttribute("data-url") ?? "",
        name: el.textContent ?? "",
      }),
    },
  ],

  renderHTML: ({ node }) => [
    "div",
    { "data-linear-project": node.attrs.slugId, "data-url": node.attrs.url, class: "project-card" },
    node.attrs.name,
  ],

  renderText: ({ node }) => node.attrs.name,

  markdownTokenizer: {
    name: "linearProject",
    level: "block",
    start: (src) => src.search(/^\[[^\]\n]*\]\(https:\/\/linear\.app\/[^)\s]*\/project\//m),
    tokenize: (src) => {
      const m = src.match(PROJECT_LINE);
      const slugId = m && projectSlugId(m[2]);
      if (m && slugId) return { type: "linearProject", raw: m[0], name: unescapeLabel(m[1]), url: m[2], slugId };
    },
  },

  parseMarkdown: (token, h) => h.createNode("linearProject", { slugId: token.slugId, name: token.name, url: token.url }),

  renderMarkdown: (node) => `[${escapeLabel(String(node.attrs?.name ?? ""))}](${String(node.attrs?.url ?? "")})`,

  addNodeView() {
    return ReactNodeViewRenderer(ProjectCardView, {
      // Let the name and the update handle their own clicks instead of selecting the node.
      stopEvent: ({ event }) => !!(event.target as HTMLElement).closest?.(".project-card-name, .project-card-body"),
    });
  },
});
