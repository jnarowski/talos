import { LoaderCircle } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { useAssistantThreads } from "../ai/useAssistantThreads";
import { isAgentLabel } from "../widgets/agentLabels";
import { isoDay } from "../widgets/todoist";
import { type WeekData, resolveWorkHours } from "../widgets/week";
import { DecidedRow, type Look, QueueCard, openTask } from "./QueueCard";
import { pairKey } from "./merge";
import { planContext, planThreadId, readAnswer } from "./planClaude";
import { type Decision, type Stored, readStore, writeStore } from "./planStore";
import { ActButton } from "./planUi";
import { type Card, type Exit, GROUPS, type GroupId, type Selection, buildCards, chipText, exitAct, findTargets, mergeAct, plannedOn, rejectAct } from "./queue";
import { BATCH, loadMore, readReviewed, readReviews, trackBatch, trackParked, writeReviews } from "./review";
import type { Act } from "./saveCard";
import { useDecisions } from "./useDecisions";
import { usePlanData } from "./usePlanData";
import { useProposals } from "./useProposals";
import { type PlanContext, duration, openDay, planTasks, weekDays, weekLabel, weekToPlan, weekday } from "./weekPlan";

type Props = {
  /** Null when there's no usable week.json. */
  week: WeekData | null;
  personalHidden: boolean;
  /** The Plan tab is showing. */
  active: boolean;
};

/** Starts over when the week to plan changes, so a window left open doesn't stay on the old one. */
export default function PlanScreen(props: Props) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const update = () => setNow(new Date());
    window.addEventListener("focus", update);
    return () => window.removeEventListener("focus", update);
  }, []);
  const monday = weekToPlan(isoDay(now));
  return <PlanWeek key={monday} {...props} now={now} monday={monday} />;
}

const SECTIONS: Record<GroupId, { name: string; about: string }> = {
  suggested: { name: "Suggested for you", about: "Things you agreed to in meetings and messages. Approving adds a real task." },
  inbox: { name: "Inbox", about: "Everything in your Todoist Inbox." },
  tidy: { name: "Tidy up", about: "Duplicates, old tasks, wrong dates, and tasks missing an estimate or a deadline. Longer-term things can go to Someday." },
  ideas: { name: "AI proposed", about: "New tasks for your goals that you may not be thinking about. Nothing is in Todoist until you approve it." },
  week: { name: "This week", about: "Deadlines first, then your quarterly goals, then what’s due or left over. Placed in the open time on your calendar." },
};

const KEYS: [string, string][] = [
  ["↑ ↓", "move"],
  ["A", "approve"],
  ["X", "reject or ignore"],
  ["S", "keep the other one"],
  ["D", "done already"],
  ["O", "open in Todoist"],
  ["Z", "undo"],
];

const EXITED: Record<Exit, string> = { someday: "moved to Someday", delete: "deleted" };

const REJECTED: Record<GroupId, string> = { suggested: "dismissed", inbox: "left as it is", tidy: "ignored, fine where it is", week: "left as it is", ideas: "not added" };

/** How the number of tasks to tidy up compares to last week. */
const sinceLast = ({ count, before }: { count: number; before: number | null }) =>
  before === null ? "" : count < before ? `, down from ${before} last week` : count > before ? `, up from ${before} last week` : ", the same as last week";

type Item = { key: string; group: GroupId } & ({ card: Card; decision?: undefined } | { decision: Decision; card?: undefined });

/** Cards to decide on, with the ones you've decided in the places they had. */
function itemsOf(cards: Card[], decisions: Decision[]): Item[] {
  return GROUPS.flatMap((group) => {
    const items: Item[] = cards.filter((c) => c.group === group).map((card) => ({ key: card.key, group, card }));
    for (const decision of decisions.filter((d) => d.group === group).sort((a, b) => a.at - b.at)) items.splice(decision.at, 0, { key: decision.key, group, decision });
    return items;
  });
}

