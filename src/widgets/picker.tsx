import { type JSONContent, Extension } from "@tiptap/core";
import { PluginKey, type Transaction } from "@tiptap/pm/state";
import { Suggestion, type SuggestionProps } from "@tiptap/suggestion";
import { createRoot } from "react-dom/client";
import { setOverlayRect } from "../sdk/overlays";
import "./picker.css";

/** One pickable result: what the menu shows and what gets inserted in its place. */
export type PickerItem = { key: string; label: string; detail?: string; insert: JSONContent };

/**
 * A searchable group in a picker, e.g. Tasks or Notes. A failing source just shows nothing.
 * `create` adds a "New <noun>" row (in a shared Create group) that makes one from the typed text.
 */
export type PickerSource = {
  label: string;
  search: (query: string) => Promise<PickerItem[]>;
  create?: { noun: string; run: (text: string) => Promise<JSONContent> };
};

type Row = { key: string; label: string; detail?: string; group: string } & (
  | { insert: JSONContent }
  | { create: (text: string) => Promise<JSONContent>; text: string }
);

const MARGIN = 8;

function PickerList({
  rows,
  selected,
  groups,
  loading,
  onPick,
}: {
  rows: Row[];
  selected: number;
  groups: boolean;
  loading: boolean;
  onPick: (i: number) => void;
}) {
  if (!rows.length) return <div className="picker-empty">{loading ? "Searching…" : "No matches"}</div>;
  return (
    <>
      {rows.map((r, i) => (
        <div key={`${r.group}/${r.key}`}>
          {groups && r.group !== rows[i - 1]?.group && <div className="picker-group">{r.group}</div>}
          <div
            className={`picker-item${i === selected ? " selected" : ""}`}
            // mousedown, not click: keep editor focus so the command can run.
            onMouseDown={(e) => (e.preventDefault(), onPick(i))}
            ref={(el) => void (i === selected && el?.scrollIntoView({ block: "nearest" }))}
          >
            <div className="picker-label">{r.label}</div>
            {r.detail && <div className="picker-detail">{r.detail}</div>}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * A Tiptap extension: typing `char` opens a menu searching `sources`; picking a result replaces
 * the typed text with that result's content (followed by a space).
 */
export function createPicker(opts: {
  name: string;
  char: string;
  sources: PickerSource[];
  /** Characters allowed right before `char`; null = anything (default: start or after a space). */
  allowedPrefixes?: string[] | null;
  debounce?: number;
}) {
  const overlayId = `picker-${opts.name}`;
  const groups = opts.sources.length > 1;

  /** "New <noun>" rows for the typed text; instant, so they show before search results arrive. */
  const createRows = (query: string): Row[] => {
    const text = query.trim();
    if (!text) return [];
    return opts.sources.flatMap((s) =>
      s.create ? [{ key: `new-${s.create.noun}`, group: "Create", label: `＋ New ${s.create.noun} "${text}"`, create: s.create.run, text }] : [],
    );
  };

  return Extension.create({
    name: opts.name,

    addProseMirrorPlugins() {
      return [
        Suggestion<Row, Row>({
          pluginKey: new PluginKey(opts.name),
          editor: this.editor,
          char: opts.char,
          allowSpaces: true,
          allowedPrefixes: opts.allowedPrefixes === undefined ? [" "] : opts.allowedPrefixes,
          debounce: opts.debounce,
          items: async ({ query }) => {
            const results = await Promise.allSettled(opts.sources.map((s) => s.search(query)));
            const found: Row[] = results.flatMap((r, i) =>
              r.status === "fulfilled" ? r.value.map((item) => ({ ...item, group: opts.sources[i].label })) : [],
            );
            return [...found, ...createRows(query)];
          },
          command: ({ editor, range, props: row }) => {
            if ("insert" in row) {
              // Inline results get a trailing space to keep typing after; a block (a card) stands alone.
              const block = !!row.insert.type && !!editor.schema.nodes[row.insert.type]?.isBlock;
              editor.chain().focus().deleteRange(range).insertContent(block ? row.insert : [row.insert, { type: "text", text: " " }]).run();
              return;
            }
            // Creating takes a round-trip: remove the typed text now, insert the result where it was
            // (tracking edits made meanwhile); on failure, put the text back so nothing is lost.
            const typed = editor.state.doc.textBetween(range.from, range.to);
            let pos = range.from;
            const track = ({ transaction }: { transaction: Transaction }) => void (pos = transaction.mapping.map(pos));
            editor.chain().focus().deleteRange(range).run();
            editor.on("transaction", track);
            row
              // The text as typed now: the shown row may lag a keystroke behind while results load.
              .create(typed.slice(opts.char.length).trim())
              .then(
                (content) => [content, { type: "text", text: " " }],
                (e) => (console.error(`create ${row.key} failed`, e), [{ type: "text", text: typed }]),
              )
              .then((content) => {
                editor.off("transaction", track);
                if (!editor.isDestroyed) editor.chain().insertContentAt(pos, content).run();
              });
          },
          render: () => {
            let el: HTMLDivElement | null = null;
            let root: ReturnType<typeof createRoot> | null = null;
            let props: SuggestionProps<Row, Row> | null = null;
            let selected = 0;
            // What's on screen. While a search is pending the plugin reports no items: keep the
            // previous matches (no "No matches" flash) and show current create rows right away.
            let rows: Row[] = [];
            const pendingRows = (query: string) => [...rows.filter((r) => !("create" in r)), ...createRows(query)];

            const draw = () => {
              if (!el || !root || !props) return;
              const p = props;
              root.render(
                <PickerList rows={rows} selected={selected} groups={groups} loading={p.loading} onPick={(i) => p.command(rows[i])} />,
              );
              // Place under the caret, flipping above if it would run off the bottom; keep on screen.
              const caret = p.clientRect?.();
              if (!caret) return;
              requestAnimationFrame(() => {
                if (!el) return;
                const { width: w, height: h } = el.getBoundingClientRect();
                const below = caret.bottom + 4;
                const top = below + h + MARGIN <= window.innerHeight ? below : Math.max(MARGIN, caret.top - 4 - h);
                const left = Math.min(Math.max(MARGIN, caret.left), window.innerWidth - w - MARGIN);
                el.style.left = `${left}px`;
                el.style.top = `${top}px`;
                el.style.visibility = "visible";
                // Clickable outside the widget's box on the click-through canvas.
                setOverlayRect(overlayId, { x: left, y: top, w, h });
              });
            };

            return {
              onStart: (p) => {
                props = p;
                selected = 0;
                rows = p.loading ? pendingRows(p.query) : p.items;
                el = document.createElement("div");
                el.className = "picker";
                el.style.visibility = "hidden";
                document.body.appendChild(el);
                root = createRoot(el);
                draw();
              },
              onUpdate: (p) => {
                props = p;
                rows = p.loading ? pendingRows(p.query) : p.items;
                // Fresh results start at the top; while pending, keep the highlight where it was.
                selected = p.loading ? Math.min(selected, Math.max(0, rows.length - 1)) : 0;
                draw();
              },
              onKeyDown: ({ event }) => {
                // Escape closes just the menu (the plugin handles that), not the raised canvas (App).
                if (event.key === "Escape") event.stopPropagation();
                const n = rows.length;
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  if (n) selected = (selected + (event.key === "ArrowDown" ? 1 : n - 1)) % n;
                  draw();
                  return true;
                }
                if (event.key === "Enter" || event.key === "Tab") {
                  if (!n) return false;
                  props!.command(rows[selected]);
                  return true;
                }
                return false;
              },
              onExit: () => {
                setOverlayRect(overlayId, null);
                const r = root;
                // Unmount after the current render pass; React warns on synchronous unmount mid-render.
                queueMicrotask(() => r?.unmount());
                el?.remove();
                el = root = props = null;
                rows = [];
              },
            };
          },
        }),
      ];
    },
  });
}
