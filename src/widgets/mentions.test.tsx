// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import { createRoot, type Root } from "react-dom/client";
import { Markdown } from "@tiptap/markdown";
import { stickyExtensions } from "./editor";
import { Wikilink } from "./wikilink";
import { MentionPicker, WikilinkPicker } from "./mentions";
import { TaskMention } from "./TaskMention";
import { resetTaskStore } from "./taskStore";
import { ProjectEmbed } from "./ProjectEmbed";
import { resetProjectStore } from "./projectStore";

const TASK = { id: "t1", content: "Fix calendar popover", priority: 4, due: { date: "2020-01-01" } };
const CREATED = { id: "t2", content: "Call Sam", priority: 1, due: null };
const PROJECT = {
  id: "uuid-1",
  slugId: "0123456789ab",
  name: "Realtime v2",
  url: "https://linear.app/sb/project/realtime-v2-0123456789ab",
  targetDate: "2020-01-01",
  progress: 0.64,
  status: { name: "In Progress", type: "started", color: "#f2c94c" },
  lastUpdate: { health: "atRisk", body: "## Summary\nSocket reconnect landed; QA next\n\n- Load tests **green**", createdAt: "2020-01-01T00:00:00Z" },
};
let closed: string[] = [];
let quickAdded: string[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: { request?: { url: string; method: string; body?: string } }) => {
    if (cmd === "list_obsidian_notes")
      return [
        { vault: "V", path: "projects/Calendar widget spec" },
        { vault: "V", path: "a/Home" },
        { vault: "V", path: "b/Home" },
      ];
    if (cmd === "http_request") {
      const { url, method, body } = args.request!;
      if (url === "https://api.linear.app/graphql") {
        const { variables } = JSON.parse(body!);
        const hit = variables.ids
          ? variables.ids.includes(PROJECT.slugId)
          : !variables.filter || PROJECT.name.toLowerCase().includes(variables.filter.name.containsIgnoreCase.toLowerCase());
        return { status: 200, body: JSON.stringify({ data: { projects: { nodes: hit ? [PROJECT] : [] } } }) };
      }
      if (url.endsWith("/tasks/quick")) {
        const { text } = JSON.parse(body!);
        quickAdded.push(text);
        if (text.includes("fail")) return { status: 500, body: "boom" };
        return { status: 200, body: JSON.stringify(CREATED) };
      }
      if (method === "POST") {
        closed.push(url);
        return { status: 204, body: "" };
      }
      const ids = new URL(url).searchParams.get("ids");
      if (ids) {
        const active = [TASK, CREATED].filter((t) => ids.split(",").includes(t.id) && !closed.some((u) => u.includes(`/${t.id}/close`)));
        return { status: 200, body: JSON.stringify({ results: active }) };
      }
      const search = decodeURIComponent(new URL(url).searchParams.get("query") ?? "");
      const gone = closed.some((u) => u.includes("/t1/close"));
      const hit = !gone && (!search.startsWith("search:") || TASK.content.toLowerCase().includes(search.slice(8).trim()));
      return { status: 200, body: JSON.stringify({ results: hit ? [TASK] : [] }) };
    }
  }),
}));

const settle = (ms = 80) => new Promise((r) => setTimeout(r, ms));
const key = (editor: Editor, k: string) =>
  editor.view.someProp("handleKeyDown", (f) => f(editor.view, new KeyboardEvent("keydown", { key: k })));
/** Type like a person: one transaction per character, through the view's text-input handlers. */
async function type(editor: Editor, text: string) {
  for (const ch of text) {
    const { from, to } = editor.state.selection;
    const handled = editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, ch, () => editor.state.tr.insertText(ch, from, to)));
    if (!handled) editor.view.dispatch(editor.state.tr.insertText(ch, from, to));
    await settle(5);
  }
  await settle(400);
}
const extensions = () => [...stickyExtensions(), Markdown, Wikilink, TaskMention, ProjectEmbed, MentionPicker, WikilinkPicker];

// Rendered through React like the widgets, so React node views (task chips) mount.
const roots: Root[] = [];
async function makeEditor(content = ""): Promise<Editor> {
  let editor: Editor | null = null;
  function Host() {
    const ed = useEditor({ extensions: extensions(), content });
    editor = ed;
    return <EditorContent editor={ed} />;
  }
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  roots.push(root);
  root.render(<Host />);
  await settle(30);
  return editor!;
}

