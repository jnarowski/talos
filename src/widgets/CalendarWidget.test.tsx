// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { calendarWidget } from "./CalendarWidget";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));

const event = { id: "e1", title: "Board sync", start: 0, end: 1, allDay: false, calendar: "Work", color: "", optional: false, notes: "Doc: https://example.com/doc" };

async function clickNoteLink() {
  const el = document.createElement("div");
  const close = vi.fn();
  const EventPopover = calendarWidget.popover!;
  await act(async () => {
    createRoot(el).render(<EventPopover data={{ event, day: "2026-11-04" }} close={close} />);
  });
  await act(async () => {
    el.querySelector("a")!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  });
  return { el, close };
}

describe("EventPopover", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
  });

  it("closes after a link opens", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    const { close } = await clickNoteLink();
    expect(invoke).toHaveBeenCalledWith("open_external", { url: "https://example.com/doc" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("stays open to show the error when a link fails", async () => {
    vi.mocked(invoke).mockImplementation(() => Promise.reject(new Error("nope")));
    const { el, close } = await clickNoteLink();
    expect(close).not.toHaveBeenCalled();
    expect(el.textContent).toContain("nope");
  });

  it("shows prep sections and opens the full brief in Obsidian", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    const prep = {
      title: "Board sync", start: "", summary: "Get a yes on the budget", tier: "Full", briefNote: "life/today/daily-brief",
      sections: [{ heading: "Ask", items: ["Read the [RFC](https://example.com/rfc)"] }],
      links: [{ label: "Oct 22 notes", url: "https://notes.example.com/1" }],
    };
    const el = document.createElement("div");
    const close = vi.fn();
    const EventPopover = calendarWidget.popover!;
    await act(async () => {
      createRoot(el).render(<EventPopover data={{ event, day: "2026-11-04", prep }} close={close} />);
    });
    expect(el.querySelector(".cal-prep-details")?.textContent).toContain("Get a yes on the budget");
    expect(el.querySelector(".cal-prep-section")?.textContent).toContain("Read the RFC");
    const brief = [...el.querySelectorAll("button")].find((b) => b.textContent === "Open full brief")!;
    await act(async () => brief.click());
    expect(invoke).toHaveBeenCalledWith("open_obsidian_note", { target: "life/today/daily-brief" });
    expect(close).toHaveBeenCalledOnce();
  });

  it("splits prep and meeting notes into tabs", async () => {
    const prep = { title: "Board sync", start: "", summary: "Get a yes", tier: "", briefNote: "", sections: [], links: [] };
    const el = document.createElement("div");
    const EventPopover = calendarWidget.popover!;
    await act(async () => {
      createRoot(el).render(<EventPopover data={{ event, day: "2026-11-04", prep }} close={vi.fn()} />);
    });
    const [contextTab, detailsTab] = el.querySelectorAll<HTMLButtonElement>(".cal-tabs button");
    expect(contextTab.textContent).toBe("Context");
    expect(contextTab.getAttribute("data-state")).toBe("active");
    expect(el.querySelector(".cal-prep-details")).not.toBeNull();
    expect(el.querySelector(".cal-notes")).toBeNull();
    // Radix tabs activate on mousedown (and keyboard), not click.
    await act(async () => void detailsTab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
    expect(el.querySelector(".cal-prep-details")).toBeNull();
    expect(el.querySelector(".cal-notes")?.textContent).toContain("example.com/doc");
  });

  it("keeps the Join button visible on the Context tab when the Zoom link is buried in the notes", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    const zoomEvent = { ...event, notes: "──────\nJoin Zoom Meeting\nhttps://us02web.zoom.us/j/89018206550 (ID: 89018206550)" };
    const prep = { title: "Board sync", start: "", summary: "Get a yes", tier: "", briefNote: "", sections: [], links: [] };
    const el = document.createElement("div");
    const EventPopover = calendarWidget.popover!;
    await act(async () => {
      createRoot(el).render(<EventPopover data={{ event: zoomEvent, day: "2026-11-04", prep }} close={vi.fn()} />);
    });
    expect(el.querySelector(".cal-notes")).toBeNull();
    await act(async () => el.querySelector<HTMLButtonElement>(".cal-join")!.click());
    expect(invoke).toHaveBeenCalledWith("open_external", { url: "https://us02web.zoom.us/j/89018206550" });
  });

  it("opens inline Todoist task links natively after lowering Talos, and leaves other links alone", async () => {
    vi.mocked(invoke).mockResolvedValue(undefined);
    const prep = {
      title: "1-on-1 JP & Ben",
      start: "",
      tier: "1:1",
      sections: [
        {
          heading: "To check in on",
          items: [
            "**Past due (Dec 27):** [Review RM Cyber](https://app.todoist.com/app/task/6jH24m66v2x52qmG) (you)",
            "Read the [RFC](https://example.com/rfc)",
          ],
        },
      ],
      links: [],
    };
    const el = document.createElement("div");
    const close = vi.fn();
    const EventPopover = calendarWidget.popover!;
    await act(async () => {
      createRoot(el).render(<EventPopover data={{ event, day: "2026-12-30", prep }} close={close} />);
    });
    const [todoistLink, rfcLink] = el.querySelectorAll<HTMLAnchorElement>(".cal-prep-details a");
    await act(async () => {
      todoistLink.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ["lower"],
      ["open_external", { url: "todoist://task?id=6jH24m66v2x52qmG" }],
    ]);
    expect(close).toHaveBeenCalledTimes(1);

    vi.mocked(invoke).mockClear();
    await act(async () => {
      rfcLink.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(vi.mocked(invoke).mock.calls).toEqual([["open_external", { url: "https://example.com/rfc" }]]);
    expect(close).toHaveBeenCalledTimes(2);
  });
});
