import { httpJson } from "../sdk/http";

// Mirrors a focus session in Slack: a status and Do Not Disturb that both lapse at the session's end,
// so Slack clears them itself if Talos isn't running then. Needs a user token (xoxp-) with
// users.profile:write and dnd:write as SLACK_USER_TOKEN in ~/.config/talos/.env.

const API = "https://slack.com/api";
const AUTH = "Bearer env:SLACK_USER_TOKEN";

/** Slack answers 200 with `ok: false` on failure. */
async function call(method: string, body: string, contentType: string): Promise<void> {
  const res = await httpJson<{ ok: boolean; error?: string }>(`${API}/${method}`, {
    method: "POST",
    headers: { Authorization: AUTH, "Content-Type": contentType },
    body,
  });
  if (!res.ok) throw new Error(`${method}: ${res.error ?? "failed"}`);
}

const setStatus = (text: string, emoji: string, expiresAtMs: number) =>
  call(
    "users.profile.set",
    JSON.stringify({ profile: { status_text: text, status_emoji: emoji, status_expiration: Math.ceil(expiresAtMs / 1000) } }),
    "application/json; charset=utf-8",
  );

const form = "application/x-www-form-urlencoded";

export async function startSlackFocus(endsAtMs: number, now: number): Promise<void> {
  await setStatus("Focusing", ":dart:", endsAtMs);
  await call("dnd.setSnooze", `num_minutes=${Math.max(1, Math.ceil((endsAtMs - now) / 60_000))}`, form);
}

export async function stopSlackFocus(): Promise<void> {
  await setStatus("", "", 0);
  // Fails with snooze_not_active if it already lapsed or was ended in Slack; that's the goal anyway.
  await call("dnd.endSnooze", "", form).catch((e) => {
    if (!String(e).includes("snooze_not_active")) throw e;
  });
}