afterEach(() => {
  roots.splice(0).forEach((r) => r.unmount());
  document.body.innerHTML = "";
  closed = [];
  quickAdded = [];
  resetTaskStore();
  resetProjectStore();
});

describe("[[ note search", () => {
  it("inserts the picked note as a wikilink that survives an HTML round-trip", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("See [[cal");
    await settle();
    expect(document.querySelector(".picker")?.textContent).toContain("Calendar widget spec");
    expect(document.querySelector(".picker-group")).toBeNull();

    key(editor, "Enter");
    await settle();
    expect(document.querySelector(".picker")).toBeNull();
    expect(editor.getText()).toBe("See [[Calendar widget spec]] ");
    expect((await makeEditor(editor.getHTML())).getHTML()).toContain(`data-wikilink="Calendar widget spec"`);
  });

  it("links an ambiguous name by path, chosen with the arrow keys", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("[[home");
    await settle();
    key(editor, "ArrowDown");
    key(editor, "Enter");
    expect(editor.getText()).toBe("[[b/Home]] ");
  });
});

describe("@@ menu", () => {
  it("groups tasks and notes, and inserts a live task chip", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("Next: @@cal");
    await settle(400);
    expect([...document.querySelectorAll(".picker-group")].map((g) => g.textContent)).toEqual(["Tasks", "Notes", "Create"]);

    key(editor, "Enter");
    await settle();
    const chip = editor.view.dom.querySelector(".task-chip")!;
    expect(chip.textContent).toContain("Fix calendar popover");
    expect(chip.querySelector(".task-chip-due.late")).not.toBeNull();
    expect(editor.getHTML()).toContain(`data-todoist-task="t1"`);
    expect(editor.getMarkdown()).toBe("Next: [Fix calendar popover](todoist://task?id=t1) ");
  });

  it("finds Linear projects and inserts a live project card", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("<p>Ship list</p><p>@@realtime</p>");
    await settle(400);
    expect([...document.querySelectorAll(".picker-group")].map((g) => g.textContent)).toEqual(["Projects", "Create"]);

    key(editor, "Enter");
    await settle();
    const card = editor.view.dom.querySelector(".project-card")!;
    expect(card.querySelector(".project-card-name")?.textContent).toBe("Realtime v2");
    expect(card.querySelector(".project-card-status")?.textContent).toBe("In Progress");
    expect(card.querySelector(".project-card-progress")?.textContent).toContain("64%");
    expect(card.querySelector(".project-card-due.late")).not.toBeNull();
    expect(card.querySelector(".project-card-health.atRisk")?.textContent).toBe("At risk");
    expect(card.querySelector(".project-card-body")?.textContent).toBe("Socket reconnect landed; QA next");

    // Clicking the update shows all of it; clicking again collapses it.
    card.querySelector<HTMLElement>(".project-card-body")!.click();
    await settle();
    expect([...card.querySelectorAll(".project-card-line")].map((l) => l.textContent)).toEqual([
      "Summary",
      "Socket reconnect landed; QA next",
      "• Load tests green",
    ]);
    expect(card.querySelector(".project-card-line.heading")?.textContent).toBe("Summary");
    card.querySelector<HTMLElement>(".project-card-body")!.click();
    await settle();
    expect(card.querySelector(".project-card-body")?.textContent).toBe("Socket reconnect landed; QA next");
    expect(editor.getMarkdown()).toContain(`[Realtime v2](${PROJECT.url})`);
    expect(editor.getMarkdown()).not.toContain("@@");
  });

  it("picks a note from the notes group", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("@@widget");
    await settle(400);
    key(editor, "Enter");
    expect(editor.getText()).toBe("[[Calendar widget spec]] ");
  });

  it("closes on Escape without lowering the canvas", async () => {
    const editor = await makeEditor();
    const lowered = vi.fn();
    window.addEventListener("keydown", lowered);
    editor.commands.insertContent("@@cal");
    await settle(400);
    editor.view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await settle();
    window.removeEventListener("keydown", lowered);
    expect(document.querySelector(".picker")).toBeNull();
    expect(lowered).not.toHaveBeenCalled();
  });

  it("creates a task from the typed text, keeping later @labels in it", async () => {
    const editor = await makeEditor();
    await type(editor, "Todo @@call Sam tomorrow @work");
    const rows = [...document.querySelectorAll(".picker-item")].map((r) => r.textContent);
    expect(rows).toEqual(['＋ New task "call Sam tomorrow @work"']);

    key(editor, "Enter");
    await settle();
    expect(quickAdded).toEqual(["call Sam tomorrow @work"]);
    expect(editor.getHTML()).toContain(`data-todoist-task="t2"`);
    expect(editor.getText()).toBe("Todo Call Sam ");
  });

  it("keeps the last results on screen while the next search is pending", async () => {
    const editor = await makeEditor();
    await type(editor, "@@fix");
    expect(document.querySelector(".picker")?.textContent).toContain("Fix calendar popover");
    // Next keystroke: inside the debounce window the old results stay instead of "No matches".
    editor.view.dispatch(editor.state.tr.insertText(" "));
    await settle(20);
    expect(document.querySelector(".picker")?.textContent).toContain("Fix calendar popover");
    expect(document.querySelector(".picker")?.textContent).not.toContain("No matches");
  });

  it("shows the create row right away, without waiting for search", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("@@call Sam");
    await settle(20); // still inside the debounce: no search results yet
    const rows = [...document.querySelectorAll(".picker-item")].map((r) => r.textContent);
    expect(rows).toEqual(['＋ New task "call Sam"']);
    key(editor, "Enter");
    await settle();
    expect(quickAdded).toEqual(["call Sam"]);
  });

  it("puts the typed text back if creating fails", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("Todo @@please fail");
    await settle(400);
    key(editor, "Enter");
    await settle();
    expect(editor.getText()).toBe("Todo @@please fail");
    expect(editor.getHTML()).not.toContain("data-todoist-task");
  });

  it("offers no create row before anything is typed", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("@@");
    await settle(400);
    expect(document.querySelector(".picker")?.textContent).not.toContain("New task");
  });

  it("doesn't open on a single @ or mid-word", async () => {
    const editor = await makeEditor();
    editor.commands.insertContent("mail jp@@cal @cal");
    await settle(400);
    expect(document.querySelector(".picker")).toBeNull();
  });
});

