import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { type EditorState, Plugin, PluginKey, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

type Section = { key: string; level: number; pos: number; bodyStart: number; end: number };

const foldKey = new PluginKey<Set<string>>("foldHeadings");

/**
 * Top-level headings and the range each one owns, up to the next heading of the same or higher
 * level. Keys are text-based so they survive a reload of the file, unlike positions; the
 * occurrence count keeps repeated headings apart.
 */
export function sections(doc: PMNode): Section[] {
  const seen = new Map<string, number>();
  const found: Section[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name !== "heading") return;
    const id = `${node.attrs.level}:${node.textContent}`;
    const n = seen.get(id) ?? 0;
    seen.set(id, n + 1);
    found.push({
      key: `${id}:${n}`,
      level: node.attrs.level,
      pos,
      bodyStart: pos + node.nodeSize,
      end: doc.content.size,
    });
  });
  found.forEach((s, i) => {
    const next = found.slice(i + 1).find((h) => h.level <= s.level);
    if (next) s.end = next.pos;
  });
  return found;
}

const chevron = (key: string) => {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "fold-toggle";
  button.tabIndex = -1;
  button.contentEditable = "false";
  button.dataset.foldKey = key;
  button.setAttribute("aria-label", "Toggle section");
  return button;
};

function decorations(doc: PMNode, collapsed: Set<string>) {
  const decos: Decoration[] = [];
  for (const s of sections(doc)) {
    if (s.bodyStart === s.end) continue;
    const folded = collapsed.has(s.key);
    decos.push(
      Decoration.widget(s.pos + 1, () => chevron(s.key), { side: -1, ignoreSelection: true, key: `${s.key}:${folded}` }),
      Decoration.node(s.pos, s.bodyStart, { class: folded ? "fold-heading fold-collapsed" : "fold-heading" }),
    );
    if (!folded) continue;
    doc.nodesBetween(s.bodyStart, s.end, (node, pos) => {
      decos.push(Decoration.node(pos, pos + node.nodeSize, { class: "fold-hidden" }));
      return false;
    });
  }
  return DecorationSet.create(doc, decos);
}

/** Fold or unfold one section. Folding around the caret moves it to the heading so it stays visible. */
export function toggleFold(state: EditorState, key: string) {
  const all = sections(state.doc);
  const next = new Set([...foldKey.getState(state)!].filter((k) => all.some((s) => s.key === k)));
  const tr = state.tr;
  if (next.delete(key)) return tr.setMeta(foldKey, next);
  next.add(key);
  const section = all.find((s) => s.key === key);
  const { head } = state.selection;
  if (section && head >= section.bodyStart && head < section.end) {
    tr.setSelection(TextSelection.create(tr.doc, section.bodyStart - 1));
  }
  return tr.setMeta(foldKey, next);
}

/**
 * Lets headings fold their sections. Folding only hides nodes with decorations: the document is
 * untouched, so saving still writes the whole note and folding never counts as an edit.
 */
export const FoldHeadings = Extension.create<{ collapsed: string[]; onChange: (collapsed: string[]) => void }>({
  name: "foldHeadings",
  addOptions: () => ({ collapsed: [], onChange: () => {} }),
  addProseMirrorPlugins() {
    const { collapsed, onChange } = this.options;
    return [
      new Plugin<Set<string>>({
        key: foldKey,
        state: {
          init: () => new Set(collapsed),
          apply: (tr, value) => tr.getMeta(foldKey) ?? value,
        },
        // A caret landing in hidden content (Enter on a folded heading, arrow keys) reveals it, so
        // typing is never invisible. Background reloads leave the fold state alone.
        appendTransaction: (trs, _old, state) => {
          if (trs.some((tr) => tr.getMeta("preventUpdate"))) return null;
          if (!trs.some((tr) => tr.docChanged || tr.selectionSet) || !state.selection.empty) return null;
          const { head } = state.selection;
          const folded = foldKey.getState(state)!;
          const around = sections(state.doc).filter((s) => folded.has(s.key) && head >= s.bodyStart && head < s.end);
          if (!around.length) return null;
          const next = new Set(folded);
          around.forEach((s) => next.delete(s.key));
          return state.tr.setMeta(foldKey, next);
        },
        props: {
          decorations: (state) => decorations(state.doc, foldKey.getState(state)!),
          handleDOMEvents: {
            mousedown: (view, event) => {
              const toggle = (event.target as HTMLElement).closest<HTMLElement>(".fold-toggle");
              if (!toggle) return false;
              event.preventDefault();
              view.dispatch(toggleFold(view.state, toggle.dataset.foldKey!));
              return true;
            },
          },
        },
        view: () => ({
          update: (view, prev) => {
            const next = foldKey.getState(view.state)!;
            if (next !== foldKey.getState(prev)) onChange([...next]);
          },
        }),
      }),
    ];
  },
});
