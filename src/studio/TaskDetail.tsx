import { invoke } from "@tauri-apps/api/core";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { inlineMarkdown } from "../widgets/inlineMarkdown";
import { Labels } from "../widgets/TaskList";
import { taskUrl } from "../widgets/todoist";
import type { View } from "./DayView";
import { shownLabels } from "./TaskItem";
import { barButton, plainButton, quietButton, textField } from "./planUi";
import { type PlanTask, duration, isRecurring, parseDuration, shortDay } from "./weekPlan";

export const openLink = (url: string) => void invoke("open_external", { url }).catch((e) => console.error("open_external:", e));
const PRESETS = [15, 30, 45, 60, 90, 120];
export const choice = (on: boolean) =>
  cn(plainButton, "rounded-md bg-white/[0.06] px-2.5 py-1 whitespace-nowrap text-[#c9c6be] hover:bg-white/[0.12]", on && "bg-[#3a3020] font-semibold text-[#f8edd6]");

export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="mb-6">
    <div className="mb-2 text-[12px] text-[#807e77]">{label}</div>
    {children}
  </div>
);

/** How long it takes: the usual lengths, or one you type. */
export function TimeField({ minutes, guessed, onMinutes }: { minutes: number | null; guessed: boolean; onMinutes: (minutes: number) => void }) {
  const [custom, setCustom] = useState("");
  const [badTime, setBadTime] = useState(false);
  return (
    <Field label={guessed ? "Time needed (Claude’s estimate, pick one to confirm)" : "Time needed"}>
      <div className="flex flex-wrap gap-1.5">
        {PRESETS.map((m) => (
          <button key={m} type="button" aria-pressed={minutes === m} className={choice(minutes === m)} onClick={() => onMinutes(m)}>
            {guessed && minutes === m && "~"}
            {duration(m)}
          </button>
        ))}
        <input
          aria-label="Other time"
          title="For example 20m, 1h 15m or 2.5h"
          aria-invalid={badTime}
          placeholder={minutes && !PRESETS.includes(minutes) ? duration(minutes) : "Other"}
          className={cn(textField, "w-20 py-1", badTime && "border-[#e5674e]!")}
          value={custom}
          onChange={(e) => {
            setCustom(e.target.value);
            setBadTime(false);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            const m = parseDuration(custom);
            if (m === null) return setBadTime(true);
            onMinutes(m);
            setCustom("");
          }}
        />
      </div>
    </Field>
  );
}

