import { useEffect, useEffectEvent, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { Extensions } from "@tiptap/core";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import { Markdown } from "@tiptap/markdown";
import { stickyExtensions } from "./editor";
import { joinFrontmatter, splitFrontmatter } from "./frontmatter";
import { Wikilink } from "./wikilink";
import { TaskPicker } from "./mentions";
import { TaskMention } from "./TaskMention";
import type { WidgetModule, WidgetProps } from "./types";

const MD_EXTENSIONS = ["md", "markdown", "txt"];
const SAVE_DELAY_MS = 600;
const POLL_MS = 2000;

const basename = (p: string) => p.split("/").pop()!.replace(/\.(md|markdown|txt)$/i, "");

/** Ask for a markdown file; `create` makes a new empty one. Returns the absolute path or null. */
export async function pickMarkdownFile(create = false): Promise<string | null> {
  if (create) {
    const path = await save({ defaultPath: "Note.md", filters: [{ name: "Markdown", extensions: ["md"] }] });
    if (!path) return null;
    await invoke("write_text_file", { path, content: "", expectedMtime: null });
    return path;
  }
  const path = await open({ multiple: false, filters: [{ name: "Markdown", extensions: MD_EXTENSIONS }] });
  return typeof path === "string" ? path : null;
}

type FileNoteProps = WidgetProps & {
  /** Type-specific editor extensions; receives the file path (e.g. to resolve links). */
  extensions: (path: string, setError: (e: string) => void) => Extensions;
  /** Shown when no file is chosen yet. */
  emptyText: string;
};

// A sticky backed by a markdown file on disk, shared by the Markdown file and Obsidian note widgets.
// Edits autosave to the file; external edits (another editor, sync) reload automatically unless
// there are unsaved edits here, in which case we ask. YAML frontmatter is hidden from the editor
// and written back unchanged (the editor would otherwise mangle it into a rule and a heading).
export function FileNoteEditor({ config, setConfig, setTitle, extensions, emptyText }: FileNoteProps) {
  const path = String(config.path ?? "");
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  /** mtime of the version on disk that the editor is based on. */
  const mtime = useRef<number | null>(null);
  const dirty = useRef(false);
  /** Raw frontmatter block of the loaded file, re-attached on save. */
  const frontmatter = useRef("");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const editor = useEditor(
    {
      extensions: [...stickyExtensions(), Markdown, ...extensions(path, setError)],
      content: "",
      onUpdate: ({ editor }) => {
        dirty.current = true;
        clearTimeout(timer.current);
        timer.current = setTimeout(() => saveNow(editor, path), SAVE_DELAY_MS);
      },
    },
    [path],
  );

  const load = async () => {
    if (!editor || !path) return;
    try {
      const f = await invoke<{ content: string; mtime: number }>("read_text_file", { path });
      const { frontmatter: fm, body } = splitFrontmatter(f.content);
      frontmatter.current = fm;
      editor.commands.setContent(body, { contentType: "markdown", emitUpdate: false });
      mtime.current = f.mtime;
      dirty.current = false;
      setConflict(false);
      setError(null);
    } catch (e) {
      setError(String(e));
    }
  };

  /**
   * Write `ed` to `file`. Both are passed explicitly (not read from the current render) so a
   * delayed or unmount-time save can never write one file's content into another.
   * `force` overwrites even if the file changed externally.
   */
  const saveNow = async (ed: Editor | null, file: string, force = false) => {
    clearTimeout(timer.current);
    if (!ed || !file || !dirty.current) return;
    try {
      mtime.current = await invoke<number>("write_text_file", {
        path: file,
        content: joinFrontmatter(frontmatter.current, ed.getMarkdown()),
        expectedMtime: force ? null : mtime.current,
      });
      dirty.current = false;
      setConflict(false);
      setError(null);
    } catch (e) {
      if (String(e) === "conflict") setConflict(true);
      else setError(String(e));
    }
  };

  const loadLatest = useEffectEvent(load);

  // Load on open / when the file changes (a new path makes a new editor); flush unsaved edits on unmount.
  useEffect(() => {
    loadLatest();
    const [ed, file] = [editor, path];
    return () => {
      if (dirty.current) saveNow(ed, file);
    };
  }, [editor, path]);

  // Watch the file for external changes.
  useEffect(() => {
    if (!path) return;
    const t = setInterval(async () => {
      try {
        const m = await invoke<number | null>("file_mtime", { path });
        if (m === null) return setError("File not found — it may have been moved or deleted.");
        if (m === mtime.current) return;
        if (dirty.current) setConflict(true);
        else loadLatest();
      } catch (e) {
        setError(String(e));
      }
    }, POLL_MS);
    return () => clearInterval(t);
  }, [path, editor]);

  const choose = async (create: boolean) => {
    const p = await pickMarkdownFile(create);
    if (!p) return;
    setConfig({ path: p });
    setTitle(basename(p));
  };

  if (!path) {
    return (
      <div className="md-empty">
        <div>{emptyText}</div>
        <div className="md-empty-actions">
          <button onClick={() => choose(false)}>Choose file…</button>
          <button onClick={() => choose(true)}>New file…</button>
        </div>
      </div>
    );
  }

  return (
    <>
      {conflict && (
        <div className="md-bar">
          Changed on disk.
          <button onClick={load}>Reload</button>
          <button onClick={() => saveNow(editor, path, true)}>Keep mine</button>
        </div>
      )}
      {error && <div className="md-bar md-error">{error}</div>}
      <EditorContent editor={editor} className="note-body" />
    </>
  );
}

/**
 * `[[wikilinks]]` shown as their raw text. Plain markdown has no link semantics for them, but
 * the node keeps them from being escaped (`\[\[`) when the file is saved.
 */
export const PlainWikilink = Wikilink.extend({
  renderHTML: ({ node }) => ["span", {}, `${node.attrs.embed ? "!" : ""}[[${node.attrs.raw}]]`],
  addProseMirrorPlugins: () => [],
});

const markdownExtensions = () => [PlainWikilink, TaskMention, TaskPicker];

function MarkdownFileWidget(props: WidgetProps) {
  return <FileNoteEditor {...props} extensions={markdownExtensions} emptyText="Show a markdown file as a sticky." />;
}

export const markdownFileWidget: WidgetModule = {
  type: "markdown",
  name: "Markdown file",
  icon: "📄",
  description: "A sticky that edits a .md file on disk",
  look: "note",
  defaults: { title: "Markdown", w: 300, h: 260, config: { path: "", color: "blue" } },
  fields: [
    {
      key: "path",
      label: "File",
      kind: "file",
      extensions: MD_EXTENSIONS,
      help: "Edits save back to this file. Changes made elsewhere reload automatically.",
    },
  ],
  component: MarkdownFileWidget,
};
