// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { inlineMarkdown } from "./inlineMarkdown";

const html = (md: string) => renderToStaticMarkup(<>{inlineMarkdown(md, () => {})}</>);

describe("inlineMarkdown", () => {
  it("renders bold, italic, code and links", () => {
    expect(html("**ship** the *deck* with `npm` via [docs](https://x.dev/a)")).toBe(
      '<strong>ship</strong> the <em>deck</em> with <code>npm</code> via <a href="https://x.dev/a">docs</a>',
    );
  });

  it("supports nesting and underscore styles, but not inside snake_case words", () => {
    expect(html("__big [**link**](https://x.dev)__ and _it_ in some_snake_case")).toBe(
      '<strong>big <a href="https://x.dev"><strong>link</strong></a></strong> and <em>it</em> in some_snake_case',
    );
  });

  it("escapes markup in text and ignores non-http links", () => {
    expect(html("<b>x</b> [bad](javascript:alert(1))")).toBe("&lt;b&gt;x&lt;/b&gt; [bad](javascript:alert(1))");
  });

  it("routes link clicks to onLink", () => {
    const onLink = vi.fn();
    const [link] = inlineMarkdown("[a](https://x.dev)", onLink) as { props: { onClick: (e: object) => void } }[];
    link.props.onClick({ preventDefault() {}, stopPropagation() {} });
    expect(onLink).toHaveBeenCalledWith("https://x.dev");
  });
});