/** The task's Todoist comments, and a field that adds one right away. */
export function NotesField({ task: t, onNote }: { task: PlanTask; onNote: (text: string) => Promise<unknown> }) {
  const [note, setNote] = useState("");
  const [noteState, setNoteState] = useState<"saving" | string | null>(null);
  const saveNote = async () => {
    if (!note.trim() || noteState === "saving") return;
    setNoteState("saving");
    try {
      await onNote(note.trim());
      setNote("");
      setNoteState(null);
    } catch (e) {
      setNoteState(`Couldn’t save the note: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  return (
    <Field label="Notes">
      {t.comments.map((c) => (
        <div key={c.id} className="mb-3">
          <div className="wrap-anywhere whitespace-pre-wrap text-[#c9b27f] select-text [&_a]:text-[#c9a45c]">{inlineMarkdown(c.content, openLink)}</div>
          <div className="mt-0.5 text-[12px] text-[#807e77]">{new Date(c.posted_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</div>
        </div>
      ))}
      {t.task ? (
        <>
          <textarea
            aria-label="Add a note"
            rows={2}
            placeholder="Add a note. It’s saved as a Todoist comment, and Claude reads it."
            className={cn(textField, "w-full resize-y leading-normal")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              void saveNote();
            }}
          />
          {noteState === "saving" && <div className="text-xs text-[#a09e97]">Saving…</div>}
          {noteState && noteState !== "saving" && (
            <div role="alert" className="text-xs text-[#e5674e]">
              {noteState}
            </div>
          )}
        </>
      ) : (
        <div className="text-[#a09e97]">Save the plan first. Then this task is in Todoist and can have notes.</div>
      )}
    </Field>
  );
}

type Props = {
  task: PlanTask;
  goal?: string;
  /** Label name to its Todoist color. */
  colors: Record<string, string>;
  subtasks: PlanTask[];
  /** Where it can go, and where it is now. */
  places: { view: View; name: string }[];
  current: View | null;
  canRemove: boolean;
  onBack: () => void;
  onOpenTask: (id: string) => void;
  onMinutes: (minutes: number) => void;
  onMove: (view: View) => void;
  onTime: (start: number) => void;
  onRemove: () => void;
  onNote: (text: string) => Promise<unknown>;
};

/** Everything Todoist knows about one task, with what matters for planning editable here. */
export function TaskDetail({ task: t, goal, colors, subtasks, places, current, canRemove, onBack, onOpenTask, onMinutes, onMove, onTime, onRemove, onNote }: Props) {
  const start = t.place.start;
  const timeValue = start === null ? "" : `${String(Math.floor(start / 60)).padStart(2, "0")}:${String(start % 60).padStart(2, "0")}`;
  const [time, setTime] = useState(timeValue);
  useEffect(() => setTime(timeValue), [timeValue]);

  const saveTime = () => {
    const [h, m] = time.split(":").map(Number);
    if (time && time !== timeValue && Number.isFinite(h) && Number.isFinite(m)) onTime(h * 60 + m);
  };

  const labels = shownLabels(t);
  const facts: [string, ReactNode][] = [
    ["Project", [t.project, t.section].filter(Boolean).join(" / ")],
    ["Part of", t.parent],
    ["Goal", goal && goal !== t.section && (t.goalGuessed ? `${goal} (Claude’s match)` : goal)],
    ["Due", t.dueDay && shortDay(t.dueDay)],
    ["Deadline", t.deadline && shortDay(t.deadline)],
    ["Repeats", isRecurring(t) && (t.task?.due?.string ?? "Yes")],
    ["Priority", (t.task?.priority ?? 1) > 1 && `P${5 - t.task!.priority}`],
    ["Labels", labels.length > 0 && <span className="flex flex-wrap gap-x-3 gap-y-1"><Labels labels={labels} colors={colors} /></span>],
    ["Claude", t.why],
  ];
  const known = facts.filter(([, value]) => value);

  return (
    <div className="plan-detail max-w-2xl">
      <div className="mb-6 flex h-8 items-center justify-between">
        <button type="button" className={cn(plainButton, "flex items-center gap-1.5 text-[#a09e97] hover:text-[#f4f2ec]")} onClick={onBack}>
          <ArrowLeft className="size-3.5" /> Back to tasks
        </button>
        {t.task && (
          <Button size="sm" variant="secondary" className={barButton} onClick={() => openLink(taskUrl(t.id))}>
            Open in Todoist <ExternalLink />
          </Button>
        )}
      </div>
      <h2 className="m-0 mb-6 text-[17px] leading-snug font-semibold wrap-anywhere text-[#f4f2ec]">{t.title}</h2>

      <TimeField minutes={t.minutes} guessed={t.guessed} onMinutes={onMinutes} />

      <Field label="When">
        <div className="flex flex-wrap items-center gap-1.5">
          {places.map((p) => (
            <button key={p.view} type="button" aria-pressed={current === p.view} className={choice(current === p.view)} onClick={() => onMove(p.view)}>
              {p.name}
            </button>
          ))}
        </div>
        <div className="mt-2 flex items-center gap-2 empty:hidden">
          {t.place.day && current !== null && current !== "next" && (
            <input
              type="time"
              aria-label="Start time"
              step={900}
              className={cn(textField, "py-1")}
              value={time}
              onChange={(e) => setTime(e.target.value)}
              onBlur={saveTime}
              onKeyDown={(e) => e.key === "Enter" && saveTime()}
            />
          )}
          {current !== null && canRemove && (
            <Button size="sm" variant="ghost" className={quietButton} onClick={onRemove}>
              Remove from plan
            </Button>
          )}
        </div>
      </Field>

      {known.length > 0 && (
        <dl className="m-0 mb-6 grid grid-cols-[72px_minmax(0,1fr)] gap-x-3 gap-y-2">
          {known.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-[#807e77]">{label}</dt>
              <dd className="m-0 wrap-anywhere text-[#c9c6be]">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {t.task?.description && (
        <Field label="Description">
          <div className="leading-relaxed wrap-anywhere whitespace-pre-wrap text-[#c9c6be] select-text [&_a]:text-[#c9a45c]">{inlineMarkdown(t.task.description, openLink)}</div>
        </Field>
      )}

      {subtasks.length > 0 && (
        <Field label="Subtasks">
          {subtasks.map((s) => (
            <button key={s.id} type="button" className={cn(plainButton, "block w-full py-1 text-[#c9c6be] hover:text-[#f4f2ec]")} onClick={() => onOpenTask(s.id)}>
              {s.title}
            </button>
          ))}
        </Field>
      )}

      <NotesField task={t} onNote={onNote} />
    </div>
  );
}
