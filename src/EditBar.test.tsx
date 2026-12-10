// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditBar } from "./EditBar";
import type { Profile, TalosState } from "./layout/profiles";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const home = { key: "a", name: "Home", displays: {}, layout: {} } as unknown as Profile;
const office = { key: "b", name: "Office", displays: {}, layout: {} } as unknown as Profile;
const state = { profiles: { a: home, b: office } } as unknown as TalosState;

const button = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.includes(text))!;
const click = (el: Element) => act(() => el.dispatchEvent(new MouseEvent("click", { bubbles: true })));

describe("EditBar", () => {
  const onArrange = vi.fn();
  const onDeleteProfile = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = "";
    const root = createRoot(document.body.appendChild(document.createElement("div")));
    act(() =>
      root.render(
        <EditBar
          state={state}
          profile={home}
          onRenameProfile={() => {}}
          onDeleteProfile={onDeleteProfile}
          onArrange={onArrange}
          galleryOpen={false}
          onToggleGallery={() => {}}
        />,
      ),
    );
  });

  it("arranges from the menu and closes it", () => {
    click(button("Arrange"));
    click(button("½ of screen"));
    expect(onArrange).toHaveBeenCalledWith(1 / 2);
    expect(document.querySelector(".edit-menu")).toBeNull();
  });

  it("shows only one menu at a time", () => {
    click(button("Arrange"));
    click(button("Home"));
    expect(document.querySelectorAll(".edit-menu")).toHaveLength(1);
    expect(document.querySelector(".profile-menu")).not.toBeNull();
  });

  it("deletes other profiles from the profile menu, not the current one", () => {
    click(button("Home"));
    const deletes = [...document.querySelectorAll(".profile-row button")];
    expect(deletes).toHaveLength(1);
    click(deletes[0]);
    expect(onDeleteProfile).toHaveBeenCalledWith("b");
  });

  it("closes a menu when clicking away", () => {
    click(button("Arrange"));
    click(document.querySelector(".edit-scrim")!);
    expect(document.querySelector(".edit-menu")).toBeNull();
  });
});
