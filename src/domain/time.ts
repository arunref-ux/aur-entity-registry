import type { IsoTimestamp } from "./models";

export const DEFAULT_TIMEZONE = "Asia/Kolkata";
const IST_OFFSET_MINUTES = 330;

export function toMillis(value: IsoTimestamp): number {
  const ms = Date.parse(value);
  if (Number.isNaN(ms) || !/(Z|[+-]\d{2}:\d{2})$/.test(value))
    throw new RangeError(`"${value}" is not a timestamp with an explicit timezone offset.`);
  return ms;
}

export const formatDateTime = (value: IsoTimestamp): string =>
  new Intl.DateTimeFormat("en-IN", {
    timeZone: DEFAULT_TIMEZONE,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(new Date(value));

/** Value for a datetime-local input, expressed as Asia/Kolkata wall-clock time. */
export const toLocalInput = (value: IsoTimestamp): string =>
  new Date(toMillis(value) + IST_OFFSET_MINUTES * 60_000).toISOString().slice(0, 16);

export const fromLocalInput = (value: string): IsoTimestamp => `${value.slice(0, 16)}:00+05:30`;
