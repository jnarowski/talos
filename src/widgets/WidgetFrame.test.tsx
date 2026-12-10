// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { quoteWidget } from "./QuoteWidget";
import { WidgetFrame } from "./WidgetFrame";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
Element.prototype.setPointerCapture = () => {};

function mount(type: string, hideTitle: boolean) {
  const el = document.body.appendChild(document.createElement("div"));
  const onDrag = vi.fn();
  const noop = () => {};
  act(() =>
    createRoot(el).render(
      <WidgetFrame
        def={{ id: "w1", type, title: "W", config: {}, hideTitle }}
        box={{ x: 0, y: 0, w: 360, h: 220 }}
        onDrag={onDrag}
        setConfig={noop}
        onRename={noop}
        onDelete={noop}
        pinned={false}
        onTogglePinned={noop}
        spaceScoped={false}
        onToggleSpace={noop}
        onToggleTitle={noop}
        profiles={[]}
        onSetProfileVisible={noop}
        onFillColumn={noop}
        editing={false}
      />,
    ),
  );
  return { el, onDrag };
}

const press = (target: Element) =>
  act(() => {
    target.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0, clientX: 5, clientY: 5 }));
  });

describe("WidgetFrame dragging", () => {
  it("moves a title-less quote widget by its body", () => {
    const { el, onDrag } = mount("quote", true);
    expect(el.querySelector(".widget-bar")).toBeNull();
    press(el.querySelector(".quote-text")!);
    expect(onDrag).toHaveBeenCalledWith("start", expect.anything(), { x: 5, y: 5 });
  });

  it("leaves other widgets' bodies free for their own content", () => {
    const { el, onDrag } = mount("clock", false);
    press(el.querySelector(".clock")!);
    expect(onDrag).not.toHaveBeenCalled();
  });
});

describe("Quote next button", () => {
  it("advances the quote, counting from the saved skip", () => {
    const el = document.body.appendChild(document.createElement("div"));
    const setConfig = vi.fn();
    const Quote = quoteWidget.component;
    const props = { setConfig, setAttention: () => {}, setTitle: () => {} };
    const root = createRoot(el);
    act(() => root.render(<Quote config={{ skip: 2 }} {...props} />));
    const before = el.querySelector(".quote-text")!.textContent;
    act(() => el.querySelector<HTMLButtonElement>(".quote-next")!.click());
    expect(setConfig).toHaveBeenCalledWith({ skip: 3 });
    act(() => root.render(<Quote config={{ skip: 3 }} {...props} />));
    expect(el.querySelector(".quote-text")!.textContent).not.toBe(before);
  });

  it("doesn't start a drag when pressed", () => {
    const { el, onDrag } = mount("quote", true);
    press(el.querySelector(".quote-next")!);
    expect(onDrag).not.toHaveBeenCalled();
  });
});
