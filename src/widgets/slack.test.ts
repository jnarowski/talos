import { beforeEach, describe, expect, it, vi } from "vitest";
import { httpJson } from "../sdk/http";
import { startSlackFocus, stopSlackFocus } from "./slack";

vi.mock("../sdk/http", () => ({ httpJson: vi.fn() }));
const http = vi.mocked(httpJson);
const calls = () => http.mock.calls.map(([url, opts]) => [url.replace("https://slack.com/api/", ""), opts?.body]);

describe("Slack focus", () => {
  beforeEach(() => {
    http.mockReset();
    http.mockResolvedValue({ ok: true });
  });

  it("sets a status and snoozes notifications until the session ends", async () => {
    await startSlackFocus(1_000_000 + 25 * 60_000, 1_000_000);
    expect(calls()).toEqual([
      ["users.profile.set", JSON.stringify({ profile: { status_text: "Focusing", status_emoji: ":dart:", status_expiration: 2500 } })],
      ["dnd.setSnooze", "num_minutes=25"],
    ]);
    expect(http.mock.calls[0][1]?.headers?.Authorization).toBe("Bearer env:SLACK_USER_TOKEN");
  });

  it("clears the status and ends the snooze", async () => {
    await stopSlackFocus();
    expect(calls()).toEqual([
      ["users.profile.set", JSON.stringify({ profile: { status_text: "", status_emoji: "", status_expiration: 0 } })],
      ["dnd.endSnooze", ""],
    ]);
  });

  it("doesn't mind a snooze that already ended", async () => {
    http.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, error: "snooze_not_active" });
    await expect(stopSlackFocus()).resolves.toBeUndefined();
  });

  it("reports Slack's error", async () => {
    http.mockResolvedValueOnce({ ok: false, error: "missing_scope" });
    await expect(startSlackFocus(2_000_000, 1_000_000)).rejects.toThrow("users.profile.set: missing_scope");
  });
});
