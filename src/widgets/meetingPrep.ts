import type { CalEvent } from "./calendar";
import { readConfigFile } from "./configFiles";
import { isoDay } from "./todoist";

/**
 * ~/.config/talos/meeting-prep.json, written each morning by the /meeting-prep skill (run by
 * /daily-brief; contract in contracts/meeting-prep.schema.json): research for each of today's meetings, shown in the Agenda widget's event popover.
 */
export type MeetingPrep = {
  /** Google's recurringEventId (or id for a one-off); matched first, so a moved meeting keeps its prep. */
  seriesId?: string;
  /** Copied from the calendar event; with `start`, the fallback match. */
  title: string;
  /** ISO datetime with offset. */
  start: string;
  tier?: string;
  /** The goal, or a one-line gist. */
  summary?: string;
  /** e.g. Know / Ask, or Last time / Watch for 1:1s. Items may hold inline markdown links. */
  sections: { heading: string; items: string[] }[];
  links: { label: string; url: string }[];
  /** Copied from the file by `findPrep`, for the popover's "Open full brief". */
  briefNote?: string;
};

export type PrepFile = {
  /** YYYY-MM-DD the prep is for; any other day's file is stale. */
  date: string;
  /** Vault-relative note holding the full brief, e.g. "life/briefs/daily-brief". */
  briefNote?: string;
  meetings: MeetingPrep[];
};

const isText = (v: unknown): v is string => typeof v === "string" && v.length > 0;

// Parses untrusted JSON: every field is checked before it's used.
/* eslint-disable @typescript-eslint/no-explicit-any */
function parseMeeting(m: any): MeetingPrep | null {
  if (!isText(m?.title) || !isText(m?.start) || Number.isNaN(Date.parse(m.start))) return null;
  const sections = (Array.isArray(m.sections) ? m.sections : [])
    .filter((s: any) => isText(s?.heading) && Array.isArray(s?.items))
    .map((s: any) => ({ heading: s.heading, items: s.items.filter(isText) }))
    .filter((s: { items: string[] }) => s.items.length);
  const links = (Array.isArray(m.links) ? m.links : []).filter((l: any) => isText(l?.label) && isText(l?.url));
  return { seriesId: isText(m.seriesId) ? m.seriesId : undefined, title: m.title, start: m.start, tier: isText(m.tier) ? m.tier : undefined, summary: isText(m.summary) ? m.summary : undefined, sections, links };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/** The file's prep; malformed meetings are dropped rather than failing the whole file. */
export function parsePrep(text: string): PrepFile {
  const f = JSON.parse(text);
  if (!isText(f?.date) || !Array.isArray(f?.meetings)) throw new Error("meeting-prep.json is missing date or meetings");
  return {
    date: f.date,
    briefNote: isText(f.briefNote) ? f.briefNote : undefined,
    meetings: f.meetings.flatMap((m: unknown) => parseMeeting(m) ?? []),
  };
}

export async function loadPrep(): Promise<PrepFile | null> {
  const file = await readConfigFile("meeting-prep.json");
  return file ? parsePrep(file.content) : null;
}

const minute = (ms: number) => Math.floor(ms / 60_000);
const norm = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/**
 * Today's prep for `event`: same series id (the one prep, or the one at its start if the series
 * repeats today); else same start minute and title, or the only prep starting that minute
 * (covers a title edited after the brief ran). Null for other days or a stale file.
 */
export function findPrep(file: PrepFile | null, event: CalEvent, now: Date): MeetingPrep | null {
  if (!file || event.allDay || file.date !== isoDay(now) || isoDay(new Date(event.start)) !== file.date) return null;
  const series = event.seriesId ? file.meetings.filter((m) => m.seriesId === event.seriesId) : [];
  const bySeries = series.length === 1 ? series[0] : series.find((m) => minute(Date.parse(m.start)) === minute(event.start));
  if (bySeries) return { ...bySeries, briefNote: file.briefNote };
  const sameStart = file.meetings.filter((m) => minute(Date.parse(m.start)) === minute(event.start));
  const match = sameStart.find((m) => norm(m.title) === norm(event.title)) ?? (sameStart.length === 1 ? sameStart[0] : null);
  return match && { ...match, briefNote: file.briefNote };
}

export type LinkKind = "linear" | "slite" | "granola" | "gmail" | "gdoc" | "github" | "link";

const HOSTS: [RegExp, LinkKind][] = [
  [/(^|\.)linear\.app$/, "linear"],
  [/(^|\.)slite\.com$/, "slite"],
  [/(^|\.)granola\.ai$/, "granola"],
  [/^mail\.google\.com$/, "gmail"],
  [/^(docs|drive)\.google\.com$/, "gdoc"],
  [/(^|\.)github\.com$/, "github"],
];

/** Which source a prep link points at, from its host, so the popover can show that source's icon. */
export function linkKind(url: string): LinkKind {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return "link";
  }
  return HOSTS.find(([re]) => re.test(host))?.[1] ?? "link";
}
