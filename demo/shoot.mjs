#!/usr/bin/env node
// Screenshots the demo widgets (fake data only) with headless Chrome into site/shots/.
// Start the demo first: pnpm demo. Usage: node demo/shoot.mjs [--bg %23hex | --wall NN] [name ...]
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE = process.env.DEMO_URL ?? "http://localhost:5199/";
const OUT = new URL("../site/shots/", import.meta.url).pathname;
const args = process.argv.slice(2);
const opt = (name) => {
  const at = args.indexOf(name);
  return at >= 0 ? args.splice(at, 2)[1] : null;
};
const bg = opt("--bg");
const wall = opt("--wall");

// name: [viewport width, viewport height, query]
const SLOT = "center=1";
const SHOTS = {
  // The whole desktop, and one frame per widget for the site's 2x2 grid (same size, widget centered).
  desktop: [1364, 767, "scene=desktop"],
  // 4:3 cards for the home page's widget row.
  // Exact slot ratios for the home page: 4:5 Theme, 1:1 Pulse with its goal panel.
  "c-theme": [400, 500, `${SLOT}&w=theme&width=340&height=430`],
  "c-pulse": [1000, 1000, `${SLOT}&w=feed&height=300&click=.feed-goal`],
  "card-pulse": [520, 390, `${SLOT}&w=feed&width=420&height=310`],
  "card-theme": [520, 390, `${SLOT}&w=theme&width=420&height=330`],
  "card-agenda": [520, 390, `${SLOT}&w=agenda&width=420&height=330`],
  "card-todoist": [520, 390, `${SLOT}&w=todoist&title=Today&width=420&height=330`],
  note: [500, 480, "scene=note"],
  pulse: [460, 380, "w=feed&height=300"],
  "pulse-popover": [1060, 980, "w=feed&click=.feed-goal"],
  theme: [420, 460, "w=theme"],
  agenda: [420, 800, "w=agenda&height=720"],
  "agenda-prep": [880, 800, "w=agenda&height=720&clickText=1:1 with Priya"],
  calendar: [380, 400, "w=calendar"],
  todoist: [380, 400, "w=todoist&title=Today"],
  focus: [320, 320, "w=focus"],
  quote: [440, 300, "w=quote"],
  clock: [340, 300, "w=clock&height=220&config=%7B%22zones%22%3A%20%5B%22Europe/London%22%2C%20%22Asia/Tokyo%22%5D%7D"],
  healthchecks: [340, 300, "w=healthchecks&height=200"],
};

mkdirSync(OUT, { recursive: true });
// Chrome writes a PNG; the site only ships the JPEG (the wallpaper makes PNGs heavy).
const TMP = mkdtempSync(join(tmpdir(), "talos-shots-"));
for (const name of args.length ? args : Object.keys(SHOTS)) {
  const [w, h, query] = SHOTS[name];
  execFileSync(CHROME, [
    "--headless=new", "--disable-gpu", "--hide-scrollbars", "--force-device-scale-factor=2",
    `--window-size=${w},${h}`, "--virtual-time-budget=4000", `--screenshot=${join(TMP, `${name}.png`)}`,
    `${BASE}?${query}${bg ? `&bg=${bg}` : ""}${wall ? `&wall=${wall}` : ""}`,
  ], { stdio: "ignore" });
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", "82", join(TMP, `${name}.png`), "--out", `${OUT}${name}.jpg`], { stdio: "ignore" });
  console.log(`${name}.jpg`);
}
rmSync(TMP, { recursive: true });
