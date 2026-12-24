import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { Calendar, Maximize2, Minimize2, RefreshCw, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { readConfigFile } from "../widgets/configFiles";
import { parseFocus, type YearGoal } from "../widgets/quarterlyFocus";
import { isoDay } from "../widgets/todoist";
import { parseWeek, resolveWorkHours, type WeekData } from "../widgets/week";
import { useStudioOperations } from "./useStudioOperations";
import PlannerView from "./PlannerView";
import RecapView from "./RecapView";
import {
  type CreatedBlockRef,
  type ReplyPatchOutcome,
  type StagedPlanState,
  createInitialStagedState,
  reconcileCreatedBlocks,
  resolveWeekSwitcher,
  outstandingCalendarEntries,
} from "./plannerUtils";
import {
  makeInitialDirectionDraft,
  sanitizeYearGoals,
  type DirectionDraftState,
} from "./recapUtils";

const ghostButton =
  "cursor-pointer appearance-none border-0 bg-transparent text-[#eeece6]/55 [font-family:inherit] hover:bg-white/[0.06] hover:text-[#f3f1eb]";
const studioTabTrigger =
  "cursor-pointer appearance-none border-0 bg-transparent px-3.5 text-[13px] text-[#eeece6]/55 [font-family:inherit] data-[state=active]:bg-[#1c1b18] data-[state=active]:text-[#f3f1eb] data-[state=active]:shadow-none dark:data-[state=active]:border-transparent dark:data-[state=active]:bg-[#1c1b18]";

type LoadState =
  | { kind: "loading" }
  | { kind: "empty" }
  | { kind: "error"; message: string }
  | { kind: "ready"; week: WeekData; mtime?: number };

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

function readInitialWeekOffset(): 0 | 1 | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("week");
    if (raw === "next" || raw === "1") return 1;
    if (raw === "this" || raw === "last" || raw === "0") return 0;
    return null;
  } catch {
    return null;
  }
}

export type WeeklyStudioAppProps = {
  initialTab?: "recap" | "plan";
  initialWeekOffset?: 0 | 1;
};

