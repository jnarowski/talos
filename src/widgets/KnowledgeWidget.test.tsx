// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { emit } from "@tauri-apps/api/event";
import { FreshnessContext } from "../sdk/useSource";
import { KNOWLEDGE_ACTION, type KnowledgePopoverData, KnowledgePopover, knowledgeWidget } from "./KnowledgeWidget";
import { WidgetFrame } from "./WidgetFrame";
import type { KnowledgeItem, KnowledgeSnippet } from "./knowledge";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.setPointerCapture = () => {};

const listeners = new Map<string, Set<(e: { payload: unknown }) => void>>();

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async () => {}),
  listen: vi.fn(async (event: string, cb: (e: { payload: unknown }) => void) => {
    let set = listeners.get(event);
    if (!set) {
      set = new Set();
      listeners.set(event, set);
    }
    set.add(cb);
    return () => set!.delete(cb);
  }),
}));
vi.mock("../sdk/visibility", () => ({ useCanvasVisible: () => true }));

const FEED_WITH_NOTE = {
  version: 1,
  updatedAt: "2026-11-18T09:00:00-07:00",
  sourceNote: "learning/knowledge-snippets",
  snippets: [
    {
      id: "k-1",
      body: "First paragraph.\n\nSecond paragraph.",
      source: "Book: [[Example Book]]",
    },
  ],
};

const FEED_NO_NOTE = {
  version: 1,
  snippets: [
    {
      id: "k-1",
      body: "Standalone JSON insight.",
      source: "Field Notes",
    },
  ],
};

const MANUAL_SNIPPET: KnowledgeSnippet = {
  id: "m-1",
  body: "Slow is smooth and smooth is fast.",
  source: "Maxim",
};

async function dispatchEvent(event: string, payload: unknown) {
  await act(async () => {
    for (const cb of listeners.get(event) ?? []) cb({ payload });
  });
}

async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  listeners.clear();
  document.body.innerHTML = "";
});

function mountWidget(config: Record<string, unknown>, setConfig = vi.fn()) {
  const el = document.body.appendChild(document.createElement("div"));
  const Widget = knowledgeWidget.component;
  const root = createRoot(el);
  act(() => {
    root.render(
      <FreshnessContext.Provider value={vi.fn()}>
        <Widget config={config} setConfig={setConfig} setAttention={vi.fn()} setTitle={vi.fn()} />
      </FreshnessContext.Provider>,
    );
  });
  return { el, root, setConfig };
}

