import { addMonths, dateInMonth, daysBetween, monthOf, yearOf, type ISODate } from "./dates.ts";
import { percentOf } from "./expense.ts";
import type { Cents } from "./money.ts";

/** Months between bills. Zero means one for every check. */
export const PER_CHECK = 0;
export const BILL_INTERVALS = [PER_CHECK, 1, 2, 3, 6, 12] as const;
export const INTERVAL_LABEL: Record<number, string> = {
  [PER_CHECK]: "Per check", 1: "Monthly", 2: "Every 2 months", 3: "Every 3 months", 6: "Every 6 months", 12: "Yearly",
};
export type BillInterval = (typeof BILL_INTERVALS)[number];
/** The month a bill instance belongs to, as `YYYY-MM`. For a bill on every check, the date that check was scheduled, as `YYYY-MM-DD`. */
export type Cycle = string;

export interface BillSchedule {
  /** The first due date. Its month starts the cycle. */
  firstDue: ISODate;
  /** Kept apart from `firstDue` so that 31 still means the last day after a short month. */
  dueDay: number;
  intervalMonths: number;
  endDate: ISODate | null;
}
export interface BillCycle { cycle: Cycle; dueDate: ISODate }

export const cycleOf = (date: ISODate): Cycle => date.slice(0, 7);
export const isCheckCycle = (cycle: Cycle): boolean => cycle.length === 10;
export const cycleDue = (cycle: Cycle, dueDay: number): ISODate => isCheckCycle(cycle) ? cycle : dateInMonth(Number(cycle.slice(0, 4)), Number(cycle.slice(5, 7)), dueDay);

/** Every monthly or longer cycle due in the range, both ends included. A bill on every check follows the checks instead. */
export function billCycles(bill: BillSchedule, from: ISODate, to: ISODate): BillCycle[] {
  const result: BillCycle[] = [];
  if (bill.intervalMonths === PER_CHECK) return result;
  const start = dateInMonth(yearOf(bill.firstDue), monthOf(bill.firstDue), 1);
  for (let month = start; month <= to; month = addMonths(month, bill.intervalMonths)) {
    const dueDate = cycleDue(cycleOf(month), bill.dueDay);
    if (dueDate < bill.firstDue || (bill.endDate && dueDate > bill.endDate)) continue;
    if (dueDate >= from && dueDate <= to) result.push({ cycle: cycleOf(month), dueDate });
  }
  return result;
}

/** The dates whose checks a percentage bill counts: its own month, and any since the cycle before it. */
export const percentWindow = (cycle: Cycle, intervalMonths: number): [ISODate, ISODate] =>
  [addMonths(`${cycle}-01`, 1 - Math.max(1, intervalMonths)), cycleDue(cycle, 31)];

export interface PercentTerms { percentBp: number; /** Null means every income. */ incomeSourceId: number | null; intervalMonths: number }

export interface BillCheck { incomeSourceId: number; scheduledDate: ISODate; date: ISODate; amountCents: Cents; bonus?: boolean }

/** A percentage of the checks a cycle covers, or null when there are none. Rounds each check, as percentage expenses do. */
export function percentBill(checks: BillCheck[], cycle: Cycle, t: PercentTerms): Cents | null {
  const own = (c: BillCheck) => t.incomeSourceId === null || c.incomeSourceId === t.incomeSourceId;
  let counted: BillCheck[];
  if (isCheckCycle(cycle)) {
    const same = checks.filter((c) => c.scheduledDate === cycle);
    // An earlier bill can belong to the income the bill followed before it was changed.
    counted = same.some(own) ? same.filter(own) : same;
  } else {
    const [from, to] = percentWindow(cycle, t.intervalMonths);
    counted = checks.filter((c) => c.date >= from && c.date <= to && own(c));
  }
  return counted.length ? counted.reduce((sum, c) => sum + percentOf(c.amountCents, t.percentBp), 0) : null;
}

/** How an account is shown, such as "Checking 1234". */
export const accountLabel = (a: { name: string; last4: string }): string => [a.name, a.last4].filter(Boolean).join(" ");

/** Splits a label that ends in four digits into its nickname and last four. */
export function splitAccount(label: string): { name: string; last4: string } {
  const match = /^(.*\S)\s+(\d{4})$/.exec(label.trim());
  return match ? { name: match[1]!, last4: match[2]! } : { name: label.trim(), last4: "" };
}

export const BILL_STATUSES = ["upcoming", "due", "paid", "overdue", "not_applicable"] as const;
export type BillStatus = (typeof BILL_STATUSES)[number];
/** A bill counts as due this many days ahead. */
export const DUE_SOON_DAYS = 7;

export function billStatus(i: { dueDate: ISODate; paidDate: ISODate | null; notApplicable: boolean }, today: ISODate): BillStatus {
  if (i.notApplicable) return "not_applicable";
  if (i.paidDate) return "paid";
  if (i.dueDate < today) return "overdue";
  return daysBetween(today, i.dueDate) <= DUE_SOON_DAYS ? "due" : "upcoming";
}

export const REMIND_DAYS = [0, 1, 2, 3, 5, 7, 14] as const;
export interface Reminder {
  /** Changes at each stage and when the due date moves, so a dismissed or already shown reminder comes back then. */
  key: string;
  /** Reads after the bill's name and "is". */
  text: string;
}

/** What to say about an unpaid bill, or null when it is too early or nothing is owed. `days` is null when reminders are off. */
export function reminderFor(i: { dueDate: ISODate; paidDate: ISODate | null; notApplicable: boolean }, today: ISODate, days: number | null): Reminder | null {
  if (days === null || i.paidDate || i.notApplicable) return null;
  const left = daysBetween(today, i.dueDate);
  if (left > days) return null;
  const stage = left > 0 ? "soon" : left === 0 ? "today" : "overdue";
  const text = left === 0 ? "due today" : left === 1 ? "due tomorrow" : left > 0 ? `due in ${left} days` : `${-left} ${left === -1 ? "day" : "days"} overdue`;
  return { key: `${stage}:${i.dueDate}`, text };
}

/** True when a date is too far from its cycle to be right, such as a year typed as 1936 or 2029. */
export const isFarFromCycle = (date: ISODate, cycle: Cycle, dueDay: number, allowedDays: number): boolean =>
  Math.abs(daysBetween(cycleDue(cycle, dueDay), date)) > allowedDays;
export const DUE_ALLOWANCE_DAYS = 25;
export const PAID_ALLOWANCE_DAYS = 62;

export const yearlyCost = (cents: Cents, intervalMonths: number, checksAYear = 0): Cents =>
  intervalMonths === PER_CHECK ? cents * checksAYear : (cents * 12) / intervalMonths;

/** The best guess for a bill that varies: the same month last year, otherwise the average of the latest six. */
export function estimateVarying(history: { cycle: Cycle; cents: Cents }[], cycle: Cycle): Cents | null {
  const lastYear = `${Number(cycle.slice(0, 4)) - 1}${cycle.slice(4)}`;
  const same = history.find((h) => h.cycle === lastYear);
  if (same) return same.cents;
  const recent = history.filter((h) => h.cycle < cycle).sort((a, b) => (a.cycle < b.cycle ? 1 : -1)).slice(0, 6);
  return recent.length ? Math.round(recent.reduce((t, h) => t + h.cents, 0) / recent.length) : null;
}
