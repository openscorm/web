// ISO 8601 rendering in the viewer's local timezone (decided 2026-07-14).
// "11/5/2025" is ambiguous across locales, and the toLocale* functions render
// differently per browser, so the same row could read differently for two
// operators. Explicit padding rather than the en-CA locale trick: that output
// is a browser quirk, not a contract.

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** "2025-11-05" in local time, or "Never" for null. */
export function formatDate(value: string | null): string {
  if (!value) return "Never";
  const d = new Date(value);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** "2025-11-05 14:32" in local 24-hour time, or "Never" for null. */
export function formatDateTime(value: string | null): string {
  if (!value) return "Never";
  const d = new Date(value);
  return `${formatDate(value)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** "14:32:07" in local 24-hour time. */
export function formatTime(value: string): string {
  const d = new Date(value);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** Whole calendar days between a moment and today, both in local time. */
export function daysAgo(value: string): number {
  const then = new Date(value);
  const now = new Date();
  const thenDay = Date.UTC(then.getFullYear(), then.getMonth(), then.getDate());
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((today - thenDay) / 86_400_000);
}

/** How long ago a moment was, as a short note beside its date: "today",
 * "yesterday" or "12 days ago". */
export function dayNote(value: string): string {
  const days = daysAgo(value);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  return `${days} days ago`;
}

/** "2025-11-05 14:32" in UTC 24-hour time, for figures counted by UTC day.
 * The caller adds the "UTC" label. */
export function formatDateTimeUtc(value: string): string {
  const d = new Date(value);
  return (
    `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
    `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  );
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** The short weekday of an ISO calendar date such as "2025-11-05", which
 * names a day rather than a moment, so no timezone applies. */
export function weekdayOf(isoDate: string): string {
  return WEEKDAYS[new Date(`${isoDate}T00:00:00Z`).getUTCDay()];
}
