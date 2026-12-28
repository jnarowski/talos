import { invoke } from "@tauri-apps/api/core";
import { ChevronLeft, ChevronRight, Search, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { AssistantChat } from "../ai/AssistantChat";
import { messageText } from "../ai/transport";
import { useAssistantThreads } from "../ai/useAssistantThreads";
import { type CalEvent, agendaCalendars } from "../widgets/calendar";
import {
  type TodoistComment,
  addComment,
  closeTask,
  fetchComments,
  fetchLabelColors,
  isoDay,
  reopenTask,
} from "../widgets/todoist";
import { readConfigFile } from "../widgets/configFiles";
import { type QuarterlyFocus, parseFocus } from "../widgets/quarterlyFocus";
import { type WeekData, resolveWorkHours } from "../widgets/week";
import { DayStrip, DayView, LooseView, NewTaskField, type View } from "./DayView";
import { TaskDetail } from "./TaskDetail";
import type { TaskLook } from "./TaskItem";
import { type TaskActions, TaskList } from "./TaskList";
import { TidyView } from "./TidyView";
import { applyPatch, isTidyOnly, planContext, planThreadId, readPatches, showReply, withSuccess } from "./planClaude";
import { IconButton, barButton, linkButton, plainButton, quietButton, textField } from "./planUi";
import { addDaysIso } from "./recapUtils";
import { type Loaded, loadTasks, readStore, writeStore } from "./planStore";
import { savePlan } from "./savePlan";
import { findTwins, keepApart, pairKey } from "./merge";
import { addNote, readReviewed } from "./notes";
import { backlog, isIgnored, isSettled, longParked, markReviewed, pickWeek, readReviews, trackParked, unplannedP1, weekSummary, writeReviews } from "./review";
import { findSlots } from "./slots";
import { TIDY_BATCH, cleanupGroups, inboxId, isDecision, isFlagged, needsYou, pairedIds, subtasksOf, tidyGroups } from "./tidy";
import {
  type PlanContext,
  type PlanData,
  type PlanDraft,
  type PlanTask,
  type Source,
  addNew,
  canUnplan,
  changedTasks,
  clearPlan,
  clock,
  duration,
  emptyDraft,
  hasPlanChanges,
  fridayOf,
  inWeek,
  isHiddenLabel,
  isRecurring,
  moveToNextWeek,
  plainTitle,
  planByFriday,
  planDay,
  planGoals,
  planOnDay,
  planSources,
  planTasks,
  pruneDraft,
  recommended,
  searchTasks,
  setMinutes,
  settle,
  sourceTasks,
  unplan,
  weekDays,
  weekLabel,
  weekToPlan,
  weekday,
} from "./weekPlan";

/** The most tasks to read comments for, so opening the screen stays quick. */
const COMMENT_CAP = 200;
const COMMENT_BATCH = 8;
/** The first read waits for you to answer the macOS permission prompt. */
const CALENDAR_SLOW_MS = 5_000;

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));


type Props = {
  /** Null when there's no usable week.json. */
  week: WeekData | null;
  personalHidden: boolean;
  /** The Plan tab is showing. */
  active: boolean;
  /** Goes up each time the menu bar asks for Tidy up. */
  tidyRequests?: number;
};

/** Starts over when the week to plan changes, so a window left open doesn't stay on the old one. */
export default function PlanScreen(props: Props) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => setNow(new Date());
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, []);
  const planWeek = weekToPlan(isoDay(now));
  return <PlanWeek key={planWeek} {...props} now={now} planWeek={planWeek} />;
}

