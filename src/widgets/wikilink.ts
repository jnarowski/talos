import { Node } from "@tiptap/core";
import { Plugin } from "@tiptap/pm/state";

const WIKILINK = /^(!?)\[\[([^\[\]\n]+?)\]\]/;

/** What a `[[target#heading|alias]]` shows: the alias, else the target. */
export const wikilinkLabel = (raw: string) => {
  const bar = raw.indexOf("|");
  return bar >= 0 ? raw.slice(bar + 1) : raw;
};

/** The note part of a wikilink, for opening: `target#heading` without the alias. */
export const wikilinkTarget = (raw: string) => raw.split("|")[0];

/**
 * Obsidian `[[wikilinks]]` and `![[embeds]]`, shown as links and written back verbatim. The node is
 * an atom: edit around it, not inside it. `onOpen` receives the target when one is clicked.
 */
export const Wikilink = Node.create<{ onOpen: (target: string) => void }>({
  name: "wikilink",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addOptions: () => ({ onOpen: () => {} }),

  addAttributes: () => ({ raw: { default: "" }, embed: { default: false } }),

  parseHTML: () => [
    {
      tag: "a[data-wikilink]",
      getAttrs: (el) => ({ raw: el.getAttribute("data-wikilink"), embed: el.hasAttribute("data-embed") }),
    },
  ],

  renderHTML: ({ node }) => [
    "a",
    {
      "data-wikilink": node.attrs.raw,
      ...(node.attrs.embed ? { "data-embed": "" } : {}),
      class: "wikilink",
      title: wikilinkTarget(node.attrs.raw),
    },
    wikilinkLabel(node.attrs.raw),
  ],

  renderText: ({ node }) => `${node.attrs.embed ? "!" : ""}[[${node.attrs.raw}]]`,

  markdownTokenizer: {
    name: "wikilink",
    level: "inline",
    start: (src) => {
      const i = src.indexOf("[[");
      return i > 0 && src[i - 1] === "!" ? i - 1 : i;
    },
    tokenize: (src) => {
      const m = src.match(WIKILINK);
      if (m) return { type: "wikilink", raw: m[0], embed: m[1] === "!", target: m[2] };
    },
  },

  parseMarkdown: (token, h) => h.createNode("wikilink", { raw: token.target, embed: token.embed }),

  renderMarkdown: (node) => `${node.attrs?.embed ? "!" : ""}[[${node.attrs?.raw}]]`,

  addProseMirrorPlugins() {
    const { onOpen } = this.options;
    return [
      new Plugin({
        props: {
          handleClickOn: (_view, _pos, node) => {
            if (node.type.name !== this.name) return false;
            onOpen(wikilinkTarget(node.attrs.raw));
            return true;
          },
        },
      }),
    ];
  },
});
