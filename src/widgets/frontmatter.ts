// YAML frontmatter (Obsidian properties): a `---` block at the very top of the file.
const FRONTMATTER = /^---\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/** Split a file into its raw frontmatter block (delimiters included, or "") and the body. */
export function splitFrontmatter(content: string): { frontmatter: string; body: string } {
  const m = content.match(FRONTMATTER);
  if (!m) return { frontmatter: "", body: content };
  return { frontmatter: m[0], body: content.slice(m[0].length) };
}

/** Inverse of `splitFrontmatter`: put the untouched frontmatter back in front of the body. */
export function joinFrontmatter(frontmatter: string, body: string): string {
  if (!frontmatter) return body;
  return frontmatter.endsWith("\n") || !body ? frontmatter + body : `${frontmatter}\n${body}`;
}
