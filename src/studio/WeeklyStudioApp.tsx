import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Calendar, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { subscribe } from "../sdk/events";
import { readConfigFile } from "../widgets/configFiles";
import { parseFocus, type YearGoal } from "../widgets/quarterlyFocus";
import { parseWeek, type WeekData } from "../widgets/week";
import PlanScreen from "./PlanScreen";
import RecapView from "./RecapView";
import { sanitizeYearGoals } from "./recapUtils";

const ghostButton =
  "cursor-pointer appearance-none border-0 bg-transparent text-[#eeece6]/55 [font-family:inherit] hover:bg-white/[0.06] hover:text-[#f3f1eb]";
const studioTabTrigger =
  "cursor-pointer appearance-none border-0 bg-transparent px-3.5 text-[13px] text-[#eeece6]/55 [font-family:inherit] data-[state=active]:bg-[#1c1b18] data-[state=active]:text-[#f3f1eb] data-[state=active]:shadow-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-[#1c1b18]";

type LoadState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | { kind: "ready"; week: WeekData };

type FocusContext = {
  yearGoals: YearGoal[];
  yearLabel: string | null;
};

function readInitialTab(): "recap" | "plan" {
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("tab") === "plan" ? "plan" : "recap";
  } catch {
    return "recap";
  }
}

/** "Tidy Up Todoist" in the menu bar opens the window with this. */
const opensTidy = () => new URLSearchParams(window.location.search).get("view") === "tidy";

export type WeeklyStudioAppProps = {
  initialTab?: "recap" | "plan";
};

