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
// stays read). A Slack item is its conversation (channel plus thread); other links drop their query string and keep
// the date; items without a link fall back to their text. Same rule as source_key in system/skills/pulse/scripts/pulse_history.py.
const sourceKey = (e) => {
  if (!e.url) return `${e.source}\n${e.date}\n${e.text}`;
  const slack = e.url.match(/\/archives\/(\w+)\/p(\d+)/);
  if (slack) {
    const thread = e.url.match(/[?&]thread_ts=([\d.]+)/);
    return `slack\n${slack[1]}\n${thread ? thread[1] : `${slack[2].slice(0, -6)}.${slack[2].slice(-6)}`}`;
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

const seen = new Set();
const goals = focus.goals.map((g) => {
  const pg = pulse.goals.find((x) => x.goalId === g.id);
  const personal = pg?.personal ?? false;
  const projects = g.projects.map((p) => {
    const pp = pg?.projects.find((x) => x.projectId === p.id);
    const linear = (pp?.linear ?? []).map((l) => ({ name: l.name, url: l.url ?? null, health: l.health ?? "none", lastUpdate: l.lastUpdate ?? null, targetDate: l.targetDate ?? null, state: l.state ?? null }));
    return { projectId: p.id, label: p.label, url: pp?.url ?? null, ...health(pp ?? {}), progress: pp?.progress ?? null, linear };
  });
  const evidence = (pg?.projects ?? []).flatMap((pp) =>
    (pp.evidence ?? []).map((e) => ({ id: idOf(e), date: e.date, type: TYPE[e.source] ?? "note", projectId: pp.projectId, title: e.title ?? null, who: e.who ?? null, health: e.health ?? null, theme: e.theme ?? false, text: e.text, url: e.url })),
  );
  const activity = evidence
    .filter((a) => (personal ? KEEP_PERSONAL : KEEP).has(a.type))
    .filter((a) => !seen.has(a.id) && seen.add(a.id))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const summary = personal ? [...new Set((pg?.projects ?? []).map((p) => p.summary).filter(Boolean))].join(" ") : (pg?.verdict ?? "");
  return { goalId: g.id, title: g.title, personal, progress: personal ? null : (pg?.progress ?? null), summary, projects, activity };
});

// Theme moments for the whole year: evidence /pulse marked `theme: true`, from history.jsonl (each item stored once)
// plus today's pulse. The goals' activity only covers the pulse's 14-day window; the Theme widget tracks the year.
const year = pulse.date.slice(0, 4);
const fromHistory = historyFile && existsSync(historyFile)
  ? readFileSync(historyFile, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.kind === "evidence" && r.theme)
  : [];
const fromToday = (pulse.goals ?? []).flatMap((g) => (g.projects ?? []).flatMap((pp) => (pp.evidence ?? []).filter((e) => e.theme).map((e) => ({ ...e, projectId: pp.projectId }))));
const themeSeen = new Set();
const themeMoments = [...fromHistory, ...fromToday]
  .map((e) => ({ id: idOf(e), date: e.date, type: TYPE[e.source] ?? "note", projectId: e.projectId, title: e.title ?? null, who: e.who ?? null, health: e.health ?? null, theme: true, text: e.text, url: e.url ?? null }))
  .filter((a) => a.date.startsWith(year) && !themeSeen.has(a.id) && themeSeen.add(a.id))
  .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

const feed = { version: 1, date: pulse.date, generatedAt: new Date().toISOString(), theme: focus.theme?.title ?? null, themeMoments, goals };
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
