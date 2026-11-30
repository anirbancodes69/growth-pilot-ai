/** Money is integer micro-dollars (docs/COST_MODEL.md); shown exactly, never rounded. */
export function formatMicros(micros: string): string {
  const value = BigInt(micros);
  const whole = (value / 1_000_000n).toLocaleString('en-US');
  const fraction = (value % 1_000_000n)
    .toString()
    .padStart(6, '0')
    .replace(/0{1,4}$/, '');
  return `$${whole}.${fraction}`;
}

/** Parses a dollar amount typed by a person; undefined when it is not one. */
export function parseDollars(text: string): string | undefined {
  const match = /^(\d{1,11})(?:\.(\d{1,6}))?$/.exec(text.trim());
  if (!match) return undefined;
  const [, whole = '0', fraction = ''] = match;
  return (BigInt(whole) * 1_000_000n + BigInt(fraction.padEnd(6, '0'))).toString();
}

/** Times are shown in UTC so that people in different places read the same value. */
export function formatTime(iso: string | null): string {
  return iso ? `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC` : '—';
}

export function formatMs(ms: number | null): string {
  if (ms === null) return '—';
  if (ms < 1_000) return `${String(Math.round(ms))} ms`;
  if (ms < 120_000) return `${(ms / 1_000).toFixed(1)} s`;
  return `${String(Math.round(ms / 60_000))} min`;
}

export function formatDuration(from: string, to: string | null): string {
  return to ? formatMs(Date.parse(to) - Date.parse(from)) : '—';
}

export const formatCount = (value: number): string => value.toLocaleString('en-US');

export const formatShare = (share: number | null): string =>
  share === null ? '—' : `${String(Math.round(share * 100))}%`;

/** The end of a UUIDv7 differs between records made together; the start does not. */
export const shortId = (id: string): string => id.slice(-8);
