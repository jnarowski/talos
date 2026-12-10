// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { TextSelection } from "@tiptap/pm/state";
import { stickyExtensions } from "./editor";
import { FoldHeadings, sections, toggleFold } from "./foldHeadings";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));

const NOTE = ["# One", "", "intro", "", "## Notes", "", "first", "", "## Notes", "", "second", "", "# Two", "", "outro"].join("\n");

let editor: Editor;
const onChange = vi.fn();
const onUpdate = vi.fn();

const open = (collapsed: string[] = [], md = NOTE) => {
  editor = new Editor({
    extensions: [...stickyExtensions(), Markdown, FoldHeadings.configure({ collapsed, onChange })],
    content: md,
    contentType: "markdown",
    onUpdate,
  });
  return editor;
};
const fold = (key: string) => editor.view.dispatch(toggleFold(editor.state, key));
const hidden = () => [...editor.view.dom.querySelectorAll(".fold-hidden")].map((n) => n.textContent);
const caretIn = (text: string) => {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) at = pos;
  });
  editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, at)));
};

afterEach(() => {
  editor.destroy();
  onChange.mockClear();
  onUpdate.mockClear();
});

describe("heading sections", () => {
  it("runs to the next heading of the same or higher level", () => {
    const [one, notes, notesAgain, two] = sections(open().state.doc);
    expect(one.end).toBe(two.pos);
    expect(notes.end).toBe(notesAgain.pos);
    expect(notesAgain.end).toBe(two.pos);
    expect(two.end).toBe(editor.state.doc.content.size);
  });

  it("offers no toggle on a heading with nothing under it", () => {
    open([], "# Empty\n\n# Full\n\ntext");
    expect(editor.view.dom.querySelectorAll(".fold-toggle")).toHaveLength(1);
  });
});

describe("folding", () => {
  it("hides nested headings along with the section", () => {
    open();
    fold("1:One:0");
    expect(hidden()).toEqual(["intro", expect.stringContaining("Notes"), "first", expect.stringContaining("Notes"), "second"]);
  });

  it("folds repeated headings independently", () => {
    open();
    fold("2:Notes:1");
    expect(hidden()).toEqual(["second"]);
  });

  it("is not an edit: nothing to save and the markdown is complete", () => {
    open();
    const before = editor.getMarkdown();
    fold("1:One:0");
    expect(onUpdate).not.toHaveBeenCalled();
    expect(editor.getMarkdown()).toBe(before);
  });

  it("reports the folded keys and unfolds on a second toggle", () => {
    open();
    fold("1:One:0");
    expect(onChange).toHaveBeenLastCalledWith(["1:One:0"]);
    fold("1:One:0");
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(hidden()).toEqual([]);
  });

  it("drops keys for headings that no longer exist", () => {
    open(["1:Gone:0"]);
    fold("1:Two:0");
    expect(onChange).toHaveBeenLastCalledWith(["1:Two:0"]);
  });

  it("restores saved folds, including across a file reload", () => {
    open(["1:Two:0"]);
    expect(hidden()).toEqual(["outro"]);
    editor.commands.setContent(NOTE.replace("outro", "changed"), { contentType: "markdown", emitUpdate: false });
    expect(hidden()).toEqual(["changed"]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("moves the caret out of a section being folded", () => {
    open();
    caretIn("outro");
    fold("1:Two:0");
    expect(hidden()).toEqual(["outro"]);
    expect(editor.state.selection.$head.parent.textContent).toBe("Two");
  });

  it("unfolds when the caret lands in hidden content", () => {
    open(["1:Two:0"]);
    caretIn("outro");
    expect(hidden()).toEqual([]);
    expect(onChange).toHaveBeenLastCalledWith([]);
  });
});
