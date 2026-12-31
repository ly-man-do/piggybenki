import { addDays, daysBetween, type ISODate } from "./dates.ts";

export const SERVICES = ["power", "gas", "water", "trash", "internet", "custom"] as const;
export type Service = (typeof SERVICES)[number];
export const UNITS = ["kWh", "DTH", "TGAL", "GB", "pickups", "therms", "CCF", "gal"] as const;
export type Unit = (typeof UNITS)[number];
export const DEFAULT_UNIT: Record<Service, Unit | null> = {
  power: "kWh", gas: "DTH", water: "TGAL", trash: "pickups", internet: "GB", custom: null,
};

export const toFahrenheit = (celsius: number): number => (celsius * 9) / 5 + 32;

/** Degree days for one day from its mean temperature. All values are in the same unit. */
export const heatingDegrees = (mean: number, base: number): number => Math.max(0, base - mean);
export const coolingDegrees = (mean: number, base: number): number => Math.max(0, mean - base);

export interface StatementDates { statementDate: ISODate | null; periodStart: ISODate | null; periodEnd: ISODate | null; dueDate: ISODate | null }

/** The date that places a statement in time, whichever parts of it were entered. */
export const statementAnchor = (s: StatementDates): ISODate => (s.periodEnd ?? s.statementDate ?? s.dueDate)!;

/**
 * The days a statement covers. Without an entered period, it runs from the day after the
 * provider's previous statement, or 30 days when there is none near.
 */
export function servicePeriod(s: StatementDates, previous: StatementDates | undefined): { start: ISODate; end: ISODate; entered: boolean } {
  const end = statementAnchor(s);
  if (s.periodStart) return { start: s.periodStart, end, entered: s.periodEnd !== null };
  const after = previous ? addDays(statementAnchor(previous), 1) : null;
  const usable = after !== null && after < end && daysBetween(after, end) <= 45;
  return { start: usable ? after : addDays(end, -29), end, entered: false };
}

export const periodDays = (p: { start: ISODate; end: ISODate }): number => daysBetween(p.start, p.end) + 1;