describe("KnowledgeWidget", () => {
  it("shows the empty state when there is no feed and no manual snippets, and opens add popover", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "read_config_file" ? null : undefined));
    const { el } = mountWidget({ rotate: "daily" });
    await flush();

    expect(el.querySelector(".knowledge-empty")).not.toBeNull();
    expect(el.querySelector(".knowledge-open-note")).toBeNull();
    await act(async () => el.querySelector<HTMLButtonElement>(".knowledge-add")!.click());
    expect(emit).toHaveBeenCalledWith(
      "popover",
      expect.objectContaining({ type: "knowledge", data: expect.objectContaining({ mode: "add" }) }),
    );
  });

  it("loads knowledge.json, renders clickable wikilinks via open_obsidian_note, and shows Obsidian link only when sourceNote exists", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "read_config_file") return { content: JSON.stringify(FEED_WITH_NOTE), mtime: 100 };
      return undefined;
    });
    const { el } = mountWidget({ rotate: "manual" });
    await flush();

    expect(el.querySelectorAll(".knowledge-paragraph")).toHaveLength(2);
    expect(el.querySelector(".knowledge-prev")).toBeNull();
    expect(el.querySelector(".knowledge-open-note")).not.toBeNull();

    const link = el.querySelector<HTMLAnchorElement>(".knowledge-source a.knowledge-wikilink")!;
    expect(link.textContent).toBe("Example Book");
    await act(async () => link.click());
    expect(invoke).toHaveBeenCalledWith("open_obsidian_note", { target: "Example Book" });

    await act(async () => el.querySelector<HTMLButtonElement>(".knowledge-open-note")!.click());
    expect(invoke).toHaveBeenCalledWith("open_obsidian_note", { target: "learning/knowledge-snippets" });

    // Without sourceNote, the Obsidian open-note button stays hidden.
    document.body.innerHTML = "";
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "read_config_file") return { content: JSON.stringify(FEED_NO_NOTE), mtime: 100 };
      return undefined;
    });
    const withoutNote = mountWidget({ rotate: "manual" });
    await flush();
    expect(withoutNote.el.querySelector(".knowledge-open-note")).toBeNull();
  });

  it("works self-sufficiently with config.snippets when knowledge.json is absent", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "read_config_file" ? null : undefined));
    const { el } = mountWidget({ rotate: "manual", snippets: [MANUAL_SNIPPET] });
    await flush();

    expect(el.querySelector(".knowledge-paragraph")?.textContent).toBe(MANUAL_SNIPPET.body);
    expect(el.querySelector(".knowledge-source")?.textContent).toContain("Maxim");
    expect(el.querySelector(".knowledge-library")?.textContent?.trim()).toBe("1 / 1");
  });

  it("merges feed and manual snippets, cycles prev/next, and handles save-manual events", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "read_config_file") return { content: JSON.stringify(FEED_WITH_NOTE), mtime: 100 };
      return undefined;
    });
    const { el, setConfig } = mountWidget({ rotate: "manual", skip: 0, snippets: [MANUAL_SNIPPET] });
    await flush();

    expect(el.querySelector(".knowledge-library")?.textContent?.trim()).toBe("1 / 2");
    await act(async () => el.querySelector<HTMLButtonElement>(".knowledge-next")!.click());
    expect(setConfig).toHaveBeenCalledWith({ skip: 1 });
    await act(async () => el.querySelector<HTMLButtonElement>(".knowledge-prev")!.click());
    expect(setConfig).toHaveBeenCalledWith({ skip: -1 });

    const instance = (vi.mocked(emit).mock.calls[0]?.[1] as { instance: string }).instance;
    const added: KnowledgeSnippet = { id: "m-2", body: "Added insight.", source: "Me" };
    await dispatchEvent(KNOWLEDGE_ACTION, {
      instance,
      type: "save-manual",
      snippets: [MANUAL_SNIPPET, added],
      showId: "m-2",
    });
    expect(setConfig).toHaveBeenCalledWith({ snippets: [MANUAL_SNIPPET, added], skip: 2 });
  });

  it("allows dragging a title-less widget by its body while keeping buttons clickable", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => {
      if (cmd === "read_config_file") return { content: JSON.stringify(FEED_WITH_NOTE), mtime: 100 };
      return undefined;
    });

    const el = document.body.appendChild(document.createElement("div"));
    const onDrag = vi.fn();
    const noop = () => {};
    act(() => {
      createRoot(el).render(
        <FreshnessContext.Provider value={vi.fn()}>
          <WidgetFrame
            def={{
              id: "k1",
              type: "knowledge",
              title: "Knowledge",
              config: { rotate: "manual", snippets: [MANUAL_SNIPPET] },
              hideTitle: true,
            }}
            box={{ x: 0, y: 0, w: 416, h: 272 }}
            onDrag={onDrag}
            setConfig={noop}
            onRename={noop}
            onDelete={noop}
            pinned={false}
            onTogglePinned={noop}
            spaceScoped={false}
            onToggleSpace={noop}
            onToggleTitle={noop}
            profiles={[]}
            onSetProfileVisible={noop}
            onFillColumn={noop}
            editing={false}
          />
        </FreshnessContext.Provider>,
      );
    });
    await flush();

    expect(el.querySelector(".widget-bar")).toBeNull();
    act(() => {
      el.querySelector(".knowledge-paragraph")!.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 12, clientY: 16 }),
      );
    });
    expect(onDrag).toHaveBeenCalledWith("start", expect.anything(), { x: 12, y: 16 });

    onDrag.mockClear();
    act(() => {
      el.querySelector(".knowledge-next")!.dispatchEvent(
        new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 12, clientY: 16 }),
      );
    });
    expect(onDrag).not.toHaveBeenCalled();
  });
});

