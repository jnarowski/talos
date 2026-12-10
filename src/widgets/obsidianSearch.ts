import { invoke } from "@tauri-apps/api/core";

/** A note in an Obsidian vault: `path` is relative to the vault, without `.md`. */
export type ObsidianNote = { vault: string; path: string };

const STALE_MS = 30_000;
let cache: { at: number; notes: Promise<ObsidianNote[]> } | null = null;

/** Every note in the vaults Obsidian knows about; cached, refetched when older than 30s. */
export function loadNotes(): Promise<ObsidianNote[]> {
  if (!cache || Date.now() - cache.at > STALE_MS) {
    const notes = invoke<ObsidianNote[]>("list_obsidian_notes").catch((e) => {
      cache = null;
      throw e;
    });
    cache = { at: Date.now(), notes };
  }
  return cache.notes;
}

export const noteName = (path: string) => path.slice(path.lastIndexOf("/") + 1);

const isSubsequence = (q: string, s: string) => {
  let i = 0;
  for (const c of s) if (c === q[i]) i++;
  return i === q.length;
};

/** Lower is better; null = no match. Name prefix > name substring > path substring > fuzzy. */
function score(note: ObsidianNote, q: string): number | null {
  const name = noteName(note.path).toLowerCase();
  const path = note.path.toLowerCase();
  if (name.startsWith(q)) return 0;
  if (name.includes(q)) return 1;
  if (path.includes(q)) return 2;
  if (isSubsequence(q, path)) return 3;
  return null;
}

/** The best `limit` notes for `query`; ties go to the shorter path. */
export function rankNotes(notes: ObsidianNote[], query: string, limit = 8): ObsidianNote[] {
  const q = query.trim().toLowerCase();
  return notes
    .map((n) => ({ n, s: score(n, q) }))
    .filter((x): x is { n: ObsidianNote; s: number } => x.s !== null)
    .sort((a, b) => a.s - b.s || a.n.path.length - b.n.path.length || a.n.path.localeCompare(b.n.path))
    .slice(0, limit)
    .map((x) => x.n);
}

/** What goes inside `[[…]]`: the note name if no other note shares it (Obsidian's shortest path), else its path. */
export function linkTarget(note: ObsidianNote, notes: ObsidianNote[]): string {
  const name = noteName(note.path);
  const clash = notes.some((n) => n !== note && noteName(n.path) === name);
  return clash ? note.path : name;
}
