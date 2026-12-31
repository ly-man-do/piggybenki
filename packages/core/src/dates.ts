/** Calendar dates are plain `YYYY-MM-DD` strings, so they sort and compare correctly and carry no time zone. */
export type ISODate = string;

const DAY_MS = 86_400_000;

export function isISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

const toMs = (date: ISODate) => Date.parse(`${date}T00:00:00Z`);
const fromMs = (ms: number): ISODate => new Date(ms).toISOString().slice(0, 10);

export const addDays = (date: ISODate, days: number): ISODate => fromMs(toMs(date) + days * DAY_MS);
export const daysBetween = (from: ISODate, to: ISODate): number => Math.round((toMs(to) - toMs(from)) / DAY_MS);
/** 0 is Sunday. */
export const weekdayOf = (date: ISODate): number => new Date(toMs(date)).getUTCDay();
export const yearOf = (date: ISODate): number => Number(date.slice(0, 4));
export const monthOf = (date: ISODate): number => Number(date.slice(5, 7));
export const daysInMonth = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Builds a date, moving a day past the end of the month back to its last day. */
export function dateInMonth(year: number, month: number, day: number): ISODate {
  const d = Math.min(day, daysInMonth(year, month));
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Adds months to the first of a month, or to any date, keeping within the shorter month. */
export function addMonths(date: ISODate, months: number): ISODate {
  const index = yearOf(date) * 12 + monthOf(date) - 1 + months;
  return dateInMonth(Math.floor(index / 12), (index % 12) + 1, Number(date.slice(8)));
}

export const minDate = (a: ISODate, b: ISODate): ISODate => (a < b ? a : b);
export const maxDate = (a: ISODate, b: ISODate): ISODate => (a > b ? a : b);

export function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Today's date as seen in a time zone. */
export function todayIn(timeZone: string, now: Date = new Date()): ISODate {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function nthWeekday(year: number, month: number, weekday: number, n: number): ISODate {
  const first = dateInMonth(year, month, 1);
  return addDays(first, ((weekday - weekdayOf(first) + 7) % 7) + (n - 1) * 7);
}

/** US Federal Reserve bank holidays. A Sunday holiday is observed on Monday; a Saturday one is not moved. */
export function bankHolidays(year: number): Set<ISODate> {
  const fixed = [[1, 1], [6, 19], [7, 4], [11, 11], [12, 25]].map(([m, d]) => {
    const date = dateInMonth(year, m!, d!);
    return weekdayOf(date) === 0 ? addDays(date, 1) : date;
  });
  const lastMonday = (() => {
    const last = dateInMonth(year, 5, 31);
    return addDays(last, -((weekdayOf(last) + 6) % 7));
  })();
  return new Set([
    ...fixed,
    nthWeekday(year, 1, 1, 3), // Martin Luther King Jr. Day
    nthWeekday(year, 2, 1, 3), // Presidents' Day
    lastMonday, // Memorial Day
    nthWeekday(year, 9, 1, 1), // Labor Day
    nthWeekday(year, 10, 1, 2), // Columbus Day
    nthWeekday(year, 11, 4, 4), // Thanksgiving
  ]);
}

export function isBankDay(date: ISODate): boolean {
  const day = weekdayOf(date);
  return day !== 0 && day !== 6 && !bankHolidays(yearOf(date)).has(date);
}
