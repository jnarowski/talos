import type { ReactNode } from "react";

// Todoist's inline markdown: [text](url), **bold** / __bold__, *italic* / _italic_, `code`.
const TOKEN =
  /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)|\*\*(.+?)\*\*|__(.+?)__|\*(.+?)\*|(?<!\w)_(.+?)_(?!\w)|`([^`]+)`/g;

/**
 * Render inline markdown as React nodes (never HTML strings, so content can't inject markup).
 * Links call `onLink` instead of navigating.
 */
export function inlineMarkdown(text: string, onLink: (url: string) => void): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    const [, linkText, url, b1, b2, i1, i2, code] = m;
    const key = m.index;
    if (url)
      out.push(
        <a
          key={key}
          href={url}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onLink(url);
          }}
        >
          {inlineMarkdown(linkText, onLink)}
        </a>,
      );
    else if (b1 ?? b2) out.push(<strong key={key}>{inlineMarkdown(b1 ?? b2, onLink)}</strong>);
    else if (i1 ?? i2) out.push(<em key={key}>{inlineMarkdown(i1 ?? i2, onLink)}</em>);
    else out.push(<code key={key}>{code}</code>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
