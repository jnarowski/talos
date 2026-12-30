// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { healthchecksWidget } from "./HealthchecksWidget";
import { type Check, compactHeadline, fetchChecks, fit, headline, problemDetail, summarize } from "./healthchecks";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ emit: vi.fn(), listen: vi.fn(async () => () => {}) }));
vi.mock("../sdk/visibility", () => ({ useCanvasVisible: () => true }));
vi.mock("./healthchecks", async (orig) => ({ ...(await orig<object>()), fetchChecks: vi.fn() }));

const check = (over: Partial<Check> = {}): Check => ({
  name: "daily-brief",
  slug: "daily-brief",
  desc: "",
  status: "up",
  started: false,
  last_ping: new Date(Date.now() - 2 * 3_600_000).toISOString(),
  next_ping: new Date(Date.now() + 5 * 3_600_000).toISOString(),
  schedule: "30 7 * * *",
  ...over,
});

async function render() {
  const el = document.createElement("div");
  const setAttention = vi.fn();
  const Widget = healthchecksWidget.component;
  await act(async () => {
    createRoot(el).render(<Widget config={{}} setConfig={vi.fn()} setAttention={setAttention} setTitle={vi.fn()} />);
  });
  await act(async () => void (await new Promise((r) => setTimeout(r, 10))));
  return { el, setAttention };
}

describe("summarize", () => {
  it("is ok when nothing is down or late", () => {
    expect(summarize([check(), check({ name: "x", status: "new" })])).toEqual({ attention: "ok", message: "1 of 2 up" });
  });
  it("warns on grace and alerts on down", () => {
    expect(summarize([check({ status: "grace" })]).attention).toBe("warn");
    expect(summarize([check({ status: "grace" }), check({ name: "b", status: "down" })])).toEqual({
      attention: "alert",
      message: "Down: b",
    });
  });
});

describe("headline", () => {
  it("counts up checks when green, problems otherwise", () => {
    expect(headline([check(), check({ name: "b" })], true)).toBe("All 2 up");
    expect(headline([check(), check({ name: "b" }), check({ name: "c", status: "new" })])).toBe("All 2 checks up");
    expect(headline([check({ status: "down" }), check({ name: "b", status: "grace" }), check({ name: "c" })])).toBe(
      "1 down · 1 late",
    );
  });
});

describe("problemDetail", () => {
  it("shows the last ping and when the missed ping was due", () => {
    const now = new Date("2026-11-25T18:00:00");
    const c = check({ last_ping: new Date("2026-11-24T16:00:00").toISOString(), next_ping: new Date("2026-11-25T07:30:00").toISOString() });
    expect(problemDetail(c, now)).toBe("last ping 26h ago · expected 7:30 AM");
    expect(problemDetail(check({ last_ping: null, next_ping: null }), now)).toBe("never pinged");
  });
});

describe("fit", () => {
  it("shows healthy checks as cards, then names, then dots, then only the headline as it shrinks", () => {
    expect(fit(416, 184, 0, 6)).toMatchObject({ compact: false, rest: "cards", columns: 2 });
    expect(fit(260, 110, 0, 6)).toMatchObject({ compact: false, rest: "names" });
    expect(fit(260, 80, 0, 6)).toMatchObject({ compact: false, rest: "dots" });
    expect(fit(336, 40, 0, 6)).toMatchObject({ compact: true });
  });
  it("keeps a failing check's detail before healthy names, and its row before healthy dots", () => {
    expect(fit(260, 124, 1, 6)).toMatchObject({ detail: true, rest: "dots" });
    expect(fit(260, 100, 1, 6)).toMatchObject({ detail: false, rest: "dots" });
    expect(fit(260, 80, 1, 6)).toMatchObject({ compact: false, detail: false, rest: "none" });
    expect(fit(260, 40, 1, 6)).toMatchObject({ compact: true });
  });
  it("puts cards in one column when narrow and more columns when wide", () => {
    expect(fit(160, 400, 0, 4).columns).toBe(1);
    expect(fit(600, 400, 0, 4).columns).toBe(4);
  });
});

describe("compactHeadline", () => {
  it("names what's failing", () => {
    expect(compactHeadline([check(), check({ name: "b" })])).toBe("All 2 checks up");
    expect(compactHeadline([check(), check({ name: "b", status: "down" })])).toBe("b down");
    expect(compactHeadline([check({ name: "a", status: "grace" }), check({ name: "b", status: "down" })])).toBe("1 down · 1 late: b, a");
  });
});

describe("HealthchecksWidget", () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.restoreAllMocks());

  it("shrinks to one line that names the failing check", async () => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(260);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
    vi.mocked(fetchChecks).mockResolvedValue([check(), check({ name: "weekly-recap", status: "down" })]);
    const { el } = await render();
    expect(el.querySelector(".healthchecks-summary")?.textContent).toBe("weekly-recap down");
    expect(el.querySelector(".healthchecks-problem, .healthchecks-cards, .healthchecks-toggle")).toBeNull();
  });

  it("expands failing checks and collapses the rest to cards", async () => {
    vi.mocked(fetchChecks).mockResolvedValue([check(), check({ name: "weekly-recap", status: "down" })]);
    const { el, setAttention } = await render();
    expect(el.querySelector(".healthchecks-summary")?.textContent).toBe("1 down");
    expect([...el.querySelectorAll(".healthchecks-problem")].map((r) => r.textContent?.slice(0, 16))).toEqual(["weekly-recapDown"]);
    expect([...el.querySelectorAll(".healthchecks-card")].map((c) => c.textContent)).toEqual(["daily-brief"]);
    expect(el.querySelector(".healthchecks-toggle")?.textContent).toBe("1 up");
    expect(setAttention).toHaveBeenLastCalledWith("alert", "Down: weekly-recap");
  });

  it("shows only the headline and cards when everything is up", async () => {
    vi.mocked(fetchChecks).mockResolvedValue([check(), check({ name: "b" })]);
    const { el, setAttention } = await render();
    expect(el.querySelector(".healthchecks-summary")?.textContent).toBe("All 2 checks up");
    expect(el.querySelector(".healthchecks-problem")).toBeNull();
    expect(el.querySelector(".healthchecks-cards")?.textContent).toBe("bdaily-brief");
    expect(setAttention).toHaveBeenLastCalledWith("ok", "2 of 2 up");
  });

  it("expands the cards into a list with timings", async () => {
    vi.mocked(fetchChecks).mockResolvedValue([check()]);
    const { el } = await render();
    expect(el.querySelector(".healthchecks-list")).toBeNull();
    await act(async () => void el.querySelector(".healthchecks-cards")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    expect(el.querySelector(".healthchecks-row")?.textContent).toBe("daily-brief2h ago · next in 5h");
  });
});
