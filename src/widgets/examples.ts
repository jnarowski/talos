import type { Box } from "../layout/grid";
import type { WidgetDef } from "./types";

const dayProgressHtml = `<!doctype html>
<style>
  body { margin: 0; padding: 4px 12px; font: 13px -apple-system, sans-serif; color: #e8e8ea; }
  .bar { height: 8px; border-radius: 4px; background: rgba(255,255,255,.15); overflow: hidden; margin-top: 8px; }
  .fill { height: 100%; background: #6ea8fe; }
  .big { font-size: 22px; font-weight: 600; }
</style>
<div class="big" id="pct"></div>
<div id="left"></div>
<div class="bar"><div class="fill" id="fill"></div></div>
<script>
  // Workday 9:00–17:30
  function tick() {
    const n = new Date(), s = new Date(n), e = new Date(n);
    s.setHours(9, 0, 0, 0); e.setHours(17, 30, 0, 0);
    const p = Math.min(1, Math.max(0, (n - s) / (e - s)));
    const mins = Math.max(0, Math.round((e - n) / 60000));
    document.getElementById("pct").textContent = Math.round(p * 100) + "% of workday";
    document.getElementById("left").textContent = Math.floor(mins / 60) + "h " + (mins % 60) + "m left";
    document.getElementById("fill").style.width = p * 100 + "%";
  }
  tick(); setInterval(tick, 30000);
</script>`;

// Seeded on first launch.
export const exampleWidgets: WidgetDef[] = [
  {
    id: "note-1",
    type: "note",
    title: "Note",
    config: {
      html: "<h3>Today</h3><ul data-type=\"taskList\"><li data-type=\"taskItem\" data-checked=\"false\">Try <code>## </code>, <code>- </code>, <code>[ ] </code>, <code>**bold**</code></li></ul>",
    },
  },
  {
    id: "clock-1",
    type: "clock",
    title: "Clock",
    config: {
      zones: ["UTC", "Europe/London"],
    },
  },
  {
    id: "status-1",
    type: "status",
    title: "GitHub status",
    config: { url: "https://www.githubstatus.com/api/v2/summary.json", intervalSec: 60 },
  },
  {
    id: "html-1",
    type: "html",
    title: "Day progress (HTML)",
    config: { html: dayProgressHtml },
  },
];

// Initial spots on the main display for the seeded widgets.
export const exampleBoxes: Record<string, Box> = {
  "note-1": { x: 80, y: 80, w: 280, h: 220 },
  "clock-1": { x: 380, y: 80, w: 220, h: 160 },
  "status-1": { x: 380, y: 260, w: 280, h: 160 },
  "html-1": { x: 80, y: 320, w: 280, h: 120 },
};
