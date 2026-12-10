// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { SettingsForm } from "./SettingsForm";
import type { Config, ConfigField } from "./types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const field: ConfigField = { key: "quotes", label: "Quotes", kind: "lines", seed: ["One", "Two"] };

function mount(config: Config) {
  const el = document.createElement("div");
  const onDone = vi.fn();
  act(() => createRoot(el).render(<SettingsForm fields={[field]} config={config} onDone={onDone} onCancel={() => {}} />));
  return { textarea: el.querySelector("textarea")!, form: el.querySelector("form")!, onDone };
}

describe("SettingsForm lines seed", () => {
  it("starts from the seed and saves it as the widget's own list", () => {
    const { textarea, form, onDone } = mount({});
    expect(textarea.value).toBe("One\nTwo");
    act(() => form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onDone).toHaveBeenCalledWith({ quotes: ["One", "Two"] });
  });

  it("prefers what the widget saved", () => {
    expect(mount({ quotes: ["Mine"] }).textarea.value).toBe("Mine");
  });
});