describe("KnowledgePopover", () => {
  it("shows edit/delete only on manual snippets, supports add/edit/2-step delete, and hides Obsidian link without sourceNote", async () => {
    const items: KnowledgeItem[] = [
      { id: "f-1", body: "Synced idea.", source: "Book", origin: "feed" },
      { ...MANUAL_SNIPPET, origin: "manual" },
    ];
    const data: KnowledgePopoverData = {
      instance: "inst-1",
      mode: "list",
      items,
      manual: [MANUAL_SNIPPET],
      currentId: "f-1",
    };

    const el = document.body.appendChild(document.createElement("div"));
    act(() => {
      createRoot(el).render(<KnowledgePopover data={data} close={vi.fn()} />);
    });
    await flush();

    expect(el.querySelector(".knowledge-popover-open")).toBeNull();
    const rows = el.querySelectorAll(".knowledge-item");
    expect(rows).toHaveLength(2);
    expect(rows[0].querySelector(".knowledge-edit")).toBeNull();
    expect(rows[0].querySelector(".knowledge-delete")).toBeNull();
    expect(rows[1].querySelector(".knowledge-edit")).not.toBeNull();
    expect(rows[1].querySelector(".knowledge-delete")).not.toBeNull();

    // Edit manual snippet
    await act(async () => rows[1].querySelector<HTMLButtonElement>(".knowledge-edit")!.click());
    const textarea = el.querySelector<HTMLTextAreaElement>(".knowledge-input-body")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(textarea, "Edited maxim.");
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(emit).toHaveBeenCalledWith(KNOWLEDGE_ACTION, {
      instance: "inst-1",
      type: "save-manual",
      snippets: [{ ...MANUAL_SNIPPET, body: "Edited maxim." }],
      showId: "m-1",
    });

    // Two-step delete
    await act(async () => el.querySelector<HTMLButtonElement>(".knowledge-delete")!.click());
    expect(el.querySelector(".knowledge-delete-confirm")?.textContent).toBe("Delete?");
    await act(async () => el.querySelector<HTMLButtonElement>(".knowledge-delete-confirm")!.click());
    expect(emit).toHaveBeenCalledWith(KNOWLEDGE_ACTION, {
      instance: "inst-1",
      type: "save-manual",
      snippets: [],
    });

    // Add new manual snippet
    await act(async () => el.querySelector<HTMLButtonElement>(".knowledge-popover-add")!.click());
    const addBody = el.querySelector<HTMLTextAreaElement>(".knowledge-input-body")!;
    const addSource = el.querySelector<HTMLInputElement>(".knowledge-input-source")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(addBody, "New manual note.");
      addBody.dispatchEvent(new Event("input", { bubbles: true }));
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(addSource, "Me");
      addSource.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(emit).toHaveBeenCalledWith(
      KNOWLEDGE_ACTION,
      expect.objectContaining({
        instance: "inst-1",
        type: "save-manual",
        snippets: [expect.objectContaining({ body: "New manual note.", source: "Me" })],
      }),
    );
  });

  it("filters items when there are more than five and emits select on click", async () => {
    const many: KnowledgeItem[] = Array.from({ length: 6 }, (_, i) => ({
      id: `id-${i}`,
      body: i === 5 ? "Distinct signal inside noise." : `Insight number ${i + 1}.`,
      source: `Source ${i + 1}`,
      origin: "feed",
    }));
    const data: KnowledgePopoverData = {
      instance: "inst-2",
      mode: "list",
      items: many,
      manual: [],
      currentId: "id-0",
      sourceNote: "learning/knowledge-snippets",
    };

    const el = document.body.appendChild(document.createElement("div"));
    act(() => {
      createRoot(el).render(<KnowledgePopover data={data} close={vi.fn()} />);
    });
    await flush();

    expect(el.querySelector(".knowledge-popover-open")).not.toBeNull();
    const search = el.querySelector<HTMLInputElement>(".knowledge-search")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, "distinct");
      search.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const filtered = el.querySelectorAll(".knowledge-item");
    expect(filtered).toHaveLength(1);
    await act(async () => filtered[0].querySelector<HTMLButtonElement>(".knowledge-select")!.click());
    expect(emit).toHaveBeenCalledWith(KNOWLEDGE_ACTION, {
      instance: "inst-2",
      type: "select",
      id: "id-5",
    });
  });
});
