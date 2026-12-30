import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Calendar, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { readConfigFile } from "../widgets/configFiles";
import { parseWeek, type WeekData } from "../widgets/week";
import RecapView from "./RecapView";

const ghostButton =
  "cursor-pointer appearance-none border-0 bg-transparent text-[#eeece6]/55 [font-family:inherit] hover:bg-white/[0.06] hover:text-[#f3f1eb]";

type LoadState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | { kind: "ready"; week: WeekData };

export default function WeeklyStudioApp() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [fullscreen, setFullscreen] = useState(false);
  const [personalHidden, setPersonalHidden] = useState(false);

  const shown = useRef<string | null>(null);
  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const weekFile = await readConfigFile("week.json");
      shown.current = weekFile?.content ?? null;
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

  // Coming back to the window picks up a new recap in place, so open rows stay as they were.
  useEffect(() => {
    const refresh = async () => {
      const content = (await readConfigFile("week.json").catch(() => null))?.content;
      if (!content || content === shown.current) return;
      const week = parseWeek(content);
      if (!week) return;
      shown.current = content;
      setState({ kind: "ready", week });
    };
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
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
      e.preventDefault();
      closeStudio();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeStudio]);

  const week = state.kind === "ready" ? state.week : null;

  return (
    <div className="flex h-screen w-screen flex-col gap-0 bg-[#111110] text-[#eeece6] select-text">
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-0 border-b border-solid border-white/[0.065] bg-[#111110] px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Calendar className="size-4 shrink-0 text-[#c9a45c]" />
          <h1 className="m-0 truncate font-serif text-[17px] font-normal tracking-tight text-[#f4f2ec]">
            Weekly Recap
          </h1>
          {week && (
            <span className="hidden truncate text-[13px] text-[#eeece6]/48 tabular-nums sm:inline">
              {week.period.label ?? `${week.period.start} – ${week.period.end}`}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1">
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
      </header>

      <main className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#111110]">
        {state.kind === "loading" && (
          <div className="p-8 text-sm text-[#eeece6]/52">Loading…</div>
        )}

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
            personalHidden={personalHidden}
            onPersonalHiddenChange={setPersonalHidden}
          />
        )}
      </main>
    </div>
  );
}
