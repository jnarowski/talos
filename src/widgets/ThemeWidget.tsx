import { invoke } from "@tauri-apps/api/core";
import { Calendar, ChevronRight, Circle, CircleCheck } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { useSource } from "../sdk/useSource";
import { readConfigFile } from "./configFiles";
import { type FeedActivity, parseFeed, shortDate } from "./feed";
import { parseFocus, type QuarterlyFocus } from "./quarterlyFocus";
import type { WidgetModule, WidgetProps } from "./types";

// The year's theme from quarterly-focus.json as a reminder: its title, the gist in a line or two, and a link to the full
// note. The yearly goals and the year's theme moments from feed.json (pulse evidence marked `theme: true`) are a setting.

const plainButton = "block cursor-pointer appearance-none border-0 bg-transparent p-0 text-left [font-family:inherit]";

/** null until there's a plan: /setup (or the quarter parser) writes quarterly-focus.json. */
const loadFocus = async (): Promise<QuarterlyFocus | null> => {
  const file = await readConfigFile("quarterly-focus.json");
  return file ? parseFocus(file.content) : null;
};

/** This year's theme moments, newest first. Empty when feed.json is missing or malformed. */
const loadMoments = async (): Promise<FeedActivity[]> => parseFeed((await readConfigFile("feed.json"))?.content)?.themeMoments ?? [];

/** The first sentence of the theme note, without the "<Title> means" that would repeat the title above it. */
export function defaultGist(title: string, summary?: string | null): string {
  const first = summary?.trim().match(/^.+?[.!?](?=\s|$)/)?.[0] ?? summary?.trim().split("\n")[0] ?? "";
  const lead = `${title} means `;
  if (!first.toLowerCase().startsWith(lead.toLowerCase())) return first;
  const rest = first.slice(lead.length);
  return rest.charAt(0).toUpperCase() + rest.slice(1);
}

function ThemeWidget({ config }: WidgetProps) {
  const { data: focus, error, loading } = useSource<QuarterlyFocus | null>(loadFocus, { intervalSec: 300, key: "quarterly-focus" });
  const { data: moments } = useSource<FeedActivity[]>(loadMoments, { intervalSec: 300, key: "theme-moments", reportFreshness: false });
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

  const gist = String(config.gist ?? "").trim() || defaultGist(focus.theme.title, focus.theme.summary);
  const showProgress = Boolean(config.showProgress);
  const yearGoals = focus.yearGoals ?? [];
  const doneYearGoals = yearGoals.filter((g) => g.done).length;
  const open = () => invoke("open_wikilink", { from: focus.source, target: focus.theme.note }).catch((e) => setOpenError(String(e)));
  const openStudio = () => invoke("open_weekly_studio").catch((e) => setOpenError(String(e)));
  return (
    // As the widget shrinks, the footer goes first (the title opens the note too), then the text, then the year.
    <div className="theme min-h-0 flex-1 [container:theme/size]">
      <div className="box-border flex h-full flex-col overflow-hidden px-(--pad) pt-0.5 pb-(--pad) [.widget:not(:has(.widget-bar))_&]:pt-(--pad) [@container_theme_(max-height:160px)]:pb-3 [@container_theme_(max-height:64px)]:justify-center [@container_theme_(max-height:64px)]:py-0! [@container_theme_(max-height:64px)]:pb-1.5!">
        <div className="theme-eyebrow shrink-0 text-[11px] tracking-[0.08em] text-[#b9c6b5]/80 uppercase [@container_theme_(max-height:64px)]:hidden">
          {focus.quarter.start_date.slice(0, 4)} theme
        </div>
        <button
          className={cn(
            plainButton,
            "theme-title mt-0.5 shrink-0 font-(family-name:--serif)! text-[28px] leading-[1.2] font-light tracking-[-0.01em] text-inherit hover:text-primary [@container_theme_(min-width:230px)]:pr-16 [@container_theme_(max-height:64px)]:mt-0 [@container_theme_(max-height:84px)]:truncate [@container_theme_(max-height:64px)]:text-[24px] [@container_theme_(max-width:190px)]:text-[24px]",
          )}
          title="Open in Obsidian"
          onClick={open}
        >
          {focus.theme.title}
        </button>
        {/* The gist, yearly goals and moments scroll; the title and the note link stay put. The text fades out where it's cut off. */}
        <div className="theme-body min-h-0 flex-1 overflow-y-auto pb-3 [mask-image:linear-gradient(to_top,transparent,black_12px)] [@container_theme_(max-height:110px)]:hidden">
          {!gist && (
            <p className="theme-summary-empty m-0 mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
              Add a <em>What it feels like</em> section to <code>plan/year.md</code> to say what living it looks like.
            </p>
          )}
          {gist && (
            <p className="theme-gist m-0 mt-2.5 font-(family-name:--serif) text-[17px] leading-snug whitespace-pre-line text-foreground/85">{gist}</p>
          )}
          {showProgress && yearGoals.length > 0 && (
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
          {showProgress && !!moments?.length && (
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
        <div className="theme-foot flex shrink-0 items-center justify-between gap-2 pt-1.5 whitespace-nowrap [@container_theme_(max-height:150px)]:hidden">
          <button className={cn(plainButton, "theme-open text-[12px] text-muted-foreground hover:text-primary")} onClick={open}>
            <span className="[@container_theme_(max-width:290px)]:hidden">Read the full theme ↗</span>
            <span className="hidden [@container_theme_(max-width:290px)]:inline">Full theme ↗</span>
          </button>
          <button
            type="button"
            className={cn(
              plainButton,
              "theme-open-studio inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] text-muted-foreground/85 transition-colors hover:bg-white/[0.06] hover:text-primary",
            )}
            title="Open Weekly Studio"
            aria-label="Open Weekly Studio"
            onClick={openStudio}
          >
            <Calendar className="size-3 shrink-0" />
            <span className="[@container_theme_(max-width:220px)]:hidden">Weekly Studio</span>
          </button>
        </div>
        {openError && <div className="mt-1.5 text-xs text-warning">⚠︎ {openError}</div>}
      </div>
    </div>
  );
}

export const themeWidget: WidgetModule = {
  type: "theme",
  name: "Theme",
  icon: "🪨",
  description: "The year's theme from quarterly-focus.json, its gist, and a link to the full note",
  look: "panel",
  defaults: { title: "Theme", w: 340, h: 224, config: {} },
  fields: [
    { key: "gist", label: "Gist", kind: "textarea", placeholder: "The first sentence of your theme note", help: "The line or two you want to be reminded of. Leave empty to use your theme note's first sentence." },
    { key: "showProgress", label: "Show yearly goals and theme moments", kind: "toggle" },
  ],
  component: ThemeWidget,
};
