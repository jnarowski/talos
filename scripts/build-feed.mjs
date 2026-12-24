#!/usr/bin/env node
// Builds ~/.config/talos/feed.json, which the Pulse and Theme widgets read, from pulse.json and quarterly-focus.json.
// The /pulse skill's pulse_json.py runs it after every run.
// Validates against contracts/feed.schema.json (via validate-data.mjs) before replacing the file.
//
// Usage: node scripts/build-feed.mjs [--pulse <path>] [--focus <path>] [--out <path>] [--history <history.jsonl>]
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []));
const configDir = join(homedir(), ".config/talos");
const pulsePath = args.pulse ?? join(configDir, "pulse.json");
const focusPath = args.focus ?? join(configDir, "quarterly-focus.json");
const out = args.out ?? join(configDir, "feed.json");
const historyFile = args.history; // plan/history.jsonl, passed by pulse_json.py

const pulse = JSON.parse(readFileSync(pulsePath, "utf8"));
const focus = JSON.parse(readFileSync(focusPath, "utf8"));

const TYPE = { linear: "linear", granola: "meeting", slack: "slack", todoist: "task", slite: "slite", jp: "note", vault: "journal" };
// Keyed on where an item came from, not its wording, so a reworded item from a later pulse run keeps its id (and
// stays read). Slack uses channel plus thread, Obsidian uses vault and file, other links drop their query string
// and keep the date. Items without a link use text. Same rule as source_key in system/skills/pulse/scripts/pulse_history.py.
const sourceKey = (e) => {
  if (!e.url) return `${e.source}\n${e.date}\n${e.text}`;
  const slack = e.url.match(/\/archives\/(\w+)\/p(\d+)/);
  if (slack) {
    const thread = e.url.match(/[?&]thread_ts=([\d.]+)/);
    return `slack\n${slack[1]}\n${thread ? thread[1] : `${slack[2].slice(0, -6)}.${slack[2].slice(-6)}`}`;
  }
  if (e.url.toLowerCase().startsWith("obsidian://")) {
    try {
      const u = new URL(e.url);
      const vault = u.searchParams.get("vault") ?? "";
      const file = u.searchParams.get("file") ?? u.searchParams.get("path") ?? "";
      if (vault || file) return `${e.source}\nobsidian\n${vault}\n${file}\n${e.date}`;
    } catch {}
  }
  return `${e.source}\n${e.url.split("?")[0]}\n${e.date}`;
};
const idOf = (e) => createHash("sha1").update(sourceKey(e)).digest("hex").slice(0, 12);

// Linear's own health: the newest status update across the project's Linear projects.
function health(p) {
  const updates = [
    ...(p.linear ?? []).filter((l) => l.lastUpdate).map((l) => ({ date: l.lastUpdate, health: l.health })),
    ...(p.lastUpdate ? [{ date: p.lastUpdate.date, health: p.lastUpdate.health }] : []),
  ].sort((a, b) => (a.date < b.date ? 1 : -1));
  const latest = updates[0];
  return { health: latest?.health ?? "none", lastUpdate: latest?.date ?? null };
}

// Work goals show Linear status updates, Slack and meeting notes (/pulse already keeps only Slack and Granola lines
// about progress, blockers, decisions or dates). Personal goals show meetings, journal insights and notes.
const KEEP = new Set(["linear", "slack", "meeting"]);
const KEEP_PERSONAL = new Set(["meeting", "journal", "note"]);

const mondayOf = (isoDate) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};

