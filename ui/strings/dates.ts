// Dates and relative times in the app's language (17 "UI strings"). A
// calendar date (`startDate`, `dueDate`) is `YYYY-MM-DD` with no time or time
// zone, so it is read as that day in the viewer's time zone.

export type DateInput = Date | string;

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** The language of every string of the app, so its dates and numbers match them. */
export const LOCALE = "en";

export function toDate(value: DateInput): Date {
  if (value instanceof Date) return value;
  const day = CALENDAR_DATE.exec(value);
  if (day) return new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
  return new Date(value);
}

function dayFormat(showYear: boolean, locale?: string) {
  return new Intl.DateTimeFormat(locale ?? LOCALE, {
    month: "short",
    day: "numeric",
    year: showYear ? "numeric" : undefined,
  });
}

/** "Dec 4", or "Dec 4, 2027" outside the current year. */
export function formatDate(
  value: DateInput,
  now = new Date(),
  locale?: string,
): string {
  const date = toDate(value);
  return dayFormat(date.getFullYear() !== now.getFullYear(), locale).format(
    date,
  );
}

/** "Dec 4", or "Dec 4, 2027" when the day is more than half a year from `today`. */
export function formatNearDate(
  value: DateInput,
  today: DateInput,
  locale?: string,
): string {
  const date = toDate(value);
  const days = Math.abs(date.getTime() - toDate(today).getTime()) / 86_400_000;
  return dayFormat(days > 183, locale).format(date);
}

/** "Dec 4, 2026, 4:12 PM". */
export function formatDateTime(value: Date | string, locale?: string): string {
  return new Intl.DateTimeFormat(locale ?? LOCALE, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

/** "Fri, Dec 4, 2026": the weekday and the year are always shown. */
export function formatLongDate(value: DateInput, locale?: string): string {
  return new Intl.DateTimeFormat(locale ?? LOCALE, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(toDate(value));
}

/** "December 2026". */
export function formatMonth(value: DateInput, locale?: string): string {
  return new Intl.DateTimeFormat(locale ?? LOCALE, {
    month: "long",
    year: "numeric",
  }).format(toDate(value));
}

/** "Fri". */
export function formatWeekday(value: DateInput, locale?: string): string {
  return new Intl.DateTimeFormat(locale ?? LOCALE, {
    weekday: "short",
  }).format(toDate(value));
}

/** "Dec 4 – 18", "Dec 28, 2026 – Jan 3, 2027". */
export function formatRange(
  start: DateInput,
  end: DateInput,
  now = new Date(),
  locale?: string,
): string {
  const from = toDate(start);
  const to = toDate(end);
  const showYear =
    from.getFullYear() !== to.getFullYear() ||
    from.getFullYear() !== now.getFullYear();
  return dayFormat(showYear, locale).formatRange(from, to);
}

const UNITS = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
  ["second", 1],
] as const;

const relativeFormats = new Map<string, Intl.RelativeTimeFormat>();

/** Made once: a list asks for each of its rows at every step of a scroll. */
function relativeFormat(locale: string): Intl.RelativeTimeFormat {
  const known = relativeFormats.get(locale);
  if (known) return known;
  const format = new Intl.RelativeTimeFormat(locale, {
    numeric: "auto",
    style: "narrow",
  });
  relativeFormats.set(locale, format);
  return format;
}

/** "2h ago", "in 3d", "now": the largest whole unit between `value` and `now`. */
export function formatRelative(
  value: DateInput,
  now = new Date(),
  locale?: string,
): string {
  const seconds = Math.round((toDate(value).getTime() - now.getTime()) / 1000);
  const format = relativeFormat(locale ?? LOCALE);
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size || unit === "second") {
      return format.format(Math.trunc(seconds / size), unit);
    }
  }
  return format.format(0, "second");
}

/** "today", "tomorrow", "in 3 days": the calendar day of `value` from `now`. */
export function formatRelativeDay(
  value: DateInput,
  now = new Date(),
  locale?: string,
): string {
  const day = (date: Date) =>
    Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  return new Intl.RelativeTimeFormat(locale ?? LOCALE, {
    numeric: "auto",
  }).format((day(toDate(value)) - day(now)) / (24 * 3600 * 1000), "day");
}

/** "4:12 PM". */
export function formatTime(value: DateInput, locale?: string): string {
  return new Intl.DateTimeFormat(locale ?? LOCALE, {
    timeStyle: "short",
  }).format(toDate(value));
}

const ELAPSED_UNITS = [
  ["day", 24 * 60],
  ["hour", 60],
  ["minute", 1],
] as const;

/** "12m", "1h 34m", "2d 3h": the time since `start`, in its largest unit and the next one down; null under a minute. */
export function formatElapsed(
  start: DateInput,
  now = new Date(),
  locale?: string,
): string | null {
  const minutes = Math.floor(
    (now.getTime() - toDate(start).getTime()) / 60_000,
  );
  const largest = ELAPSED_UNITS.findIndex(([, size]) => minutes >= size);
  if (largest < 0) return null;
  let left = minutes;
  return ELAPSED_UNITS.slice(largest, largest + 2)
    .flatMap(([unit, size]) => {
      const count = Math.floor(left / size);
      left -= count * size;
      if (count === 0) return [];
      return new Intl.NumberFormat(locale ?? LOCALE, {
        style: "unit",
        unit,
        unitDisplay: "narrow",
      }).format(count);
    })
    .join(" ");
}
