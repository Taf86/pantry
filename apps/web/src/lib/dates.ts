/** What a cell shows when there is no date to show. */
export const NO_DATE = "—";

const dateTimeFormats = new Map<string, Intl.DateTimeFormat>();

const dateTimeFormat = (locale: string): Intl.DateTimeFormat => {
  const cached = dateTimeFormats.get(locale);
  if (cached) return cached;

  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  dateTimeFormats.set(locale, format);
  return format;
};

export const formatDateTime = (
  value: string | Date | null | undefined,
  locale: string,
): string =>
  value === null || value === undefined
    ? NO_DATE
    : dateTimeFormat(locale).format(new Date(value));

const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

const relativeFormat = (locale: string): Intl.RelativeTimeFormat => {
  const cached = relativeFormats.get(locale);
  if (cached) return cached;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" });
  relativeFormats.set(locale, format);
  return format;
};

const MINUTE_MS = 60_000;

/** "3 minutes ago", down to "now", up to hours: enough for a shopping trip. */
export const formatRelative = (
  value: string | Date,
  locale: string,
  now: number = Date.now(),
): string => {
  const minutes = Math.round((new Date(value).getTime() - now) / MINUTE_MS);
  const format = relativeFormat(locale);
  if (Math.abs(minutes) < 60)
    return format.format(Math.min(minutes, 0), "minute");
  const hours = Math.round(minutes / 60);
  if (Math.abs(hours) < 24) return format.format(hours, "hour");
  return format.format(Math.round(hours / 24), "day");
};

const timeFormats = new Map<string, Intl.DateTimeFormat>();

export const formatTime = (value: string | Date, locale: string): string => {
  let format = timeFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, { timeStyle: "short" });
    timeFormats.set(locale, format);
  }
  return format.format(new Date(value));
};
