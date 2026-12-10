/** Max wait between retries after repeated failures. */
export const MAX_BACKOFF_SEC = 600;

/** Delay before the next fetch: the normal interval, doubling per consecutive failure (capped). */
export function nextDelaySec(intervalSec: number, failures: number): number {
  if (failures <= 0) return intervalSec;
  return Math.min(MAX_BACKOFF_SEC, Math.max(intervalSec, 15) * 2 ** (failures - 1));
}

/** Data is stale once it's older than 3 refresh intervals (or never loaded). */
export function isStale(updatedAt: number | null, intervalSec: number, now: number): boolean {
  return updatedAt === null || now - updatedAt > intervalSec * 3 * 1000;
}

export function ago(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  return h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`;
}
