import { invoke } from "@tauri-apps/api/core";
import { Calendar, ChevronRight, Circle, CircleCheck } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useSource } from "../sdk/useSource";
import { readConfigFile } from "./configFiles";
import { type FeedActivity, parseFeed, shortDate } from "./feed";
import { parseFocus, type QuarterlyFocus } from "./quarterlyFocus";
import type { WidgetModule, WidgetProps } from "./types";
import { parseWeek } from "./week";
import { practiceNow } from "./weekChange";

// The year's theme from quarterly-focus.json: its title, the theme note's opening paragraphs, optional yearly goals,
// and a link to the note. Below it, the year's theme moments from feed.json (pulse evidence marked `theme: true`),
// collapsed until opened.

const plainButton = "block cursor-pointer appearance-none border-0 bg-transparent p-0 text-left [font-family:inherit]";

/** null until there's a plan: /setup (or the quarter parser) writes quarterly-focus.json. */
const loadFocus = async (): Promise<QuarterlyFocus | null> => {
  const file = await readConfigFile("quarterly-focus.json");
  return file ? parseFocus(file.content) : null;
};

/** This year's theme moments, newest first. Empty when feed.json is missing or malformed. */
const loadMoments = async (): Promise<FeedActivity[]> => parseFeed((await readConfigFile("feed.json"))?.content)?.themeMoments ?? [];

/** The one change to try this week: what you wrote in Recap, or the practice from week.json. */
const loadPractice = async (): Promise<string | null> => practiceNow(parseWeek((await readConfigFile("week.json"))?.content));

function ThemeWidget(_: WidgetProps) {
  const { data: focus, error, loading } = useSource<QuarterlyFocus | null>(loadFocus, { intervalSec: 300, key: "quarterly-focus" });
  const { data: moments } = useSource<FeedActivity[]>(loadMoments, { intervalSec: 300, key: "theme-moments", reportFreshness: false });
  const { data: practice } = useSource<string | null>(loadPractice, { intervalSec: 300, key: "weekly-practice", reportFreshness: false });
  const [openError, setOpenError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [goalsExpanded, setGoalsExpanded] = useState(false);
  if (!focus) {
    if (error || loading) return <div className="theme p-5 text-sm text-muted-foreground">{error ? `⚠︎ ${error}` : "Loading…"}</div>;
    return (
      <div className="theme-empty p-5">
        <div className="text-[14px] font-medium">No theme yet</div>
        <p className="m-0 mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">
          Run <code>/setup</code> in Claude Desktop to choose your year's theme. It shows here once <code>plan/year.md</code> exists.
        </p>
      </div>
    );
  }

  const yearGoals = focus.yearGoals ?? [];
  const doneYearGoals = yearGoals.filter((g) => g.done).length;
  const open = () => invoke("open_wikilink", { from: focus.source, target: focus.theme.note }).catch((e) => setOpenError(String(e)));
  const openStudio = () => invoke("open_weekly_studio").catch((e) => setOpenError(String(e)));
  return (
    <div className="focus theme">
      <div className="focus-eyebrow">{focus.quarter.start_date.slice(0, 4)} theme</div>
      <button className="focus-theme" title="Open in Obsidian" onClick={open}>
        {focus.theme.title}
      </button>
      {/* The summary, yearly goals and moments scroll; the title and the note link stay put. */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {!focus.theme.summary && (
          <p className="theme-summary-empty m-0 mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
            Add a <em>What it feels like</em> section to <code>plan/year.md</code> to say what living it looks like.
          </p>
        )}
        {focus.theme.summary
          ?.split("\n\n")
          .slice(0, 2)
          .map((p) => (
            <p key={p} className="theme-summary m-0 mt-3 text-[13px] leading-relaxed text-foreground/80">
              {p}
            </p>
          ))}
        {yearGoals.length > 0 && (
          <div className="theme-year-goals mt-4">
            <button
              className={cn(plainButton, "text-[12px] font-medium text-foreground/85 hover:text-primary")}
              aria-expanded={goalsExpanded}
              onClick={() => setGoalsExpanded(!goalsExpanded)}
            >
              <span className="flex items-center gap-1">
                <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", goalsExpanded && "rotate-90")} />
                Yearly goals · {doneYearGoals > 0 ? `${doneYearGoals}/${yearGoals.length}` : yearGoals.length}
              </span>
            </button>
            {goalsExpanded && (
              <ul className="m-0 mt-2 list-none p-0 pl-[18px]">
                {yearGoals.map((g, i) => (
                  <li key={g.id ?? `${g.title}-${i}`} className="theme-year-goal flex items-start gap-2 py-1 text-[12.5px] leading-snug text-foreground/85">
                    {g.done ? (
                      <CircleCheck className="mt-0.5 size-3.5 shrink-0 text-primary" aria-label="Done" />
                    ) : (
                      <Circle className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/50" aria-label="In progress" />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className={cn("block font-medium", g.done && "text-muted-foreground line-through")}>{g.title}</span>
                      {g.success && <span className="mt-0.5 block text-[11.5px] text-muted-foreground">{g.success}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {!!moments?.length && (
          <div className="theme-moments mt-4">
            <button
              className={cn(plainButton, "text-[12px] font-medium text-foreground/85 hover:text-primary")}
              aria-expanded={expanded}
              onClick={() => setExpanded(!expanded)}
            >
              <span className="flex items-center gap-1">
                <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-90")} />
                Theme moments · {moments.length}
                <span className="ml-1 font-normal text-muted-foreground">latest {shortDate(moments[0].date)}</span>
              </span>
            </button>
            {expanded && (
              <ul className="m-0 mt-2 list-none p-0 pl-[18px]">
                {moments.map((m) => (
                  <li key={m.id} className="theme-moment py-1 text-[12.5px] leading-snug text-foreground/80">
                    <span className="mr-1.5 text-[11px] text-muted-foreground tabular-nums">{shortDate(m.date)}</span>
                    {m.text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
      {practice && (
        <div
          className="theme-practice mt-2.5 flex shrink-0 items-baseline gap-2 border-0 border-t border-solid border-border/60 pt-2 text-[11.5px]"
          title={practice}
        >
          <span className="shrink-0 text-muted-foreground">This week's practice</span>
          <span className="min-w-0 truncate text-foreground/85">{practice}</span>
        </div>
      )}
      <div className="flex shrink-0 items-center justify-between gap-2 pt-2.5">
        <button className={cn(plainButton, "theme-open text-[12px] text-muted-foreground hover:text-primary")} onClick={open}>
          Open the theme note ↗
        </button>
        <button
          type="button"
          className={cn(
            plainButton,
            "theme-open-studio inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] text-muted-foreground/85 transition-colors hover:bg-white/[0.06] hover:text-primary",
          )}
          title="Open Weekly Studio"
          onClick={openStudio}
        >
          <Calendar className="size-3 shrink-0" />
          <span>Weekly Studio</span>
        </button>
      </div>
      {openError && <div className="mt-1.5 text-xs text-warning">⚠︎ {openError}</div>}
    </div>
  );
}

export const themeWidget: WidgetModule = {
  type: "theme",
  name: "Theme",
  icon: "🔥",
  description: "The year's theme from quarterly-focus.json, what it means, and a link to the theme note",
  look: "panel",
  defaults: { title: "Theme", w: 340, h: 380, config: {} },
  component: ThemeWidget,
};
