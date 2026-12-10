import { describe, expect, it } from "vitest";
import { linkTarget, rankNotes, type ObsidianNote } from "./obsidianSearch";

const n = (path: string): ObsidianNote => ({ vault: "V", path });
const notes = [
  n("projects/talos/Calendar widget spec"),
  n("learning/Recalibrate"),
  n("Calendar"),
  n("business/calendar/Sync notes"),
  n("life/Cool apple"),
  n("a/Home"),
  n("b/Home"),
];

describe("rankNotes", () => {
  it("ranks name prefix, then name substring, then path, then fuzzy", () => {
    expect(rankNotes(notes, "cal").map((x) => x.path)).toEqual([
      "Calendar",
      "projects/talos/Calendar widget spec",
      "learning/Recalibrate",
      "business/calendar/Sync notes",
      "life/Cool apple",
    ]);
  });

  it("is case-insensitive, trims, and limits", () => {
    expect(rankNotes(notes, "  HOME ", 1).map((x) => x.path)).toEqual(["a/Home"]);
  });

  it("returns nothing for no match", () => {
    expect(rankNotes(notes, "zzz")).toEqual([]);
  });
});

describe("linkTarget", () => {
  it("uses the bare name when unique, the path when the name clashes", () => {
    expect(linkTarget(notes[0], notes)).toBe("Calendar widget spec");
    expect(linkTarget(notes[5], notes)).toBe("a/Home");
  });
});
