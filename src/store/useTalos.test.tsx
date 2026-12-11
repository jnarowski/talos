// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TalosState } from "../layout/profiles";
import { useTalos } from "./useTalos";

const invoke = vi.fn();
vi.mock("@tauri-apps/api/core", () => ({ invoke: (cmd: string, args?: unknown) => invoke(cmd, args) }));
vi.mock("../sdk/events", () => ({ subscribe: () => () => {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const base: TalosState = { version: 1, widgets: {}, profiles: {} };
const snap = (rev: number, state: TalosState) => ({ rev, json: JSON.stringify(state) });

let hook: ReturnType<typeof useTalos>;
function Probe() {
  hook = useTalos();
  return null;
}

async function mount(onSet: (json: string, baseRev: number) => Promise<number>, newer?: TalosState) {
  invoke.mockImplementation((cmd: string, args?: { json: string; baseRev: number }) => {
    if (cmd === "get_displays") return Promise.resolve([{ uuid: "D", main: true, x: 0, y: 0, w: 100, h: 100 }]);
    if (cmd === "get_state") return Promise.resolve(newer && invoke.mock.calls.some(([c]) => c === "set_state") ? snap(2, newer) : snap(1, base));
    if (cmd === "set_state") return onSet(args!.json, args!.baseRev);
    return Promise.resolve();
  });
  const el = document.body.appendChild(document.createElement("div"));
  await act(async () => createRoot(el).render(<Probe />));
}

const named = (name: string) => (s: TalosState): TalosState => ({ ...s, widgets: { ...s.widgets, [name]: { id: name, type: "note", title: name, config: {} } } });

beforeEach(() => invoke.mockReset());

describe("useTalos update()", () => {
  it("re-applies the change to newer state after a conflict", async () => {
    const other = named("theirs")(base);
    const writes: string[] = [];
    await mount((json, baseRev) => {
      writes.push(json);
      return baseRev === 1 ? Promise.reject("conflict") : Promise.resolve(3);
    }, other);
    await act(() => hook.update(named("mine")));
    expect(writes).toHaveLength(2);
    expect(Object.keys(hook.state!.widgets).sort()).toEqual(["mine", "theirs"]);
  });

  it("puts the saved state back when the write fails", async () => {
    await mount(() => Promise.reject("disk full"));
    await act(() => hook.update(named("mine")));
    expect(hook.state!.widgets).toEqual({});
    expect(hook.error).toBe("disk full");
  });
});