function computeEffortByWeek(quarter, today, items) {
  if (!quarter?.start_date || !quarter?.end_date || !today) return undefined;
  const end = today < quarter.end_date ? today : quarter.end_date;
  if (end < quarter.start_date) return undefined;
  const seen = new Set();
  const buckets = new Map();
  for (const item of items) {
    const d = item.date;
    if (!d || d < quarter.start_date || d > end) continue;
    const source = item.source ?? "note";
    // Legacy Obsidian IDs omitted the note path. Match pulse_history.dedup_id on replay.
    const key = item.id && !item.url?.toLowerCase().startsWith("obsidian://") ? item.id : idOf({ ...item, source });
    if (seen.has(key)) continue;
    seen.add(key);
    const wk = mondayOf(d);
    const cur = buckets.get(wk) ?? { count: 0, bySource: {} };
    cur.count += 1;
    cur.bySource[source] = (cur.bySource[source] ?? 0) + 1;
    buckets.set(wk, cur);
  }
  if (buckets.size === 0) return undefined;
  const out = [];
  const cursor = new Date(`${mondayOf(quarter.start_date)}T00:00:00Z`);
  const last = new Date(`${mondayOf(end)}T00:00:00Z`);
  while (cursor <= last) {
    const wk = cursor.toISOString().slice(0, 10);
    const b = buckets.get(wk);
    out.push(b ? { week: wk, count: b.count, bySource: b.bySource } : { week: wk, count: 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 7);
  }
  return out;
}

function aggregateIssues(pp) {
  if (pp?.issues) return pp.issues;
  const counted = (pp?.linear ?? []).map((l) => l.issues).filter((i) => i && typeof i.done === "number" && typeof i.total === "number");
  if (!counted.length) return null;
  return {
    done: counted.reduce((n, i) => n + i.done, 0),
    total: counted.reduce((n, i) => n + i.total, 0),
  };
}

const historyRecords = historyFile && existsSync(historyFile)
  ? readFileSync(historyFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l))
  : [];
const historyEvidence = historyRecords.filter((r) => r.kind === "evidence");

const globalIds = new Set();
const goals = focus.goals.map((g) => {
  const pg = pulse.goals.find((x) => x.goalId === g.id);
  const personal = pg?.personal ?? g.personal ?? false;
  const projects = g.projects.map((p) => {
    const pp = pg?.projects.find((x) => x.projectId === p.id);
    const linear = (pp?.linear ?? []).map((l) => ({ name: l.name, url: l.url ?? null, health: l.health ?? "none", lastUpdate: l.lastUpdate ?? null, targetDate: l.targetDate ?? null, state: l.state ?? null }));
    const issues = aggregateIssues(pp);
    // Suppress legacy AI-estimated `steps` percentages and unverified raw numbers at the feed boundary.
    const verifiedProgress = pp?.progressBasis === "linear" && issues && issues.total > 0 ? Math.round((100 * issues.done) / issues.total) : null;
    const proj = { projectId: p.id, label: p.label, url: pp?.url ?? null, ...health(pp ?? {}), progress: verifiedProgress, linear };
    if (pp && "steer" in pp) proj.steer = pp.steer ?? null;
    const owner = pp?.owner ?? p.owner ?? null;
    if (owner !== null || (pp && "owner" in pp)) proj.owner = owner;
    if (pp && "targetDateDrift" in pp) proj.targetDateDrift = pp.targetDateDrift ?? null;
    if (issues !== null) proj.issues = issues;
    return proj;
  });
  const evidence = (pg?.projects ?? []).flatMap((pp) =>
    (pp.evidence ?? []).map((e) => ({ id: idOf(e), date: e.date, type: TYPE[e.source] ?? "note", projectId: pp.projectId, title: e.title ?? null, who: e.who ?? null, health: e.health ?? null, theme: e.theme ?? false, text: e.text, url: e.url })),
  );
  const goalSeen = new Set();
  const activity = evidence
    .filter((a) => (personal ? KEEP_PERSONAL : KEEP).has(a.type))
    .filter((a) => !goalSeen.has(a.id) && goalSeen.add(a.id))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .map((a) => {
      const id = globalIds.has(a.id) ? `${g.id}-${a.id}` : a.id;
      globalIds.add(id);
      return id === a.id ? a : { ...a, id };
    });
  const summary = personal ? [...new Set((pg?.projects ?? []).map((p) => p.summary).filter(Boolean))].join(" ") : (pg?.verdict ?? "");
  const milestones = personal || g.id === "other-projects"
    ? null
    : (pg?.milestones ?? pg?.successMet ?? (g.success?.length ? { done: g.success.filter((s) => s.done).length, total: g.success.length } : null));
  // Health includes dated work that the curated activity list omits, including completed tasks.
  const effortItems = [
    ...(pg?.projects ?? []).flatMap((pp) => pp.evidence ?? []),
    ...(pg?.todoist ?? []).map((t) => ({ date: t.date, source: "todoist", text: t.text, url: t.url ?? null })),
    ...historyEvidence.filter((r) => r.goalId === g.id),
  ].filter((item) => item.source !== "jp" && item.date && item.date <= pulse.date);
  const lastEffortDate = effortItems.reduce((latest, item) => item.date > latest ? item.date : latest, "");
  const effortByWeek = pg?.effortByWeek ?? (historyFile ? computeEffortByWeek(focus.quarter, pulse.date, effortItems) : undefined);
  const verifiedGoalProgress = projects.map((p) => p.progress).filter((n) => n !== null);
  const goalProgress = personal || g.id === "other-projects" || !verifiedGoalProgress.length
    ? null
    : Math.round(verifiedGoalProgress.reduce((a, b) => a + b, 0) / verifiedGoalProgress.length);
  const goalObj = { goalId: g.id, title: g.title, personal, progress: goalProgress, summary, projects, activity };
  if (pg && "status" in pg) goalObj.status = pg.status ?? null;
  if (milestones !== null) goalObj.milestones = milestones;
  if (pg?.successMet !== undefined) goalObj.successMet = pg.successMet;
  if (lastEffortDate) goalObj.lastEffortDate = lastEffortDate;
  if (effortByWeek?.length) goalObj.effortByWeek = effortByWeek;
  return goalObj;
});