function PlanWeek({ week, personalHidden, active, now, monday }: Props & { now: Date; monday: string }) {
  const today = isoDay(now);
  const [stored, setStored] = useState(() => readStore(monday));
  // Saving goes on between renders, so it reads and changes this.
  const storedRef = useRef(stored);
  const change = useCallback((update: (s: Stored) => Stored) => {
    storedRef.current = update(storedRef.current);
    setStored(storedRef.current);
    return storedRef.current;
  }, []);
  useEffect(() => writeStore(stored), [stored]);
  const [reviews, setReviews] = useState(readReviews);
  useEffect(() => writeReviews(reviews), [reviews]);

  const source = usePlanData(week, monday, today, active);
  const { data, problem, decide, undo, canUndo } = useDecisions(
    source,
    change,
    // Changing your mind also takes back what's remembered about it.
    useCallback((d: Decision) => {
      setReviews((r) => ({ ...r, ideas: r.ideas.filter((title) => d.group !== "ideas" || title !== d.title), apart: r.apart.filter((key) => key !== d.key), reviewed: Object.fromEntries(Object.entries(r.reviewed).filter(([id]) => id !== d.key)) }));
    }, []),
  );

  const hours = useMemo(() => resolveWorkHours(week?.workHours), [week?.workHours]);
  const ctx = useMemo<PlanContext>(() => ({ data, hours, now }), [data, hours, now]);
  const tasks = useMemo(() => planTasks(data), [data]);
  const { proposals, asked, decisions } = stored;
  const selection = useMemo<Selection>(
    () => ({ monday, proposals, reviews, settled: new Set(decisions.flatMap((d) => d.ids)), asked: new Set(asked) }),
    [monday, proposals, reviews, decisions, asked],
  );
  const targets = useMemo(() => findTargets(ctx, tasks, selection), [ctx, tasks, selection]);

  const loaded = source.loaded && source.commentsReady;
  useEffect(() => {
    if (!loaded) return;
    const read = trackParked(readReviewed(reviews, data.comments), tasks, today);
    // The week's tasks to tidy up are picked once, so only from an up to date list.
    setReviews(read === reviews ? trackBatch(reviews, { monday, today, ...targets, pairs: targets.pairs.map((p) => pairKey(p.keep.id, p.drop.id)), settledPairs: decisions.map((d) => d.key).filter((key) => key.includes("|")) }) : read);
  }, [loaded, reviews, data.comments, tasks, today, monday, targets, decisions]);

  const labels = useMemo(() => Object.keys(source.colors).filter((l) => !isAgentLabel(l)), [source.colors]);
  const { info } = useAssistantThreads();
  const claude = info?.claude_found && info.folder_exists;
  const batch = reviews.batch?.monday === monday ? reviews.batch : null;
  const toAsk = [...targets.suggested, ...targets.inbox, ...targets.tidy.map((t) => t.task), ...targets.week].map((t) => t.id);
  const wantsIdeas = stored.ideas === null && data.goals.length > 0;
  const ask = useProposals(
    {
      thread: planThreadId(monday),
      title: `Plan the week of ${weekLabel(monday)}`,
      ready: active && loaded && batch !== null && (source.calendarReady || source.calendarError !== null) && claude === true,
      ids: toAsk,
      wantsIdeas,
      context: (ids) =>
        planContext(ctx, tasks, week, {
          monday,
          personalHidden,
          labels,
          targets,
          asked: new Set(ids),
          focus: source.focus,
          rejected: decisions.filter((d) => d.state === "no").map((d) => d.title),
          wantsIdeas,
          pastIdeas: reviews.ideas,
          calendarError: source.calendarError,
        }),
      read: (reply) => readAnswer(reply, ctx, tasks, monday, labels, reviews.ideas),
    },
    stored,
    change,
  );
  // Without Claude the rest still works, so only wait while it can answer.
  const canWait = claude !== false && !ask.error;
  const isWaiting = (id: string) => canWait && !selection.asked.has(id);
  const isAsking = canWait && loaded && (toAsk.some(isWaiting) || wantsIdeas);

  const cards = loaded ? buildCards(ctx, tasks, targets, selection, labels, isWaiting, stored.ideas ?? []) : [];
  const items = itemsOf(cards, decisions);
  const [swapped, setSwapped] = useState<string[]>([]);
  const [focusKey, setFocusKey] = useState<string | null>(null);
  const focus = items.find((i) => i.key === focusKey) ?? items.find((i) => i.card) ?? items[0];

  // What Z takes back, the last one first. Approving a whole section is one step.
  const history = useRef<string[][]>([]);
  const finish = (card: Card, state: Decision["state"], act: Act | null, summary: string, title = card.task.title) => {
    const at = items.filter((i) => i.group === card.group).findIndex((i) => i.key === card.key);
    // Two tasks that aren't the same can each have another card.
    const ids = card.kind !== "merge" ? [card.task.id] : act?.kind === "merge" ? [act.id] : [];
    decide({ key: card.key, group: card.group, title, state, summary, at, ids }, act);
  };
  const next = (key: string) => {
    const i = items.findIndex((x) => x.key === key);
    setFocusKey((items.slice(i + 1).find((x) => x.card) ?? items.find((x) => x.card && x.key !== key))?.key ?? key);
  };
  const decided = (card: Card) => {
    history.current.push([card.key]);
    next(card.key);
  };

  const rememberIdea = (card: Card) => setReviews((r) => ({ ...r, ideas: [...r.ideas, card.task.title] }));

  const exit = (card: Card, how: Exit) => {
    finish(card, "yes", exitAct(card, how, labels), EXITED[how]);
    return true;
  };
  const approve = (card: Card): boolean => {
    if (card.kind === "merge") {
      const pair = swapped.includes(card.key) && typeof card.other !== "string" ? card.other : card.pair;
      finish(card, "yes", mergeAct(pair), `merged into “${pair.keep.title}”`, pair.drop.title);
      return true;
    }
    if (!card.act) return false;
    if (card.group === "ideas") rememberIdea(card);
    finish(card, "yes", card.act, chipText(card.chips));
    return true;
  };
  const reject = (card: Card) => {
    if (card.kind === "merge") {
      const { keep, drop } = card.pair;
      setReviews((r) => ({ ...r, apart: [...r.apart, pairKey(keep.id, drop.id)] }));
      finish(card, "no", rejectAct(card), `not the same as “${keep.title}”`, drop.title);
    } else {
      if (card.group === "ideas") rememberIdea(card);
      finish(card, "no", rejectAct(card), REJECTED[card.group]);
    }
    return true;
  };
  const done = (card: Card): boolean => {
    if (!card.task.suggested || card.kind !== "change") return false;
    finish(card, "was", { kind: "close", id: card.task.id, outcome: "done", note: "Already done." }, "already done");
    return true;
  };
  const swap = (card: Card) => {
    if (card.kind !== "merge" || typeof card.other === "string") return;
    setSwapped((s) => (s.includes(card.key) ? s.filter((k) => k !== card.key) : [...s, card.key]));
  };
  const takeBack = (keys: string[]) => {
    keys.forEach(undo);
    setFocusKey(keys[0]);
  };
  const approvable = (group: GroupId) => cards.filter((c) => c.group === group && (c.kind === "merge" || (c.kind === "change" && c.act)));
  const approveAll = (group: GroupId) => {
    const all = approvable(group);
    all.forEach(approve);
    history.current.push(all.map((c) => c.key));
  };

  // Approving a suggestion or an idea makes a new task, and that's the one to open.
  const openOf = (d: Decision) => (d.saving ? undefined : tasks.find((t) => t.id === d.ids[d.ids.length - 1]));

  const onKey = useRef<(e: KeyboardEvent) => void>(() => {});
  onKey.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !items.length) return;
    if (e.target instanceof HTMLElement && e.target.closest("input, textarea, [contenteditable]")) return;
    const key = e.key.toLowerCase();
    const i = items.indexOf(focus);
    const card = focus.card;
    const step = { arrowdown: 1, j: 1, arrowup: -1, k: -1 }[key];
    if (step) setFocusKey(items[Math.min(items.length - 1, Math.max(0, i + step))].key);
    else if (key === "z") {
      // One that's saved for good, or was undone already, isn't a step any more.
      const isBack = (k: string) => decisions.some((d) => d.key === k && (d.saving || canUndo(d)));
      let last = history.current.pop();
      while (last && !last.some(isBack)) last = history.current.pop();
      if (last) takeBack(last.filter(isBack));
    } else if (key === "o") {
      const task = !card ? openOf(focus.decision) : card.group === "ideas" ? undefined : card.task;
      if (!task) return;
      openTask(task);
    } else if (!card) return;
    else if (key === "s") swap(card);
    else {
      const act = { a: approve, x: reject, d: done }[key];
      if (act?.(card)) decided(card);
      else return;
    }
    e.preventDefault();
  };
  useEffect(() => {
    if (!active) return;
    const listen = (e: KeyboardEvent) => onKey.current(e);
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [active]);

  const look: Look = { monday, colors: source.colors };
  const yes = decisions.filter((d) => d.state === "yes").length;
  const isDone = loaded && batch !== null && !cards.length && !isAsking && !ask.error;

  const notes = [
    problem,
    source.taskError && (source.loaded ? `Todoist didn’t answer, so this may be out of date: ${source.taskError}` : `Couldn’t load your tasks: ${source.taskError}`),
    source.calendarError ? `Your calendar didn’t load, so open time isn’t shown: ${source.calendarError}` : source.calendarSlow && "Still waiting for your calendar. macOS may be asking for permission.",
    info && !info.claude_found && "Install Claude Code to get proposals.",
    info?.claude_found && !info.folder_exists && "Choose a folder for Claude in the menu bar to get proposals.",
  ].filter((n) => typeof n === "string");

  return (
    <div className="plan-screen flex h-full flex-col overflow-y-auto text-[13px] leading-[1.4] text-[#eeece6]">
      <div className="mx-auto box-border w-full max-w-[860px] px-6 pt-6 pb-10">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
          <h2 className="m-0 font-serif text-[22px] font-normal tracking-tight text-[#f4f2ec]">Plan the week</h2>
          <span className="text-[#a09e97]">{weekLabel(monday)}</span>
          <span className="ml-auto flex items-center gap-2.5 text-[#a09e97]">
            {items.length > 0 && (
              <span className="plan-count tabular-nums">
                {items.filter((i) => i.decision).length} of {items.length} decided
              </span>
            )}
            <ActButton
              title="Ask Claude for a fresh set for what’s left"
              disabled={!loaded || !claude || ask.busy || (!asked.length && !stored.ideas)}
              onClick={() => {
                ask.retry();
                change((s) => ({ ...s, proposals: {}, ideas: null, asked: [] }));
              }}
            >
              Re-propose
            </ActButton>
          </span>
        </div>
        <p className="mt-1 mb-3.5 text-xs text-[#a09e97]">Approve writes that one change to Todoist right away. Reject leaves the task as it is.</p>

        {notes.map((n) => (
          <div key={n} role="alert" className="mb-2 text-xs text-[#ec8678]">
            {n}
          </div>
        ))}
        {ask.error && (
          <div role="alert" className="mb-2 flex items-center gap-2 text-xs text-[#ec8678]">
            {ask.error}
            <ActButton onClick={ask.retry}>Try again</ActButton>
          </div>
        )}

        {!loaded ? (
          !source.taskError && <Working>Loading your tasks from Todoist…</Working>
        ) : (
          <>
            {isAsking &&
              (ask.busy ? (
                <Working since={stored.pending?.at}>
                  Claude is looking at {ask.asking ? `${ask.asking} ${ask.asking === 1 ? "task" : "tasks"}${wantsIdeas ? " and your goals" : ""}` : "your goals"}.{" "}
                  <span className="text-[#a09e97]">Usually a few minutes. You can close the window.</span>
                </Working>
              ) : (
                <Working>{claude && !source.calendarReady && !source.calendarError ? "Waiting for your calendar, then asking Claude…" : "Getting ready to ask Claude…"}</Working>
              ))}
            <Days ctx={ctx} days={weekDays(monday, hours.includeWeekend, tasks)} today={today} known={source.calendarReady && !source.calendarError} planned={(day) => plannedOn(tasks, day)} proposed={(day) => cards.reduce((sum, c) => sum + (c.kind === "change" && c.day === day ? c.minutes : 0), 0)} />

            {GROUPS.map((group) => {
              const its = items.filter((i) => i.group === group);
              const left = its.filter((i) => i.card).length;
              const all = approvable(group).length;
              const tidying = group === "tidy" ? batch : null;
              const more = tidying ? targets.pickable.length : 0;
              if (!its.length && !more) return null;
              const { name, about } = SECTIONS[group];
              return (
                <section key={group} aria-label={name} className="mt-5">
                  <div className="flex items-center gap-2 pb-1.5">
                    <h3 className="m-0 text-[11px] font-semibold tracking-[0.08em] uppercase">{name}</h3>
                    <span className="text-xs text-[#a09e97]">{left ? `${left} left` : "done"}</span>
                    <span className="ml-auto" />
                    {tidying && tidying.goal > 0 && <Pips done={tidying.cleared} of={tidying.goal} streak={tidying.streak + Number(tidying.cleared >= tidying.goal)} />}
                    {all > 1 && (
                      <ActButton onClick={() => approveAll(group)}>
                        Approve all {all}
                      </ActButton>
                    )}
                  </div>
                  <div className="mb-2 text-xs text-[#807e77]">
                    {about}
                    {tidying && ` ${tidying.count} to tidy up in all${sinceLast(tidying)}.`}
                  </div>
                  {its.map((item) => {
                    const focusing = { focused: item === focus, onFocus: () => setFocusKey(item.key) };
                    if (item.decision) return <DecidedRow key={item.key} decision={item.decision} task={openOf(item.decision)} canUndo={canUndo(item.decision)} onUndo={() => takeBack([item.key])} {...focusing} />;
                    const { card } = item;
                    const then = (act: (c: Card) => boolean) => () => void (act(card) && decided(card));
                    return (
                      <QueueCard
                        key={item.key}
                        card={card}
                        look={look}
                        swapped={swapped.includes(card.key)}
                        onApprove={then(approve)}
                        onReject={then(reject)}
                        onDone={then(done)}
                        onExit={(how) => then((c) => exit(c, how))()}
                        onSwap={() => swap(card)}
                        {...focusing}
                      />
                    );
                  })}
                  {more > 0 && (
                    <div className="border-0 border-t border-solid border-white/10 pt-2.5">
                      <ActButton disabled={isAsking} onClick={() => setReviews((r) => loadMore(r, targets.pickable))}>
                        Load {Math.min(more, BATCH)} more
                      </ActButton>
                    </div>
                  )}
                </section>
              );
            })}

            {isDone && (
              <div role="status" className="plan-finished mt-5 rounded-lg border border-solid border-[#c9a45c]/50 px-3.5 py-3 text-[#c9a45c]">
                {decisions.length ? `Week planned. ${yes} approved, ${decisions.length - yes} turned down.` : "Nothing to decide. Todoist is tidy and the week is planned."}
              </div>
            )}

            {items.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-x-4 gap-y-1 border-0 border-t border-solid border-white/10 pt-3 text-[11px] text-[#807e77]">
                {KEYS.map(([keys, what]) => (
                  <span key={keys}>
                    {keys.split(" ").map((k) => (
                      <kbd key={k} className="mr-1 rounded border border-solid border-white/12 px-1 text-[#a09e97] [font-family:inherit]">
                        {k}
                      </kbd>
                    ))}
                    {what}
                  </span>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Stays in view while something runs. `since` is when it started. */
function Working({ since, children }: { since?: number; children: ReactNode }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const seconds = since === undefined ? 0 : Math.max(0, Math.floor((now - since) / 1000));
  return (
    <div role="status" className="plan-asking sticky top-2 z-10 my-3 flex items-center gap-2.5 rounded-lg border border-solid border-[#c9a45c]/50 bg-[#1d1b16] px-3.5 py-2.5 text-[#f4f2ec] shadow-lg">
      <LoaderCircle aria-hidden className="size-4 shrink-0 animate-spin text-[#c9a45c]" />
      <span className="min-w-0 flex-1">{children}</span>
      {since !== undefined && <span className="shrink-0 text-xs text-[#a09e97] tabular-nums">{`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`}</span>}
    </div>
  );
}

function Pips({ done, of, streak }: { done: number; of: number; streak: number }) {
  return (
    <span title={`${done} of ${of} cleared this week`} className="flex items-center gap-[5px] text-xs text-[#a09e97]">
      {Array.from({ length: of }, (_, i) => (
        <span key={i} className={cn("box-border size-[9px] rounded-full border-[1.5px] border-solid border-[#807e77]", i < done && "border-[#c9a45c] bg-[#c9a45c]")} />
      ))}
      {streak > 0 && (
        <span className="ml-1.5">
          Streak: {streak} {streak === 1 ? "week" : "weeks"}
        </span>
      )}
    </span>
  );
}

type DaysProps = {
  ctx: PlanContext;
  days: string[];
  today: string;
  /** The calendar has loaded, so open time means something. */
  known: boolean;
  planned: (day: string) => number;
  proposed: (day: string) => number;
};

/** How full each day is: what Todoist has, and what the cards below would add. */
function Days({ ctx, days, today, known, planned, proposed }: DaysProps) {
  return (
    <>
      <div className="grid gap-2.5" style={{ gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}>
        {days.map((day) => {
          const { closed, openMinutes: open } = openDay(day, ctx.data.events, ctx.hours, ctx.now);
          const [has, adds] = [planned(day), proposed(day)];
          const past = day < today;
          const over = known && !past && has + adds > open;
          const width = (minutes: number) => (open ? Math.min(100, (minutes / open) * 100) : minutes ? 100 : 0);
          return (
            <div key={day} className={cn("plan-day", past && "opacity-50")}>
              <div className="text-[11px] tracking-[0.06em] text-[#a09e97] uppercase">{weekday(day)}</div>
              <div className="my-[5px] flex h-1.5 overflow-hidden rounded-[3px] bg-white/[0.09]">
                {known && !past && (
                  <>
                    <span className="bg-[#c9a45c]" style={{ width: `${width(has)}%` }} />
                    <span className="bg-[repeating-linear-gradient(135deg,rgba(201,164,92,.6)_0_3px,rgba(201,164,92,.2)_3px_6px)]" style={{ width: `${Math.min(100 - width(has), width(adds))}%` }} />
                  </>
                )}
              </div>
              <div className={cn("tabular-nums", over && "text-[#e6b566]")}>
                {past ? "past" : closed ? (has + adds ? `${duration(has + adds)}, closed` : "closed") : duration(has + adds)}
                {known && !past && !closed && <span className="text-[#a09e97]"> of {duration(open)}</span>}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-1.5 text-[11px] text-[#807e77]">Solid: already in Todoist. Striped: proposed, waiting on you. Out of the open time left after meetings.</div>
    </>
  );
}
