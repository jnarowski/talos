/** The Todoist labels agents use. Reading ignores capitals, because completed tasks keep the older lowercase names. */
export const SUGGESTED = "Suggested";
export const PROPOSAL = "Proposal";
export const OUTCOME_LABELS = { approved: "Approved", done: "Done", dismissed: "Dismissed" } as const;
export type Outcome = keyof typeof OUTCOME_LABELS;

const AGENT_LABELS = [SUGGESTED, PROPOSAL, ...Object.values(OUTCOME_LABELS), "Sonnet", "Opus", "AI Solo"];

export const sameLabel = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export const hasLabel = (t: { labels?: string[] }, name: string) => t.labels?.some((l) => sameLabel(l, name)) ?? false;
/** Not a label to file your own tasks under. */
export const isAgentLabel = (label: string) => AGENT_LABELS.some((l) => sameLabel(l, label));

/** The labels of a suggestion once you've decided on it. */
export const decidedLabels = (labels: string[], outcome: Outcome) => [...labels.filter((l) => !sameLabel(l, SUGGESTED)), OUTCOME_LABELS[outcome]];
