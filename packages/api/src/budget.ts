import {
  PER_CHECK, checksPerYear, cycleOf, equivalents, isActiveOn, isFundedBy, perCheckAmount, scheduleOn, statementAnchor, versionOn, yearlyCost,
  type Budget, type EstimateBill, type ISODate,
} from "@piggybenki/core";
import { schema, type Tx } from "@piggybenki/data";
import { eq } from "drizzle-orm";
import type { User } from "./context.ts";
import { amountOf } from "./sync.ts";

const { bill, billInstance, checkLine, expense, expenseVersion, incomeSource, oneTimeItem, paycheck, paySchedule, provider, statement } = schema;

/** Everything the estimator and the funding check need, read once. */
export function loadBudget(tx: Tx, user: User): Budget {
  const mine = <T extends { userId: any }>(t: T) => eq(t.userId, user.id);
  const sources = tx.select().from(incomeSource).where(mine(incomeSource)).orderBy(incomeSource.id).all();
  const schedules = Map.groupBy(tx.select().from(paySchedule).where(mine(paySchedule)).all(), (s) => s.incomeSourceId);
  const versions = Map.groupBy(tx.select().from(expenseVersion).where(mine(expenseVersion)).all(), (v) => v.expenseId);
  const lines = Map.groupBy(tx.select().from(checkLine).where(mine(checkLine)).all(), (l) => l.paycheckId);
  const instances = Map.groupBy(tx.select().from(billInstance).where(mine(billInstance)).all(), (i) => i.billId);
  const expenses = tx.select().from(expense).where(mine(expense)).orderBy(expense.sortOrder, expense.id).all();
  const categories = new Map(expenses.map((e) => [e.id, e.category]));
  // Statements older than the bill still say what it usually costs.
  const statements = Map.groupBy(
    tx.select({ s: statement, billId: provider.billId }).from(statement).innerJoin(provider, eq(statement.providerId, provider.id)).where(mine(statement)).all(),
    (r) => r.billId,
  );

  return {
    primaryId: sources.find((s) => s.isPrimary)?.id ?? null,
    sources: sources.map((s) => ({ id: s.id, name: s.name, schedules: schedules.get(s.id) ?? [] })),
    checks: tx.select().from(paycheck).where(mine(paycheck)).all().map((c) => ({
      incomeSourceId: c.incomeSourceId, scheduledDate: c.scheduledDate, date: c.date, amountCents: c.amountCents,
      closed: c.closedAt !== null, removed: c.removedAt !== null, extra: c.extra, lines: lines.get(c.id) ?? [],
    })),
    expenses: expenses.map((e) => ({
      id: e.id, name: e.name, category: e.category, startDate: e.startDate, endDate: e.endDate,
      versions: (versions.get(e.id) ?? []).map((v) => ({ id: v.id, effectiveDate: v.effectiveDate, amount: amountOf(v), incomeSourceId: v.incomeSourceId, allIncome: v.allIncome })),
    })),
    bills: tx.select().from(bill).where(mine(bill)).orderBy(bill.id).all().map((b): EstimateBill => {
      const own = instances.get(b.id) ?? [];
      const history = new Map<string, number>();
      for (const { s } of statements.get(b.id) ?? []) {
        // Already counted by the check it was put on.
        if (b.intervalMonths === PER_CHECK && s.billInstanceId !== null) continue;
        const cycle = cycleOf(s.dueDate ?? statementAnchor(s));
        history.set(cycle, (history.get(cycle) ?? 0) + s.totalCents);
      }
      for (const i of own) if (i.actualCents !== null && !i.notApplicable) history.set(i.cycle, i.actualCents);
      return {
        id: b.id, name: b.name, category: b.category || categories.get(b.expenseId ?? 0) || "", expenseId: b.expenseId,
        expectedCents: b.expectedCents, percentBp: b.percentBp, incomeSourceId: b.incomeSourceId, firstDue: b.firstDue, dueDay: b.dueDay, intervalMonths: b.intervalMonths, endDate: b.endDate,
        instances: own.map((i) => ({ cycle: i.cycle, dueDate: i.dueDate, expectedCents: i.expectedCents, percentBp: i.percentBp, actualCents: i.actualCents, paid: i.paidDate !== null, notApplicable: i.notApplicable })),
        history: [...history].map(([cycle, cents]) => ({ cycle, cents })),
      };
    }),
    oneTime: tx.select().from(oneTimeItem).where(mine(oneTimeItem)).all(),
  };
}

