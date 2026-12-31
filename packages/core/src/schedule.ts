import { addDays, dateInMonth, daysBetween, isBankDay, maxDate, minDate, monthOf, weekdayOf, yearOf, type ISODate } from "./dates.ts";

export const SCHEDULE_TYPES = ["weekly", "biweekly", "semimonthly", "monthly", "quarterly", "semiannual", "yearly", "custom", "irregular"] as const;
export type ScheduleType = (typeof SCHEDULE_TYPES)[number];

export const INCOME_KINDS = ["paycheck", "business", "investment", "rental", "benefits", "other"] as const;
export type IncomeKind = (typeof INCOME_KINDS)[number];

/** Months between payments, for schedules that count from a known date. */
const EVERY = { quarterly: 3, semiannual: 6, yearly: 12 } as const;

export const WEEKEND_RULES = ["earlier", "later", "none"] as const;
export type WeekendRule = (typeof WEEKEND_RULES)[number];

export type Cadence =
  | { type: "weekly"; weekday: number }
  | { type: "biweekly"; anchorDate: ISODate }
  | { type: "semimonthly"; day1: number; day2: number }
  | { type: "monthly"; day: number }
  | { type: keyof typeof EVERY; anchorDate: ISODate }
  | { type: "custom"; dates: ISODate[] }
  /** No pattern. Payments are added by hand as they come. */
  | { type: "irregular" };

export interface PayDate {
  /** The date the schedule calls for. Identifies the check even if its real date is edited. */
  scheduled: ISODate;
  /** The date after the weekend and holiday rule. */
  date: ISODate;
}

export function applyWeekendRule(date: ISODate, rule: WeekendRule): ISODate {
  if (rule === "none") return date;
  let result = date;
  while (!isBankDay(result)) result = addDays(result, rule === "earlier" ? -1 : 1);
  return result;
}

/** Every pay date whose scheduled date falls in the range, both ends included. */
export function payDates(cadence: Cadence, rule: WeekendRule, from: ISODate, to: ISODate): PayDate[] {
  if (from > to) return [];
  const scheduled: ISODate[] = [];
  switch (cadence.type) {
    case "weekly":
    case "biweekly": {
      const step = cadence.type === "weekly" ? 7 : 14;
      const offset =
        cadence.type === "weekly"
          ? (cadence.weekday - weekdayOf(from) + 7) % 7
          : ((daysBetween(from, cadence.anchorDate) % 14) + 14) % 14;
      for (let d = addDays(from, offset); d <= to; d = addDays(d, step)) scheduled.push(d);
      break;
    }
    case "semimonthly":
    case "monthly": {
      const days = cadence.type === "monthly" ? [cadence.day] : [cadence.day1, cadence.day2].sort((a, b) => a - b);
      for (let y = yearOf(from), m = monthOf(from); dateInMonth(y, m, 1) <= to; m === 12 ? (y++, (m = 1)) : m++) {
        for (const day of days) {
          const d = dateInMonth(y, m, day);
          if (d >= from && d <= to) scheduled.push(d);
        }
      }
      break;
    }
    case "quarterly":
    case "semiannual":
    case "yearly": {
      const index = (d: ISODate) => yearOf(d) * 12 + monthOf(d) - 1;
      const step = EVERY[cadence.type], anchor = index(cadence.anchorDate), first = index(from);
      for (let i = first + ((((anchor - first) % step) + step) % step); i <= index(to); i += step) {
        const d = dateInMonth(Math.floor(i / 12), (i % 12) + 1, Number(cadence.anchorDate.slice(8)));
        if (d >= from && d <= to) scheduled.push(d);
      }
      break;
    }
    case "irregular": break;
    case "custom":
      scheduled.push(...[...new Set(cadence.dates)].sort().filter((d) => d >= from && d <= to));
  }
  // A custom list already holds the real dates, so the weekend rule does not apply to it.
  return scheduled.map((s) => ({ scheduled: s, date: cadence.type === "custom" ? s : applyWeekendRule(s, rule) }));
}

/** Checks a year (N), or zero when they follow no pattern. A custom schedule counts the dates entered for the year of `on`. */
export function checksPerYear(cadence: Cadence, on: ISODate): number {
  switch (cadence.type) {
    case "weekly": return 52;
    case "biweekly": return 26;
    case "semimonthly": return 24;
    case "monthly": return 12;
    case "quarterly": case "semiannual": case "yearly": return 12 / EVERY[cadence.type];
    case "irregular": return 0;
    case "custom": {
      const dates = new Set(cadence.dates);
      const inYear = [...dates].filter((d) => yearOf(d) === yearOf(on)).length;
      return Math.max(1, inYear || dates.size);
    }
  }
}

export interface EffectivePeriod { effectiveFrom: ISODate; effectiveTo: ISODate | null }

/** The schedule in effect on a date, or the nearest one when the date is outside all of them. */
export function scheduleOn<T extends EffectivePeriod>(schedules: T[], date: ISODate): T | undefined {
  const sorted = [...schedules].sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? -1 : 1));
  return sorted.findLast((s) => s.effectiveFrom <= date) ?? sorted[0];
}

/** A payment added by hand on top of regular ones. It takes percentages, but not the amounts each regular check sets aside. */
export const isBonus = (check: { extra?: boolean; scheduledDate: ISODate }, schedules: (EffectivePeriod & { cadence: Cadence })[]): boolean =>
  !!check.extra && scheduleOn(schedules, check.scheduledDate)?.cadence.type !== "irregular";

export function clampRange(s: EffectivePeriod, from: ISODate, to: ISODate): [ISODate, ISODate] {
  return [maxDate(s.effectiveFrom, from), s.effectiveTo ? minDate(s.effectiveTo, to) : to];
}
