// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { WidgetErrorBoundary } from "./WidgetErrorBoundary";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Boom({ fail }: { fail: boolean }): React.ReactElement {
  if (fail) throw new Error("kaboom");
  return <span>fine</span>;
}

describe("WidgetErrorBoundary", () => {
  it("contains a crash to the one widget and recovers when config changes", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const el = document.createElement("div");
    const root = createRoot(el);
    const onError = vi.fn();
    const render = (fail: boolean, key: unknown) =>
      act(() =>
        root.render(
          <>
            <WidgetErrorBoundary resetKey={key} onError={onError}>
              <Boom fail={fail} />
            </WidgetErrorBoundary>
            <span>sibling</span>
          </>,
        ),
      );

    const cfg1 = {};
    render(true, cfg1);
    expect(el.textContent).toContain("This widget crashed");
    expect(el.textContent).toContain("kaboom");
    expect(el.textContent).toContain("sibling");
    expect(onError).toHaveBeenCalledOnce();

    render(false, {}); // new config object → retry
    expect(el.textContent).toContain("fine");
    expect(el.textContent).not.toContain("crashed");
    act(() => root.unmount());
  });
});
