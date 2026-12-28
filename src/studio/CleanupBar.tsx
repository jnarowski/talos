import { cn } from "@/lib/utils";
import { noteKept, noteReview } from "./notes";
import { type TidyGroup, markTidied, parkAll, subtasksOf } from "./tidy";
import { linkButton, plainButton } from "./planUi";
import type { PlanData, PlanDraft, PlanTask } from "./weekPlan";

/** The parts of Tidy up that go through old tasks a list at a time. */

/** More than this and it's worth a session of its own, instead of a few each week. */
export const CLEANUP_FROM = 15;

export type Cleanup = {
  /** The project you're cleaning up, or null in the weekly review. */
  project: string | null;
  /** Projects with old tasks, most first. */
  projects: { id: string; name: string; count: number }[];
  onProject: (id: string | null) => void;
  /** Projects and sections you left alone. */
  ignored: { id: string; name: string }[];
  onIgnore: (id: string, name: string, ignore: boolean) => void;
};

/** Offers the cleanup, and during it switches between projects. */
export function CleanupBar({ project, projects, onProject }: Cleanup) {
  const total = projects.reduce((sum, p) => sum + p.count, 0);
  if (project === null) {
    if (total <= CLEANUP_FROM) return null;
    return (
      <div className="tidy-backlog mb-8 flex items-center justify-between gap-4 rounded-lg bg-white/[0.04] px-4 py-3">
        <span className="min-w-0 text-[#c9c6be]">{total} older tasks haven’t been reviewed.</span>
        <button type="button" className={linkButton} onClick={() => onProject(projects[0].id)}>
          Clean up
        </button>
      </div>
    );
  }
  return (
    <div className="mb-8">
      <button type="button" className={cn(linkButton, "tidy-back mb-3")} onClick={() => onProject(null)}>
        Back to this week
      </button>
      <div role="group" aria-label="Projects" className="flex flex-wrap gap-1.5">
        {projects.map((p) => (
          <button
            key={p.id}
            type="button"
            aria-pressed={p.id === project}
            data-cleanup={p.id}
            className={cn(plainButton, "rounded-md bg-white/[0.06] px-2.5 py-1 text-[12px] text-[#c9c6be] hover:bg-white/[0.12]", p.id === project && "bg-[#3a3020]! font-semibold text-[#f8edd6]")}
            onClick={() => onProject(p.id)}
          >
            {p.name} <span className="ml-0.5 font-normal tabular-nums opacity-70">{p.count}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Claude would let it go, and nothing hangs under it. */
export const suggestsLettingGo = (t: PlanTask, draft: PlanDraft, data: PlanData) => ["someday", "delete"].includes(draft.ideas[t.id]?.remove ?? "") && subtasksOf(data, t.id) === 0;

type ActionsProps = {
  group: TidyGroup;
  checked: (t: PlanTask) => boolean;
  draft: PlanDraft;
  data: PlanData;
  labels: string[];
  onChange: (next: PlanDraft, say: string) => void;
  onIgnore: Cleanup["onIgnore"];
};

/** Decide about a whole list at once: what's checked goes to Someday, and the rest stays. */
export function CleanupActions({ group, checked, draft, data, labels, onChange, onIgnore }: ActionsProps) {
  const go = group.tasks.filter(checked);
  // Claude has something else to say about the rest, so those wait for you. One you unchecked is a keeper.
  const keep = group.tasks.filter((t) => {
    const idea = draft.ideas[t.id];
    return !checked(t) && !idea?.ask && !idea?.duplicateId && !idea?.title && !idea?.when && (!idea?.remove || suggestsLettingGo(t, draft, data));
  });
  const id = group.id.slice("list:".length);
  return (
    <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1">
      {go.length > 0 && (
        <button type="button" className={cn(linkButton, "tidy-park")} onClick={() => onChange(go.reduce((d, t) => noteReview(d, t, "moved to Someday", true), parkAll(draft, go, labels)), `Moved ${go.length} to Someday.`)}>
          Move {go.length} to Someday
        </button>
      )}
      {keep.length > 0 && (
        <button type="button" className={cn(linkButton, "tidy-keep")} onClick={() => onChange(keep.reduce((d, t) => markTidied(noteKept(d, t), t.id), draft), `Kept ${keep.length}.`)}>
          Keep {go.length ? "the other " : ""}{keep.length}
        </button>
      )}
      <button type="button" className={cn(linkButton, "tidy-ignore font-normal text-[#a09e97]")} onClick={() => onIgnore(id, group.title, true)}>
        Leave this {group.tasks.some((t) => t.projectId === id) ? "project" : "list"} alone
      </button>
    </div>
  );
}

/** What Tidy up skips, with a way back. */
export function IgnoredLists({ ignored, onIgnore }: Pick<Cleanup, "ignored" | "onIgnore">) {
  if (!ignored.length) return null;
  return (
    <p className="tidy-ignored m-0 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[#807e77]">
      <span>Lists you left alone:</span>
      {ignored.map((l) => (
        <span key={l.id}>
          {l.name}{" "}
          <button type="button" aria-label={`Include ${l.name} again`} className={linkButton} onClick={() => onIgnore(l.id, l.name, false)}>
            Include again
          </button>
        </span>
      ))}
    </p>
  );
}
