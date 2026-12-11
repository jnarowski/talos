// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { SettingsForm } from "./SettingsForm";
import type { Config, ConfigField } from "./types";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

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

describe("SettingsForm Claude folder", () => {
  it("shows and changes the app-wide folder without saving it in the widget", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) =>
      cmd === "assistant_threads" ? { threads: [], folder: "/x/notes", folder_exists: true, claude_found: true } : undefined,
    );
    const el = document.createElement("div");
    const onDone = vi.fn();
    const fields: ConfigField[] = [field, { key: "claudeFolder", label: "Claude's folder", kind: "claude-folder" }];
    await act(async () => createRoot(el).render(<SettingsForm fields={fields} config={{}} onDone={onDone} onCancel={() => {}} />));
    expect(el.querySelector("input")!.value).toBe("/x/notes");

    const change = [...el.querySelectorAll("button")].find((b) => b.textContent === "Change…")!;
    await act(async () => change.click());
    expect(vi.mocked(invoke).mock.calls.map(([cmd]) => cmd)).toContain("assistant_choose_folder");
    expect(onDone).not.toHaveBeenCalled();

    act(() => el.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
    expect(onDone).toHaveBeenCalledWith({ quotes: ["One", "Two"] });
  });
});
