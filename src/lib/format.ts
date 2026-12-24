const time = (d: Date) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (d: Date) => Math.round((startOfDay(new Date()) - startOfDay(d)) / 86_400_000);

export const clock = (ms: number) => time(new Date(ms));

export function dayLabel(ms: number) {
  const d = new Date(ms);
  const ago = daysAgo(d);
  if (ago <= 0) return 'Today';
  if (ago === 1) return 'Yesterday';
  if (ago < 7) return d.toLocaleDateString([], { weekday: 'long' });
  return d.toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Time for today, otherwise the day. */
export const shortWhen = (ms: number) => (dayLabel(ms) === 'Today' ? clock(ms) : dayLabel(ms));

/** "Today, 4:40 PM" */
export const fullWhen = (ms: number) => `${dayLabel(ms)}, ${clock(ms)}`;

export function lastSeen(ms: number) {
  const label = dayLabel(ms);
  return `last seen ${label === 'Today' || label === 'Yesterday' ? `${label.toLowerCase()} at ${clock(ms)}` : label}`;
}

export function duration(ms: number) {
  const s = Math.max(0, Math.round(ms / 1000));
  const pad = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  return h ? `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}

export function fileSize(bytes: number | null) {
  if (!bytes) return '';
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
