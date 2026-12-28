import type { DragEvent } from "react";
import type { TaskActions } from "./TaskList";
import type { PlanTask } from "./weekPlan";

/** For the row you pick up: faded where it was, while a card follows the pointer. */
export const dragged = "data-dragging:opacity-35 data-dragging:outline-1 data-dragging:outline-dashed data-dragging:outline-[#c9a45c]/60";

const CARD = "pointer-events-none fixed -top-[1000px] left-0 z-50 max-w-[320px] rounded-lg border-2 border-solid border-[#e0b964] bg-[#5c4a26] px-3.5 py-2.5 text-[13px] leading-snug font-semibold text-[#fff6e0]";

/** Drag a task by its row or card. The browser's own picture of a row has no background, so it gets a card instead. */
export const dragTask = (t: PlanTask, actions: Pick<TaskActions, "drag">) => ({
  draggable: true,
  onDragStart: (e: DragEvent<HTMLElement>) => {
    e.dataTransfer.setData("text/plain", t.id);
    e.dataTransfer.effectAllowed = "move";
    const card = document.createElement("div");
    card.className = CARD;
    card.textContent = t.title;
    document.body.append(card);
    e.dataTransfer.setDragImage(card, 16, 16);
    const row = e.currentTarget;
    row.dataset.dragging = "true";
    // The browser takes its picture of the card once this handler is done.
    setTimeout(() => card.remove());
    actions.drag(t.id);
  },
  onDragEnd: (e: DragEvent<HTMLElement>) => {
    delete e.currentTarget.dataset.dragging;
    actions.drag(null);
  },
});
