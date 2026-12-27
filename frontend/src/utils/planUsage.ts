import type { UsageWindow } from '@/types/usage.types';

// Poll often while an agent turn is burning usage, rarely otherwise.
export const USAGE_POLL_ACTIVE_MS = 2 * 60_000;
export const USAGE_POLL_IDLE_MS = 60 * 60_000;
// Refetch a little after a window resets so the gateway has rolled it over.
export const USAGE_RESET_GRACE_MS = 15_000;
// Past the server's manual-refresh throttle and the gateway's metering lag.
export const USAGE_AFTER_TURN_DELAY_MS = 15_000;

export type UsageTone = 'normal' | 'warning' | 'danger';

export function usagePollInterval(working: boolean): number {
  return working ? USAGE_POLL_ACTIVE_MS : USAGE_POLL_IDLE_MS;
}

// The window's names by its length: short for the composer and account
// rows ("5h", "wk"), long for the usage card ("5-hour limit"). A model's own
// window is named after the model.
export function windowLabels(seconds: number, name?: string): { short: string; long: string } {
  if (name === 'fable') return { short: 'Fable', long: 'Fable weekly limit' };
  const hours = Math.round(seconds / 3600);
  if (hours === 5) return { short: '5h', long: '5-hour limit' };
  if (hours === 24 * 7) return { short: 'wk', long: 'Weekly limit' };
  if (hours >= 24 * 28 && hours <= 24 * 31) return { short: 'mo', long: 'Monthly limit' };
  if (hours >= 24 && hours % 24 === 0)
    return { short: `${hours / 24}d`, long: `${hours / 24}-day limit` };
  if (hours >= 1) return { short: `${hours}h`, long: `${hours}-hour limit` };
  return { short: 'Limit', long: 'Usage limit' };
}

export function usageTone(usedPercent: number): UsageTone {
  if (usedPercent >= 90) return 'danger';
  if (usedPercent >= 75) return 'warning';
  return 'normal';
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

export function resetAtMs(window: UsageWindow | null): number | null {
  if (!window?.resets_at) return null;
  const ms = Date.parse(window.resets_at);
  return Number.isNaN(ms) ? null : ms;
}

// "48m", "3h 54m", "6d 7h"; floors so it never overstates the wait.
export function formatResetIn(ms: number): string {
  if (ms <= 0) return 'now';
  const totalMins = Math.floor(ms / 60_000);
  if (totalMins < 1) return '<1m';
  if (totalMins < 60) return `${totalMins}m`;
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return remHours > 0 ? `${days}d ${remHours}h` : `${days}d`;
  }
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

// Tells apart windows of the same length (the plan's week and Fable's).
export function windowKey(window: UsageWindow): string {
  return `${window.name ?? 'plan'}-${window.window_seconds}`;
}

// Earliest reset still ahead, so the meter can refetch once it rolls over.
export function nextResetMs(
  windows: Array<UsageWindow | null>,
  now: number = Date.now(),
): number | null {
  let next: number | null = null;
  for (const window of windows) {
    const at = resetAtMs(window);
    if (at != null && at > now && (next == null || at < next)) next = at;
  }
  return next;
}

// Percent used and left, and time to reset for one window, as of `now`.
export function summarizeWindow(window: UsageWindow, now: number) {
  const resetAt = resetAtMs(window);
  // The window rolled over since the last fetch; a refetch is already scheduled.
  const rolledOver = resetAt != null && resetAt <= now;
  const used = rolledOver ? 0 : clampPercent(window.used_percent);
  const resetIn = resetAt != null && !rolledOver ? resetAt - now : null;
  const resetLabel = resetIn != null ? formatResetIn(resetIn) : null;
  // Of the rounded use, so the two always add up to 100.
  const left = 100 - Math.round(used);
  return { used, left, rolledOver, resetIn, resetLabel, tone: usageTone(used) };
}

// The window that paces a week of work: the plan's weekly limit, or the
// longest one of a plan without it. Limits shorter than a day come and go.
export function mainWindow(windows: UsageWindow[]): UsageWindow | null {
  const DAY = 24 * 3600;
  const plan = windows.filter((w) => !w.name && w.window_seconds >= DAY);
  return (
    plan.find((w) => w.window_seconds === 7 * DAY) ??
    plan.sort((a, b) => b.window_seconds - a.window_seconds)[0] ??
    null
  );
}