// Theme moments for the whole year: evidence /pulse marked `theme: true`, from history.jsonl (each item stored once)
// plus today's pulse. The goals' activity only covers the pulse's 14-day window; the Theme widget tracks the year.
const year = pulse.date.slice(0, 4);
const fromHistory = historyEvidence.filter((r) => r.theme);
const fromToday = (pulse.goals ?? []).flatMap((g) => (g.projects ?? []).flatMap((pp) => (pp.evidence ?? []).filter((e) => e.theme).map((e) => ({ ...e, projectId: pp.projectId }))));
const themeSeen = new Set();
const themeMoments = [...fromHistory, ...fromToday]
  .map((e) => ({ id: idOf(e), date: e.date, type: TYPE[e.source] ?? "note", projectId: e.projectId, title: e.title ?? null, who: e.who ?? null, health: e.health ?? null, theme: true, text: e.text, url: e.url ?? null }))
  .filter((a) => a.date.startsWith(year) && !themeSeen.has(a.id) && themeSeen.add(a.id))
  .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

const feed = { version: 1, date: pulse.date, generatedAt: new Date().toISOString(), theme: focus.theme?.title ?? null, themeMoments, goals };
if (typeof pulse.quarterElapsed === "number") feed.quarterElapsed = pulse.quarterElapsed;
if (Array.isArray(pulse.sourceIssues)) feed.sourceIssues = pulse.sourceIssues;
if (Array.isArray(pulse.attention)) {
  feed.attention = pulse.attention.map((a) => ({
    kind: a.kind,
    goalId: a.goalId ?? null,
    projectId: a.projectId ?? null,
    text: a.text,
    url: a.url ?? null,
  }));
}
const tmp = `${out}.tmp`;
writeFileSync(tmp, `${JSON.stringify(feed, null, 2)}\n`);
const validator = join(dirname(fileURLToPath(import.meta.url)), "validate-data.mjs");
const check = spawnSync(process.execPath, [validator, "feed", "--file", tmp, "--focus", focusPath], { encoding: "utf8" });
if (check.status !== 0) {
  rmSync(tmp);
  process.stderr.write(check.stdout + check.stderr);
  process.exit(1);
}
renameSync(tmp, out);
console.log(`wrote ${out}: ${goals.length} goals, ${goals.reduce((n, g) => n + g.activity.length, 0)} activity items`);
