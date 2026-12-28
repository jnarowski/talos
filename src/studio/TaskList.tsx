import { Plus, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PlanTaskLine, TaskCheck, type TaskLook, TaskWhen, TaskWhy, TitleButton, placeLabel } from "./TaskItem";
import { dragTask, dragged } from "./dragTask";
import { Estimate } from "./Estimate";
import { IconButton } from "./planUi";
import type { PlanTask, TaskGroup } from "./weekPlan";

export type TaskActions = {
  open: (id: string) => void;
  add: (id: string) => void;
  complete: (id: string) => void;
  remove: (id: string) => void;
  setMinutes: (id: string, minutes: number) => void;
  drag: (id: string | null) => void;
  canRemove: (t: PlanTask) => boolean;
};

type Props = TaskLook & {
  groups: TaskGroup[];
  empty: string;
  /** The task open on the right. */
  selected: string | null;
  isPlanned: (t: PlanTask) => boolean;
  /** Where + puts a task, e.g. "Mon". */
  addTo: string;
  actions: TaskActions;
};

export function TaskList({ groups, empty, ...row }: Props) {
  if (!groups.length) return <p className="m-0 py-6 text-[#a09e97]">{empty}</p>;
  return (
    <>
      {groups.map((g) => (
        <section key={g.id} aria-label={g.title ?? undefined} className="mb-8">
          {g.title && <h3 className="m-0 mb-1.5 text-[13px] font-semibold text-[#f4f2ec]">{g.title}</h3>}
          {g.tasks.map((t) => (
            <Row key={t.id} task={t} heading={g.title} {...row} />
          ))}
        </section>
      ))}
    </>
  );
}

function Row({ task: t, heading, selected, isPlanned, addTo, actions, ...look }: Omit<Props, "groups" | "empty"> & { task: PlanTask; heading: string | null }) {
  // Its day went by without it getting done, so it needs a new one.
  const missed = t.place.day !== null && t.place.day < look.today;
  const planned = isPlanned(t) && !missed;
  const moved = !planned && !missed && t.place.day !== null && t.place.day !== t.dueDay;
  const here = planned || moved;
  return (
    <div
      data-task={t.id}
      data-planned={planned}
      data-selected={selected === t.id}
      {...dragTask(t, actions)}
      className={cn("group/row -mx-2 flex cursor-grab items-start gap-2.5 rounded-lg px-2 py-1.5 leading-[1.35] hover:bg-white/[0.04]", dragged, selected === t.id && "bg-white/[0.06]!")}
    >
      <PlanTaskLine
        task={t}
        title={<TitleButton>{t.title}</TitleButton>}
        heading={heading}
        today={look.today}
        colors={look.colors}
        check={<TaskCheck task={t} onComplete={actions.complete} />}
        end={<TaskWhen task={t} place={here ? placeLabel(t, planned) : null} today={look.today} />}
        onOpen={() => actions.open(t.id)}
      >
        <TaskWhy task={t} goalTitle={look.goalTitle} />
      </PlanTaskLine>
      <Estimate title={t.title} minutes={t.minutes} guessed={t.guessed} className="text-[#c9c6be]" onChange={(m) => actions.setMinutes(t.id, m)} />
      {here ? (
        <IconButton
          label={`Remove ${t.title} from the plan`}
          className={cn("-my-0.5 -mr-1 opacity-50 group-hover/row:opacity-100 focus-visible:opacity-100", !actions.canRemove(t) && "invisible")}
          onClick={() => actions.remove(t.id)}
        >
          <X />
        </IconButton>
      ) : (
        <IconButton label={`Add ${t.title} to ${addTo}`} className="-my-0.5 -mr-1 opacity-60 group-hover/row:opacity-100 focus-visible:opacity-100" onClick={() => actions.add(t.id)}>
          <Plus />
        </IconButton>
      )}
    </div>
  );
}
