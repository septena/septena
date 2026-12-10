/**
 * The quiet time label of a scheduled slot: `14:00–15:00`, or `14:00` with no
 * duration (`TaskTimeSlot.format` on Apple, `taskRow.time`). 24-hour clock.
 */
export function timeSlotLabel(startTime?: string | null, durationMinutes?: number | null): string | null {
  const m = /^(\d{2}):(\d{2})$/.exec(startTime ?? "");
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  const start = `${pad(h)}:${pad(min)}`;
  if (durationMinutes == null || durationMinutes < 5) return start;
  const total = (h * 60 + min + durationMinutes) % (24 * 60);
  return `${start}\u2013${pad(Math.floor(total / 60))}:${pad(total % 60)}`;
}
