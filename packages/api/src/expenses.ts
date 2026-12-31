import { checksPerYear, equivalents, isFundedBy, minDate, scheduleOn, versionOn, type ExpenseAmount } from "@piggybenki/core";
import { schema, type Tx } from "@piggybenki/data";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { audit, operation, today, type User } from "./context.ts";
import { AppError, notFound } from "./errors.ts";
import { assertFundable } from "./income.ts";
import * as input from "./inputs.ts";
import { amountOf, syncFrom, type Version } from "./sync.ts";

const { auditLog, expense, expenseVersion, incomeSource, paySchedule } = schema;

export function ownExpense(tx: Tx, user: User, id: number) {
  const row = tx.select().from(expense).where(and(eq(expense.id, id), eq(expense.userId, user.id))).get();
  if (!row) throw notFound("That expense");
  return row;
}

const versionsOf = (tx: Tx, expenseId: number) =>
  tx.select().from(expenseVersion).where(eq(expenseVersion.expenseId, expenseId))
    .orderBy(expenseVersion.effectiveDate, expenseVersion.id).all();

export const amountColumns = (a: ExpenseAmount) =>
  a.type === "percent"
    ? { type: a.type, percentBp: a.percentBp, amountCents: null, frequency: null }
    : { type: a.type, percentBp: null, amountCents: a.amountCents, frequency: a.frequency };

const snapshot = (v: Version) => ({ amount: amountOf(v), incomeSourceId: v.incomeSourceId, allIncome: v.allIncome, effectiveDate: v.effectiveDate });
export type VersionSnapshot = ReturnType<typeof snapshot>;

const details = z.object({
  name: input.label("a name"),
  category: z.string().trim().max(60, "Use 60 characters or fewer for the category.").default(""),
  notes: input.optionalText,
  startDate: input.date,
  endDate: input.date.nullable().default(null),
}).refine((v) => !v.endDate || v.endDate >= v.startDate, "The end date must be on or after the start date.");

const funding = { amount: input.amount, incomeSourceId: input.id.nullable().default(null), allIncome: z.boolean().default(false) };
/** Checks where an amount comes from, and returns the columns to store. */
function fundingColumns(tx: Tx, user: User, v: { amount: ExpenseAmount; incomeSourceId: number | null; allIncome: boolean }, on: string) {
  if (v.allIncome && v.amount.type !== "percent") throw new AppError("invalid", "Only a percent can come from all income. Choose one income for this amount.");
  const incomeSourceId = v.allIncome ? null : v.incomeSourceId;
  assertFundable(tx, user, v.amount, incomeSourceId, on);
  return { ...amountColumns(v.amount), incomeSourceId, allIncome: v.allIncome };
}

const versionInput = z.object({
  ...funding,
  effectiveDate: input.date,
  reason: input.optionalText,
});