/** What an expense sets aside in a year at the plan in effect on a date, or null when nothing funds it. */
export function yearlySetAside(budget: Budget, expenseId: number, date: ISODate): number | null {
  const e = budget.expenses.find((x) => x.id === expenseId);
  const version = e && versionOn(e.versions, date);
  if (!e || !version) return null;
  const funding = budget.sources.filter((s) => isFundedBy(version, s.id, budget.primaryId)).flatMap((s) => scheduleOn(s.schedules, date) ?? []);
  if (!funding.length) return null;
  if (!isActiveOn(e, date)) return 0;
  return funding.reduce((sum, schedule) => {
    // One of several incomes that has ended, or not begun, adds nothing.
    if (version.allIncome && (schedule.effectiveFrom > date || (schedule.effectiveTo && schedule.effectiveTo < date))) return sum;
    const n = checksPerYear(schedule.cadence, date);
    // The amount each check really holds, which rounds up, times the checks in a year.
    return sum + (version.amount.type === "percent"
      ? equivalents(version.amount, n, schedule.amountCents).perYear
      : perCheckAmount(version.amount, n, schedule.amountCents) * n);
  }, 0);
}

export interface FundingGap { setAsideCents: number; neededCents: number }

/**
 * Compares a month's share of every bill on an expense with what the expense sets aside in a month.
 * A bill that varies counts at its average for the last year, so one cold month is not an alarm.
 */
export function fundingGap(budget: Budget, expenseId: number, date: ISODate): FundingGap | null {
  const yearly = yearlySetAside(budget, expenseId, date);
  const expense = budget.expenses.find((e) => e.id === expenseId);
  // Before the expense starts there is no plan to compare with.
  if (yearly === null || !expense || date < expense.startDate) return null;
  const cycle = cycleOf(date);
  let needed = 0;
  for (const b of budget.bills) {
    if (b.expenseId !== expenseId || cycleOf(b.firstDue) > cycle || (b.endDate && b.endDate < date)) continue;
    const now = b.instances.find((i) => (b.intervalMonths === PER_CHECK ? i.dueDate === date : i.cycle === cycle));
    if (now?.notApplicable) continue;
    const percentBp = now ? now.percentBp : b.percentBp;
    const rate = (s: Budget["sources"][number]) => {
      const schedule = scheduleOn(s.schedules, date);
      return schedule && schedule.effectiveFrom <= date && (!schedule.effectiveTo || schedule.effectiveTo >= date) ? { cents: schedule.amountCents, perYear: checksPerYear(schedule.cadence, date) } : null;
    };
    if (percentBp != null) {
      // Compared by the year, as the expense is, so a month with an extra check is not an alarm.
      for (const s of budget.sources) {
        const pay = b.incomeSourceId == null || b.incomeSourceId === s.id ? rate(s) : null;
        if (pay) needed += equivalents({ type: "percent", percentBp }, pay.perYear, pay.cents).perYear;
      }
      continue;
    }
    const source = budget.sources.find((s) => s.id === b.incomeSourceId);
    const perYear = (b.intervalMonths === PER_CHECK && source && rate(source)?.perYear) || 0;
    const recent = b.history.filter((h) => cycleOf(h.cycle) <= cycle).sort((x, y) => (x.cycle < y.cycle ? 1 : -1)).slice(0, b.intervalMonths === PER_CHECK ? 26 : 12);
    const average = recent.length ? recent.reduce((t, h) => t + h.cents, 0) / recent.length : 0;
    needed += yearlyCost(b.expectedCents === null ? average : (now?.actualCents ?? now?.expectedCents ?? b.expectedCents), b.intervalMonths, perYear);
  }
  return needed > yearly ? { setAsideCents: Math.floor(yearly / 12), neededCents: Math.ceil(needed / 12) } : null;
}
