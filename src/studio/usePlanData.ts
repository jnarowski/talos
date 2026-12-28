import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type CalEvent, agendaCalendars } from "../widgets/calendar";
import { readConfigFile } from "../widgets/configFiles";
import { type QuarterlyFocus, parseFocus } from "../widgets/quarterlyFocus";
import { type Task, type TodoistComment, type TodoistProject, type TodoistSection, fetchComments, fetchLabelColors, fetchProjects, fetchSections, fetchTasks } from "../widgets/todoist";
import type { WeekData } from "../widgets/week";
import { withSuccess } from "./planClaude";
import { addDaysIso } from "./recapUtils";
import { type PlanData, planGoals } from "./weekPlan";

/** The most tasks to read comments for, so opening the screen stays quick. */
const COMMENT_CAP = 200;
const COMMENT_BATCH = 8;
/** The first read waits for you to answer the macOS permission prompt. */
const CALENDAR_SLOW_MS = 5_000;

export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Loaded = { read: number; tasks: Task[]; projects: TodoistProject[]; sections: TodoistSection[] };

export type PlanSource = {
  data: PlanData;
  focus: QuarterlyFocus | null;
  /** Label name to hex color. */
  colors: Record<string, string>;
  loaded: boolean;
  commentsReady: boolean;
  calendarReady: boolean;
  calendarSlow: boolean;
  taskError: string | null;
  calendarError: string | null;
  refreshTasks: () => Promise<void>;
  /** Which read of Todoist is showing, and the number of the last one started: a save is in every read after it. */
  shown: number;
  started: () => number;
};

/** Everything the Plan screen reads from Todoist, the calendar and your goals. Read again when you come back to the window. */
export function usePlanData(week: WeekData | null, monday: string, today: string, active: boolean): PlanSource {
  const [focus, setFocus] = useState<QuarterlyFocus | null>(null);
  // Without the quarter's plan, Claude only gets the goals' names.
  useEffect(() => void readConfigFile("quarterly-focus.json").then((f) => f && setFocus(parseFocus(f.content))).catch(() => {}), []);
  const [colors, setColors] = useState<Record<string, string>>({});
  // Without colors the labels are just grey.
  useEffect(() => void fetchLabelColors().then(setColors, () => {}), []);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [comments, setComments] = useState<Record<string, TodoistComment[]>>({});
  const [commentsReady, setCommentsReady] = useState(false);
  const [events, setEvents] = useState<CalEvent[] | null>(null);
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
  // Only the latest request counts, whichever answers last.
  const taskRequest = useRef(0);
  const eventRequest = useRef(0);
  const reading = useRef(Promise.resolve());
  const refreshTasks = useCallback(() => {
    const request = ++taskRequest.current;
    const read = async () => {
      try {
        const [tasks, projects, sections] = await Promise.all([fetchTasks("!assigned to: others"), fetchProjects(), fetchSections()]);
        if (request !== taskRequest.current) return reading.current;
        setLoaded({ read: request, tasks, projects, sections });
        setTaskError(null);
        const noted = tasks.filter((t) => (t.note_count ?? 0) > 0);
        setComments((prev) => Object.fromEntries(noted.filter((t) => prev[t.id]).map((t) => [t.id, prev[t.id]])));
        const stale = noted.filter((t) => commentsRef.current[t.id]?.length !== t.note_count).slice(0, COMMENT_CAP);
        for (let i = 0; i < stale.length; i += COMMENT_BATCH) {
          const one = (t: Task) => fetchComments(t.id).then((c) => [t.id, c] as const, () => null);
          const batch = await Promise.all(stale.slice(i, i + COMMENT_BATCH).map(one));
          setComments((prev) => ({ ...prev, ...Object.fromEntries(batch.filter((b) => b !== null)) }));
        }
        setCommentsReady(true);
      } catch (e) {
        if (request === taskRequest.current) setTaskError(message(e));
      }
    };
    reading.current = read();
    return reading.current;
  }, []);

  // A deadline this weekend can use the rest of this week, even when planning the next one.
  const from = today < monday ? today : monday;
  const refreshEvents = useCallback(async () => {
    const request = ++eventRequest.current;
    try {
      const range = { start: new Date(`${from}T00:00`).getTime(), end: new Date(`${addDaysIso(monday, 14)}T00:00`).getTime() };
      const next = await invoke<CalEvent[] | null>("calendar_events", { ...range, calendars: await agendaCalendars() });
      if (request !== eventRequest.current) return;
      setEvents(next ?? []);
      setCalendarError(null);
    } catch (e) {
      if (request === eventRequest.current) setCalendarError(message(e));
    }
  }, [from, monday]);

  useEffect(() => void refreshTasks(), [refreshTasks]);
  useEffect(() => void refreshEvents(), [refreshEvents]);
  useEffect(() => {
    if (!active) return;
    const onFocus = () => {
      void refreshTasks();
      void refreshEvents();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [active, refreshTasks, refreshEvents]);

  const data = useMemo<PlanData>(() => {
    const known = (week?.goals ?? week?.effortByWeek ?? []).map(({ id, title }) => ({ id, title }));
    const { tasks, projects, sections } = loaded ?? { tasks: [], projects: [], sections: [] };
    return { tasks, projects, sections, comments, events: events ?? [], goals: withSuccess(planGoals(projects, sections, known), focus) };
  }, [loaded, comments, events, week?.goals, week?.effortByWeek, focus]);

  const started = useCallback(() => taskRequest.current, []);
  return { data, focus, colors, loaded: loaded !== null, commentsReady, calendarReady: events !== null, calendarSlow, taskError, calendarError, refreshTasks, shown: loaded?.read ?? 0, started };
}
