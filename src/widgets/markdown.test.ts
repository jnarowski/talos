// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { Markdown } from "@tiptap/markdown";
import { stickyExtensions } from "./editor";
import { Wikilink } from "./wikilink";
import { PlainWikilink } from "./MarkdownFileWidget";

const roundTrip = (md: string) => {
  const editor = new Editor({ extensions: [...stickyExtensions(), Markdown, Wikilink], content: md, contentType: "markdown" });
  const out = editor.getMarkdown();
  editor.destroy();
  return out;
};

describe("markdown file round-trip", () => {
  it("preserves common markdown", () => {
    const md = [
      "# Title",
      "",
      "Some **bold**, *italic*, `code` and ~~strike~~ text with a [link](https://example.com).",
      "",
      "- one",
      "- two",
      "",
      "1. first",
      "2. second",
      "",
      "- [ ] todo",
      "- [x] done",
      "",
      "> quote",
      "",
      "```",
      "const x = 1;",
      "```",
    ].join("\n");
    const out = roundTrip(md);
    for (const piece of [
      "# Title",
      "**bold**",
      "*italic*",
      "`code`",
      "~~strike~~",
      "[link](https://example.com)",
      "- one",
      "1. first",
      "- [ ] todo",
      "- [x] done",
      "> quote",
      "const x = 1;",
    ]) {
      expect(out).toContain(piece);
    }
  });

  it("is stable: saving twice gives the same file", () => {
    const once = roundTrip("# A\n\n- [ ] x\n\ntext");
    expect(roundTrip(once)).toBe(once);
  });

  it("keeps Obsidian wikilinks and embeds verbatim", () => {
    const md = "[[home|Home]] | [[business-strategy]]\n\nSee [[Some Note#Heading]] and ![[img.png]]";
    expect(roundTrip(md)).toBe(md);
  });

  it("shows a wikilink's alias, else its target", () => {
    const editor = new Editor({
      extensions: [...stickyExtensions(), Markdown, Wikilink],
      content: "[[home|Home]] [[business-strategy]]",
      contentType: "markdown",
    });
    const links = [...editor.view.dom.querySelectorAll("a.wikilink")].map((a) => a.textContent);
    editor.destroy();
    expect(links).toEqual(["Home", "business-strategy"]);
  });

  it("plain markdown keeps wikilinks verbatim and shows them as raw text", () => {
    const md = "See [[Some Note#Heading|Alias]] and ![[img.png]]";
    const editor = new Editor({ extensions: [...stickyExtensions(), Markdown, PlainWikilink], content: md, contentType: "markdown" });
    const out = editor.getMarkdown();
    const text = editor.view.dom.textContent;
    const links = editor.view.dom.querySelectorAll("a").length;
    editor.destroy();
    expect(out).toBe(md);
    expect(text).toBe(md);
    expect(links).toBe(0);
  });
});
