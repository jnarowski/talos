import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { stickyExtensions } from "./editor";
import { Wikilink } from "./wikilink";
import { MentionPicker, WikilinkPicker } from "./mentions";
import { TaskMention } from "./TaskMention";
import { ProjectEmbed } from "./ProjectEmbed";
import type { WidgetModule, WidgetProps } from "./types";

// Rich-text sticky note stored in the Talos state (see editor.ts for formatting).
function NoteWidget({ config, setConfig }: WidgetProps) {
  // Pending autosave; flushed on unmount (e.g. the note is dragged to another monitor).
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; flush: () => void } | null>(null);
  useEffect(
    () => () => {
      if (!pending.current) return;
      clearTimeout(pending.current.timer);
      pending.current.flush();
    },
    [],
  );
  const editor = useEditor({
    extensions: [
      ...stickyExtensions(),
      // @@ searches tasks, Linear projects and notes, [[ notes only; links open in Obsidian, chips and cards are live.
      Wikilink.configure({ onOpen: (target) => void invoke("open_obsidian_note", { target }).catch(console.error) }),
      TaskMention,
      ProjectEmbed,
      MentionPicker,
      WikilinkPicker,
    ],
    content: String(config.html ?? ""),
    // Autosave, debounced. Content is shared across profiles and monitors.
    onUpdate: ({ editor }) => {
      if (pending.current) clearTimeout(pending.current.timer);
      const flush = () => {
        pending.current = null;
        setConfig({ html: editor.getHTML() });
      };
      pending.current = { timer: setTimeout(flush, 500), flush };
    },
  });
  return <EditorContent editor={editor} className="note-body" />;
}

/** Sticky note colors (Stickies-style pastels). */
export const NOTE_COLORS: Record<string, string> = {
  yellow: "#f7eebb",
  orange: "#f8dfc4",
  pink: "#f6d9dd",
  purple: "#e2dcf5",
  blue: "#d5e4f4",
  green: "#d8ebcf",
  gray: "#e8e7e3",
};

// No settings form: content is edited in place; title and color live in the frame.
export const noteWidget: WidgetModule = {
  type: "note",
  name: "Note",
  icon: "🗒️",
  description: "Sticky note with markdown-style formatting",
  look: "note",
  defaults: { title: "Note", w: 260, h: 200, config: { html: "", color: "yellow" } },
  component: NoteWidget,
};
