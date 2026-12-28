import { expect, it } from "vitest";
import { addNote, editNote, noteGone, noteKept, noteReview, readReviewed } from "./notes";
import { mergeTasks } from "./merge";
import { undoTidy } from "./tidy";
import { type PlanData, clearPlan, emptyDraft, planTasks } from "./weekPlan";

const data: PlanData = {
  tasks: [
    { id: "a", content: "Fix the gate", priority: 1, due: null, labels: [], project_id: "p", description: "Hinge" },
    { id: "s", content: "Call Tom", priority: 1, due: null, labels: ["suggested"], project_id: "p" },
    { id: "b", content: "Fix gate", priority: 1, due: null, labels: [], project_id: "p", note_count: 1 },
  ],
  projects: [{ id: "p", name: "Home" }], sections: [], events: [], goals: [],
  comments: { b: [{ id: "1", content: "Reviewed: kept.", posted_at: "2026-10-02T18:00:00Z" }] },
};
const draft = { ...emptyDraft(), ideas: { a: { remove: "someday" as const, why: "No goal needs it" } } };
const [a, s, b] = planTasks(data, draft);

it("says what you decided, with Claude's reason when it matters", () => {
  expect(noteReview(draft, a, "moved to Someday", true).notes.a.text).toBe("Reviewed: moved to Someday. Claude’s reason: No goal needs it");
  expect(noteKept(draft, a).notes.a.text).toBe("Reviewed: kept.\nClaude suggested Someday: No goal needs it");
  expect(noteGone(draft, s, "dismissed").notes.s.text).toBe("Dismissed.");
  // Accepted, it's a new task.
  expect(noteReview(draft, s, "kept")).toBe(draft);
});

it("keeps one comment per task, which you can edit, undo and keep past the plan", () => {
  const noted = noteReview(addNote(draft, "a", "Not the same as “X”."), a, "kept");
  expect(noted.notes.a.text).toBe("Not the same as “X”.\nReviewed: kept.");
  expect(editNote(noted, "a", " Mine ").notes.a).toEqual({ uuid: noted.notes.a.uuid, text: "Mine" });
  expect(editNote(noted, "a", " ").notes).toEqual({});
  expect(undoTidy(noted, "a").notes).toEqual({});
  expect(clearPlan(noted, "2026-12-28").notes).toEqual(noted.notes);
});

it("reads the last review back from Todoist, unless it knows a later one", () => {
  const none = { reviewed: {}, parked: null, ignored: [], apart: [], week: null };
  expect(readReviewed(none, data.comments).reviewed).toEqual({ b: "2026-10-02" });
  const later = { ...none, reviewed: { b: "2026-12-01" } };
  expect(readReviewed(later, data.comments)).toBe(later);
});

it("doesn't carry old reviews into a merge", () => {
  expect(mergeTasks(emptyDraft(), { keep: a, drop: b }).merged.b.note).toBeUndefined();
});
