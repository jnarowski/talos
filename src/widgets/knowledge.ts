export type KnowledgeSnippet = {
  id: string;
  body: string;
  source: string;
  title?: string;
};

export type KnowledgeFeed = {
  version: 1;
  updatedAt?: string;
  sourceNote?: string;
  snippets: KnowledgeSnippet[];
};

export type KnowledgeItem = KnowledgeSnippet & {
  origin: "feed" | "manual";
};

export type KnowledgeRotation = "daily" | "hourly" | "manual";

const FEED_KEYS = new Set(["version", "updatedAt", "sourceNote", "snippets"]);
const SNIPPET_KEYS = new Set(["id", "title", "body", "source"]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isDate(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function isDateTime(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}T/.test(s) && isDate(s.slice(0, 10)) && !Number.isNaN(Date.parse(s));
}

/** Validate and parse `~/.config/talos/knowledge.json`. Returns null when missing or invalid. */
export function parseKnowledgeFeed(raw: string | undefined): KnowledgeFeed | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) return null;
  for (const key of Object.keys(parsed)) {
    if (!FEED_KEYS.has(key)) return null;
  }
  if (parsed.version !== 1) return null;
  if (parsed.updatedAt !== undefined && !isDateTime(parsed.updatedAt)) return null;
  if (parsed.sourceNote !== undefined && (typeof parsed.sourceNote !== "string" || parsed.sourceNote.length === 0)) {
    return null;
  }
  if (!Array.isArray(parsed.snippets)) return null;

  const ids = new Set<string>();
  const snippets: KnowledgeSnippet[] = [];
  for (const entry of parsed.snippets) {
    if (!isPlainObject(entry)) return null;
    for (const key of Object.keys(entry)) {
      if (!SNIPPET_KEYS.has(key)) return null;
    }
    if (typeof entry.id !== "string" || entry.id.length === 0) return null;
    if (ids.has(entry.id)) return null;
    if (typeof entry.body !== "string" || entry.body.length === 0) return null;
    if (entry.title !== undefined && (typeof entry.title !== "string" || entry.title.length === 0)) return null;
    if (entry.source !== undefined && typeof entry.source !== "string") return null;
    ids.add(entry.id);
    const snippet: KnowledgeSnippet = {
      id: entry.id,
      body: entry.body,
      source: entry.source ?? "",
    };
    if (entry.title !== undefined) snippet.title = entry.title;
    snippets.push(snippet);
  }

  const out: KnowledgeFeed = { version: 1, snippets };
  if (parsed.updatedAt !== undefined) out.updatedAt = parsed.updatedAt;
  if (parsed.sourceNote !== undefined) out.sourceNote = parsed.sourceNote;
  return out;
}

/** Normalize manually saved widget snippets from `config.snippets`. */
export function parseManualSnippets(raw: unknown): KnowledgeSnippet[] {
  if (!Array.isArray(raw)) return [];
  const out: KnowledgeSnippet[] = [];
  for (let i = 0; i < raw.length; i++) {
    const entry = raw[i];
    if (!isPlainObject(entry) || typeof entry.body !== "string") continue;
    const body = entry.body.trim();
    if (!body) continue;
    const id = typeof entry.id === "string" && entry.id.trim() ? entry.id.trim() : `manual-${i}`;
    const source = typeof entry.source === "string" ? entry.source.trim() : "";
    const title = typeof entry.title === "string" ? entry.title.trim() : "";
    out.push(title ? { id, title, body, source } : { id, body, source });
  }
  return out;
}

/** Merge external feed snippets with manual widget snippets, keeping feed items on ID collision. */
export function mergeSnippets(feed: KnowledgeSnippet[], manual: KnowledgeSnippet[]): KnowledgeItem[] {
  const seen = new Set<string>();
  const out: KnowledgeItem[] = [];
  for (const s of feed) {
    seen.add(s.id);
    out.push({ ...s, origin: "feed" });
  }
  for (const s of manual) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    out.push({ ...s, origin: "manual" });
  }
  return out;
}

export function createSnippet(
  body: string,
  source = "",
  title = "",
  id: string = crypto.randomUUID(),
): KnowledgeSnippet {
  const trimmedBody = body.replace(/\r\n/g, "\n").trim();
  const trimmedSource = source.trim();
  const trimmedTitle = title.trim();
  return trimmedTitle
    ? { id, title: trimmedTitle, body: trimmedBody, source: trimmedSource }
    : { id, body: trimmedBody, source: trimmedSource };
}

export function updateSnippet(
  snippets: KnowledgeSnippet[],
  id: string,
  patch: { body: string; source: string; title?: string },
): KnowledgeSnippet[] {
  return snippets.map((s) => {
    if (s.id !== id) return s;
    const body = patch.body.replace(/\r\n/g, "\n").trim();
    const source = patch.source.trim();
    const nextTitle = patch.title !== undefined ? patch.title.trim() : s.title;
    return nextTitle ? { id: s.id, title: nextTitle, body, source } : { id: s.id, body, source };
  });
}

export function removeSnippet(snippets: KnowledgeSnippet[], id: string): KnowledgeSnippet[] {
  return snippets.filter((s) => s.id !== id);
}

export function parseRotation(value: unknown): KnowledgeRotation {
  if (value === "hourly" || value === "manual") return value;
  return "daily";
}

/** A counter that ticks at each local day (or hour) boundary, or stays 0 in manual mode. */
export function rotationStep(now: Date, rotation: KnowledgeRotation): number {
  if (rotation === "manual") return 0;
  const day = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86_400_000;
  return rotation === "hourly" ? day * 24 + now.getHours() : day;
}

export function pickSnippet<T>(step: number, snippets: T[]): { snippet: T; index: number } | null {
  if (snippets.length === 0) return null;
  const index = ((step % snippets.length) + snippets.length) % snippets.length;
  return { snippet: snippets[index], index };
}

/** The skip offset so `baseStep + skip` selects `targetIndex` and keeps rotating from there. */
export function skipForIndex(baseStep: number, targetIndex: number, count: number): number {
  if (count <= 0) return 0;
  return (((targetIndex - baseStep) % count) + count) % count;
}

/** Split a snippet body on blank lines while preserving single line breaks inside paragraphs. */
export function splitParagraphs(body: string): string[] {
  const normalized = body.replace(/\r\n/g, "\n").trim();
  if (!normalized) return [];
  return normalized
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

/** Case-insensitive search across snippet title, body, and source. */
export function filterSnippets<T extends KnowledgeSnippet>(snippets: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return snippets;
  return snippets.filter(
    (s) =>
      s.body.toLowerCase().includes(q) ||
      s.source.toLowerCase().includes(q) ||
      (s.title?.toLowerCase().includes(q) ?? false),
  );
}
