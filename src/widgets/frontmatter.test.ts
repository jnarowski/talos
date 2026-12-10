import { describe, expect, it } from "vitest";
import { joinFrontmatter, splitFrontmatter } from "./frontmatter";

describe("frontmatter", () => {
  it("splits an Obsidian properties block from the body", () => {
    const file = "---\ntags: [a, b]\ncreated: 2026-11-03\n---\n# Title\n\ntext";
    expect(splitFrontmatter(file)).toEqual({
      frontmatter: "---\ntags: [a, b]\ncreated: 2026-11-03\n---\n",
      body: "# Title\n\ntext",
    });
  });

  it("round-trips exactly", () => {
    for (const file of ["---\na: 1\n---\nbody", "---\r\na: 1\r\n---\r\nbody", "---\n---\nbody", "---\na: 1\n---"]) {
      const { frontmatter, body } = splitFrontmatter(file);
      expect(joinFrontmatter(frontmatter, body)).toBe(file);
    }
  });

  it("leaves files without frontmatter alone", () => {
    for (const file of ["# Title", "text\n---\nmore", "---\nunclosed"]) {
      expect(splitFrontmatter(file)).toEqual({ frontmatter: "", body: file });
    }
  });

  it("keeps a body on its own line after frontmatter with no trailing newline", () => {
    expect(joinFrontmatter("---\na: 1\n---", "new text")).toBe("---\na: 1\n---\nnew text");
  });
});
