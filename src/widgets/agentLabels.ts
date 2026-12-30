/** The Todoist labels agents use. Reading ignores capitals, because completed tasks keep the older lowercase names. */
export const SUGGESTED = "Suggested";
export const OUTCOME_LABELS = { approved: "Approved", dismissed: "Dismissed" } as const;
/** Done has no label: a completed task that still says `Suggested` is one you'd already done. */
export type Outcome = keyof typeof OUTCOME_LABELS | "done";
/** No longer added, but older tasks still have it. */
export const PROPOSAL = "Proposal";

const AGENT_LABELS = [SUGGESTED, ...Object.values(OUTCOME_LABELS), "Needs Input", "Sonnet", "Opus", "AI Solo", PROPOSAL, "Done"];

export const sameLabel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const hasLabel = (t: { labels?: string[] }, name: string) => t.labels?.some((l) => sameLabel(l, name)) ?? false;
/** Not a label to file your own tasks under. */
export const isAgentLabel = (label: string) => AGENT_LABELS.some((l) => sameLabel(l, label));

/** The labels of a suggestion once you've decided on it. */
export const decidedLabels = (labels: string[], outcome: Outcome) =>
  outcome === "done" ? labels : [...labels.filter((l) => !sameLabel(l, SUGGESTED)), OUTCOME_LABELS[outcome]];