export const expenses = {
  listExpenses: operation(z.object({}), ({ db, user }) => {
    const now = today(user);
    const sources = db.select().from(incomeSource).where(eq(incomeSource.userId, user.id)).orderBy(incomeSource.id).all();
    const schedules = Map.groupBy(
      db.select().from(paySchedule).where(eq(paySchedule.userId, user.id)).all(), (s) => s.incomeSourceId);
    const versions = Map.groupBy(
      db.select().from(expenseVersion).where(eq(expenseVersion.userId, user.id)).all(), (v) => v.expenseId);
    const pay = new Map(sources.map((s) => {
      const current = scheduleOn(schedules.get(s.id) ?? [], now);
      const ended = !!current?.effectiveTo && current.effectiveTo < now;
      return [s.id, {
        id: s.id, name: s.name, isPrimary: s.isPrimary,
        checksPerYear: current ? checksPerYear(current.cadence, now) : 0,
        amountCents: current && !ended ? current.amountCents : 0,
      }];
    }));
    const primary = [...pay.values()].find((s) => s.isPrimary);

    const items = db.select().from(expense).where(eq(expense.userId, user.id)).orderBy(expense.sortOrder, expense.id).all().map((e) => {
      const all = versions.get(e.id) ?? [];
      const current = versionOn(all, e.startDate > now ? e.startDate : now)!;
      const next = all.filter((v) => v.effectiveDate > now && v.id !== current.id)
        .sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : 1))[0];
      const amount = amountOf(current);
      // What each income gives. Without a schedule there is nothing to divide by, so the view asks for one first.
      const shares = new Map([...pay.values()].filter((s) => s.checksPerYear && isFundedBy({ ...current, amount }, s.id, primary?.id))
        .map((s) => [s.id, equivalents(amount, s.checksPerYear, s.amountCents)]));
      const parts = [...shares.values()];
      const total = (key: "perMonth" | "perHalfYear" | "perYear") => parts.reduce((t, x) => t + x[key], 0);
      return {
        id: e.id, name: e.name, category: e.category, notes: e.notes, startDate: e.startDate, endDate: e.endDate,
        needsReview: e.needsReview,
        state: e.endDate && e.endDate < now ? ("ended" as const) : e.startDate > now ? ("upcoming" as const) : ("active" as const),
        versionId: current.id, incomeSourceId: current.incomeSourceId, allIncome: current.allIncome, shares,
        amount,
        next: next ? { amount: amountOf(next), allIncome: next.allIncome, effectiveDate: next.effectiveDate } : null,
        // Checks from different incomes are different sizes, so there is no single amount per check.
        equivalents: parts.length ? { perCheck: parts.length === 1 ? parts[0]!.perCheck : null, perMonth: total("perMonth"), perHalfYear: total("perHalfYear"), perYear: total("perYear") } : null,
      };
    });

    const totals = [...pay.values()].map((s) => {
      const mine = items.flatMap((i) => (i.state === "active" && i.shares.get(s.id)) || []);
      const sum = (key: "perCheck" | "perMonth" | "perHalfYear" | "perYear") => mine.reduce((t, e) => t + e[key], 0);
      const incomeYear = s.amountCents * s.checksPerYear;
      return {
        ...s,
        income: { perCheck: s.amountCents, perMonth: Math.round(incomeYear / 12), perHalfYear: Math.round(incomeYear / 2), perYear: incomeYear },
        planned: { perCheck: sum("perCheck"), perMonth: sum("perMonth"), perHalfYear: sum("perHalfYear"), perYear: sum("perYear") },
      };
    });
    return { today: now, items: items.map(({ shares, ...i }) => i), totals };
  }),

  createExpense: operation(
    z.intersection(details, z.object(funding)),
    ({ db, user }, { amount, incomeSourceId, allIncome, ...fields }) => db.transaction((tx) => {
      const columns = fundingColumns(tx, user, { amount, incomeSourceId, allIncome }, fields.startDate);
      const last = tx.select().from(expense).where(eq(expense.userId, user.id)).orderBy(desc(expense.sortOrder)).get();
      const row = tx.insert(expense).values({ userId: user.id, ...fields, sortOrder: (last?.sortOrder ?? 0) + 1 }).returning().get();
      const version = tx.insert(expenseVersion).values({
        userId: user.id, expenseId: row.id, ...columns, effectiveDate: fields.startDate,
      }).returning().get();
      audit(tx, user.id, "expense", row.id, "create", null, { ...fields, ...snapshot(version) });
      syncFrom(tx, user, fields.startDate);
      return { id: row.id };
    })),

  updateExpense: operation(z.intersection(details, z.object({ id: input.id })), ({ db, user }, { id, ...fields }) =>
    db.transaction((tx) => {
      const before = ownExpense(tx, user, id);
      const [first, second] = versionsOf(tx, id);
      // The first amount starts with the expense, so it moves when the start date does.
      if (first && first.effectiveDate === before.startDate && (!second || fields.startDate < second.effectiveDate)) {
        tx.update(expenseVersion).set({ effectiveDate: fields.startDate }).where(eq(expenseVersion.id, first.id)).run();
      }
      tx.update(expense).set(fields).where(eq(expense.id, id)).run();
      const { name, category, notes, startDate, endDate } = before;
      audit(tx, user.id, "expense", id, "update", { name, category, notes, startDate, endDate }, fields);
      if (startDate !== fields.startDate) syncFrom(tx, user, minDate(startDate, fields.startDate));
      if (endDate !== fields.endDate) syncFrom(tx, user, minDate(endDate ?? fields.endDate!, fields.endDate ?? endDate!));
    })),

  /** A real change: adds a version and leaves the earlier ones alone. */
  changeExpense: operation(versionInput.extend({ id: input.id }), ({ db, user }, { id, amount, incomeSourceId, allIncome, effectiveDate, reason }) =>
    db.transaction((tx) => {
      const row = ownExpense(tx, user, id);
      const columns = fundingColumns(tx, user, { amount, incomeSourceId, allIncome }, effectiveDate);
      if (effectiveDate < row.startDate) throw new AppError("invalid", "The change cannot take effect before the expense starts.");
      const before = versionOn(versionsOf(tx, id), effectiveDate);
      const version = tx.insert(expenseVersion).values({
        userId: user.id, expenseId: id, ...columns, effectiveDate, reason,
      }).returning().get();
      tx.update(expense).set({ needsReview: false }).where(eq(expense.id, id)).run();
      audit(tx, user.id, "expense", id, "change_amount", before && snapshot(before), snapshot(version), reason);
      syncFrom(tx, user, effectiveDate);
      return { versionId: version.id };
    })),

  /** A typo fix: replaces the wrong value. The old one stays in the audit log. */
  correctExpense: operation(versionInput.extend({ versionId: input.id }), ({ db, user }, { versionId, amount, incomeSourceId, allIncome, effectiveDate, reason }) =>
    db.transaction((tx) => {
      const before = tx.select().from(expenseVersion).where(and(eq(expenseVersion.id, versionId), eq(expenseVersion.userId, user.id))).get();
      if (!before) throw notFound("That amount");
      const columns = fundingColumns(tx, user, { amount, incomeSourceId, allIncome }, effectiveDate);
      const row = ownExpense(tx, user, before.expenseId);
      if (effectiveDate < row.startDate) throw new AppError("invalid", "The amount cannot take effect before the expense starts.");
      const after = tx.update(expenseVersion).set({ ...columns, effectiveDate })
        .where(eq(expenseVersion.id, versionId)).returning().get();
      audit(tx, user.id, "expense", before.expenseId, "correct_amount", snapshot(before), snapshot(after), reason);
      syncFrom(tx, user, minDate(before.effectiveDate, effectiveDate));
    })),

  expenseHistory: operation(z.object({ id: input.id }), ({ db, user }, { id }) => {
    const row = ownExpense(db, user, id);
    return {
      id, name: row.name, startDate: row.startDate, endDate: row.endDate,
      versions: versionsOf(db, id).map((v) => ({ id: v.id, ...snapshot(v), reason: v.reason, recordedAt: v.recordedAt })),
      corrections: db.select().from(auditLog)
        .where(and(eq(auditLog.userId, user.id), eq(auditLog.entity, "expense"), eq(auditLog.entityId, id), eq(auditLog.action, "correct_amount")))
        .orderBy(desc(auditLog.id)).all()
        .map((a) => ({ id: a.id, before: a.before as VersionSnapshot, after: a.after as VersionSnapshot, reason: a.reason, recordedAt: a.recordedAt })),
    };
  }),

  keepExpenseAmount: operation(z.object({ id: input.id }), ({ db, user }, { id }) => {
    ownExpense(db, user, id);
    db.update(expense).set({ needsReview: false }).where(eq(expense.id, id)).run();
  }),

  reorderExpenses: operation(z.object({ ids: z.array(input.id).max(1000) }), ({ db, user }, { ids }) =>
    db.transaction((tx) => {
      const mine = tx.select({ id: expense.id }).from(expense).where(and(eq(expense.userId, user.id), inArray(expense.id, ids))).all();
      if (mine.length !== new Set(ids).size || mine.length !== ids.length) throw notFound("One of those expenses");
      ids.forEach((id, i) => tx.update(expense).set({ sortOrder: i + 1 }).where(eq(expense.id, id)).run());
    })),
};