function PlanWeek({ week, personalHidden, active, tidyRequests, now, planWeek }: Props & { now: Date; planWeek: string }) {
  const today = isoDay(now);
  const [monday, setMonday] = useState(planWeek);

  const [stored] = useState(() => readStore(planWeek));
  const [draft, setDraft] = useState(stored.draft);
  const seenReplies = useRef(new Set(stored.seen));
  /** You moved on from tidying up, so this week opens on the plan. */
  const tidySkipped = useRef(stored.tidySkipped);
  /** You saved a plan for this week, so there's nothing left to draft. */
  const planSaved = useRef(stored.planSaved);
  const [completed, setCompleted] = useState(stored.completed);
  // Every reply goes through `seenReplies`, so one that came in while the window was closed still counts.
  const seededThreads = useRef(new Set([planThreadId(planWeek)]));
  const store = useCallback(
    (next: PlanDraft) =>
      writeStore({ ...readStore(planWeek), draft: next, seen: [...seenReplies.current], tidySkipped: tidySkipped.current, planSaved: planSaved.current, completed }),
    [planWeek, completed],
  );
  useEffect(() => store(draft), [draft, store]);

  /** What you've been through, which outlives the week. */
  const [reviews, setReviews] = useState(readReviews);
  useEffect(() => writeReviews(reviews), [reviews]);
  const [focus, setFocus] = useState<QuarterlyFocus | null>(null);
  // Without the quarter's plan, Claude only gets the goals' names.
  useEffect(() => void readConfigFile("quarterly-focus.json").then((f) => f && setFocus(parseFocus(f.content))).catch(() => {}), []);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [comments, setComments] = useState<Record<string, TodoistComment[]>>({});
  const [commentsReady, setCommentsReady] = useState(false);
  const [events, setEvents] = useState<CalEvent[] | null>(null);
  const [colors, setColors] = useState<Record<string, string>>({});
  // Without colors the labels are just grey.
  useEffect(() => void fetchLabelColors().then(setColors, () => {}), []);
  const [taskError, setTaskError] = useState<string | null>(null);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [calendarSlow, setCalendarSlow] = useState(false);
  useEffect(() => {
    if (events) return setCalendarSlow(false);
    const timer = setTimeout(() => setCalendarSlow(true), CALENDAR_SLOW_MS);
    return () => clearTimeout(timer);
  }, [events]);

  const commentsRef = useRef(comments);
  commentsRef.current = comments;
  // Only the latest request counts: an older answer can arrive after a save and undo it on screen.
  const taskRequest = useRef(0);
  const eventRequest = useRef(0);
  const refreshTasks = useCallback(async () => {
    const request = ++taskRequest.current;
    try {
      const next = await loadTasks();
      if (request !== taskRequest.current) return null;
      setLoaded(next);
      setTaskError(null);
      const stale = next.tasks
        .filter((t) => (t.note_count ?? 0) > 0 && commentsRef.current[t.id]?.length !== t.note_count)
        .slice(0, COMMENT_CAP);
      for (let i = 0; i < stale.length; i += COMMENT_BATCH) {
        const batch = await Promise.all(
          stale.slice(i, i + COMMENT_BATCH).map((t) =>
            fetchComments(t.id).then(
              (c) => [t.id, c] as const,
              () => null,
            ),
          ),
        );
        setComments((prev) => ({ ...prev, ...Object.fromEntries(batch.filter((b) => b !== null)) }));
      }
      setCommentsReady(true);
      return next;
    } catch (e) {
      if (request === taskRequest.current) setTaskError(message(e));
      return null;
    }
  }, []);

  // A deadline this weekend can use the rest of this week, even when planning the next one.
  const from = [monday, planWeek, today].sort()[0];
  const until = addDaysIso(monday > planWeek ? monday : planWeek, 14);
  const refreshEvents = useCallback(async () => {
    const request = ++eventRequest.current;
    try {
      const range = { start: new Date(`${from}T00:00`).getTime(), end: new Date(`${until}T00:00`).getTime() };
      const next = await invoke<CalEvent[] | null>("calendar_events", { ...range, calendars: await agendaCalendars() });
      if (request !== eventRequest.current) return;
      setEvents(next ?? []);
      setCalendarError(null);
    } catch (e) {
      if (request === eventRequest.current) setCalendarError(message(e));
    }
  }, [from, until]);

  useEffect(() => void refreshTasks(), [refreshTasks]);
  useEffect(() => void refreshEvents(), [refreshEvents]);
  // You may have changed something in Todoist and come back.
  useEffect(() => {
    if (!active) return;
    const onFocus = () => {
      void refreshTasks();
      void refreshEvents();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, refreshTasks, refreshEvents]);

  const hours = useMemo(() => resolveWorkHours(week?.workHours), [week?.workHours]);
  const data = useMemo<PlanData>(() => {
    const known = (week?.goals ?? week?.effortByWeek ?? []).map(({ id, title }) => ({ id, title }));
    const { tasks, projects, sections } = loaded ?? { tasks: [], projects: [], sections: [] };
    return { tasks, projects, sections, comments, events: events ?? [], goals: withSuccess(planGoals(projects, sections, known), focus) };
  }, [loaded, comments, events, week?.goals, week?.effortByWeek, focus]);
  const live = useMemo(() => (loaded ? pruneDraft(draft, loaded.tasks) : draft), [draft, loaded]);
  const ctx = useMemo<PlanContext>(() => ({ data, hours, now }), [data, hours, now]);
  const tasks = useMemo(() => planTasks(data, live), [data, live]);
  const byId = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const days = weekDays(monday, hours.includeWeekend, tasks);
  const planned = useCallback((t: PlanTask) => inWeek(t.place.day, monday), [monday]);

  const firstDay = (start: string) => (inWeek(today, start) && weekDays(start, hours.includeWeekend, []).includes(today) ? today : start);
  const [view, setView] = useState<View>(() => firstDay(planWeek));
  const [chosen, setChosen] = useState<Source | null>(null);
  // Tidying up comes first, but only when there's something to sort and nothing is planned yet.
  const [tidyProject, setTidyProject] = useState<string | null>(null);
  const twins = useMemo(() => findTwins(data, tasks, live, reviews.apart), [data, tasks, live, reviews.apart]);
  const old = useMemo(() => backlog(tasks, data, reviews, today), [tasks, data, reviews, today]);
  const picks = useMemo(() => {
    if (reviews.week?.monday !== planWeek) return null;
    const left = (id: string) => !byId.has(id) || !isIgnored(byId.get(id)!, reviews.ignored);
    return { ...reviews.week, decide: reviews.week.decide.filter(left), someday: reviews.week.someday.filter(left), p1: reviews.week.p1.filter(left) };
  }, [reviews, planWeek, byId]);
  const slots = useMemo(() => findSlots(ctx, live, tasks, planWeek, picks?.p1 ?? [], events !== null), [ctx, live, tasks, planWeek, picks, events]);
  // Choose what to go through this week, and add what Claude flags later while there's room.
  useEffect(() => {
    if (!loaded) return;
    const open = tasks.filter((t) => !(t.id in live.tidied));
    setReviews((r) => {
      // What's in Someday counts once it's saved.
      const tracked = trackParked(r, planTasks(data, emptyDraft()), today);
      const none = { urgent: [], backlog: [], someday: [], p1: [] };
      const first = pickWeek(tracked, planWeek, { ...none, p1: unplannedP1(open, tracked, today), someday: longParked(open, tracked, today) });
      // Finding a time for it is deciding about it.
      const timed = new Set([...first.week!.p1, ...slots.map((s) => s.task.id)]);
      // Pairs have their own list, and don't count toward the week.
      const paired = pairedIds(twins);
      const rest = open.filter((t) => !timed.has(t.id) && !paired.has(t.id));
      const known = new Set(data.tasks.map((t) => t.id));
      const urgent = rest.filter((t) => t.task && !t.suggested && !t.agent && t.projectId !== inboxId(data) && !(t.task.parent_id && known.has(t.task.parent_id)) && !isIgnored(t, r.ignored) && !isSettled(t, r, today) && needsYou(t, live, today));
      const flagged = (t: PlanTask) => Number(isFlagged(t, live));
      urgent.sort((a, b) => flagged(b) - flagged(a));
      return pickWeek(first, planWeek, { ...none, urgent, backlog: backlog(rest, data, tracked, today) });
    });
  }, [loaded, tasks, live, data, today, planWeek, twins, slots]);
  const tidy = useMemo(
    () => tidyGroups(tasks, data, live, today, tidyProject, twins, { slots: slots.map((s) => s.task.id), decide: picks?.decide ?? [], someday: picks?.someday ?? [] }),
    [tasks, data, live, today, tidyProject, twins, slots, picks],
  );
  /** The project whose old tasks you're going through. */
  const [cleanup, setCleanup] = useState<string | null>(null);
  const groupsToTidy = useMemo(() => (cleanup ? cleanupGroups(old, data, live, cleanup, twins) : tidy), [cleanup, old, data, live, tidy, twins]);
  const cleanupName = data.projects.find((p) => p.id === cleanup)?.name;
  const toSort = tidy.filter((g) => g.id === "suggested" || g.id === "inbox").reduce((sum, g) => sum + g.tasks.length, old.length);
  const opensTidy = useRef<boolean | null>(null);
  if (loaded && opensTidy.current === null) opensTidy.current = toSort > 0 && !tidySkipped.current && !hasPlanChanges(live) && !planSaved.current;
  const source: Source = chosen ?? (opensTidy.current ? "tidy" : "recommended");
  const tidying = source === "tidy";
  const showSource = (s: Source, project: string | null = null) => {
    setChosen(s);
    setTidyProject(project);
    setCleanup(null);
    setQuery("");
    setDetail(null);
    if (s === "tidy") return;
    // Its news is about the list you left, and would hide a calendar problem.
    if (tidying) setNotice(null);
    tidySkipped.current = true;
    store(draft);
  };
  useEffect(() => {
    if (tidyRequests) showSource("tidy");
    // Only when asked again.
  }, [tidyRequests]);
  const [query, setQuery] = useState("");
  const [detail, setDetail] = useState<string | null>(null);
  const [chatOpen, setChatOpen] = useState(false);
  const [dragging, setDragging] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ text: string; undo?: () => void; error?: boolean; chat?: boolean } | null>(null);

  const showWeek = (start: string) => {
    setMonday(start);
    setView(firstDay(start));
  };

  // --- Changing the plan ---

  const movedTo = (t: PlanTask) => {
    if (!inWeek(t.place.day, monday)) return `“${t.title}” moved to next week.`;
    const at = t.place.start === null ? ", but no free slot fits it" : ` at ${clock(t.place.start)}`;
    return `“${t.title}” is on ${weekday(t.place.day!)}${at}.`;
  };

  const undoTo = (previous: PlanDraft) => () => setDraft(previous);

  /** Apply a change and say what happened, with a way back. */
  const change = (next: PlanDraft, id: string, say?: string) => {
    // A dragged card that leaves its day is gone before the browser reports the end of the drag.
    setDragging(null);
    if (saving) return;
    const t = planTasks(data, next).find((x) => x.id === id);
    setDraft(next);
    setNotice({ text: say ?? (t ? movedTo(t) : ""), undo: undoTo(live) });
  };

  const move = (id: string, to: View, at?: number) => {
    const t = byId.get(id);
    if (!t || saving) return;
    let next = live;
    let target = id;
    if (t.suggested && t.task) {
      const added = addNew(next, { title: t.title, goalId: t.goalId, suggestion: data.tasks.find((x) => x.id === id), edit: live.edits[id] }, t.minutes);
      next = added.draft;
      target = added.id;
      if (detail === id) setDetail(target);
    }
    if (to === "friday") next = planByFriday(next, target, monday);
    else if (to === "next") next = moveToNextWeek(next, target, monday);
    else next = planOnDay(next, ctx, target, to, at);
    change(next, target, to === "friday" ? `“${t.title}” is due by Friday.` : undefined);
  };

  const remove = (id: string) => {
    const t = byId.get(id);
    if (!t || !canUnplan(t, live)) return;
    if (!t.task && detail === id) setDetail(null);
    change(unplan(live, id, t.task, monday), id, t.task ? `“${t.title}” is out of the plan. It’s still in Todoist.` : `Removed “${t.title}”.`);
  };

  /** Straight to Todoist, like checking it off in the Agenda. */
  const complete = async (id: string) => {
    const t = byId.get(id);
    if (!t?.task || t.suggested || saving) return;
    // A refresh that's already on its way would bring the task back.
    taskRequest.current++;
    setLoaded((l) => l && { ...l, tasks: l.tasks.filter((x) => x.id !== id) });
    if (detail === id) setDetail(null);
    setNotice({ text: `Completing “${t.title}”…` });
    try {
      await closeTask(id);
      if (isRecurring(t)) {
        setCompleted((c) => [...c.filter((x) => x !== id), id]);
        // Its day was for the time you just did. Saving it would undo the next date.
        setDraft(({ places: { [id]: _place, ...places }, ...d }) => ({ ...d, places, tidied: id in d.tidied ? { ...d.tidied, [id]: true } : d.tidied }));
      }
      const reopen = async () => {
        try {
          await reopenTask(id);
        } catch (e) {
          setNotice({ text: `Couldn’t reopen “${t.title}”: ${message(e)}`, error: true });
        }
        void refreshTasks();
      };
      // Todoist moves a repeating task to its next date instead, which reopening doesn't take back.
      setNotice({ text: `Completed “${t.title}” in Todoist.`, undo: isRecurring(t) ? undefined : () => void reopen() });
    } catch (e) {
      setNotice({ text: `Couldn’t complete “${t.title}”: ${message(e)}`, error: true });
    }
    void refreshTasks();
  };

  const saveNote = async (id: string, text: string) => {
    const c = await addComment(id, text);
    setComments((prev) => ({ ...prev, [id]: [...(prev[id] ?? []), c] }));
  };

  const addTask = (title: string) => {
    const added = addNew(live, { title, goalId: null });
    let next = added.draft;
    if (addDay === "next") next = moveToNextWeek(next, added.id, monday);
    else next = planOnDay(next, ctx, added.id, addDay);
    change(next, added.id);
  };

  /** Where + and new tasks go: the open day, unless it's over. */
  const addDay = view === "next" || view >= today ? view : (days.find((d) => d >= today) ?? "next");
  const addName = addDay === "next" ? "next week" : weekday(addDay);

  const actions: TaskActions = {
    open: setDetail,
    add: (id) => move(id, addDay),
    remove,
    complete: (id) => void complete(id),
    setMinutes: (id, minutes) => !saving && setDraft(setMinutes(live, ctx, id, minutes)),
    drag: setDragging,
    canRemove: (t) => canUnplan(t, live),
  };

  const changes = useMemo(() => changedTasks(data, live, planWeek), [data, live, planWeek]);
  useEffect(() => setReviews((r) => readReviewed(r, comments)), [comments]);
  // Keeping a task counts right away, and changing one once it's saved.
  const tidiedBefore = useRef(live.tidied);
  useEffect(() => {
    if (!loaded) return;
    const unsavedIds = new Set(changedTasks(data, { ...live, notes: {} }, planWeek).map((t) => t.id));
    const known = (id: string) => loaded.tasks.some((t) => t.id === id);
    const kept = Object.keys(live.tidied).filter((id) => known(id) && !unsavedIds.has(id));
    const undone = Object.keys(tidiedBefore.current).filter((id) => known(id) && !(id in live.tidied));
    tidiedBefore.current = live.tidied;
    setReviews((r) => markReviewed(r, kept, undone, today));
  }, [loaded, data, live, planWeek, today]);
  const leaving = Object.keys(live.outcomes).length;
  const unsaved = changes.length + leaving;
  const deleting = data.tasks.filter((t) => live.outcomes[t.id] === "deleted" && !live.merged[t.id]);
  const [confirming, setConfirming] = useState(false);
  const save = async (toSave = live) => {
    setConfirming(false);
    setSaving(true);
    setNotice(null);
    try {
      const result = await savePlan(data, toSave, planWeek);
      planSaved.current ||= result.saved > 0 && hasPlanChanges(toSave);
      // Right away, in case the screen closes before the refresh.
      store(result.draft);
      const fresh = await refreshTasks();
      setDraft(fresh ? pruneDraft(result.draft, fresh.tasks) : result.draft);
      setNotice(
        result.failed.length
          ? { text: `Saved ${result.saved}. ${result.failed.join(". ")}`, error: true }
          : { text: `Saved ${result.saved} ${result.saved === 1 ? "task" : "tasks"} to Todoist.` },
      );
    } catch (e) {
      setNotice({ text: `Couldn’t save: ${message(e)}. Your plan is still here.`, error: true });
    } finally {
      setSaving(false);
    }
  };

  // --- Claude ---

  const threadId = planThreadId(planWeek);
  const { info, statusOf } = useAssistantThreads();
  const [prompt, setPrompt] = useState<{ id: number; text: string } | null>(null);
  const [skipped, setSkipped] = useState<Record<string, string[]>>({});
  const status = statusOf(threadId);
  const working = prompt !== null || status === "working";
  const ready = loaded !== null && events !== null && commentsReady;
  const promptId = useRef(0);
  const ask = useCallback((text: string) => {
    setPrompt({ id: ++promptId.current, text });
    // What Claude said last time is out of date now.
    setNotice((n) => (n?.chat ? null : n));
  }, []);

  const labels = useMemo(() => Object.keys(colors).filter((l) => !isHiddenLabel(l)), [colors]);
  const waiting = useMemo(() => (tidying ? groupsToTidy.filter((g) => g.id !== "someday" && g.id !== "duplicate").flatMap((g) => g.tasks).filter((t) => !live.ideas[t.id]) : []), [tidying, groupsToTidy, live.ideas]);
  const review = useMemo(() => new Set(groupsToTidy.filter((g) => isDecision(g.id)).flatMap((g) => g.tasks.map((t) => t.id))), [groupsToTidy]);
  // Once per task, so one Claude leaves out doesn't have it asked forever.
  const askedToSort = useRef(new Set<string>());

  const edited = hasPlanChanges(live);
  const saved = planSaved.current;
  const askedToDraft = useRef(false);
  const canDraft = info !== null && info.claude_found && info.folder_exists;
  /** Loading the tasks, then waiting for Claude's turn. */
  const [rescan, setRescan] = useState<"loading" | "ready" | null>(null);
  const startRescan = async () => {
    setRescan("loading");
    setNotice(null);
    const fresh = await refreshTasks();
    // Old suggestions are better than none when there's nothing to replace them.
    if (!fresh || !canDraft) {
      setNotice(fresh ? { text: "Reloaded from Todoist." } : { text: "Todoist didn’t reload. Try again.", error: true });
      return setRescan(null);
    }
    askedToSort.current.clear();
    setDraft((d) => ({ ...d, ideas: {} }));
    setRescan("ready");
  };
  useEffect(() => {
    if (!active || !tidying || !loaded || !commentsReady || !canDraft || working || saving) return;
    // A rescan asks even with nothing waiting, for repeats among the tasks you've already filed.
    if (rescan === "loading" || (!rescan && waiting.slice(0, TIDY_BATCH).every((t) => askedToSort.current.has(t.id)))) return;
    for (const t of waiting.slice(0, TIDY_BATCH)) askedToSort.current.add(t.id);
    setRescan(null);
    ask(cleanupName ? `Clean up my old tasks in ${cleanupName}.` : rescan ? "Tidy up my tasks again, from scratch." : "Tidy up my tasks.");
  }, [active, tidying, loaded, commentsReady, canDraft, working, saving, waiting, rescan, ask, cleanupName]);
  useEffect(() => {
    if (!active || tidying || !ready || calendarError || !canDraft || working) return;
    // Without a thread the last request never went out, e.g. because the window closed.
    if (edited || saved || askedToDraft.current || (draft.draftedWeek === planWeek && status !== undefined)) return;
    askedToDraft.current = true;
    setDraft((d) => ({ ...d, draftedWeek: planWeek }));
    ask("Draft my week.");
  }, [active, tidying, ready, calendarError, canDraft, working, status, edited, saved, draft.draftedWeek, planWeek, ask]);

  const onReply = (reply: Parameters<typeof messageText>[0] & { id: string }): void | false => {
    // Wait until the tasks are here, and never change a plan that's being saved.
    const patches = readPatches(messageText(reply));
    // Only a change to the plan needs the calendar.
    if (saving || !loaded || (!ready && !patches.every(isTidyOnly))) return false;
    let next = live;
    let changed = 0;
    let tidied = 0;
    const problems: string[] = [];
    for (const patch of patches) {
      const result = applyPatch(next, ctx, patch, planWeek, labels);
      next = result.draft;
      changed += result.changed;
      tidied += result.tidied;
      problems.push(...result.skipped);
    }
    if (problems.length) setSkipped((s) => ({ ...s, [reply.id]: problems }));
    if (!changed && !tidied) {
      if (tidying) setNotice({ text: "Claude answered without sorting anything.", chat: true });
      return;
    }
    setDraft(keepApart(next, reviews.apart));
    setNotice(changed ? { text: "Claude updated the plan.", undo: undoTo(live), chat: true } : { text: `Claude sorted ${tidied} ${tidied === 1 ? "task" : "tasks"}. Nothing changes until you accept.`, chat: true });
  };

  const context = useMemo(
    () =>
      planContext(ctx, live, week, {
        monday: planWeek,
        includeWeekend: hours.includeWeekend,
        personalHidden,
        labels,
        waiting,
        review,
        focus,
        problems: [
          ...(taskError ? [`Todoist didn't load: ${taskError}`] : []),
          ...(calendarError ? [`The calendar didn't load, so open time is unknown: ${calendarError}`] : []),
          ...(loaded && commentsReady ? [] : ["Still loading, so this is incomplete."]),
          ...(events || calendarError ? [] : ["The calendar hasn't loaded yet, so open time is unknown."]),
        ],
      }),
    [ctx, live, week, planWeek, hours.includeWeekend, personalHidden, labels, waiting, review, focus, taskError, calendarError, loaded, commentsReady, events],
  );

  // Esc backs out one step here before it closes the Studio.
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const at = document.activeElement;
      if (e.key !== "Escape" || at instanceof HTMLInputElement || at instanceof HTMLTextAreaElement || at?.closest("[role=listbox]")) return;
      if (detail) setDetail(null);
      else if (chatOpen) setChatOpen(false);
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, detail, chatOpen]);

  // The schedule is hidden while a task is open and there's no room for both. It comes back where you left it.
  const weekPane = useRef<HTMLElement>(null);
  const schedule = useRef<HTMLDivElement>(null);
  const weekScroll = useRef(0);
  const scheduleShown = () => schedule.current !== null && getComputedStyle(schedule.current).display !== "none";
  useLayoutEffect(() => {
    if (!detail && weekPane.current) weekPane.current.scrollTop = weekScroll.current;
  }, [detail]);
  const openDay = (v: View) => {
    setView(v);
    if (!scheduleShown()) setDetail(null);
  };

  // --- What's on screen ---

  const goalTitle = (id: string) => data.goals.find((g) => g.id === id)?.title;
  const look: TaskLook = { today, colors, goalTitle };
  const sources = useMemo(() => planSources(tasks, data, today), [tasks, data, today]);
  const groups = query.trim()
    ? [{ id: "search", title: null, tasks: searchTasks(tasks, query) }].filter((g) => g.tasks.length)
    : source === "recommended"
      ? recommended(tasks.filter((t) => !(completed.includes(t.id) && isRecurring(t) && t.dueDay && t.dueDay > today)), data, monday, planWeek)
      : [{ id: source, title: null, tasks: sourceTasks(source, tasks, data, today) }].filter((g) => g.tasks.length);

  const nextMonday = addDaysIso(monday, 7);
  const nextWeek = tasks.filter((t) => inWeek(t.place.day, nextMonday));
  const plans = new Map(days.map((d) => [d, planDay(d, data.events, tasks, hours, now)]));
  const strip = [
    ...days.map((d) => {
      const p = plans.get(d)!;
      const past = d < today;
      return {
        view: d,
        name: weekday(d),
        detail: p.closed ? "Closed" : past ? "Past" : events === null ? "…" : p.freeMinutes ? <>{duration(p.freeMinutes)}<span className="hidden @2xl:inline"> free</span></> : p.overMinutes ? <span className="text-[#ec8678]"><span className="@2xl:hidden">+</span>{duration(p.overMinutes)}<span className="hidden @2xl:inline"> over</span></span> : "Full",
        tasks: tasks.filter((t) => t.place.day === d).length,
        droppable: !past,
        dim: past || p.closed,
      };
    }),
    { view: "next", name: "Next week", detail: "Decide then", tasks: nextWeek.length, droppable: true },
  ];
  const dayPlan = plans.get(view);
  const selected = detail ? byId.get(detail) : undefined;
  const viewOf = (t: PlanTask): View | null =>
    inWeek(t.place.day, monday) ? t.place.day : inWeek(t.place.day, nextMonday) ? "next" : null;
  const freeMinutes = [...plans.values()].reduce((sum, p) => sum + p.freeMinutes, 0);
  const plannedMinutes = tasks.filter(planned).reduce((sum, t) => sum + (t.minutes ?? 30), 0);

  if (!loaded) {
    return (
      <div className="p-6 text-[13px] text-[#a09e97]">
        {taskError ? (
          <>
            <p className="m-0 mb-3 text-[#e5674e]">Couldn’t load your Todoist tasks: {taskError}</p>
            <Button size="sm" variant="secondary" className={barButton} onClick={() => void refreshTasks()}>
              Try again
            </Button>
          </>
        ) : (
          "Loading your tasks…"
        )}
      </div>
    );
  }

  const navItem = (s: Source, name: string, count?: number) => (
    <button
      key={s}
      type="button"
      data-source={s}
      aria-pressed={!query && source === s}
      className={cn(
        plainButton,
        "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[#c9c6be] hover:bg-white/[0.05]",
        !query && source === s && "bg-[#24221d] font-semibold text-[#f4f2ec]",
      )}
      onClick={() => showSource(s)}
    >
      <span className="truncate">{name}</span>
      {count !== undefined && <span className="font-normal text-[#807e77] tabular-nums">{count}</span>}
    </button>
  );
  const cleared = Object.keys(live.tidied).length + leaving;
  const left = tidy.reduce((sum, g) => sum + g.tasks.length, 0);
  const toGo = groupsToTidy.reduce((sum, g) => sum + g.tasks.length, 0);
  const oldIn = (id: string) => old.filter((t) => t.projectId === id).length;
  const lists = [...data.projects, ...data.sections];
  const setIgnored = (id: string, on: boolean) => setReviews((r) => ({ ...r, ignored: on ? [...r.ignored.filter((x) => x !== id), id] : r.ignored.filter((x) => x !== id) }));
  const setApart = (key: string, on: boolean) => setReviews((r) => ({ ...r, apart: [...r.apart.filter((x) => x !== key), ...(on ? [key] : [])] }));
  const navTitle = (text: string) => <p className="m-0 mt-6 mb-1.5 px-2.5 text-[12px] text-[#807e77]">{text}</p>;

  return (
    <div className="plan-screen @container/plan flex h-full min-h-0 flex-col text-[13px] leading-normal text-[#eeece6]">
      <div className="flex h-16 shrink-0 items-center gap-3 px-6">
        {tidying ? (
          <>
            <h2 className="m-0 text-[17px] font-semibold whitespace-nowrap text-[#f4f2ec]">{cleanupName ? `Clean up ${cleanupName}` : "Tidy up"}</h2>
            <span className="tidy-count shrink-0 whitespace-nowrap text-[#a09e97] tabular-nums">
              {toGo} to go{cleared > 0 && `, ${cleared} done`}
            </span>
          </>
        ) : (
          <>
        <div className="flex shrink-0 items-center">
          <h2 className="plan-week m-0 mr-2 text-[17px] font-semibold whitespace-nowrap text-[#f4f2ec] tabular-nums">{weekLabel(monday)}</h2>
          <IconButton label="Previous week" onClick={() => showWeek(addDaysIso(monday, -7))}>
            <ChevronLeft />
          </IconButton>
          <IconButton label="Next week" onClick={() => showWeek(nextMonday)}>
            <ChevronRight />
          </IconButton>
        </div>
        <span className="shrink-0 whitespace-nowrap text-[#a09e97]">{plannedMinutes ? `${duration(plannedMinutes)} planned` : "Nothing planned"}
          {events && `, ${freeMinutes ? duration(freeMinutes) : "nothing"} free`}
        </span>
          </>
        )}
        <div role="status" className="plan-notice flex min-w-0 flex-1 items-center gap-2 px-3 text-[#a09e97]">
          {working && !notice ? (
            <span className="truncate text-[#c9b27f]">{tidying ? "Claude is sorting. You can start without it." : saved || edited ? "Claude is thinking…" : "Claude is drafting your week. You can start without it."}</span>
          ) : notice ? (
            <>
              <span title={notice.text} className={cn("truncate", notice.error && "text-[#e5674e]")}>{notice.text}</span>
              {/* What Claude left out, and its questions, are only in the chat. */}
              {notice.chat && !chatOpen && (
                <button type="button" className={linkButton} onClick={() => setChatOpen(true)}>
                  See why
                </button>
              )}
              {notice.undo && (
                <button
                  type="button"
                  className={linkButton}
                  onClick={() => {
                    if (saving) return;
                    setNotice(null);
                    notice.undo!();
                  }}
                >
                  Undo
                </button>
              )}
              {working && <span className="shrink-0 text-[#c9b27f]">Claude is working…</span>}
            </>
          ) : status === "failed" && !edited ? (
            <span className="truncate text-[#e5674e]">Claude couldn’t finish. Ask again, or plan without it.</span>
          ) : calendarError ? (
            <span className="truncate text-[#e5674e]">Your calendar didn’t load, so meetings are missing: {calendarError}</span>
          ) : calendarSlow ? (
            <span className="truncate text-[#c9b27f]">Waiting for your calendar. If macOS asks, allow access. Claude drafts after that.</span>
          ) : taskError ? (
            <span className="truncate text-[#e5674e]">Todoist didn’t refresh: {taskError}</span>
          ) : null}
        </div>
        {tidying && (
          <Button size="sm" variant="ghost" className={cn("tidy-rescan", quietButton)} title="Reload Todoist and have Claude look at everything again. What you decided stays." disabled={working || saving || rescan !== null} onClick={() => void startRescan()}>
            AI sort
          </Button>
        )}
        {tidying && (
          <Button size="sm" variant="ghost" className={cn("tidy-skip", quietButton)} onClick={() => showSource("recommended")}>
            {left ? "Skip to planning" : "Plan the week"}
          </Button>
        )}
        {edited && !working && !tidying && (
          <Button
            size="sm"
            variant="ghost"
            className={quietButton}
            onClick={() => {
              if (saving) return;
              setDraft(clearPlan(live, planWeek));
              setNotice({ text: "Draft cleared.", undo: undoTo(live) });
            }}
          >
            Clear draft
          </Button>
        )}
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={chatOpen}
          className={cn("plan-ask", quietButton, chatOpen && "bg-[#24221d] text-[#f4f2ec]")}
          onClick={() => setChatOpen((o) => !o)}
        >
          <Sparkles /> Ask Claude
        </Button>
        <Button
          size="sm"
          className={cn("plan-save", barButton, "bg-[#c9a45c] font-semibold text-[#111110] hover:bg-[#d6b46f]")}
          disabled={saving || unsaved === 0}
          onClick={() => (deleting.length ? setConfirming(true) : void save())}
        >
          {saving ? "Saving…" : `${tidying ? "Save" : "Save plan"}${unsaved ? ` (${unsaved})` : ""}`}
        </Button>
      </div>

      {confirming && deleting.length > 0 && (
        <div role="alertdialog" aria-label="Delete tasks" className="tidy-confirm mx-6 mb-4 flex shrink-0 items-start gap-3 rounded-lg border border-solid border-[#e5674e]/40 bg-[#e5674e]/10 px-4 py-3">
          <div className="min-w-0 flex-1 pt-1">
            <p className="m-0 font-semibold">
              Saving deletes {deleting.length === 1 ? "this task" : `these ${deleting.length} tasks`} from Todoist for good:
            </p>
            <ul className="m-0 mt-1 max-h-32 list-none overflow-y-auto p-0 text-[#c9c6be]">
              {deleting.map((t) => {
                const subtasks = subtasksOf(data, t.id);
                return (
                  <li key={t.id} className="wrap-anywhere">
                    {plainTitle(t.content)}
                    {subtasks > 0 && ` (and its ${subtasks} ${subtasks === 1 ? "subtask" : "subtasks"})`}
                  </li>
                );
              })}
            </ul>
          </div>
          <Button size="sm" variant="ghost" className={quietButton} onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="ghost"
            className={quietButton}
            onClick={() => {
              setConfirming(false);
              setDraft({ ...live, outcomes: Object.fromEntries(Object.entries(live.outcomes).filter(([id, o]) => o !== "deleted" || live.merged[id])) });
            }}
          >
            {deleting.length === 1 ? "Keep it" : "Keep them"}
          </Button>
          <Button size="sm" className={cn(barButton, "bg-[#e5674e] font-semibold text-[#111110] hover:bg-[#ec8678]")} onClick={() => void save()}>
            Delete and save
          </Button>
        </div>
      )}

      {/* Tasks, the open task and the calendar are equally wide. The last two share a column, so it doubles once both fit (920px).
          The chat is on the right, by its button, and hides the task lists when there isn't room for both. */}
      <div
        className={cn(
          "grid min-h-0 flex-1",
          chatOpen
            ? tidying
              ? "grid-cols-[minmax(300px,2fr)_minmax(480px,3fr)_minmax(280px,340px)] @min-[1920px]/plan:grid-cols-[200px_minmax(0,2fr)_minmax(0,3fr)_340px]"
              : selected
                ? "grid-cols-[minmax(300px,1fr)_minmax(480px,1fr)_minmax(280px,340px)] @min-[1720px]/plan:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_340px] @min-[1920px]/plan:grid-cols-[200px_minmax(0,1fr)_minmax(0,2fr)_340px]"
                : "grid-cols-[minmax(300px,1fr)_minmax(480px,1fr)_minmax(280px,340px)] @min-[1920px]/plan:grid-cols-[200px_minmax(0,1fr)_minmax(0,1fr)_340px]"
            : tidying
              ? "grid-cols-[200px_minmax(320px,2fr)_minmax(480px,3fr)]"
              : cn("grid-cols-[200px_minmax(320px,1fr)_minmax(480px,1fr)]", selected && "@min-[1580px]/plan:grid-cols-[200px_minmax(0,1fr)_minmax(0,2fr)]"),
        )}
      >
        <nav aria-label="Task lists" className={cn("min-h-0 overflow-y-auto pr-2 pb-8 pl-3.5", chatOpen && "hidden @min-[1920px]/plan:block")}>
          {navItem("tidy", "Tidy up", left || undefined)}
          {navItem("recommended", "Recommended")}
          {sources.main.map((s) => navItem(s.source, s.name, s.count))}
          {sources.projects.length > 0 && navTitle("Projects")}
          {sources.projects.map((s) => navItem(s.source, s.name, s.count))}
          {sources.labels.length > 0 && navTitle("Labels")}
          {sources.labels.map((s) => navItem(s.source, s.name, s.count))}
        </nav>

        {tidying ? (
          <TidyView
            groups={groupsToTidy}
            slots={slots}
            noTimes={events ? null : calendarError ? "Your calendar didn’t load, so no times are suggested." : "Times are suggested once your calendar loads."}
            summary={weekSummary(picks, tasks, live, today)}
            cleanup={{
              project: cleanup,
              projects: data.projects.map((p) => ({ id: p.id, name: p.name, count: oldIn(p.id) })).filter((p) => p.count > 0).sort((a, b) => b.count - a.count),
              onProject: (id) => {
                setCleanup(id);
                setDetail(null);
                setNotice(null);
              },
              ignored: reviews.ignored.flatMap((id) => lists.filter((l) => l.id === id).map(({ name }) => ({ id, name }))),
              onIgnore: (id, name, ignore) => {
                setIgnored(id, ignore);
                setNotice({ text: ignore ? `Tidy up leaves “${name}” alone.` : `Tidy up includes “${name}” again.`, undo: () => setIgnored(id, !ignore) });
              },
            }}
            selected={detail}
            onSelect={setDetail}
            colors={colors}
            twins={twins}
            onTogether={(key) => setApart(key, false)}
            onApart={(a, b) => {
              if (saving) return;
              const key = pairKey(a.id, b.id);
              const [on, not] = a.suggested ? [b, a] : [a, b];
              setApart(key, true);
              setDraft(on.suggested ? keepApart(live, [key]) : addNote(keepApart(live, [key]), on.id, `Not the same as “${not.title}”.`, key));
              setNotice({
                text: `Kept both “${a.title}” and “${b.title}”.`,
                undo: () => {
                  setApart(key, false);
                  setDraft(live);
                },
              });
            }}
            changed={changes}
            ctx={ctx}
            draft={live}
            monday={planWeek}
            today={today}
            labels={labels}
            active={active}
            onChange={(next, say) => {
              if (saving) return;
              setDraft(next);
              if (say) setNotice({ text: say, undo: undoTo(live) });
            }}
            onAnswered={(id) => askedToSort.current.delete(id)}
            onLeave={() => showSource("recommended")}
            onNote={saveNote}
          />
        ) : (
          <>
        <section
          data-pane
          aria-label="Tasks"
          className="min-h-0 overflow-y-auto px-6 pb-10"
          onDragOver={(e) => {
            if (dragging && byId.get(dragging) && viewOf(byId.get(dragging)!)) e.preventDefault();
          }}
          onDrop={(e) => {
            e.preventDefault();
            const t = byId.get(e.dataTransfer.getData("text/plain"));
            if (t && viewOf(t)) remove(t.id);
          }}
        >
          <div className="relative mb-6">
            <Search className="absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[#807e77]" />
            <input
              type="search"
              aria-label="Search tasks"
              placeholder="Search all tasks"
              className={cn(textField, "w-full pl-8")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          {source.startsWith("project:") && !query && groups.length > 0 && (
            <button type="button" className={cn(linkButton, "tidy-project mb-3")} onClick={() => showSource("tidy", source.slice(8))}>
              Tidy up this project
            </button>
          )}
          <TaskList
            groups={groups}
            empty={query ? "No open task matches." : source === "recommended" ? "Nothing is due this week. Pick from a project, or ask Claude." : "Nothing here."}
            {...look}
            selected={detail}
            isPlanned={planned}
            addTo={addName}
            actions={actions}
          />
        </section>

        {/* An open task goes between the tasks and the calendar, or when that's too narrow, under the days in place of the schedule. */}
        <div className="@container/right min-h-0 overflow-hidden rounded-tl-xl bg-[#171614]">
          <div className="flex h-full flex-col @min-[920px]/right:flex-row">
            <section
              ref={weekPane}
              data-pane
              aria-label="Week"
              onScroll={(e) => scheduleShown() && (weekScroll.current = e.currentTarget.scrollTop)}
              className={cn("min-h-0 min-w-0 overflow-y-auto px-8 pt-4", selected ? "shrink-0 pb-2 @min-[920px]/right:order-last @min-[920px]/right:flex-1 @min-[920px]/right:shrink @min-[920px]/right:pb-10" : "flex-1 pb-10")}
            >
              <div className="@container">
                <DayStrip items={strip} view={view} dragging={dragging !== null} onOpen={openDay} onDrop={move} />
                <div ref={schedule} className={cn("mt-6", selected && "hidden @min-[920px]/right:block")}>
                  {dayPlan ? (
                    <DayView plan={dayPlan} calendar={events ? "ready" : calendarError ? "failed" : "loading"} past={view < today} selected={detail} look={look} actions={actions} dragging={dragging !== null} onDrop={(id, at) => move(id, view, at)} />
                  ) : (
                    <LooseView title={weekLabel(nextMonday)} hint="Give these a day when you plan that week." tasks={nextWeek} selected={detail} look={look} actions={actions} dragging={dragging !== null} onDrop={(id) => move(id, "next")} />
                  )}
                  <NewTaskField where={addName} className={dayPlan && "ml-[52px]"} onAdd={addTask} />
                </div>
              </div>
            </section>
            {selected && (
              <section key={selected.id} data-pane aria-label="Task details" className="min-h-0 min-w-0 flex-1 overflow-y-auto px-8 pt-4 pb-10 @min-[920px]/right:border-0 @min-[920px]/right:border-r @min-[920px]/right:border-solid @min-[920px]/right:border-white/[0.08]">
                <TaskDetail
                  colors={colors}
                  task={selected}
                  goal={selected.goalId ? goalTitle(selected.goalId) : undefined}
                  subtasks={tasks.filter((t) => t.task?.parent_id === selected.id)}
                  places={strip.filter((s) => s.droppable).flatMap(({ view: v, name }) => (v === "next" && fridayOf(monday) >= today ? [{ view: "friday", name: "By Friday" }, { view: v, name }] : [{ view: v, name }]))}
                  current={selected.place.day === fridayOf(monday) && selected.place.start === null ? "friday" : viewOf(selected)}
                  canRemove={canUnplan(selected, live)}
                  onClose={() => setDetail(null)}
                  onOpenTask={setDetail}
                  onMinutes={(m) => actions.setMinutes(selected.id, m)}
                  onMove={(to) => {
                    move(selected.id, to);
                    setView(to === "friday" ? fridayOf(monday) : to);
                  }}
                  onTime={(at) => {
                    const place = { ...selected.place, start: at };
                    change(settle({ ...live, places: { ...live.places, [selected.id]: place } }, ctx, place.day!, selected.id), selected.id);
                  }}
                  onRemove={() => remove(selected.id)}
                  onNote={(text) => saveNote(selected.id, text)}
                />
              </section>
            )}
          </div>
        </div>
          </>
        )}

        {/* Stays mounted so a reply still arrives with the chat closed. */}
        <aside aria-label="Claude" className={cn("plan-chat flex min-h-0 min-w-0 flex-col rounded-tl-xl border-0 border-t border-l border-solid border-[#c9a45c]/25 bg-[#211e18] px-5 pt-3 pb-5", !chatOpen && "hidden")}>
          <div className="mb-2 flex h-8 items-center justify-between">
            <span className="font-semibold text-[#f4f2ec]">Claude</span>
            <IconButton label="Close chat" onClick={() => setChatOpen(false)}>
              <X />
            </IconButton>
          </div>
          {!working && canDraft && (
            <div className="mb-4 flex flex-wrap gap-1.5 border-0 border-b border-solid border-white/[0.065] pb-4">
              {["Draft my week.", "Estimate how long every task will take.", "What am I missing for my goals?"].map((text) => (
                <button key={text} type="button" className={cn(plainButton, "rounded-md bg-white/[0.06] px-2.5 py-1 text-[12px] text-[#c9c6be] hover:bg-white/[0.12]")} onClick={() => ask(text)}>
                  {text.slice(0, -1)}
                  {text.endsWith("?") && "?"}
                </button>
              ))}
            </div>
          )}
          <AssistantChat
            className="mt-0 min-h-0 flex-1 border-t-0 pt-0"
            scrollerClassName="max-h-none min-h-0 flex-1"
            composerClassName="bottom-0 mt-auto mb-0 bg-[#211e18] pb-0"
            threadId={threadId}
            title={`Plan ${weekLabel(planWeek)}`}
            context={context}
            refreshContext
            mode="weekly-plan"
            autoFocus={chatOpen}
            placeholder="Move the review to Friday…"
            processedReplyIds={seenReplies.current}
            seededThreads={seededThreads.current}
            onAssistantReply={onReply}
            renderReplyText={(text, id) => showReply(text, skipped[id])}
            quickPrompt={prompt}
            onQuickPromptConsumed={() => setPrompt(null)}
            onNewChat={() => seenReplies.current.clear()}
          />
        </aside>
      </div>
    </div>
  );
}