describe("project card", () => {
  it("round-trips through markdown as a link on its own line, leaving other Linear links alone", () => {
    const md = `Plan\n\n[Realtime \\[v2\\]](${PROJECT.url})\n\nSee [issue](https://linear.app/sb/issue/SB-1) and [Realtime](${PROJECT.url}) inline`;
    const editor = new Editor({ extensions: extensions(), content: md, contentType: "markdown" });
    const blocks = editor.getJSON().content!;
    expect(blocks[1]).toEqual({ type: "linearProject", attrs: { slugId: PROJECT.slugId, name: "Realtime [v2]", url: PROJECT.url } });
    expect(blocks.filter((b) => b.type === "linearProject")).toHaveLength(1);
    expect(editor.getMarkdown()).toBe(md);
    editor.destroy();
  });

  it("says so when the project can't be loaded", async () => {
    const editor = await makeEditor(`<div data-linear-project="ffffffffffff" data-url="https://linear.app/sb/project/x-ffffffffffff">Gone</div>`);
    await settle();
    expect(editor.view.dom.querySelector(".project-card-muted")?.textContent).toBe("Project not found in Linear");
  });
});

describe("task chip", () => {
  it("round-trips through markdown, leaving other links alone", () => {
    const md = "Do [Fix \\[cal\\] popover](todoist://task?id=t1) and read [docs](https://example.com)";
    const editor = new Editor({ extensions: extensions(), content: md, contentType: "markdown" });
    const inline = editor.getJSON().content![0].content as { type: string; attrs?: object }[];
    expect(inline.find((n) => n.type === "todoistTask")?.attrs).toEqual({
      id: "t1",
      content: "Fix [cal] popover",
    });
    expect(editor.getMarkdown()).toBe(md);
    editor.destroy();
  });

  it("completes the task in Todoist from its checkbox", async () => {
    const editor = await makeEditor(`<p><a data-todoist-task="t1">Fix calendar popover</a></p>`);
    await settle();
    const box = editor.view.dom.querySelector<HTMLInputElement>(".task-chip input")!;
    expect(box.checked).toBe(false);
    box.click();
    await settle();
    expect(closed).toEqual(["https://api.todoist.com/api/v1/tasks/t1/close"]);
    expect(editor.view.dom.querySelector(".task-chip")!.classList.contains("done")).toBe(true);
  });
});
