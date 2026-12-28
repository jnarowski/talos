import { ChevronLeft, ChevronRight, Ellipsis, ExternalLink, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { fromTask } from "../widgets/pendingTasks";
import { type Task, taskUrl } from "../widgets/todoist";
import { Labels } from "../widgets/TaskList";
import { type Cleanup, CleanupActions, CleanupBar, IgnoredLists, suggestsLettingGo } from "./CleanupBar";
import { Estimate } from "./Estimate";
import { Menu, type Option } from "./Menu";
import { Field, NotesField, choice, openLink, timeLabel } from "./TaskDetail";
import { TaskCheck, shownLabels } from "./TaskItem";
import { IconButton, barButton, linkButton, plainButton, textField } from "./planUi";
import { MergeChoice } from "./MergeChoice";
import { type Pair, type Twin, mergeAll, mergeBlock, mergePair, mergeTasks } from "./merge";
import { editNote, noteGone, noteKept, noteReview } from "./notes";
import { addDaysIso } from "./recapUtils";
import { type SlotNeed, takeSlot } from "./slots";
import { type TidyGroup, accept, acceptChange, bringBack, filledIn, inboxId, isDecision, isFiled, isSorted, labelRows, markTidied, parkAll, places, resolve, setDay, setEdit, someday, undoTidy } from "./tidy";
import {
  type Outcome,
  type Placement,
  type PlanContext,
  type PlanDraft,
  type PlanTask,
  clock,
  fridayOf,
  inWeek,
  isRecurring,
  mondayOf,
  plainTitle,
  setMinutes,
  shortDay,
  weekday,
} from "./weekPlan";

const chip = "inline-flex max-w-full items-center gap-1.5 rounded-md border border-solid border-transparent bg-white/[0.06] px-2 py-0.5 text-[12px] leading-[18px] text-[#c9c6be] hover:bg-white/[0.12]";
/** Claude's value, until you accept it. */
const ideaChip = "border-dashed! border-[#c9a45c]/50! bg-[#c9a45c]/10! text-[#e8d3a4]!";
const emptyChip = "border-white/10! bg-transparent! text-[#807e77]! hover:bg-white/[0.06]!";
const PRIORITY = ["", "#8f8d86", "#6b9be8", "#e09a3e", "#e5674e"];

const dateLabel = (iso: string) => `${weekday(iso)}, ${shortDay(iso)}`;

/** A month to pick a day from, starting with the one `day` is in. Past days are off. */
function Month({ day, today, onPick }: { day: string | null; today: string; onPick: (day: string) => void }) {
  const [first, setFirst] = useState(`${(day && day > today ? day : today).slice(0, 7)}-01`);
  const month = first.slice(0, 7);
  const start = mondayOf(first);
  const next = `${addDaysIso(first, 31).slice(0, 7)}-01`;
  const days = Array.from({ length: 42 }, (_, i) => addDaysIso(start, i));
  return (
    <div className="px-1 pb-1">
      <div className="mb-1 flex items-center justify-between pl-1.5 text-[12px] font-semibold text-[#c9c6be]">
        {new Date(`${first}T12:00`).toLocaleDateString("en-US", { month: "long", year: "numeric" })}
        <span className="flex">
          <IconButton label="Previous month" className={cn(month <= today.slice(0, 7) && "invisible")} onClick={() => setFirst(`${addDaysIso(first, -1).slice(0, 7)}-01`)}>
            <ChevronLeft />
          </IconButton>
          <IconButton label="Next month" onClick={() => setFirst(next)}>
            <ChevronRight />
          </IconButton>
        </span>
      </div>
      <div className="grid grid-cols-7 text-center text-[12px] tabular-nums">
        {["M", "T", "W", "T", "F", "S", "S"].map((d, i) => (
          <span key={i} className="py-1 text-[11px] text-[#807e77]">{d}</span>
        ))}
        {days.map((d) =>
          d.slice(0, 7) !== month ? (
            <span key={d} />
          ) : (
            <button
              key={d}
              type="button"
              aria-label={new Date(`${d}T12:00`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}
              aria-pressed={d === day}
              disabled={d < today}
              className={cn(plainButton, "rounded-md py-1 text-center! text-[#c9c6be] enabled:hover:bg-white/10 disabled:cursor-default disabled:text-[#5c5a54]", d === today && "font-semibold text-[#c9a45c]", d === day && "bg-[#3a3020] font-semibold text-[#f8edd6]")}
              onClick={() => onPick(d)}
            >
              {Number(d.slice(8))}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

type Props = {
  groups: TidyGroup[];
  /** Pairs that may be one task. */
  twins: Twin[];
  /** They're two tasks after all. */
  onApart: (a: PlanTask, b: PlanTask) => void;
  /** Taking that back, by the pair's key. */
  onTogether: (key: string) => void;
  /** Tasks with unsaved changes, for the list of what you decided. */
  changed: PlanTask[];
  ctx: PlanContext;
  draft: PlanDraft;
  monday: string;
  today: string;
  /** Your Todoist labels. */
  labels: string[];
  /** Label name to its Todoist color. */
  colors: Record<string, string>;
  /** The task open on the right. */
  selected: string | null;
  onSelect: (id: string | null) => void;
  active: boolean;
  /** Change the draft. With `say`, tell what happened and offer Undo. */
  onChange: (next: PlanDraft, say?: string) => void;
  /** You answered what Claude needed to know about a task. */
  onAnswered: (id: string) => void;
  onLeave: () => void;
  onNote: (id: string, text: string) => Promise<unknown>;
  /** The time found for each task that needs one. */
  slots: SlotNeed[];
  /** Why no times are suggested. */
  noTimes: string | null;
  cleanup: Cleanup;
  /** What you decided this week, once it's all done. */
  summary: string | null;
};

export function TidyView({ groups, twins, onApart, onTogether, changed, ctx, draft, monday, today, labels, colors, selected, onSelect, active, onChange, onAnswered, onLeave, onNote, slots, noTimes, cleanup, summary }: Props) {
  const { data } = ctx;
  const [editing, setEditing] = useState<string | null>(null);
  /** Boxes you changed in the cleanup. The others follow Claude. */
  const [checks, setChecks] = useState<Record<string, boolean>>({});
  const checked = (t: PlanTask) => checks[t.id] ?? suggestsLettingGo(t, draft, data);
  /** For a repeat, the one of the two you chose to keep. */
  const [keeps, setKeeps] = useState<Record<string, string>>({});
  const rows = groups.flatMap((g) => g.tasks.map((task) => ({ task, group: g.id })));

  const leave = (t: PlanTask) => {
    // On to the next one, so you can go down the list with the keyboard.
    if (selected === t.id) {
      const i = rows.findIndex((r) => r.task.id === t.id);
      onSelect((rows[i + 1] ?? rows[i - 1])?.task.id ?? null);
    }
    setEditing(null);
  };
  const decide = (t: PlanTask, next: PlanDraft, say: string) => {
    leave(t);
    onChange(next, say);
  };
  /** Take Claude's idea with your changes, and say where a filed task went. */
  const acceptOne = (d: PlanDraft, t: PlanTask) => {
    const next = accept(d, data, t, monday);
    const to = next.edits[t.id]?.projectId;
    const place = to && places(data, true).find((p) => p.projectId === to && p.sectionId === (next.edits[t.id].sectionId ?? null))?.name;
    return noteReview(next, t, place ? `filed in ${place}` : "kept", Boolean(place));
  };
  const plan = (d: PlanDraft, t: PlanTask, slot: Placement, bump?: PlanTask) => {
    const next = noteReview(takeSlot(d, ctx, t, slot, monday, bump), t, "planned");
    return bump ? noteReview(next, bump, `moved to next week to make room for “${t.title}”`) : next;
  };
  const act: Actions = {
    keep: (t, say, what) => decide(t, markTidied(noteKept(draft, t, what), t.id), say ?? `Kept “${t.title}”.`),
    change: (t) => {
      const { title, when } = filledIn(t, draft, data);
      const what = [title && `renamed, was “${t.title}”`, when && (when === "none" ? "date cleared" : "given a date")].filter(Boolean).join(", ");
      decide(t, noteReview(acceptChange(draft, data, t, monday), t, what, true), `Accepted “${t.title}”.`);
    },
    bringBack: (t) => decide(t, noteReview(bringBack(draft, t), t, "taken out of Someday"), `“${t.title}” is out of Someday.`),
    slot: (t, slot, bump) =>
      decide(t, plan(draft, t, slot, bump), `“${t.title}” is on ${dateLabel(slot.day!)}${slot.start === null ? "" : ` at ${clock(slot.start)}`}.${bump ? ` “${bump.title}” moved to next week.` : ""}`),
    /** It only needed a date, so it's done. */
    date: (t: PlanTask, day: string) => decide(t, noteReview(markTidied(setDay(draft, t, day), t.id), t, "given a date"), `“${t.title}” is due ${dateLabel(day)}.`),
    keepOf: (t, keep) => setKeeps((k) => ({ ...k, [t.id]: keep })),
    merge: (t: PlanTask, pair: Pair) => {
      const next = mergeTasks(draft, pair);
      const say = `Merged “${pair.drop.title}” into “${pair.keep.title}”${pair.keep.project ? ` in ${pair.keep.project}` : ""}. ${pair.drop.suggested ? "It’s dismissed" : "It’s deleted"} when you save.`;
      decide(t, next, say);
    },
    apart: (t, other) => {
      leave(t);
      onApart(t, other);
    },
    accept: (t: PlanTask) => decide(t, acceptOne(draft, t), `Accepted “${t.title}”.`),
    done: (t: PlanTask) => decide(t, noteGone(resolve(draft, t.id, "done"), t, "done"), `“${t.title}” will be completed when you save.`),
    someday: (t, alone) => decide(t, noteReview(alone ? parkAll(draft, [t], labels) : someday(draft, data, t, monday, labels), t, "moved to Someday", draft.ideas[t.id]?.remove === "someday"), `“${t.title}” moved to Someday.`),
    // A suggestion is dismissed, never deleted, so your agents learn from it.
    remove: (t: PlanTask) =>
      decide(t, t.suggested ? noteGone(resolve(draft, t.id, "dismissed"), t, "dismissed") : editNote(resolve(draft, t.id, "deleted"), t.id, ""), t.suggested ? `Dismissed “${t.title}”.` : `“${t.title}” will be deleted when you save.`),
  };
  const saveTitle = (t: PlanTask, group: TidyGroup["id"], title: string) => {
    setEditing(null);
    if (!title.trim() || title.trim() === t.task!.content) return;
    const next = setEdit(draft, t.id, { title: title.trim() });
    if (!draft.ideas[t.id]?.ask) return onChange(next);
    if (isDecision(group)) return decide(t, noteReview(markTidied(next, t.id), t, `renamed, was “${t.title}”`), `Renamed to “${plainTitle(title.trim())}”.`);
    // Now that it's clear, Claude can sort it.
    const { [t.id]: _idea, ...ideas } = next.ideas;
    onAnswered(t.id);
    onChange({ ...next, ideas });
  };

  const onKey = (e: KeyboardEvent) => {
    const target = e.target instanceof HTMLElement ? e.target : null;
    if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented || target?.closest("input, textarea, [contenteditable=true], [role=listbox]")) return;
    const i = rows.findIndex((r) => r.task.id === selected);
    const t = rows[i]?.task;
    if (e.key === "ArrowDown") onSelect(rows[Math.min(i + 1, rows.length - 1)]?.task.id ?? null);
    else if (e.key === "ArrowUp") onSelect(rows[Math.max(i - 1, 0)]?.task.id ?? null);
    else if (!t) return;
    // Enter on a button presses that button.
    else if (e.key === "Enter" && !target?.closest("button:not(.tidy-title[aria-pressed=true])")) taskParts({ ...shared, ...about(t), task: t, group: rows[i].group, onEdit: () => edit(t.id) }).enter();
    else if (e.key.toLowerCase() === "e") setEditing(t.id);
    // For a pair it isn't clear which one that would be.
    else if ((e.key === "Backspace" || e.key === "Delete") && rows[i].group !== "duplicate") act.remove(t);
    else return;
    e.preventDefault();
  };
  const root = useRef<HTMLDivElement>(null);
  const byKey = useRef(false);
  useEffect(() => {
    // Scrolling under the mouse would make the click miss.
    if (byKey.current) root.current?.querySelector("[data-selected=true]")?.scrollIntoView?.({ block: "nearest" });
  }, [selected]);
  const onKeyRef = useRef(onKey);
  onKeyRef.current = onKey;
  useEffect(() => {
    if (!active) return;
    const listen = (e: KeyboardEvent) => {
      byKey.current = true;
      onKeyRef.current(e);
    };
    window.addEventListener("keydown", listen);
    return () => window.removeEventListener("keydown", listen);
  }, [active]);

  const outcomes: Record<Outcome, string> = { done: "Complete", dismissed: "Dismiss", deleted: "Delete" };
  const mergedInto = (id: string) => {
    const into = data.tasks.find((t) => t.id === draft.merged[id]?.into);
    const project = data.projects.find((p) => p.id === into?.project_id)?.name;
    return into && `Merge into “${plainTitle(into.content)}”${project ? ` in ${project}` : ""}`;
  };
  const decided = [
    ...data.tasks.filter((t) => t.id in draft.outcomes).map((t) => ({ id: t.id, title: plainTitle(t.content), what: mergedInto(t.id) ?? outcomes[draft.outcomes[t.id]] })),
    // An edit can take a task off the list without deciding about it.
    ...changed.filter((t) => t.id in draft.tidied || t.id in draft.notes || (t.id in draft.edits && !rows.some((r) => r.task.id === t.id) && !Object.values(draft.merged).some((m) => m.into === t.id))).map((t) => ({ id: t.id, title: t.title, what: [t.project ?? "Inbox", t.section].filter(Boolean).join(" / ") + (t.place.day === t.dueDay ? "" : t.place.day ? `, ${dateLabel(t.place.day)}${t.place.start === null ? "" : ` ${clock(t.place.start)}`}` : ", no date") })),
  ];

  const shared = { ctx, draft, monday, today, labels, act, onChange, noTimes };
  const repeatOf = (t: PlanTask) => twins.find((w) => w.task.id === t.id)?.other;
  const pairOf = (t: PlanTask): Pair | null => {
    const other = repeatOf(t);
    if (!other) return null;
    const chosen = keeps[t.id] === t.id ? { keep: t, drop: other } : keeps[t.id] === other.id ? { keep: other, drop: t } : null;
    return chosen && !mergeBlock(data, chosen) ? chosen : mergePair(data, t, other);
  };
  const about = (t: PlanTask) => ({ repeat: repeatOf(t), pair: pairOf(t), need: slots.find((s) => s.task.id === t.id) });
  const open = rows.find((r) => r.task.id === selected);
  const edit = (id: string) => {
    onSelect(id);
    setEditing(id);
  };

  return (
    <>
      <section aria-label="Tidy up" data-pane className="min-h-0 overflow-x-hidden overflow-y-auto px-6 pb-72">
        <div ref={root} className="tidy-view">
          <CleanupBar {...cleanup} />
          {!rows.length && cleanup.project !== null && <p className="m-0 mb-8 py-10 text-center text-[15px] text-[#c9c6be]">Nothing old is left here.{cleanup.projects.length > 0 && " Pick another project above."}</p>}
          {!rows.length && cleanup.project === null && (
            <div className="py-10 text-center">
              <p className={cn("m-0 text-[15px] text-[#c9c6be]", summary ? "mb-1" : "mb-4")}>Everything is tidy.</p>
              {summary && <p className="tidy-summary m-0 mb-4 text-[#a09e97]">{summary}</p>}
              <Button size="sm" variant="secondary" className={barButton} onClick={onLeave}>
                Plan the week
              </Button>
            </div>
          )}
          {groups.map((g) => {
            const sorted = g.id === "inbox" || g.id === "project" ? g.tasks.filter((t) => isSorted(t, draft, data)) : [];
            // Only where the titles say the same. The ones Claude noticed are worth a look.
            const same = g.id === "duplicate" ? twins.filter((w) => w.same && !draft.ideas[w.task.id]?.ask && g.tasks.includes(w.task)).flatMap((w) => pairOf(w.task) ?? []) : [];
            const timed = g.id === "slot" ? slots.filter((s) => s.slot && g.tasks.some((t) => t.id === s.task.id)) : [];
            return (
              <section key={g.id} aria-label={g.title} className="mb-8">
                <div className="mb-2 flex h-7 items-center justify-between">
                  <h3 className="m-0 text-[13px] font-semibold text-[#f4f2ec]">
                    {g.title} <span className="ml-1 font-normal text-[#807e77] tabular-nums">{g.tasks.length}</span>
                  </h3>
                  {sorted.length > 1 && (
                    <button
                      type="button"
                      className={cn(linkButton, "tidy-all")}
                      onClick={() => onChange(sorted.reduce(acceptOne, draft), `Accepted ${sorted.length} tasks.`)}
                    >
                      Accept all sorted ({sorted.length})
                    </button>
                  )}
                  {same.length > 1 && (
                    <button type="button" className={cn(linkButton, "tidy-merges")} onClick={() => onChange(mergeAll(data, draft, same), `Merged ${same.length} pairs with the same title. The extra ones go when you save.`)}>
                      Merge all with the same title ({same.length})
                    </button>
                  )}
                  {timed.length > 1 && (
                    <button type="button" className={cn(linkButton, "tidy-slots")} onClick={() => onChange(timed.reduce((d, s) => plan(d, s.task, s.slot!), draft), `Planned ${timed.length} tasks.`)}>
                      Plan all ({timed.length})
                    </button>
                  )}
                </div>
                {g.id.startsWith("list:") && <CleanupActions group={g} checked={checked} draft={draft} data={data} labels={labels} onChange={onChange} onIgnore={cleanup.onIgnore} />}
                {g.id === "slot" && noTimes && <p className="m-0 mb-2 text-[12px] text-[#c9b27f]">{noTimes}</p>}
                {g.tasks.map((t) => (
                  <Row
                    key={t.id}
                    task={t}
                    group={g.id}
                    {...about(t)}
                    check={g.id.startsWith("list:") ? { on: checked(t), set: (on) => setChecks((c) => ({ ...c, [t.id]: on })) } : undefined}
                    {...shared}
                    selected={selected === t.id}
                    onSelect={() => {
                      byKey.current = false;
                      onSelect(t.id);
                    }}
                    onEdit={() => edit(t.id)}
                  />
                ))}
              </section>
            );
          })}
          {decided.length > 0 && (
            <section aria-label="Not saved yet" className="mb-8">
              <h3 className="m-0 mb-2 text-[13px] font-semibold text-[#f4f2ec]">
                Not saved yet <span className="ml-1 font-normal text-[#807e77] tabular-nums">{decided.length}</span>
              </h3>
              {decided.map((d) => (
                <div key={d.id} data-decided={d.id} className="flex items-start gap-4 py-1 text-[#a09e97]">
                  <div className="min-w-0 flex-1">
                    <span className="block truncate">{d.title}</span>
                    {draft.notes[d.id] && !draft.merged[d.id] && <Comment text={draft.notes[d.id].text} onSave={(text) => onChange(editNote(draft, d.id, text))} />}
                  </div>
                  <span className={cn("max-w-[40%] shrink-0 truncate", d.what === "Delete" && "text-[#ec8678]")}>{d.what}</span>
                  <button type="button" aria-label={`Undo ${d.title}`} className={linkButton} onClick={() => {
                      if (draft.notes[d.id]?.apart) onTogether(draft.notes[d.id].apart!);
                      onChange(undoTidy(draft, d.id));
                    }}>
                    Undo
                  </button>
                </div>
              ))}
            </section>
          )}
          <IgnoredLists {...cleanup} />
        </div>
      </section>
      <section aria-label="Task details" data-pane className="min-h-0 overflow-x-hidden overflow-y-auto rounded-tl-xl bg-[#171614] px-8 pt-4 pb-72">
        {open ? (
          <TidyDetail
            key={open.task.id}
            task={open.task}
            group={open.group}
            {...about(open.task)}
            {...shared}
            colors={colors}
            subtasks={data.tasks.filter((t) => t.parent_id === open.task.id)}
            editing={editing === open.task.id}
            onEdit={() => edit(open.task.id)}
            onCancel={() => setEditing(null)}
            onTitle={(title) => saveTitle(open.task, open.group, title)}
            onNote={(text) => onNote(open.task.id, text)}
          />
        ) : (
          rows.length > 0 && (
            <div className="py-10 text-center text-[#807e77]">
              <p className="m-0 mb-3 text-[15px] text-[#a09e97]">Click a task to see and edit everything about it.</p>
              <p className="m-0 mb-3 text-[12px]">Dashed values are Claude’s suggestions.</p>
              <p className="m-0 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[12px]">
                <span>↑ ↓ move</span>
                <span>↵ accept</span>
                <span>E edit title</span>
                <span>⌫ delete</span>
              </p>
            </div>
          )
        )}
      </section>
    </>
  );
}

type Actions = Record<"accept" | "change" | "bringBack" | "done" | "remove", (t: PlanTask) => void> & {
  /** `what` is how the comment says it. */
  keep: (t: PlanTask, say?: string, what?: string) => void;
  /** `alone` changes nothing else about the task. */
  someday: (t: PlanTask, alone: boolean) => void;
  slot: (t: PlanTask, slot: Placement, bump?: PlanTask) => void;
  date: (t: PlanTask, day: string) => void; merge: (t: PlanTask, pair: Pair) => void;
  /** They're two tasks after all. */
  apart: (t: PlanTask, other: PlanTask) => void;
  /** For a repeat, which of the two stays. */
  keepOf: (t: PlanTask, keep: string) => void;
};

type TaskProps = Pick<Props, "ctx" | "draft" | "monday" | "today" | "labels" | "onChange" | "noTimes"> & { task: PlanTask; group: TidyGroup["id"]; repeat?: PlanTask; pair: Pair | null; need?: SlotNeed; act: Actions; onEdit: () => void };

/** What the list and the open task both show about a task, and the controls to change it. */
function taskParts({ task: t, group, repeat, pair, need, ctx, draft, monday, today, labels, act, onChange, onEdit, noTimes }: TaskProps) {
  const { data } = ctx;
  const raw = t.task!;
  // Whether you still want it is all there is to say about a Someday task.
  const idea = group === "someday" ? undefined : draft.ideas[t.id];
  const edit = draft.edits[t.id];
  /** Already filed, so the question is whether and when, not where. */
  const bare = isDecision(group) || group === "duplicate" || (group === "slot" && isFiled(t, data));
  // Only what the row shows, so accepting it has no surprises.
  const shows = group === "slot" ? (bare ? ["minutes"] : ["projectId", "sectionId", "priority", "labels", "title", "minutes"]) : !bare ? null : idea?.ask || idea?.remove || repeat || group === "someday" ? [] : ["title", "when"];
  const fill: ReturnType<typeof filledIn> = Object.fromEntries(Object.entries(filledIn(t, draft, data)).filter(([k]) => !shows || shows.includes(k)));

  // Where it goes
  const inbox = inboxId(data);
  const all = places(data, true);
  const unfiled = !edit?.projectId && (t.suggested || raw.project_id === inbox);
  const chosen = fill.projectId ? { projectId: fill.projectId, sectionId: fill.sectionId ?? null } : unfiled ? null : { projectId: raw.project_id, sectionId: raw.section_id ?? null };
  const same = (a: { projectId?: string; sectionId?: string | null } | null | undefined, b: { projectId?: string; sectionId?: string | null }) => a?.projectId === b.projectId && (a?.sectionId ?? null) === (b.sectionId ?? null);
  const placeName = (p: typeof chosen) => (p ? (p.projectId === inbox ? "Inbox" : all.find((x) => same(p, x))?.name) : undefined);
  const isIdea = (p: { projectId: string; sectionId: string | null }) => idea?.projectId !== undefined && same(idea, p);
  const placeOptions: Option[] = [
    ...all
      .map((p) => ({ key: p.sectionId ?? p.projectId, name: p.name, under: p.sectionId && !isIdea(p) ? data.sections.find((s) => s.id === p.sectionId)?.name : undefined, on: same(chosen, p), idea: isIdea(p), pick: () => onChange(setEdit(draft, t.id, { projectId: p.projectId, sectionId: p.sectionId })) }))
      .sort((a, b) => Number(b.idea) - Number(a.idea)),
    ...(inbox ? [{ key: inbox, name: group === "inbox" ? "Keep in Inbox" : "Inbox", on: chosen?.projectId === inbox, pick: () => onChange(setEdit(draft, t.id, { projectId: inbox, sectionId: null })) }] : []),
  ];

  const priority = fill.priority ?? raw.priority;
  const mine = fill.labels ?? shownLabels(t);
  const minutes = fill.minutes ?? t.minutes;

  const from = t.suggested ? fromTask(raw) : null;

  // When it's due
  const whenDays = { none: null, any: fridayOf(monday), next: addDaysIso(monday, 7) };
  const whenNames = { none: "No date", any: "By Friday", next: "Next week" };
  const day = fill.when ? whenDays[fill.when] : t.suggested ? (edit?.day ?? null) : t.place.day;
  /** A suggestion's date is in words, like "friday". */
  const words = edit?.day === undefined ? from?.due : undefined;
  const moved = t.place.day !== t.dueDay && !t.suggested;
  const pickDay = (d: string | null) => {
    if (group === "slot" && d !== null) return act.slot(t, { day: d, start: null });
    // In the cleanup, a task with a date isn't old anymore and leaves the list.
    const settled = (group.startsWith("list:") && d !== null) || (group === "attention" && d !== null && d >= today && !idea?.ask && !idea?.remove && !idea?.title);
    if (settled) act.date(t, d!);
    else onChange(setDay(draft, t, d));
  };
  const dateChoices: { key: string; name: string; day: string | null | undefined; pick?: () => void }[] = [
    ...(t.dueDay ? [{ key: "keep", name: `Keep ${dateLabel(t.dueDay)}`, day: t.dueDay, pick: () => onChange(setDay(draft, t, t.dueDay)) }] : []),
    ...(from?.due ? [{ key: "keep", name: `Keep “${from.due}”`, day: undefined, pick: () => onChange(setEdit(draft, t.id, { day: undefined })) }] : []),
    { key: "today", name: "Today", day: today },
    { key: "tomorrow", name: "Tomorrow", day: addDaysIso(today, 1) },
    { key: "any", name: `By Friday, ${shortDay(whenDays.any)}`, day: whenDays.any },
    { key: "next", name: `Next week, ${shortDay(whenDays.next)}`, day: whenDays.next },
    // A repeating task needs its date to repeat.
    ...((day || t.dueDay || from?.due) && !isRecurring(t) ? [{ key: "none", name: "No date", day: null }] : []),
  ];
  const isOn = fill.when ? (c: { key: string }) => c.key === fill.when : (c: { day?: string | null }) => c.day === (words ? undefined : day);
  const on = dateChoices.find(isOn);
  const dateText = fill.when ? whenNames[fill.when] : day ? `${dateLabel(day)}${!t.suggested && t.place.start !== null ? ` ${clock(t.place.start)}` : ""}` : words ? `Due ${words}` : t.dueDay || from?.due ? "No date" : "+ date";

  const daysAgo = (iso: string) => Math.max(0, Math.round((new Date(`${today}T12:00`).getTime() - new Date(iso.length > 10 ? iso : `${iso}T12:00`).getTime()) / 86_400_000));
  const added = raw.added_at ? daysAgo(raw.added_at) : null;
  const meta: ReactNode[] = [
    from && `From ${from.meeting}`,
    bare && !group.startsWith("list:") && [t.project, t.section].filter(Boolean).join(" / "),
    !from && added !== null && (added === 0 ? "Added today" : `Added ${added} ${added === 1 ? "day" : "days"} ago`),
    // The date is below, unless it changed or is late.
    t.dueDay && (moved || t.dueDay < today) && (
      <span className={cn(t.dueDay < today && "text-[#ec8678]")}>
        due {shortDay(t.dueDay)}
        {t.dueDay < today && `, ${daysAgo(t.dueDay)} ${daysAgo(t.dueDay) === 1 ? "day" : "days"} late`}
      </span>
    ),
    t.deadline && `deadline ${shortDay(t.deadline)}`,
    fill.title && `was “${t.title}”`,
  ].filter(Boolean);
  const notes = [repeat && !pair && `Looks like “${repeat.title}”${repeat.project ? ` in ${repeat.project}` : ""}, which you already have. They can’t be merged, because ${mergeBlock(data, { keep: repeat, drop: t })}.`, idea?.ask, idea?.why].filter(Boolean).join(" ");

  const touched = Object.keys(fill).length > 0 || edit !== undefined || t.id in draft.places;
  const acceptName = t.suggested || touched ? "Accept" : raw.project_id === inbox ? "Keep in Inbox" : "Keep";
  const removeName = t.suggested ? "Dismiss" : "Delete";
  const advice: [string, () => void] | null = pair
    ? ["Merge", () => act.merge(t, pair)]
    : repeat
      ? [`${removeName} as duplicate`, () => act.remove(t)]
      : idea?.remove === "done"
      ? ["Already done", () => act.done(t)]
      : idea?.remove === "someday"
        ? ["Move to Someday", () => act.someday(t, bare)]
        : idea?.remove
          ? [removeName, () => act.remove(t)]
          : idea?.ask
            ? ["Edit title", () => onEdit()]
            : null;
  // When it isn't sure it's a repeat, keeping the task comes first.
  const unsure = Boolean(repeat && idea?.ask);
  const button = (name: string, onClick: () => void, main: boolean) => (
    <button key={name} type="button" className={cn(plainButton, "rounded-md px-2.5 py-1 whitespace-nowrap", main ? "bg-[#3a3020] font-semibold text-[#f8edd6] hover:bg-[#4a3d28]" : "font-medium text-[#a09e97] hover:bg-white/[0.06] hover:text-[#f4f2ec]")} onClick={onClick}>
      {name}
    </button>
  );

  const setPriority = (p: number) => onChange(setEdit(draft, t.id, { priority: p }));
  const toggleLabel = (l: string) => onChange(setEdit(draft, t.id, { labels: mine.includes(l) ? mine.filter((x) => x !== l) : [...mine, l] }));
  const projectMenu = (
    <Menu label={`Project for ${t.title}`} find="Find a project or section" options={placeOptions} className={cn(chip, fill.projectId ? ideaChip : !chosen && emptyChip)}>
            <span className="truncate">{placeName(chosen) ?? "Choose a project"}</span>
          </Menu>
  );
  const priorityMenu = (
    <Menu
      label={`Priority for ${t.title}`}
      className={cn(chip, fill.priority ? ideaChip : priority === 1 && emptyChip)}
      options={[4, 3, 2, 1].map((p) => ({ key: String(p), name: `P${5 - p}`, on: p === priority, idea: idea?.priority === p, pick: () => setPriority(p) }))}
    >
      <span className="size-1.5 rounded-full" style={{ background: PRIORITY[priority] }} />P{5 - priority}
    </Menu>
  );
  const estimate = (
    <Estimate
      title={t.title}
      minutes={minutes}
      guessed={fill.minutes !== undefined}
      className={cn(chip, "px-2", fill.minutes !== undefined ? ideaChip : minutes === null && emptyChip)}
      onChange={(m) => onChange(setMinutes(draft, ctx, t.id, m))}
    />
  );
  const labelMenu = (
    <Menu
      label={`Labels for ${t.title}`}
      find="Find a label"
      keepOpen
      className={cn(chip, fill.labels ? ideaChip : !mine.length && emptyChip)}
      options={labels.map((l) => ({ key: l, name: l, on: mine.includes(l), idea: idea?.labels?.includes(l), pick: () => toggleLabel(l) }))}
    >
      <span className="truncate">{mine.join(", ") || "+ label"}</span>
    </Menu>
  );
  const dateMenu = (
    <Menu
      label={`Date for ${t.title}`}
      className={cn(chip, fill.when ? ideaChip : !day && !words && emptyChip)}
      options={dateChoices.map((c) => ({ key: c.key, name: c.name, on: c === on, idea: idea?.when === c.key, pick: c.pick ?? (() => pickDay(c.day ?? null)) }))}
      footer={(close) => (
        <Month
          day={day}
          today={today}
          onPick={(d) => {
            close();
            pickDay(d);
          }}
        />
      )}
    >
      {dateText}
    </Menu>
  );
  // Planning it
  const slotName = (s: Placement) => `${inWeek(s.day, monday) ? weekday(s.day!) : dateLabel(s.day!)} ${clock(s.start!)}–${clock(s.start! + need!.minutes)}`;
  const slotMenu = need?.slot && (
    <Menu label={`Time for ${t.title} this week`} className={cn(chip, ideaChip, "tidy-slot")} options={need.options.map((s) => ({ key: s.day!, name: slotName(s), on: s === need.slot, pick: () => act.slot(t, s) }))}>
      {slotName(need.slot)}
    </Menu>
  );
  const lastDay = need?.by ?? fridayOf(monday);
  const slotNote = need && !need.slot && !noTimes && `No open slot ${need.by ? `before ${dateLabel(need.by)} ends` : "this week"}.${need.bump ? ` “${need.bump.task.title}” could move to next week.` : ""}`;

  /** What you can do with a filed task, the main one last. */
  const choices = (): [string, () => void][] => {
    const more: [string, () => void][] = advice ? [advice] : [];
    if (group === "slot") {
      const later: [string, () => void] = ["Not now", () => act.keep(t, `“${t.title}” stays as it is.`, "not planned this week")];
      if (need?.slot) return [...more, later, ["Plan it", () => act.slot(t, need.slot!)]];
      const loose: [string, () => void] = [`${weekday(lastDay)}, no time`, () => act.slot(t, { day: lastDay, start: null })];
      return need?.bump ? [...more, later, loose, ["Make room", () => act.slot(t, need.bump!.slot, need.bump!.task)]] : [...more, later, loose];
    }
    if (repeat) {
      const both: [string, () => void] = ["Keep both", () => act.apart(t, repeat)];
      return unsure ? [...more, both] : [both, ...more];
    }
    if (group === "someday") return [["Delete", () => act.remove(t)], ["Bring back", () => act.bringBack(t)], ["Keep in Someday", () => act.keep(t, `“${t.title}” stays in Someday.`, "stays in Someday")]];
    const suggested = fill.title && fill.when ? "Accept" : fill.title ? "Rename" : fill.when && { none: "Clear date", any: "This week", next: "Next week" }[fill.when];
    const keep: [string, () => void] = [suggested ? "Keep as is" : touched ? "Accept" : "Keep", () => act.keep(t)];
    if (advice) return [keep, advice];
    const park: [string, () => void] = ["Someday", () => act.someday(t, true)];
    return suggested ? [park, keep, [suggested, () => act.change(t)]] : [park, keep];
  };
  const own = bare || group === "slot" ? choices() : null;
  const enter = () => (own ? own[own.length - 1][1]() : act.accept(t));
  const buttons = own ? own.map(([name, run], i) => button(name, run, i === own.length - 1)) : (
    <>
      {/* The main one comes last, as in the bar above, so it's in the same place on every task. */}
      {!advice && t.suggested && button("Dismiss", () => act.remove(t), false)}
      {button(acceptName, () => act.accept(t), !advice)}
      {advice && button(advice[0], advice[1], true)}
    </>
  );
  const moreMenu = (
    <Menu
      label={`More for ${t.title}`}
      className="inline-flex size-7 items-center justify-center rounded text-[#a09e97] hover:bg-white/10 [&_svg]:size-3.5"
      options={[
        { key: "edit", name: "Edit title", pick: () => onEdit() },
        { key: "done", name: "Already done", pick: () => act.done(t) },
        { key: "someday", name: "Move to Someday", pick: () => act.someday(t, bare) },
        { key: "open", name: "Open in Todoist", pick: () => openLink(taskUrl(t.id)) },
        { key: "remove", name: removeName, danger: true, pick: () => act.remove(t) },
      ]}
    >
      <Ellipsis />
    </Menu>
  );
  const facts = meta.length > 0 && (
    <div className="mt-0.5 flex flex-wrap gap-x-3 text-[12px] text-[#a09e97]">
      {meta.map((m, i) => (
        <span key={i} className="wrap-anywhere">{m}</span>
      ))}
    </div>
  );
  const merge = (open: boolean) => pair && <MergeChoice task={t} pair={pair} data={data} draft={draft} open={open} onKeep={(id) => act.keepOf(t, id)} />;
  const why = notes && (
    <p className="tidy-why m-0 mt-2 flex items-start gap-1.5 text-[12px] text-[#a09e97] italic">
      <Sparkles aria-label="Claude" className="mt-[3px] size-3 shrink-0 text-[#c9a45c]" />
      <span className="min-w-0 wrap-anywhere">{notes}</span>
    </p>
  );
  const reason = slotNote && <p className="tidy-noslot m-0 mt-1 text-[12px] text-[#c9b27f]">{slotNote}</p>;
  const chips = (
    <>
      {!bare && projectMenu}
      {!bare && priorityMenu}
      {(!bare || group === "slot") && estimate}
      {!bare && labelMenu}
      {slotMenu ?? (group !== "someday" && group !== "duplicate" && dateMenu)}
    </>
  );
  return { merge, bare, chips, slotMenu, reason, enter, fill, from, priority, setPriority, mine, toggleLabel, minutes, projectMenu, priorityMenu, estimate, labelMenu, dateMenu, buttons, moreMenu, facts, why };
}

function Row({ selected, onSelect, check, ...props }: TaskProps & { selected: boolean; onSelect: () => void; check?: { on: boolean; set: (on: boolean) => void } }) {
  const { task: t, act } = props;
  const p = taskParts(props);
  const merge = p.merge(false);
  const description = p.from ? p.from.context : t.task!.description;
  return (
    <div
      data-task={t.id}
      data-selected={selected}
      onClick={(e) => !(e.target as HTMLElement).closest("input, [data-controls]") && onSelect()}
      className={cn("tidy-row -mx-3 flex cursor-pointer items-start gap-3 rounded-lg px-3 py-3 hover:bg-white/[0.03]", selected && "bg-white/[0.06]!")}
    >
      {merge ? null : check ? (
        <input type="checkbox" aria-label={`Let go of ${t.title}`} className="mt-[3px] size-3.5 shrink-0 cursor-pointer accent-[#c9a45c] [color-scheme:dark]" checked={check.on} onChange={(e) => check.set(e.target.checked)} />
      ) : (
        <TaskCheck task={t} waits onComplete={() => act.done(t)} />
      )}
      <div className="min-w-0 flex-1">
        {/* The merge box shows both tasks. */}
        {merge || (
          <button type="button" aria-pressed={selected} className={cn(plainButton, "tidy-title block w-full wrap-anywhere", p.fill.title && "text-[#e8d3a4]")}>
            {p.fill.title ?? t.title}
          </button>
        )}
        {!merge && p.facts}
        {!merge && description && <p className="m-0 mt-0.5 line-clamp-2 text-[12px] wrap-anywhere text-[#807e77]">{plainTitle(description)}</p>}
        {p.reason}
        {!p.bare && (
          <div data-controls className="mt-2 flex cursor-default flex-wrap items-center gap-1.5">
            {p.chips}
          </div>
        )}
        {p.why}
        <div data-controls className="mt-2 flex cursor-default flex-wrap items-center justify-end gap-1">
          {/* Few enough to share a line. */}
          {p.bare && <div className="mr-auto flex items-center gap-1.5">{p.chips}</div>}
          <div className="ml-auto flex items-center gap-1">
            {p.buttons}
            {!merge && p.moreMenu}
          </div>
        </div>
      </div>
    </div>
  );
}

/** One task with everything about it editable. Changes wait in the draft, except notes. */
function TidyDetail({ colors, subtasks, editing, onCancel, onTitle, onNote, ...props }: TaskProps & Pick<Props, "colors"> & { subtasks: Task[]; editing: boolean; onCancel: () => void; onTitle: (title: string) => void; onNote: (text: string) => Promise<unknown> }) {
  const { task: t, labels, draft, ctx, onChange, onEdit } = props;
  const p = taskParts(props);
  const rows = labelRows([...labels, ...p.mine.filter((l) => !labels.includes(l))], colors);
  return (
    <div className="tidy-detail">
      <div className="mb-6 flex min-h-8 flex-wrap items-center justify-between gap-2">
        <Button size="sm" variant="secondary" className={barButton} onClick={() => openLink(taskUrl(t.id))}>
          Open in Todoist <ExternalLink />
        </Button>
        <div className="flex items-center gap-1">
          {p.buttons}
          {p.moreMenu}
        </div>
      </div>
      <div className="mb-6">
        {editing ? (
          <TitleField title={p.fill.title ?? t.task!.content} onSave={onTitle} onCancel={onCancel} />
        ) : (
          <button type="button" title="Edit title" className={cn(plainButton, "block w-full text-[17px] leading-snug font-semibold wrap-anywhere text-[#f4f2ec]", p.fill.title && "text-[#e8d3a4]")} onClick={onEdit}>
            {p.fill.title ?? t.title}
          </button>
        )}
        {p.facts}
        {p.reason}
        {p.why}
        {p.merge(true) && <div className="mt-3">{p.merge(true)}</div>}
      </div>

      <div className="flex flex-wrap gap-x-10">
        <Field label="Project">{p.projectMenu}</Field>
        {p.slotMenu && <Field label="Suggested time">{p.slotMenu}</Field>}
        <Field label="Due">{p.dateMenu}</Field>
      </div>
      <Field label="Priority">
        <div className="flex flex-wrap gap-1.5">
          {[4, 3, 2, 1].map((n) => (
            <button key={n} type="button" aria-pressed={p.priority === n} className={cn(choice(p.priority === n), "inline-flex items-center gap-1.5")} onClick={() => p.setPriority(n)}>
              <span className="size-1.5 rounded-full" style={{ background: PRIORITY[n] }} />P{5 - n}
            </button>
          ))}
        </div>
      </Field>
      <Field label={timeLabel(p.fill.minutes !== undefined)}>
        <Estimate arrow title={t.title} minutes={p.minutes} guessed={p.fill.minutes !== undefined} className={choice(p.minutes !== null)} onChange={(m) => onChange(setMinutes(draft, ctx, t.id, m))} />
      </Field>
      <Field label={p.fill.labels ? "Labels (Claude’s suggestion)" : "Labels"}>
        <div role="group" aria-label="Labels" className="flex flex-col gap-1.5">
          {rows.map((row) => (
            <div key={row[0]} className="flex flex-wrap gap-1.5">
              {row.map((l) => (
                <button key={l} type="button" aria-pressed={p.mine.includes(l)} className={choice(p.mine.includes(l))} onClick={() => p.toggleLabel(l)}>
                  <Labels labels={[l]} colors={colors} />
                </button>
              ))}
            </div>
          ))}
          {!rows.length && <span className="text-[#a09e97]">You have no labels in Todoist yet.</span>}
        </div>
      </Field>
      <Field label="Description">
        <DescriptionField text={t.task!.description ?? ""} onSave={(description) => onChange(setEdit(draft, t.id, { description }))} />
      </Field>
      {subtasks.length > 0 && (
        <Field label="Subtasks">
          {subtasks.map((s) => (
            <div key={s.id} className="py-1 wrap-anywhere text-[#c9c6be]">{plainTitle(s.content)}</div>
          ))}
        </Field>
      )}
      <NotesField task={t} onNote={onNote} />
    </div>
  );
}

/** The comment a decision adds in Todoist. Click it to add a reason of your own. */
function Comment({ text, onSave }: { text: string; onSave: (text: string) => void }) {
  const [editing, setEditing] = useState(false);
  if (!editing)
    return (
      <button type="button" title="Edit the Todoist comment" className={cn(plainButton, "tidy-comment block w-full text-[12px] wrap-anywhere whitespace-pre-wrap text-[#807e77] hover:text-[#c9c6be]")} onClick={() => setEditing(true)}>
        {text}
      </button>
    );
  return (
    <textarea
      autoFocus
      aria-label="Todoist comment"
      rows={Math.max(2, text.split("\n").length)}
      className={cn(textField, "mt-1 w-full resize-y leading-normal")}
      defaultValue={text}
      onKeyDown={(e) => {
        if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
        e.preventDefault();
        e.currentTarget.blur();
      }}
      onBlur={(e) => {
        setEditing(false);
        if (e.target.value.trim() !== text) onSave(e.target.value);
      }}
    />
  );
}

function DescriptionField({ text, onSave }: { text: string; onSave: (text: string) => void }) {
  const [value, setValue] = useState(text);
  useEffect(() => setValue(text), [text]);
  return (
    <textarea
      aria-label="Description"
      rows={Math.min(12, Math.max(3, value.split("\n").length + 1))}
      placeholder="Add a description"
      className={cn(textField, "w-full resize-y leading-relaxed")}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value !== text && onSave(value)}
    />
  );
}

function TitleField({ title, onSave, onCancel }: { title: string; onSave: (title: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(title);
  // Esc removes the field, which can also blur it.
  const over = useRef(false);
  const finish = (save: boolean) => {
    if (over.current) return;
    over.current = true;
    if (save) onSave(text);
    else onCancel();
  };
  return (
    <input
      autoFocus
      aria-label="Title"
      className={cn(textField, "-my-1 w-full")}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || (e.key !== "Enter" && e.key !== "Escape")) return;
        e.stopPropagation();
        finish(e.key === "Enter");
      }}
    />
  );
}