export default function WeeklyStudioApp({
  initialTab,
  initialWeekOffset,
}: WeeklyStudioAppProps = {}) {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [focusContext, setFocusContext] = useState<FocusContext>({ yearGoals: [], yearLabel: null });
  const [tab, setTab] = useState<"recap" | "plan">(() => initialTab ?? readInitialTab());
  const explicitInitialWeekOffset = useMemo<0 | 1 | null>(
    () => initialWeekOffset ?? readInitialWeekOffset(),
    [initialWeekOffset],
  );
  const [plannerWeekOffset, setPlannerWeekOffset] = useState<0 | 1>(() => explicitInitialWeekOffset ?? 0);
  const weekOffsetInitializedForPeriodRef = useRef<string | null>(null);
  const [plannerIncludeWeekend, setPlannerIncludeWeekend] = useState<boolean>(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [personalHidden, setPersonalHidden] = useState(false);
  const [directionDraft, setDirectionDraft] = useState<DirectionDraftState | null>(null);
  const [stagedPlan, setStagedPlan] = useState<StagedPlanState | null>(null);
  const [createdCalendarLedger, setCreatedCalendarLedger] = useState<CreatedBlockRef[]>([]);
  const processedReplyIdsRef = useRef<Set<string>>(new Set());
  const seededThreadsRef = useRef<Set<string>>(new Set());
  const [replyPatchOutcomes, setReplyPatchOutcomes] = useState<Record<string, ReplyPatchOutcome>>({});

  const operations = useStudioOperations();
  const { begin, finish, setSyncReport } = operations;
  const load = useCallback(async (ledger: CreatedBlockRef[] = []) => {
    if (!begin("reload")) return;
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
        setDirectionDraft(null);
        setState({ kind: "empty" });
        return;
      }
      const parsed = parseWeek(weekFile.content);
      if (!parsed) {
        setDirectionDraft(null);
        setState({
          kind: "error",
          message: "week.json could not be parsed (expected version 1 with period and updatedAt).",
        });
        return;
      }
      setDirectionDraft(makeInitialDirectionDraft(parsed));
      setPlannerIncludeWeekend(resolveWorkHours(parsed.workHours).includeWeekend);
      if (explicitInitialWeekOffset === null && weekOffsetInitializedForPeriodRef.current !== parsed.period.start) {
        weekOffsetInitializedForPeriodRef.current = parsed.period.start;
        setPlannerWeekOffset(resolveWeekSwitcher(parsed.period.start, isoDay(new Date())).defaultOffset);
      }
      const initial = createInitialStagedState(parsed);
      setCreatedCalendarLedger(outstandingCalendarEntries(ledger, initial.focusBlocks));
      setStagedPlan((prev) => ({
        ...initial,
        focusBlocks: reconcileCreatedBlocks(initial.focusBlocks, ledger),
        suggestionReceipts: prev?.suggestionReceipts ?? {},
        // A failed follow-up date write belongs to the already-created task.
        stagedDueDates: Object.fromEntries(
          Object.entries(prev?.stagedDueDates ?? {}).filter(([id]) => prev?.suggestionReceipts[id]),
        ),
      }));
      setState({ kind: "ready", week: parsed, mtime: weekFile.mtime });
    } catch (err) {
      setDirectionDraft(null);
      setState({ kind: "error", message: err instanceof Error ? err.message : String(err) });
    } finally {
      finish();
    }
  }, [begin, finish, explicitInitialWeekOffset]);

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
  const weekMtime = state.kind === "ready" ? state.mtime : undefined;

  /**
   * Recap direction save: updates week.json direction fields while preserving unsaved staged
   * Plan focus blocks, due dates, and triage decisions (reconciling only removed priorityIds).
   * Clears any prior fully-confirmed sync banner since direction edits return plan.status to "draft",
   * while preserving partial-failure reports and pending Calendar cleanup state.
   */
  const handleRecapSaved = useCallback(
    (nextWeek: WeekData, nextMtime: number) => {
      setDirectionDraft(makeInitialDirectionDraft(nextWeek));
      const validPriorityIds = new Set(
        (nextWeek.plan?.priorities ?? []).map((p) => p.id).filter((id): id is string => Boolean(id)),
      );
      setStagedPlan((prev) => {
        if (!prev) return createInitialStagedState(nextWeek);
        return {
          ...prev,
          focusBlocks: prev.focusBlocks.map((block) =>
            block.priorityId && !validPriorityIds.has(block.priorityId)
              ? { ...block, priorityId: null }
              : block,
          ),
        };
      });
      if (createdCalendarLedger.length === 0) {
        setSyncReport((prev) =>
          prev && prev.status === "confirmed" && prev.failed.length === 0 ? null : prev,
        );
      }
      setState({ kind: "ready", week: nextWeek, mtime: nextMtime });
    },
    [createdCalendarLedger.length, setSyncReport],
  );

  /** Plan Lock & Sync confirmation: syncs focusBlocks and workHours.includeWeekend to confirmed week.json. */
  const handlePlanSaved = useCallback((nextWeek: WeekData, nextMtime: number) => {
    setDirectionDraft(makeInitialDirectionDraft(nextWeek));
    setPlannerIncludeWeekend(resolveWorkHours(nextWeek.workHours).includeWeekend);
    setStagedPlan((prev) =>
      prev
        ? { ...prev, focusBlocks: (nextWeek.plan?.focusBlocks ?? []).map((b) => ({ ...b })) }
        : createInitialStagedState(nextWeek),
    );
    setState({ kind: "ready", week: nextWeek, mtime: nextMtime });
  }, []);

  const handleReplyPatchOutcome = useCallback((replyId: string, outcome: ReplyPatchOutcome) => {
    setReplyPatchOutcomes((prev) => ({ ...prev, [replyId]: outcome }));
  }, []);

  const handleResetThreadTracking = useCallback((tid: string) => {
    seededThreadsRef.current.delete(tid);
    processedReplyIdsRef.current.clear();
    setReplyPatchOutcomes({});
  }, []);

  return (
    <Tabs
      value={tab}
      onValueChange={(v) => setTab(v as "recap" | "plan")}
      className="flex h-screen w-screen flex-col gap-0 bg-[#111110] text-[#eeece6] select-text"
    >
      <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-0 border-b border-solid border-white/[0.065] bg-[#111110] px-6">
        <div className="flex min-w-0 items-center gap-3">
          <Calendar className="size-4 shrink-0 text-[#c9a45c]" />
          <h1 className="m-0 truncate font-serif text-[17px] font-normal tracking-tight text-[#f4f2ec]">
            Weekly Studio
          </h1>
          {week && (
            <span className="hidden truncate text-[13px] text-[#eeece6]/48 tabular-nums sm:inline">
              {week.period.label ?? `${week.period.start} – ${week.period.end}`}
            </span>
          )}
          {week?.plan?.status && (
            <span className="hidden items-center gap-1.5 rounded-full border border-solid border-white/[0.08] bg-[#171614] px-2.5 py-0.5 text-[11px] text-[#eeece6]/62 md:inline-flex">
              <span
                className={
                  week.plan.status === "confirmed"
                    ? "size-1.5 rounded-full bg-[#c9a45c]"
                    : "size-1.5 rounded-full bg-[#eeece6]/35"
                }
                aria-hidden="true"
              />
              {week.plan.status}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-3">
          {week && (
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
              disabled={operations.active !== null}
              onClick={() => void load(createdCalendarLedger)}
              title="Reload week.json"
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
          <div className="p-8 text-sm text-[#eeece6]/52">Loading week.json…</div>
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
          <>
            <TabsContent value="recap" className="mt-0 min-h-0 flex-1 overflow-hidden">
              <RecapView
                operations={operations}
                week={week}
                yearGoals={focusContext.yearGoals}
                yearLabel={focusContext.yearLabel}
                weekMtime={weekMtime}
                onWeekSaved={handleRecapSaved}
                personalHidden={personalHidden}
                onPersonalHiddenChange={setPersonalHidden}
                draft={directionDraft ?? undefined}
                onDraftChange={setDirectionDraft}
              />
            </TabsContent>

            <TabsContent value="plan" className="mt-0 min-h-0 flex-1 overflow-hidden">
              <PlannerView
                operations={operations}
                week={week}
                weekMtime={weekMtime}
                directionDraft={directionDraft}
                personalHidden={personalHidden}
                weekOffset={plannerWeekOffset}
                onWeekOffsetChange={setPlannerWeekOffset}
                includeWeekend={plannerIncludeWeekend}
                onIncludeWeekendChange={setPlannerIncludeWeekend}
                staged={stagedPlan ?? undefined}
                onStagedChange={setStagedPlan}
                createdCalendarLedger={createdCalendarLedger}
                onCreatedCalendarLedgerChange={setCreatedCalendarLedger}
                processedReplyIds={processedReplyIdsRef.current}
                seededThreads={seededThreadsRef.current}
                replyPatchOutcomes={replyPatchOutcomes}
                onReplyPatchOutcome={handleReplyPatchOutcome}
                onResetThreadTracking={handleResetThreadTracking}
                onOpenRecap={() => setTab("recap")}
                onWeekSaved={handlePlanSaved}
              />
            </TabsContent>
          </>
        )}
      </main>
    </Tabs>
  );
}
