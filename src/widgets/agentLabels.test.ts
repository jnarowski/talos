import { expect, it } from "vitest";
import { SUGGESTED, decidedLabels, hasLabel, isAgentLabel } from "./agentLabels";

it("reads the capitalized names and the older lowercase ones", () => {
  expect(["Suggested", "suggested"].map((l) => hasLabel({ labels: [l] }, SUGGESTED))).toEqual([true, true]);
  expect(hasLabel({}, SUGGESTED)).toBe(false);
  expect(decidedLabels(["suggested", "Delegated", "People - Ben"], "approved")).toEqual(["Delegated", "People - Ben", "Approved"]);
  expect(decidedLabels(["Suggested", "Delegated"], "done")).toEqual(["Suggested", "Delegated"]);
});

it("keeps agent labels apart from the ones for your own tasks", () => {
  expect(["Sonnet", "done", "AI Solo", "Delegated", "Next"].filter(isAgentLabel)).toEqual(["Sonnet", "done", "AI Solo"]);
});
