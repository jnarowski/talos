import { httpJson } from "../sdk/http";
import { ago } from "../sdk/schedule";
import type { Attention } from "./types";

const API = "https://healthchecks.io/api/v3";

export type CheckStatus = "new" | "up" | "grace" | "down" | "paused";

/** The fields of a Healthchecks.io v3 check that the widget reads. */
export type Check = {
  name: string;
  slug: string;
  desc: string;
  status: CheckStatus;
  /** True while a run has sent /start and not yet finished. */
  started: boolean;
  last_ping: string | null;
  next_ping: string | null;
  /** Cron expression, or null for simple period checks. */
  schedule: string | null;
};

export async function fetchChecks(): Promise<Check[]> {
  const res = await httpJson<{ checks: Check[] }>(`${API}/checks/`, {
    headers: { "X-Api-Key": "env:HEALTHCHECKS_API_KEY" },
  });
  return res.checks;
}

/** Problems first, then everything else by name. */
const RANK: Record<CheckStatus, number> = { down: 0, grace: 1, up: 2, new: 3, paused: 4 };

export function sortChecks(checks: Check[]): Check[] {
  return [...checks].sort((a, b) => RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name));
}

/** Overall attention and a one-line summary for the frame and menu bar. */
export function summarize(checks: Check[]): { attention: Attention; message: string } {
  const down = checks.filter((c) => c.status === "down");
  const grace = checks.filter((c) => c.status === "grace");
  if (down.length) return { attention: "alert", message: `Down: ${down.map((c) => c.name).join(", ")}` };
  if (grace.length) return { attention: "warn", message: `Late: ${grace.map((c) => c.name).join(", ")}` };
  const up = checks.filter((c) => c.status === "up").length;
  return { attention: "ok", message: `${up} of ${checks.length} up` };
}

/** The header line: "All 6 checks up", or what's wrong ("1 down · 2 late"). */
export function headline(checks: Check[], short = false): string {
  const down = checks.filter((c) => c.status === "down").length;
  const late = checks.filter((c) => c.status === "grace").length;
  const up = checks.filter((c) => c.status === "up").length;
  if (!down && !late && short) return `All ${up} up`;
  if (!down && !late) return `All ${up} ${up === 1 ? "check" : "checks"} up`;
  return [down && `${down} down`, late && `${late} late`].filter(Boolean).join(" · ");
}

/** Detail under a failing check: when it last pinged and when the missed ping was due. */
export function problemDetail(c: Check, now: Date): string {
  const parts = [c.last_ping ? `last ping ${ago(now.getTime() - Date.parse(c.last_ping))}` : "never pinged"];
  if (c.next_ping) {
    const due = new Date(c.next_ping);
    const time = due.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    const sameDay = due.toDateString() === now.toDateString();
    parts.push(`expected ${sameDay ? time : `${due.toLocaleDateString([], { weekday: "short" })} ${time}`}`);
  }
  return parts.join(" · ");
}

/** "in 5m", "in 3h", "in 2d"; "due" once the time has passed. */
export function until(ms: number): string {
  if (ms <= 0) return "due";
  const m = Math.round(ms / 60_000);
  if (m < 60) return `in ${Math.max(1, m)}m`;
  const h = Math.round(m / 60);
  return h < 48 ? `in ${h}h` : `in ${Math.round(h / 24)}d`;
}

/** What the widget shows at a given size. `compact` is the headline alone, naming what's wrong. */
export type Fit = {
  compact: boolean;
  /** Show the last ping and due time under each failing check. */
  detail: boolean;
  /** How the healthy checks show: named cards, plain names, one dot each, or not at all. */
  rest: "cards" | "names" | "dots" | "none";
  columns: number;
};

/** The padding and row heights the widget renders at (px). */
const PAD = { side: 20, y: 14 };
const ROW = { header: 24, gap: 12, problem: 20, detail: 18, card: 27, cardGap: 6, name: 18, dot: 14 };

/** The most detail that fits without scrolling. Failing checks keep their detail before healthy ones keep their names. */
export function fit(width: number, height: number, problems: number, rest: number): Fit {
  const inner = width - 2 * PAD.side;
  const room = height - PAD.y - ROW.header;
  const columns = Math.max(inner >= 200 ? 2 : 1, Math.floor((inner + ROW.cardGap) / 136));
  const restHeight = {
    cards: Math.ceil(rest / columns) * (ROW.card + ROW.cardGap) - ROW.cardGap,
    names: Math.ceil(rest / columns) * ROW.name,
    dots: Math.ceil((rest * ROW.dot) / Math.max(inner, 1)) * ROW.dot,
  };
  for (const detail of [true, false]) {
    const problemHeight = problems * (ROW.gap + ROW.problem + (detail ? ROW.detail : 0));
    for (const look of ["cards", "names", "dots"] as const) {
      if (problemHeight + (rest ? ROW.gap + restHeight[look] : 0) <= room) return { compact: false, detail, rest: look, columns };
    }
  }
  // Too many to fit: list the failing checks (they scroll) if at least one row shows.
  if (problems && room >= ROW.gap + ROW.problem) return { compact: false, detail: false, rest: "none", columns };
  return { compact: true, detail: false, rest: "none", columns };
}

/** The headline when there's no room for rows: the failing check by name, or how many and which. */
export function compactHeadline(checks: Check[]): string {
  const problems = sortChecks(checks).filter((c) => c.status === "down" || c.status === "grace");
  if (!problems.length) return headline(checks);
  if (problems.length === 1) return `${problems[0].name} ${problems[0].status === "down" ? "down" : "late"}`;
  return `${headline(checks)}: ${problems.map((c) => c.name).join(", ")}`;
}
