import { invoke } from "@tauri-apps/api/core";
import { type ReactNode, useEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { fromTask } from "../widgets/pendingTasks";
import { taskUrl } from "../widgets/todoist";
import { mergeChange } from "./merge";
import type { Decision } from "./planStore";
import { ActButton, plainButton } from "./planUi";
import type { Card, ChangeCard, Chip, Exit, LingerCard, MergeCard } from "./queue";
import { type PlanTask, dayName, duration, shownLabels } from "./weekPlan";

export type Look = {
  monday: string;
  /** Label name to its Todoist color. */
  colors: Record<string, string>;
};

const openUrl = (url: string) => void invoke("open_external", { url }).catch((e) => console.error("open_external:", e));
export const openTask = (t: PlanTask) => openUrl(taskUrl(t.id));

const RINGS: Record<number, string> = { 4: "border-[#e5674e] bg-[#e5674e]/15", 3: "border-[#e6b566] bg-[#e6b566]/15", 2: "border-[#7fa8ea] bg-[#7fa8ea]/15" };
const KINDS: Record<NonNullable<Chip["kind"]>, string> = {
  place: "",
  day: "bg-[#c9a45c]/16 font-semibold text-[#c9a45c]",
  remove: "bg-[#e5674e]/16 text-[#ec8678]",
  goal: "border border-solid border-white/12 bg-transparent text-[#a09e97]",
  p1: "text-[#ec8678]",
  p2: "text-[#e6b566]",
  p3: "text-[#7fa8ea]",
};

const pill = "rounded-[5px] bg-white/[0.08] px-[7px] py-0.5 text-xs";

function Chips({ chips, change = true }: { chips: Chip[]; change?: boolean }) {
  if (!chips.length) return null;
  return (
    <div className="plan-chips mt-1.5 flex flex-wrap items-center gap-[5px]">
      {change && <span aria-hidden className="mr-0.5 text-[#c9a45c]">→</span>}
      {chips.map((c) => (
        <span key={c.text} className={cn(pill, c.kind && KINDS[c.kind])}>
          {c.from && <span className="text-[#a09e97]">{c.from} → </span>}
          {c.kind === "place" && <span className="text-[#a09e97]">#</span>}
          {c.text}
        </span>
      ))}
    </div>
  );
}

/** What Todoist has now: where it is, its labels, its estimate and its dates. */
function Now({ task: t, look }: { task: PlanTask; look: Look }) {
  if (t.suggested) {
    const { meeting, url } = fromTask(t.task);
    return (
      <div className="mt-[3px] text-xs text-[#a09e97]">
        From{" "}
        {url ? (
          <button type="button" className={cn(plainButton, "underline underline-offset-2")} onClick={() => openUrl(url)}>
            {meeting}
          </button>
        ) : (
          meeting
        )}
      </div>
    );
  }
  const labels = shownLabels(t.task);
  const notes = t.task.note_count ?? 0;
  const facts: ReactNode[] = [
    ...(labels.length
      ? labels.map((l) => (
          <span key={l} className="whitespace-nowrap">
            <span className="mr-1 inline-block size-[7px] rounded-full" style={{ background: look.colors[l] ?? "#a09e97" }} />
            {l}
          </span>
        ))
      : [<span key="labels" className="text-[#807e77]">no labels</span>]),
    t.minutes ? duration(t.minutes) : "no estimate",
    t.day ? `due ${dayName(t.day, look.monday)}` : "no date",
    t.deadline && `deadline ${dayName(t.deadline, look.monday)}`,
    notes > 0 && `${notes} ${notes === 1 ? "note" : "notes"}`,
  ].filter(Boolean);
  return (
    <div className="mt-[3px] flex flex-wrap items-center gap-y-0.5 text-xs text-[#a09e97]">
      <span className="plan-place rounded-[5px] bg-white/[0.08] px-[7px] py-px text-[#eeece6]">
        <span className="mr-px text-[#a09e97]">#</span>
        {[t.project ?? "Inbox", t.section].filter(Boolean).join(" / ")}
      </span>
      {facts.map((f, i) => (
        <span key={i} className="whitespace-nowrap before:mx-1.5 before:text-[#807e77] before:content-['·']">
          {f}
        </span>
      ))}
    </div>
  );
}

const Why = ({ children }: { children: ReactNode }) => children && <div className="mt-[5px] text-xs text-[#a09e97]">{children}</div>;
/** A task's title, which opens it in Todoist. */
const Title = ({ task, className }: { task: PlanTask; className?: string }) => (
  <button type="button" title="Open in Todoist" className={cn(plainButton, "plan-open group block max-w-full text-sm wrap-anywhere", className)} onClick={() => openTask(task)}>
    <span className="underline-offset-2 group-hover:underline">{task.title}</span>
    <span aria-hidden className="ml-1.5 text-xs text-[#a09e97] group-hover:text-[#f4f2ec]">↗</span>
  </button>
);
const Acts = ({ children }: { children: ReactNode }) => <div className="flex shrink-0 gap-1.5">{children}</div>;

function Row({ focused, onFocus, className, children }: { focused: boolean; onFocus: () => void; className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView?.({ block: "nearest" });
  }, [focused]);
  return (
    <div
      ref={ref}
      data-focused={focused || undefined}
      className={cn("flex scroll-my-10 items-center gap-x-3 gap-y-2 border-0 border-t border-solid border-white/10 px-3 py-2.5", focused && "bg-white/[0.045] shadow-[inset_2px_0_0_#c9a45c]", className)}
      onMouseDown={onFocus}
    >
      {children}
    </div>
  );
}

type CardProps<C extends Card = Card> = {
  card: C;
  look: Look;
  focused: boolean;
  /** Keep the other one of a pair. */
  swapped: boolean;
  onFocus: () => void;
  onApprove: () => void;
  onReject: () => void;
  onDone: () => void;
  onExit: (exit: Exit) => void;
  onSwap: () => void;
};

export function QueueCard(props: CardProps) {
  const { card, focused, onFocus } = props;
  return (
    <Row focused={focused} onFocus={onFocus} className={cn("plan-card flex-wrap", card.kind === "merge" && "plan-merge")}>
      {card.kind === "merge" ? <MergeBody {...props} card={card} /> : card.kind === "linger" ? <LingerBody {...props} card={card} /> : <ChangeBody {...props} card={card} />}
    </Row>
  );
}

function ChangeBody({ card, look, onApprove, onReject, onDone }: CardProps<ChangeCard>) {
  const { task, act, chips, why } = card;
  return (
    <>
      <span aria-label={`P${5 - task.task.priority}`} title={`P${5 - task.task.priority} now`} className={cn("mt-0.5 box-border size-3.5 shrink-0 self-start rounded-full border-[1.5px] border-solid border-[#807e77]", RINGS[task.task.priority])} />
      <div className="min-w-0 flex-[1_1_240px]">
        {card.group === "ideas" ? (
          <div className="text-sm wrap-anywhere">{task.title}</div>
        ) : (
          <>
            <Title task={task} />
            <Now task={task} look={look} />
          </>
        )}
        <Chips chips={chips} />
        <Why>{why ?? (act ? null : "Claude has nothing to propose for this one. Change it in Todoist.")}</Why>
      </div>
      <Acts>
        <ActButton tone="main" hotkey="A" disabled={!act} onClick={onApprove}>
          Approve
        </ActButton>
        <ActButton hotkey="X" onClick={onReject}>
          {task.suggested ? "Dismiss" : "Reject"}
        </ActButton>
        {task.suggested && (
          <ActButton tone="quiet" title="You already did this" onClick={onDone}>
            Done already
          </ActButton>
        )}
      </Acts>
    </>
  );
}

function MergeBody({ card, look, swapped, onApprove, onReject, onSwap }: CardProps<MergeCard>) {
  const blocked = typeof card.other === "string" ? card.other : null;
  const pair = swapped && typeof card.other !== "string" ? card.other : card.pair;
  const { gains } = mergeChange(pair);
  // The two stay where they are when you switch, so only the words change.
  const half = (t: PlanTask) => {
    const keep = t === pair.keep;
    return (
      <div key={t.id} className={cn("grid grid-cols-[62px_1fr] gap-x-2 border-0 border-solid border-white/10 px-2.5 py-2 not-first:border-t", keep && "bg-[#c9a45c]/[0.06]")}>
        <span className={cn("pt-[3px] text-[10px] font-bold tracking-[0.08em] uppercase", keep ? "text-[#c9a45c]" : "text-[#ec8678]")}>{keep ? "Keep" : "Remove"}</span>
        <div className="min-w-0">
          <Title task={t} className={cn(!keep && "text-[#a09e97]")} />
          <Now task={t} look={look} />
          {!keep &&
            (blocked ? (
              <div className="mt-1 text-xs text-[#807e77]">This can’t be the one to keep: {blocked}.</div>
            ) : (
              <ActButton tone="quiet" hotkey="S" className="mt-1 -ml-1.5 block" onClick={onSwap}>
                Keep this one instead
              </ActButton>
            ))}
        </div>
      </div>
    );
  };
  return (
    <>
      <div className="min-w-0 flex-[1_1_240px]">
        <div className="overflow-hidden rounded-lg border border-solid border-white/10">{[card.pair.keep, card.pair.drop].map(half)}</div>
        <Chips chips={gains.map((text) => ({ text }))} />
        <Why>{gains.length ? "These look like the same task. The one you keep gets what only the other one has." : "These look like the same task. The one you keep has everything already."}</Why>
      </div>
      <Acts>
        <ActButton tone="main" hotkey="A" onClick={onApprove}>
          Merge
        </ActButton>
        <ActButton hotkey="X" onClick={onReject}>
          Not the same
        </ActButton>
      </Acts>
    </>
  );
}

const EXITS: [Exit, string][] = [
  ["sharpen", "Sharpen"],
  ["someday", "Someday"],
  ["delete", "Delete"],
];

function LingerBody({ card, look, onExit, onReject }: CardProps<LingerCard>) {
  const { task, age, sharper, pick, why } = card;
  return (
    <>
      <span className="w-11 shrink-0 self-start text-center leading-[1.1] tabular-nums">
        <b className="block text-[17px] font-semibold text-[#e6b566]">{age}</b>
        <span className="text-[10px] tracking-[0.06em] text-[#a09e97] uppercase">days</span>
      </span>
      <div className="min-w-0 flex-[1_1_240px]">
        <Title task={task} />
        <Now task={task} look={look} />
        {sharper && <Chips chips={[{ text: `“${sharper}”` }]} />}
        <Why>{why}</Why>
      </div>
      <Acts>
        {EXITS.map(([exit, label]) =>
          exit === "sharpen" && !sharper ? (
            <ActButton key={exit} title="Rewrite it in Todoist. It counts once the title changes." onClick={() => openTask(task)}>
              Rewrite ↗
            </ActButton>
          ) : (
            <ActButton key={exit} tone={pick === exit ? "main" : "plain"} hotkey={pick === exit ? "A" : undefined} onClick={() => onExit(exit)}>
              {label}
            </ActButton>
          ),
        )}
        <ActButton tone="quiet" hotkey="X" title="Adds a comment that it’s fine where it is, and never brings it up here again" onClick={onReject}>
          Ignore
        </ActButton>
      </Acts>
    </>
  );
}

const MARKS = { yes: "✓", no: "✕", was: "–" };

/** A card you've decided on, in the place it was. `task` is what Todoist still has of it. */
export function DecidedRow({ decision: d, task, focused, canUndo, onFocus, onUndo }: { decision: Decision; task?: PlanTask; focused: boolean; canUndo: boolean; onFocus: () => void; onUndo: () => void }) {
  return (
    <Row focused={focused} onFocus={onFocus} className="plan-decided py-[7px] text-[#a09e97]">
      <span aria-hidden className={cn("w-3.5 shrink-0 text-center", d.state === "yes" ? "text-[#c9a45c]" : "text-[#807e77]")}>
        {MARKS[d.state]}
      </span>
      <span className={cn("min-w-0 truncate", d.state === "no" && "text-[#807e77]")}>{d.title}</span>
      <span className="min-w-0 flex-1 truncate text-xs text-[#807e77]">{d.summary}</span>
      {task && (
        <ActButton tone="quiet" title="Open in Todoist" onClick={() => openTask(task)}>
          Open ↗
        </ActButton>
      )}
      {canUndo && (
        <ActButton tone="quiet" onClick={onUndo}>
          Undo
        </ActButton>
      )}
    </Row>
  );
}
