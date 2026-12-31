import type { ISODate } from "./dates.ts";
import type { Cents } from "./money.ts";

export const FREQUENCIES = ["check", "month", "half_year", "year"] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export type ExpenseAmount =
  | { type: "fixed"; amountCents: Cents; frequency: Frequency }
  | { type: "percent"; percentBp: number };

export interface Equivalents { perCheck: Cents; perMonth: Cents; perHalfYear: Cents; perYear: Cents }

const PER_YEAR: Record<Exclude<Frequency, "check">, number> = { month: 12, half_year: 2, year: 1 };

/** Nearest cent, which is how the sheet shows tithing and savings. */
export const percentOf = (checkCents: Cents, percentBp: number): Cents => Math.round((checkCents * percentBp) / 10_000);

/** What one check sets aside. Amounts converted from another frequency round up to the next cent. */
export function perCheckAmount(amount: ExpenseAmount, checksAYear: number, checkCents: Cents): Cents {
  if (amount.type === "percent") return percentOf(checkCents, amount.percentBp);
  if (amount.frequency === "check") return amount.amountCents;
  if (checksAYear <= 0) return 0; // nothing to divide by when income follows no schedule
  return Math.ceil((amount.amountCents * PER_YEAR[amount.frequency]) / checksAYear);
}

export function equivalents(amount: ExpenseAmount, checksAYear: number, checkCents: Cents): Equivalents {
  const perCheck = perCheckAmount(amount, checksAYear, checkCents);
  const perYear =
    amount.type === "percent" || amount.frequency === "check"
      ? perCheck * checksAYear
      : amount.amountCents * PER_YEAR[amount.frequency];
  return { perCheck, perMonth: Math.round(perYear / 12), perHalfYear: Math.round(perYear / 2), perYear };
}

export interface VersionLike { id: number; effectiveDate: ISODate }

/**
 * The version in effect on a date. When two share a date, the one recorded last wins.
 * Dates before the first version use the first one.
 */
export function versionOn<T extends VersionLike>(versions: T[], date: ISODate): T | undefined {
  const sorted = [...versions].sort((a, b) =>
    a.effectiveDate === b.effectiveDate ? a.id - b.id : a.effectiveDate < b.effectiveDate ? -1 : 1,
  );
  return sorted.findLast((v) => v.effectiveDate <= date) ?? sorted[0];
}

export interface Funding { amount: ExpenseAmount; /** Null means the primary income. */ incomeSourceId: number | null; /** A percentage taken from every income. */ allIncome?: boolean }

/** Whether an amount comes out of an income. Only a percentage can come out of all of them. */
export const isFundedBy = (v: Funding, sourceId: number, primaryId: number | null | undefined): boolean =>
  v.allIncome && v.amount.type === "percent" ? true : (v.incomeSourceId ?? primaryId) === sourceId;

export const isActiveOn = (e: { startDate: ISODate; endDate: ISODate | null }, date: ISODate): boolean =>
  e.startDate <= date && (e.endDate === null || date <= e.endDate);