export default function WeeklyStudioApp({
  initialTab,
}: WeeklyStudioAppProps = {}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [focusContext, setFocusContext] = useState<FocusContext>({ yearGoals: [], yearLabel: null });
  const [tab, setTab] = useState<"recap" | "plan">(() => initialTab ?? (opensTidy() ? "plan" : readInitialTab()));
  // Once opened, Plan stays mounted so Claude's reply and your changes survive a look at Recap.
  const [planOpened, setPlanOpened] = useState(tab === "plan");
  const [tidyRequests, setTidyRequests] = useState(() => (opensTidy() ? 1 : 0));
  // The same menu item, when the window is already open.
  useEffect(
    () =>
      subscribe("weekly-studio-tidy", () => {
        setTab("plan");
        setPlanOpened(true);
        setTidyRequests((n) => n + 1);
      }),
    [],
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [personalHidden, setPersonalHidden] = useState(false);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const [weekFile, focusFile] = await Promise.all([
        readConfigFile("week.json"),
        readConfigFile("quarterly-focus.json").catch(() => null),
      ]);

      if (focusFile?.content) {
        try {
          const parsedFocus = parseFocus(focusFile.content);
          setFocusContext({
            yearGoals: sanitizeYearGoals(parsedFocus.yearGoals),
            yearLabel:
              typeof parsedFocus.quarter?.start_date === "string"
                ? parsedFocus.quarter.start_date.slice(0, 4) || null
                : null,
          });
        } catch {
          setFocusContext({ yearGoals: [], yearLabel: null });
        }
      } else {
        setFocusContext({ yearGoals: [], yearLabel: null });
      }

      if (!weekFile) {
        setState({ kind: "empty" });
        return;
      }
      const parsed = parseWeek(weekFile.content);
      if (!parsed) {
        setState({
          kind: "error",
          message: "week.json could not be parsed (expected version 1 with period and updatedAt).",
        });
        return;
      }
      setState({ kind: "ready", week: parsed });
    } catch (err) {
      setState({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    }
  }, []);

  const closeStudio = useCallback(() => {
    void invoke("close_weekly_studio").catch(() => {});
  }, []);

  const toggleFullscreen = useCallback(async () => {
    try {
      const win = getCurrentWebviewWindow();
      const current = await win.isFullscreen();
      await win.setFullscreen(!current);
      setFullscreen(!current);
    } catch {
      // Browser/test environments without a Tauri window safely ignore fullscreen toggles.
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const active = document.activeElement;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
        active.blur();
        return;
      }
      e.preventDefault();
      closeStudio();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeStudio]);

  const week = state.kind === "ready" ? state.week : null;

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => {
        setTab(v as "recap" | "plan");
        if (v === "plan") setPlanOpened(true);
      }}
      className="flex h-screen w-screen flex-col gap-0 bg-[#111110] text-[#eeece6] select-text"
    >
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-0 border-b border-solid border-white/[0.065] bg-[#111110] px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Calendar className="size-4 shrink-0 text-[#c9a45c]" />
          <h1 className="m-0 truncate font-serif text-[17px] font-normal tracking-tight text-[#f4f2ec]">
            Weekly Studio
          </h1>
          {week && tab === "recap" && (
            <span className="hidden truncate text-[13px] text-[#eeece6]/48 tabular-nums sm:inline">
              {week.period.label ?? `${week.period.start} – ${week.period.end}`}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {state.kind !== "loading" && (
            <TabsList className="h-8 rounded-lg border border-solid border-white/[0.065] bg-[#151412] p-[2px]">
              <TabsTrigger value="recap" className={studioTabTrigger}>
                Recap
              </TabsTrigger>
              <TabsTrigger value="plan" className={studioTabTrigger}>
                Plan
              </TabsTrigger>
            </TabsList>
          )}

          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon-sm"
              className={ghostButton}
              disabled={state.kind === "loading"}
              onClick={() => void load()}
              title="Reload"
              aria-label="Reload"
            >
              <RefreshCw className="size-3.5" />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              className={ghostButton}
              onClick={() => void toggleFullscreen()}
              title={fullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
              aria-label={fullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            >
              {fullscreen ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
            </Button>
            <Button variant="ghost" size="sm" className={ghostButton} onClick={closeStudio} title="Close (Esc)">
              <X className="size-3.5" />
              <span className="text-[12px]">Esc</span>
            </Button>
          </div>
        </div>
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#111110]">
        {state.kind === "loading" && (
          <div className="p-8 text-sm text-[#eeece6]/52">Loading…</div>
        )}

        {state.kind !== "loading" && (
          <>
            <TabsContent value="recap" className="mt-0 min-h-0 flex-1 overflow-hidden">
              {state.kind === "error" && (
                <div className="p-8">
                  <div className="mx-auto max-w-xl rounded-xl border border-solid border-[#e5674e]/40 bg-[#e5674e]/10 p-5">
                    <div className="text-sm font-medium text-[#e5674e]">Unable to load week.json</div>
                    <p className="mt-1.5 text-sm text-[#eeece6]/70">{state.message}</p>
                  </div>
                </div>
              )}

              {state.kind === "empty" && (
                <div className="p-8">
                  <div className="studio-empty mx-auto max-w-xl rounded-xl border border-solid border-white/[0.065] bg-[#171614] p-6">
                    <div className="font-serif text-lg font-normal text-[#f4f2ec]">No weekly data yet</div>
                    <p className="mt-2 text-sm leading-relaxed text-[#eeece6]/60">
                      Generate <code>~/.config/talos/week.json</code> with a weekly producer skill (see{" "}
                      <code>system/docs/week.md</code>) and validate it with{" "}
                      <code>node scripts/validate-data.mjs week</code>.
                    </p>
                  </div>
                </div>
              )}
              {week && (
                <RecapView
                  week={week}
                  yearGoals={focusContext.yearGoals}
                  yearLabel={focusContext.yearLabel}
                  personalHidden={personalHidden}
                  onPersonalHiddenChange={setPersonalHidden}
                />
              )}
            </TabsContent>

            {/* The plan lives in Todoist, so it works without a week file. */}
            <TabsContent
              value="plan"
              forceMount={planOpened || undefined}
              className="mt-0 min-h-0 flex-1 overflow-hidden data-[state=inactive]:hidden"
            >
              <PlanScreen week={week} personalHidden={personalHidden} active={tab === "plan"} tidyRequests={tidyRequests} />
            </TabsContent>
          </>
        )}
      </main>
    </Tabs>
  );
}
