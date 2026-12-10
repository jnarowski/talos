#!/usr/bin/env node
// Validates a data file local Claude skills write for Talos against its schema in contracts/.
// Talos owns these contracts; the producers (the skills in system/skills/) run this before they finish.
// Prints "ok", or one line per problem and exits 1.
//
// Usage: node scripts/validate-data.mjs <quarterly-focus|pulse|feed|meeting-prep> [--file <path>] [--focus <path>]
//   --focus: the quarterly-focus.json a pulse's or feed's ids are checked against (default: ~/.config/talos/).
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import Ajv2020 from "ajv/dist/2020.js";

const KINDS = ["quarterly-focus", "pulse", "feed", "meeting-prep"];
const [kind, ...rest] = process.argv.slice(2);
if (!KINDS.includes(kind)) {
  console.error(`usage: validate-data.mjs <${KINDS.join("|")}> [--file <path>] [--focus <path>]`);
  process.exit(2);
}
const args = Object.fromEntries(rest.reduce((pairs, a, i, all) => (a.startsWith("--") ? [...pairs, [a.slice(2), all[i + 1]]] : pairs), []));
const configDir = join(homedir(), ".config/talos");
const file = args.file ?? join(configDir, `${kind}.json`);
const contracts = join(dirname(fileURLToPath(import.meta.url)), "../contracts");

const readJson = (path) => {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    console.error(`${path}: ${e.message}`);
    process.exit(1);
  }
};

const data = readJson(file);
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const validate = ajv.compile(readJson(join(contracts, `${kind}.schema.json`)));
const problems = validate(data) ? [] : validate.errors.map((e) => `${e.instancePath || "/"} ${e.message}`);

// Formats ajv doesn't check without ajv-formats.
const isDate = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isDateTime = (s) => typeof s === "string" && /T/.test(s) && !Number.isNaN(Date.parse(s));

if (kind === "quarterly-focus" && problems.length === 0) {
  if (!isDateTime(data.generated_at)) problems.push(`/generated_at is not a datetime`);
  const ids = new Set();
  for (const g of data.goals) {
    if (ids.has(g.id)) problems.push(`duplicate id ${g.id}`);
    ids.add(g.id);
    for (const p of g.projects) {
      if (ids.has(p.id)) problems.push(`duplicate id ${p.id}`);
      ids.add(p.id);
    }
  }
}

if (kind === "pulse" && Array.isArray(data.goals) && Array.isArray(data.attention)) {
  if (!isDate(data.date)) problems.push(`/date is not a YYYY-MM-DD date`);
  if (!isDateTime(data.generatedAt)) problems.push(`/generatedAt is not a datetime`);
  const focus = readJson(args.focus ?? join(configDir, "quarterly-focus.json"));
  const goals = new Map(focus.goals.map((g) => [g.id, new Set(g.projects.map((p) => p.id))]));
  const allProjects = new Set([...goals.values()].flatMap((s) => [...s]));
  data.goals.forEach((g, i) => {
    const projects = goals.get(g?.goalId);
    if (!projects) return problems.push(`/goals/${i} goalId ${g.goalId} is not in quarterly-focus.json`);
    (g.projects ?? []).forEach((p, j) => {
      if (!projects.has(p?.projectId)) problems.push(`/goals/${i}/projects/${j} projectId ${p.projectId} is not under goal ${g.goalId}`);
    });
  });
  data.attention.forEach((a, i) => {
    if (a?.projectId && !allProjects.has(a.projectId)) problems.push(`/attention/${i} projectId ${a.projectId} is not in quarterly-focus.json`);
    if (a?.goalId && !goals.has(a.goalId)) problems.push(`/attention/${i} goalId ${a.goalId} is not in quarterly-focus.json`);
    if (a?.goalId && a?.projectId && goals.has(a.goalId) && !goals.get(a.goalId).has(a.projectId)) problems.push(`/attention/${i} projectId ${a.projectId} is not under goal ${a.goalId}`);
  });
}

if (kind === "feed" && problems.length === 0) {
  if (!isDate(data.date)) problems.push(`/date is not a YYYY-MM-DD date`);
  if (!isDateTime(data.generatedAt)) problems.push(`/generatedAt is not a datetime`);
  const focus = readJson(args.focus ?? join(configDir, "quarterly-focus.json"));
  const focusGoals = new Map(focus.goals.map((g) => [g.id, new Set(g.projects.map((p) => p.id))]));
  const ids = new Set();
  data.goals.forEach((g, i) => {
    const known = focusGoals.get(g.goalId);
    if (!known) problems.push(`/goals/${i} goalId ${g.goalId} is not in quarterly-focus.json`);
    const projects = new Set(g.projects.map((p) => p.projectId));
    g.projects.forEach((p, j) => {
      if (known && !known.has(p.projectId)) problems.push(`/goals/${i}/projects/${j} projectId ${p.projectId} is not under goal ${g.goalId}`);
      if (p.lastUpdate && !isDate(p.lastUpdate)) problems.push(`/goals/${i}/projects/${j}/lastUpdate is not a date`);
    });
    g.activity.forEach((a, j) => {
      if (ids.has(a.id)) problems.push(`/goals/${i}/activity/${j} duplicate id ${a.id}`);
      ids.add(a.id);
      if (!isDate(a.date)) problems.push(`/goals/${i}/activity/${j}/date is not a date`);
      if (a.projectId && !projects.has(a.projectId)) problems.push(`/goals/${i}/activity/${j} projectId ${a.projectId} is not one of the goal's projects`);
      if (j > 0 && a.date > g.activity[j - 1].date) problems.push(`/goals/${i}/activity/${j} is newer than the item before it`);
    });
  });
}

if (kind === "meeting-prep" && problems.length === 0) {
  if (!isDate(data.date)) problems.push(`/date is not a YYYY-MM-DD date`);
  data.meetings.forEach((m, i) => {
    if (!isDateTime(m.start)) problems.push(`/meetings/${i}/start is not a datetime`);
    else if (!/(Z|[+-]\d{2}:\d{2})$/.test(m.start)) problems.push(`/meetings/${i}/start has no UTC offset`);
  });
}

if (problems.length) {
  for (const p of problems) console.log(`${kind}: ${p}`);
  process.exit(1);
}
console.log("ok");
