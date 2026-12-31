import {
  accountLabel, billCycles, billStatus, percentBill, cycleOf, DUE_ALLOWANCE_DAYS, isFarFromCycle, PAID_ALLOWANCE_DAYS, usedAmount, checkTotals, addDays,
  BILL_INTERVALS, isBonus, isCheckCycle, PER_CHECK, type BillCheck, type BillStatus, type Budget, type ISODate,
} from "@piggybenki/core";
import { schema, type Tx } from "@piggybenki/data";
import { and, asc, eq, gte, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { fundingGap, loadBudget, type FundingGap } from "./budget.ts";
import { audit, operation, today, type User } from "./context.ts";
import { AppError, notFound } from "./errors.ts";
import * as input from "./inputs.ts";
import { horizon } from "./sync.ts";

const { account, bill, billInstance, checkLine, expense, incomeSource, paycheck, paySchedule } = schema;
export type Bill = typeof bill.$inferSelect;
export type Instance = typeof billInstance.$inferSelect;

export function ownBill(tx: Tx, user: User, id: number): Bill {
  const row = tx.select().from(bill).where(and(eq(bill.id, id), eq(bill.userId, user.id))).get();
  if (!row) throw notFound("That bill");
  return row;
}
function ownInstance(tx: Tx, user: User, id: number): Instance {
  const row = tx.select().from(billInstance).where(and(eq(billInstance.id, id), eq(billInstance.userId, user.id))).get();
  if (!row) throw notFound("That bill");
  return row;
}

/**
 * What a bill is expected to cost in one cycle. A percentage is worked out from the checks each time,
 * so it is right after any change to them. Paying records the amount, which then stays as it was.
 */
export function expectedAmounts(tx: Tx, user: User): (b: Bill, i: Pick<Instance, "cycle" | "expectedCents" | "percentBp">) => number | null {
  let checks: BillCheck[] | undefined;
  return (b, i) => {
    if (i.percentBp === null) return i.expectedCents;
    checks ??= tx.select({ incomeSourceId: paycheck.incomeSourceId, scheduledDate: paycheck.scheduledDate, date: paycheck.date, amountCents: paycheck.amountCents }).from(paycheck)
      .where(and(eq(paycheck.userId, user.id), isNull(paycheck.removedAt))).all();
    return percentBill(checks, i.cycle, { percentBp: i.percentBp, incomeSourceId: b.incomeSourceId, intervalMonths: b.intervalMonths });
  };
}

const untouched = (i: Instance) => i.actualCents === null && i.paidDate === null && !i.notApplicable && !i.dueEdited;

/**
 * Matches a bill on every check to its income's checks: one for each, due on the day it is paid.
 * Ones nobody has worked on go when their check does. After a change from monthly, or from another income,
 * the bills already there still cover their dates, so nothing is billed twice.
 */
function followChecks(tx: Tx, user: User, b: Bill, rows: Instance[], checks: (typeof paycheck.$inferSelect & { bonus: boolean })[], now: ISODate): void {
  const live = checks.filter((c) => c.removedAt === null);
  const own = live.filter((c) => c.incomeSourceId === b.incomeSourceId && !(c.bonus && b.percentBp === null) && c.date >= b.firstDue && (!b.endDate || c.date <= b.endDate) && c.date <= horizon(now));
  const wanted = new Map(own.map((c) => [c.scheduledDate, c]));
  const anyCheck = new Set(live.map((c) => c.scheduledDate));
  const kept = rows.filter((i) => {
    const gone = isCheckCycle(i.cycle) && untouched(i) && !wanted.has(i.cycle) && (i.dueDate >= now || i.dueDate < b.firstDue || !anyCheck.has(i.cycle));
    if (gone) tx.delete(billInstance).where(eq(billInstance.id, i.id)).run();
    return !gone;
  });
  const scheduled = new Set(checks.filter((c) => c.incomeSourceId === b.incomeSourceId).map((c) => c.scheduledDate));
  const have = new Map(kept.map((i) => [i.cycle, i]));
  const others = kept.filter((i) => !scheduled.has(i.cycle));
  for (const [cycle, { date }] of wanted) {
    const i = have.get(cycle);
    if (i) {
      if (i.dueDate !== date && i.paidDate === null && !i.dueEdited) tx.update(billInstance).set({ dueDate: date }).where(eq(billInstance.id, i.id)).run();
    } else if (!have.has(cycleOf(cycle)) && !(date < now && others.some((o) => o.dueDate >= date))) {
      tx.insert(billInstance).values({ userId: user.id, billId: b.id, cycle, dueDate: date, expectedCents: b.expectedCents, percentBp: b.percentBp }).run();
    }
  }
}

/**
 * Creates any cycle that does not exist yet, then marks auto-marked bills that have come due. Safe to repeat.
 * Call it after any change to checks, because some bills follow them.
 */
export function generateBills(tx: Tx, user: User): void {
  const now = today(user);
  const expected = expectedAmounts(tx, user);
  const schedules = Map.groupBy(tx.select().from(paySchedule).where(eq(paySchedule.userId, user.id)).all(), (s) => s.incomeSourceId);
  const checks = tx.select().from(paycheck).where(eq(paycheck.userId, user.id)).all().map((c) => ({ ...c, bonus: isBonus(c, schedules.get(c.incomeSourceId) ?? []) }));
  const known = Map.groupBy(tx.select().from(billInstance).where(eq(billInstance.userId, user.id)).all(), (i) => i.billId);
  for (const b of tx.select().from(bill).where(eq(bill.userId, user.id)).all()) {
    const rows = known.get(b.id) ?? [];
    if (b.intervalMonths === PER_CHECK) followChecks(tx, user, b, rows, checks, now);
    // A month that was already billed by the check is covered.
    const have = new Set(rows.flatMap((i) => [i.cycle, cycleOf(i.cycle)]));
    for (const c of billCycles(b, b.firstDue, horizon(now))) {
      if (!have.has(c.cycle)) tx.insert(billInstance).values({ userId: user.id, billId: b.id, ...c, expectedCents: b.expectedCents, percentBp: b.percentBp }).run();
    }
    if (!b.autopay || !b.autoMark) continue;
    const due = tx.select().from(billInstance)
      .where(and(eq(billInstance.billId, b.id), isNull(billInstance.paidDate), eq(billInstance.notApplicable, false), lte(billInstance.dueDate, now))).all();
    for (const i of due) {
      const cents = i.actualCents ?? expected(b, i);
      if (cents === null) continue; // the amount is not known yet
      tx.update(billInstance).set({ actualCents: cents, paidDate: i.dueDate }).where(eq(billInstance.id, i.id)).run();
      audit(tx, user.id, "bill_instance", i.id, "auto_mark", null, { actualCents: cents, paidDate: i.dueDate });
    }
  }
}

export interface BillWarning { kind: "funding" | "due_date" | "paid_date"; text: string }
const usd = (cents: number, currency: string) => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
const longDate = (d: ISODate) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", dateStyle: "medium" }).format(new Date(`${d}T00:00:00Z`));

function warningsFor(b: Bill, i: Instance, gap: FundingGap | null, expenseName: string, currency: string): BillWarning[] {
  const list: BillWarning[] = [];
  if (i.notApplicable) return list;
  if (gap) {
    list.push({ kind: "funding", text: `${expenseName} sets aside ${usd(gap.setAsideCents, currency)} a month, and its bills need ${usd(gap.neededCents, currency)}.` });
  }
  if (isFarFromCycle(i.dueDate, i.cycle, b.dueDay, DUE_ALLOWANCE_DAYS)) list.push({ kind: "due_date", text: `The due date, ${longDate(i.dueDate)}, is far from this cycle.` });
  if (i.paidDate && isFarFromCycle(i.paidDate, i.cycle, b.dueDay, PAID_ALLOWANCE_DAYS)) list.push({ kind: "paid_date", text: `The paid date, ${longDate(i.paidDate)}, is far from this cycle.` });
  return list;
}

/** Instances with their status and warnings, in due order. Without a budget, funding is not checked. */
export function present(tx: Tx, user: User, rows: Instance[], budget: Budget | null) {
  const now = today(user);
  const bills = new Map(tx.select().from(bill).where(eq(bill.userId, user.id)).all().map((b) => [b.id, b]));
  const names = new Map(budget?.expenses.map((e) => [e.id, e.name]));
  const gaps = new Map<string, FundingGap | null>();
  const expected = expectedAmounts(tx, user);
  return rows.map((i) => {
    const b = bills.get(i.billId)!;
    let gap: FundingGap | null = null;
    if (budget && b.expenseId !== null && !i.notApplicable) {
      const key = `${b.expenseId}:${i.dueDate}`;
      if (!gaps.has(key)) gaps.set(key, fundingGap(budget, b.expenseId, i.dueDate));
      gap = gaps.get(key)!;
    }
    return {
      id: i.id, billId: b.id, name: b.name, cycle: i.cycle, dueDate: i.dueDate, expectedCents: expected(b, i), percentBp: i.percentBp, actualCents: i.actualCents,
      paidDate: i.paidDate, notApplicable: i.notApplicable, autopay: b.autopay, status: billStatus(i, now) as BillStatus,
      warnings: warningsFor(b, i, gap, names.get(b.expenseId ?? 0) ?? "The linked expense", user.currency),
    };
  });
}

const billInput = z.object({
  id: input.id.nullable().default(null),
  name: input.label("a name"),
  category: z.string().trim().max(60, "Use 60 characters or fewer for the category.").default(""),
  notes: input.optionalText,
  /** Leave both this and the percent empty for a bill that varies. */
  expectedCents: input.cents.nullable(),
  percentBp: input.percentBp.nullable().default(null),
  incomeSourceId: input.id.nullable().default(null),
  accountNickname: input.accountNickname,
  accountLast4: input.last4,
  intervalMonths: z.number().refine((n) => (BILL_INTERVALS as readonly number[]).includes(n), "Choose a frequency for the bill."),
  firstDue: input.date,
  dueDay: z.number().int().min(1).max(31),
  endDate: input.date.nullable().default(null),
  autopay: z.boolean().default(false),
  autoMark: z.boolean().default(false),
  accountId: input.id.nullable().default(null),
  expenseId: input.id.nullable().default(null),
}).refine((v) => !v.endDate || v.endDate >= v.firstDue, "The end date must be on or after the first due date.")
  .refine((v) => v.percentBp === null || v.expectedCents === null, "Enter either an amount or a percent, not both.");

export const bills = {
  listBills: operation(z.object({ year: z.number().int().min(1970).max(2199) }), ({ db, user }, { year }) => {
    const all = db.select().from(bill).where(eq(bill.userId, user.id)).orderBy(bill.name).all();
    const rows = db.select().from(billInstance).where(eq(billInstance.userId, user.id)).orderBy(asc(billInstance.dueDate), asc(billInstance.id)).all();
    return {
      today: today(user),
      years: [...new Set(rows.map((i) => Number(i.cycle.slice(0, 4))))].sort(),
      bills: all.map(({ userId: _, createdAt: __, ...b }) => b),
      instances: present(db, user, rows.filter((i) => i.cycle.startsWith(`${year}-`)), loadBudget(db, user)),
      accounts: db.select({ id: account.id, name: account.name, last4: account.last4 }).from(account).where(eq(account.userId, user.id)).orderBy(account.name, account.last4).all()
        .map((a) => ({ ...a, label: accountLabel(a) })),
      sources: db.select({ id: incomeSource.id, name: incomeSource.name, isPrimary: incomeSource.isPrimary }).from(incomeSource).where(eq(incomeSource.userId, user.id)).orderBy(incomeSource.id).all(),
      expenses: db.select({ id: expense.id, name: expense.name }).from(expense).where(eq(expense.userId, user.id)).orderBy(expense.sortOrder).all(),
    };
  }),

  /** Changing a bill updates unpaid cycles from today on. Past and paid ones keep what they had. */
  saveBill: operation(billInput, ({ db, user }, { id, ...values }) => db.transaction((tx) => {
    if (values.accountId && !tx.select().from(account).where(and(eq(account.id, values.accountId), eq(account.userId, user.id))).get()) throw notFound("That account");
    if (values.expenseId && !tx.select().from(expense).where(and(eq(expense.id, values.expenseId), eq(expense.userId, user.id))).get()) throw notFound("That expense");
    if (values.incomeSourceId && !tx.select().from(incomeSource).where(and(eq(incomeSource.id, values.incomeSourceId), eq(incomeSource.userId, user.id))).get()) throw notFound("That income");
    const perCheck = values.intervalMonths === PER_CHECK;
    if (perCheck) {
      values.incomeSourceId ??= tx.select().from(incomeSource).where(and(eq(incomeSource.userId, user.id), eq(incomeSource.isPrimary, true))).get()?.id ?? null;
      if (values.incomeSourceId === null) throw new AppError("invalid", "Add your income in Settings first, so this bill has checks to follow.");
      values.dueDay = Number(values.firstDue.slice(8));
    } else if (values.percentBp === null) values.incomeSourceId = null;
    if (Number(values.firstDue.slice(8)) !== values.dueDay && Number(addDays(values.firstDue, 1).slice(8)) !== 1) {
      throw new AppError("invalid", "The first due date must fall on the due day.");
    }
    if (!values.autopay) values.autoMark = false;
    let billId = id;
    if (billId === null) {
      billId = tx.insert(bill).values({ userId: user.id, ...values }).returning().get().id;
      audit(tx, user.id, "bill", billId, "create", null, values);
    } else {
      const before = ownBill(tx, user, billId);
      tx.update(bill).set(values).where(eq(bill.id, billId)).run();
      audit(tx, user.id, "bill", billId, "update", before, values);
      const now = today(user);
      const open = tx.select().from(billInstance).where(and(eq(billInstance.billId, billId), isNull(billInstance.paidDate))).all();
      const moved = before.intervalMonths !== values.intervalMonths || before.dueDay !== values.dueDay || before.firstDue !== values.firstDue
        || (perCheck && before.incomeSourceId !== values.incomeSourceId);
      for (const i of open) {
        const ended = values.endDate !== null && i.dueDate > values.endDate;
        if (untouched(i) && (ended || cycleOf(i.cycle) < cycleOf(values.firstDue) || (moved && i.dueDate >= now))) tx.delete(billInstance).where(eq(billInstance.id, i.id)).run();
        else if (i.dueDate >= now) tx.update(billInstance).set({ expectedCents: values.expectedCents, percentBp: values.percentBp }).where(eq(billInstance.id, i.id)).run();
      }
    }
    generateBills(tx, user);
    return { id: billId };
  })),

  removeBill: operation(z.object({ id: input.id }), ({ db, user }, { id }) => db.transaction((tx) => {
    const before = ownBill(tx, user, id);
    const used = tx.select().from(billInstance).where(eq(billInstance.billId, id)).all().some((i) => i.actualCents !== null || i.paidDate !== null);
    if (used) throw new AppError("conflict", "This bill has recorded amounts, so set an end date instead. That keeps its history.");
    tx.delete(bill).where(eq(bill.id, id)).run();
    audit(tx, user.id, "bill", id, "remove", before, null);
  })),

  updateBillInstance: operation(
    z.object({
      id: input.id, dueDate: input.date.optional(), actualCents: input.cents.nullable().optional(),
      paidDate: input.date.nullable().optional(), notApplicable: z.boolean().optional(),
    }),
    ({ db, user }, { id, ...changes }) => db.transaction((tx) => {
      const before = ownInstance(tx, user, id);
      const { dueDate, actualCents, paidDate, notApplicable } = before;
      const previous = { dueDate, actualCents, paidDate, notApplicable };
      const next = { ...previous, ...changes };
      if (next.notApplicable && changes.notApplicable) next.paidDate = null;
      // Paid without an amount means the expected one was paid.
      if (changes.paidDate && next.actualCents === null) next.actualCents = expectedAmounts(tx, user)(ownBill(tx, user, before.billId), before);
      if (next.paidDate && next.actualCents === null) throw new AppError("invalid", before.percentBp === null
        ? "Enter the amount you paid. This bill varies, so there is no expected amount to use."
        : "Enter the amount you paid. There are no checks this month to take a percent of.");
      tx.update(billInstance).set({ ...next, dueEdited: before.dueEdited || next.dueDate !== dueDate }).where(eq(billInstance.id, id)).run();
      audit(tx, user.id, "bill_instance", id, "update", previous, next);
      return { previous };
    })),

  saveAccount: operation(z.object({ id: input.id.nullable().default(null), name: input.accountName, last4: input.last4 }), ({ db, user }, { id, name, last4 }) => db.transaction((tx) => {
    const same = tx.select().from(account).where(and(eq(account.userId, user.id), eq(account.name, name), eq(account.last4, last4))).get();
    if (same && same.id !== id) throw new AppError("conflict", "You already have an account with that nickname and number.");
    if (id === null) return { id: tx.insert(account).values({ userId: user.id, name, last4 }).returning().get().id };
    if (!tx.update(account).set({ name, last4 }).where(and(eq(account.id, id), eq(account.userId, user.id))).returning().get()) throw notFound("That account");
    return { id };
  })),

  removeAccount: operation(z.object({ id: input.id }), ({ db, user }, { id }) => {
    if (!db.delete(account).where(and(eq(account.id, id), eq(account.userId, user.id))).returning().get()) throw notFound("That account");
  }),

  dashboard: operation(z.object({}), ({ db, user }) => {
    const now = today(user);
    const budget = loadBudget(db, user);
    const checks = db.select().from(paycheck)
      .where(and(eq(paycheck.userId, user.id), isNull(paycheck.removedAt), gte(paycheck.date, now), isNull(paycheck.closedAt)))
      .orderBy(asc(paycheck.date), asc(paycheck.id)).limit(6).all();
    const upcoming = checks.map((c) => {
      const lines = db.select().from(checkLine).where(eq(checkLine.paycheckId, c.id)).all();
      const source = db.select().from(incomeSource).where(eq(incomeSource.id, c.incomeSourceId)).get()!;
      return { id: c.id, source: source.name, kind: source.kind, date: c.date, amountCents: c.amountCents, pending: lines.filter((l) => l.status === "pending" && usedAmount(l) !== 0).length, ...checkTotals(c.amountCents, lines) };
    });
    const recent = db.select().from(billInstance)
      .where(and(eq(billInstance.userId, user.id), gte(billInstance.cycle, cycleOf(addDays(now, -365))), lte(billInstance.cycle, cycleOf(addDays(now, 62)))))
      .orderBy(asc(billInstance.dueDate)).all();
    const instances = present(db, user, recent, budget);
    const soon = addDays(now, 14);
    // A funding gap is worth a warning while it can still be fixed, and only once per expense.
    const seen = new Set<string>();
    const funding = instances.filter((i) => i.dueDate >= now).flatMap((i) => i.warnings.filter((w) => w.kind === "funding").map((w) => ({ instanceId: i.id, cycle: i.cycle, name: i.name, ...w })))
      .filter((w) => !seen.has(w.text) && seen.add(w.text));
    const dates = instances.flatMap((i) => i.warnings.filter((w) => w.kind !== "funding").map((w) => ({ instanceId: i.id, cycle: i.cycle, name: i.name, ...w })));
    return {
      today: now,
      hasIncome: budget.sources.length > 0, hasExpenses: budget.expenses.length > 0, hasBills: budget.bills.length > 0,
      next: upcoming[0] ?? null,
      overAllocated: upcoming.filter((c) => c.unallocated < 0).map((c) => ({ id: c.id, kind: c.kind, date: c.date, cents: -c.unallocated })),
      bills: instances.filter((i) => (i.status === "due" || i.status === "overdue" || i.status === "upcoming") && i.dueDate <= soon),
      warnings: [...funding, ...dates],
      toReview: db.select().from(expense).where(and(eq(expense.userId, user.id), eq(expense.needsReview, true))).all().length,
    };
  }),
};
