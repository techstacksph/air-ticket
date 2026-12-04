/**
 * Pure duration helpers, safe in both Server and Client Components.
 */

/** Milliseconds an entry covers; a running entry is measured up to `now`. */
export function entryDurationMs(
  entry: { started_at: string; ended_at: string | null },
  now: number = Date.now(),
): number {
  const start = new Date(entry.started_at).getTime();
  const end = entry.ended_at ? new Date(entry.ended_at).getTime() : now;
  return Math.max(0, end - start);
}

/** Sum of every entry's duration, running ones included. */
export function totalDurationMs(
  entries: readonly { started_at: string; ended_at: string | null }[],
  now: number = Date.now(),
): number {
  return entries.reduce((sum, entry) => sum + entryDurationMs(entry, now), 0);
}

/** Compact human form for totals and lists: "2h 05m", "12m", "<1m". */
export function formatDuration(ms: number): string {
  const totalMinutes = Math.floor(ms / 60_000);
  if (totalMinutes < 1) return "<1m";
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
}

/** Stopwatch form for a running timer: "0:04:09", "12:30:00". */
export function formatClock(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

/** A summary's live total: stopped time plus every running timer so far. */
export function summaryDurationMs(
  summary: { loggedMs: number; runningSince: readonly string[] },
  now: number = Date.now(),
): number {
  return summary.runningSince.reduce(
    (sum, start) => sum + Math.max(0, now - new Date(start).getTime()),
    summary.loggedMs,
  );
}
