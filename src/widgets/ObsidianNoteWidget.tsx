import { invoke } from "@tauri-apps/api/core";
import { FoldHeadings } from "./foldHeadings";
import { FileNoteEditor } from "./MarkdownFileWidget";
import { Wikilink } from "./wikilink";
import { MentionPicker, WikilinkPicker } from "./mentions";
import { TaskMention } from "./TaskMention";
import { ProjectEmbed } from "./ProjectEmbed";
import type { WidgetModule, WidgetProps } from "./types";

// A note in an Obsidian vault: frontmatter (properties) is hidden and kept, [[wikilinks]] open in
// the note's vault, `[[` searches notes and `@@` searches tasks and notes.
const obsidianExtensions = (path: string, setError: (e: string) => void) => [
  Wikilink.configure({
    onOpen: (target) => invoke("open_wikilink", { from: path, target }).catch((e) => setError(String(e))),
  }),
  TaskMention,
  ProjectEmbed,
  MentionPicker,
  WikilinkPicker,
];

function ObsidianNoteWidget(props: WidgetProps) {
  const { config, setConfig } = props;
  const foldable = Boolean(config.foldHeadings);
  const extensions = (path: string, setError: (e: string) => void) => [
    ...obsidianExtensions(path, setError),
    ...(foldable
      ? [
          FoldHeadings.configure({
            collapsed: (config.collapsed as string[] | undefined) ?? [],
            onChange: (collapsed) => setConfig({ collapsed }),
          }),
        ]
      : []),
  ];
  // Keyed because the editor only picks up its extensions when it is created.
  return (
    <FileNoteEditor key={String(foldable)} {...props} extensions={extensions} emptyText="Show an Obsidian note as a sticky." />
  );
}

export const obsidianNoteWidget: WidgetModule = {
  type: "obsidian",
  name: "Obsidian note",
  icon: "💎",
  description: "A sticky that edits a note in your Obsidian vault",
  look: "note",
  defaults: { title: "Obsidian", w: 300, h: 260, config: { path: "", color: "purple" } },
  fields: [
    {
      key: "path",
      label: "Note",
      kind: "file",
      extensions: ["md"],
      help: "Edits save back to this note. Changes made in Obsidian reload automatically.",
    },
    {
      key: "foldHeadings",
      label: "Collapsible headings",
      kind: "toggle",
      help: "Adds an arrow beside each heading to fold its section. Folding never changes the note.",
    },
  ],
  component: ObsidianNoteWidget,
};
