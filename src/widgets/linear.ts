import { httpJson } from "../sdk/http";

const API = "https://api.linear.app/graphql";
// Personal API keys go in the header as-is, without "Bearer".
const AUTH = { Authorization: "env:LINEAR_API_KEY", "Content-Type": "application/json" };

export type ProjectHealth = "onTrack" | "atRisk" | "offTrack";

export type LinearProject = {
  id: string;
  /** The short id at the end of the project's URL; how stickies refer to a project. */
  slugId: string;
  name: string;
  url: string;
  /** YYYY-MM-DD, or null when no target date is set. */
  targetDate: string | null;
  /** 0–1. */
  progress: number;
  status: { name: string; type: string; color: string } | null;
  lastUpdate: { health: ProjectHealth; body: string; createdAt: string } | null;
};

const PROJECT_FIELDS = `id slugId name url targetDate progress status { name type color } lastUpdate { health body createdAt }`;

async function gql<T>(query: string, variables: Record<string, unknown>): Promise<T> {
  const res = await httpJson<{ data?: T; errors?: { message: string }[] }>(API, {
    method: "POST",
    headers: AUTH,
    body: JSON.stringify({ query, variables }),
    cacheSec: 0,
  });
  if (res.errors?.length || !res.data) throw new Error(`Linear: ${res.errors?.[0]?.message ?? "no data"}`);
  return res.data;
}

/** Up to `limit` projects whose name contains `query` (recently updated ones when empty), for pickers. */
export async function searchProjects(query: string, limit = 6): Promise<LinearProject[]> {
  const q = query.trim();
  const data = await gql<{ projects: { nodes: LinearProject[] } }>(
    `query($first: Int!, $filter: ProjectFilter) { projects(first: $first, filter: $filter, orderBy: updatedAt) { nodes { ${PROJECT_FIELDS} } } }`,
    { first: limit, filter: q ? { name: { containsIgnoreCase: q } } : null },
  );
  return data.projects.nodes;
}

/** The projects among `slugIds`; deleted or inaccessible ones are left out. */
export async function fetchProjectsBySlug(slugIds: string[]): Promise<LinearProject[]> {
  const data = await gql<{ projects: { nodes: LinearProject[] } }>(
    `query($ids: [String!]!) { projects(first: 100, filter: { slugId: { in: $ids } }) { nodes { ${PROJECT_FIELDS} } } }`,
    { ids: slugIds },
  );
  return data.projects.nodes;
}

/** The slug id of a Linear project URL (`…/project/<name>-<slugId>[/…]`), or null. */
export function projectSlugId(url: string): string | null {
  return url.match(/^https:\/\/linear\.app\/[^/\s]+\/project\/(?:[\w-]*-)?([0-9a-f]{12})(?:[/?#]|$)/)?.[1] ?? null;
}

export const HEALTH_LABEL: Record<ProjectHealth, string> = { onTrack: "On track", atRisk: "At risk", offTrack: "Off track" };

/** "just now", "5m ago", "3h ago", "2d ago", else a date. */
export function ago(iso: string, now: Date): string {
  const min = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min}m ago`;
  if (min < 60 * 24) return `${Math.floor(min / 60)}h ago`;
  if (min < 60 * 24 * 30) return `${Math.floor(min / (60 * 24))}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/**
 * The first line of a status update, with list and quote markers removed. Headings are skipped
 * ("## Summary" says nothing) unless the update is only headings.
 */
export function updateSummary(body: string): string {
  const lines = body.split("\n").map((l) => l.trim()).filter(Boolean);
  const text = lines.find((l) => !l.startsWith("#")) ?? lines[0] ?? "";
  return text.replace(/^(?:#+|[-*>]|\d+\.)\s*/, "").trim();
}
