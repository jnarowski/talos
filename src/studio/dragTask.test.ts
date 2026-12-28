// @vitest-environment happy-dom
import type { DragEvent } from "react";
import { expect, it, vi } from "vitest";
import { dragTask } from "./dragTask";
import type { PlanTask } from "./weekPlan";

it("shows a card with the title while you drag, and fades the row until you let go", async () => {
  const drag = vi.fn();
  const setDragImage = vi.fn();
  const row = document.createElement("div");
  const event = { currentTarget: row, dataTransfer: { setData: vi.fn(), setDragImage } } as unknown as DragEvent<HTMLElement>;
  const props = dragTask({ id: "a", title: "Review the brief" } as PlanTask, { drag });
  props.onDragStart(event);
  expect(setDragImage.mock.calls[0][0].textContent).toBe("Review the brief");
  expect(row.dataset.dragging).toBe("true");
  await new Promise((r) => setTimeout(r));
  expect(document.body.children).toHaveLength(0);
  props.onDragEnd(event);
  expect(row.dataset.dragging).toBeUndefined();
  expect(drag.mock.calls).toEqual([["a"], [null]]);
});
