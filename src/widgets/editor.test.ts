// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Editor } from "@tiptap/core";
import { invoke } from "@tauri-apps/api/core";
import { stickyExtensions } from "./editor";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));

const click = (html: string, selector: string) => {
  const editor = new Editor({ extensions: stickyExtensions(), content: html });
  const target = editor.view.dom.querySelector(selector);
  const handled = editor.view.someProp("handleClick", (f) =>
    f(editor.view, 2, { target } as unknown as MouseEvent),
  );
  editor.destroy();
  return handled;
};

describe("sticky links", () => {
  afterEach(() => vi.mocked(invoke).mockClear());

  it("opens a clicked link in the browser", () => {
    expect(click('<p><a href="https://example.com/a">site</a></p>', "a")).toBe(true);
    expect(invoke).toHaveBeenCalledWith("open_external", { url: "https://example.com/a" });
  });

  it("leaves clicks on plain text to the editor", () => {
    expect(click("<p>plain</p>", "p")).toBeFalsy();
    expect(invoke).not.toHaveBeenCalled();
  });
});
