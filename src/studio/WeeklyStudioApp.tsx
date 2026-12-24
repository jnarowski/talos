import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Calendar, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { readConfigFile } from "../widgets/configFiles";
import { parseWeek, resolveWorkHours, type WeekData } from "../widgets/week";

const ghostButton =
  "cursor-pointer appearance-none border-0 bg-transparent text-muted-foreground [font-family:inherit] hover:text-foreground";
const studioTabTrigger =
  "cursor-pointer appearance-none border-0 bg-transparent px-3 [font-family:inherit]";

type LoadState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | { kind: "ready"; week: WeekData };

function formatWorkWindow(start: number, end: number, includeWeekend: boolean): string {
  const days = includeWeekend ? "Mon–Sun" : "Mon–Fri";
  return `${days} · ${start}:00–${end}:00`;
}

export default function WeeklyStudioApp() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [tab, setTab] = useState<"recap" | "plan">("recap");
  const [fullscreen, setFullscreen] = useState(false);

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      const file = await readConfigFile("week.json");
      if (!file) {
        setState({ kind: "empty" });
        return;
      }
      const parsed = parseWeek(file.content);
      if (!parsed) {
        setState({ kind: "error", message: "week.json could not be parsed (expected version 1 with period and updatedAt)." });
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
      if (e.key === "Escape") {
        e.preventDefault();
        closeStudio();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeStudio]);

  const week = state.kind === "ready" ? state.week : null;
  const workHours = resolveWorkHours(week?.workHours);
  const goals = week?.goals ?? week?.effortByWeek ?? [];
  const coaches = week?.coaches ?? [];
  const feeds = week?.feeds ?? [];

  return (
    <div className="flex h-screen w-screen flex-col bg-background text-foreground select-text">
      <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-6 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <Calendar className="size-4 shrink-0 text-primary" />
          <h1 className="m-0 truncate font-serif text-lg font-normal tracking-tight">Weekly Studio</h1>
          {week && (
            <span className="truncate text-sm text-muted-foreground">
              {week.period.label ?? `${week.period.start} – ${week.period.end}`}
            </span>
          )}
          {week?.plan?.status && (
            <Badge variant={week.plan.status === "confirmed" ? "default" : "secondary"}>{week.plan.status}</Badge>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="icon-sm" className={ghostButton} onClick={() => void load()} title="Reload week.json" aria-label="Reload">
            <RefreshCw className="size-4" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            className={ghostButton}
            onClick={() => void toggleFullscreen()}
            title={fullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
            aria-label={fullscreen ? "Exit Fullscreen" : "Enter Fullscreen"}
          >
            {fullscreen ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
          </Button>
          <Button variant="ghost" size="sm" className={ghostButton} onClick={closeStudio} title="Close (Esc)">
            <X className="size-4" />
            <span>Esc</span>
          </Button>
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
        {state.kind === "loading" && <div className="text-sm text-muted-foreground">Loading week.json…</div>}

        {state.kind === "error" && (
          <div className="mx-auto max-w-xl rounded-lg border border-destructive/40 bg-destructive/10 p-5">
            <div className="text-sm font-medium text-destructive">Unable to load week.json</div>
            <p className="mt-1.5 text-sm text-muted-foreground">{state.message}</p>
          </div>
        )}

        {state.kind === "empty" && (
          <div className="studio-empty mx-auto max-w-xl rounded-lg border border-border bg-muted/40 p-6">
            <div className="text-base font-medium">No weekly data yet</div>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              Generate <code>~/.config/talos/week.json</code> with a weekly producer skill (see{" "}
              <code>system/docs/week.md</code>) and validate it with{" "}
              <code>node scripts/validate-data.mjs week</code>.
            </p>
          </div>
        )}

        {week && (
          <div className="mx-auto max-w-4xl">
            <Tabs value={tab} onValueChange={(v) => setTab(v as "recap" | "plan")}>
              <TabsList className="mb-6">
                <TabsTrigger value="recap" className={studioTabTrigger}>Recap</TabsTrigger>
                <TabsTrigger value="plan" className={studioTabTrigger}>Plan</TabsTrigger>
              </TabsList>

              <TabsContent value="recap" className="space-y-4">
                {week.recap ? (
                  <>
                    <div className="rounded-lg border border-border bg-muted/30 p-5">
                      <h2 className="m-0 font-serif text-xl font-normal">{week.recap.headline}</h2>
                      {week.recap.lede && <p className="mt-2 text-sm leading-relaxed text-foreground/80">{week.recap.lede}</p>}
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                      <div className="rounded-md border border-border p-3">
                        <div className="text-xs text-muted-foreground">Days</div>
                        <div className="mt-1 font-medium tabular-nums">{week.recap.days.length}</div>
                      </div>
                      <div className="rounded-md border border-border p-3">
                        <div className="text-xs text-muted-foreground">Moved</div>
                        <div className="mt-1 font-medium tabular-nums">{week.recap.moved.length}</div>
                      </div>
                      <div className="rounded-md border border-border p-3">
                        <div className="text-xs text-muted-foreground">Goals tracked</div>
                        <div className="mt-1 font-medium tabular-nums">{goals.length}</div>
                      </div>
                      <div className="rounded-md border border-border p-3">
                        <div className="text-xs text-muted-foreground">Coaches / Feeds</div>
                        <div className="mt-1 font-medium tabular-nums">
                          {coaches.length} / {feeds.length}
                        </div>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="rounded-lg border border-border p-5 text-sm text-muted-foreground">
                    No recap section recorded for this period yet.
                  </div>
                )}
              </TabsContent>

              <TabsContent value="plan" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                  <span>Work window: {formatWorkWindow(workHours.start, workHours.end, workHours.includeWeekend)}</span>
                  {week.plan?.capacity && (
                    <span className="tabular-nums">
                      {week.plan.capacity.meetingHours}h meetings · {week.plan.capacity.focusHours}h focus ·{" "}
                      {week.plan.capacity.workHours}h total
                    </span>
                  )}
                </div>

                {week.plan ? (
                  <div className="space-y-3 rounded-lg border border-border p-5">
                    <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      Priorities ({week.plan.priorities.length})
                    </div>
                    {week.plan.priorities.length > 0 ? (
                      <ul className="m-0 list-disc space-y-1.5 pl-5 text-sm">
                        {week.plan.priorities.map((p, i) => (
                          <li key={p.id ?? `${p.title}-${i}`}>{p.title}</li>
                        ))}
                      </ul>
                    ) : (
                      <p className="m-0 text-sm text-muted-foreground">No priorities set yet.</p>
                    )}
                    {week.plan.practice && (
                      <div className="border-t border-border pt-3 text-sm">
                        <span className="text-muted-foreground">Practice: </span>
                        <span>{week.plan.practice}</span>
                      </div>
                    )}
                    <div className="text-xs text-muted-foreground">
                      Focus blocks scheduled: {week.plan.focusBlocks.length}
                    </div>
                  </div>
                ) : (
                  <div className="rounded-lg border border-border p-5 text-sm text-muted-foreground">
                    No plan section recorded for this period yet.
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </div>
        )}
      </main>
    </div>
  );
}
