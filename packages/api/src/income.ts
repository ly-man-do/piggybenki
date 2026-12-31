import { addDays, checksPerYear, INCOME_KINDS, isActiveOn, scheduleOn, versionOn, type ExpenseAmount } from "@piggybenki/core";
import { schema, type Tx } from "@piggybenki/data";
import { and, eq, gte } from "drizzle-orm";
import { z } from "zod";
import { generateBills } from "./bills.ts";
import { audit, operation, today, type User } from "./context.ts";
import { AppError, notFound } from "./errors.ts";
import * as input from "./inputs.ts";
import { generateChecks, rescheduleChecks, syncFrom, type NewSchedule } from "./sync.ts";

const { expense, expenseVersion, incomeSource, paySchedule } = schema;

export function ownSource(tx: Tx, user: User, id: number) {
  const row = tx.select().from(incomeSource).where(and(eq(incomeSource.id, id), eq(incomeSource.userId, user.id))).get();
  if (!row) throw notFound("That income source");
  return row;
}

/** An amount entered by the month or year is split over a year's checks, so its income needs a schedule. */
export function assertFundable(tx: Tx, user: User, amount: ExpenseAmount, sourceId: number | null, on: string): void {
  if (sourceId === null) return; // the primary income always has one
  const source = ownSource(tx, user, sourceId);
  if (amount.type === "fixed" && amount.frequency !== "check" && scheduleOn(schedulesOf(tx, sourceId), on)?.cadence.type === "irregular") {
    throw new AppError("invalid", `${source.name} has no set schedule, so use a per check amount or a percent, or choose another income.`);
  }
}

/** Refuses to drop the schedule of an income that monthly or yearly amounts depend on. */
function assertCanBeIrregular(tx: Tx, user: User, sourceId: number, from: string): void {
  if (ownSource(tx, user, sourceId).isPrimary) throw new AppError("invalid", "Your primary income needs a schedule, because it funds your expenses. Make another income primary first.");
  const expenses = new Map(tx.select().from(expense).where(eq(expense.userId, user.id)).all().map((e) => [e.id, e]));
  const versions = Map.groupBy(tx.select().from(expenseVersion).where(eq(expenseVersion.userId, user.id)).all(), (v) => v.expenseId);
  for (const [id, list] of versions) {
    const e = expenses.get(id)!;
    const later = [versionOn(list, from), ...list.filter((v) => v.effectiveDate > from)];
    if ((isActiveOn(e, from) || e.startDate > from) && later.some((v) => v?.incomeSourceId === sourceId && v.type === "fixed" && v.frequency !== "check")) {
      throw new AppError("invalid", `${e.name} sets aside a monthly or yearly amount from this income, so it needs a schedule. Change that expense first.`);
    }
  }
}

const kind = z.enum(INCOME_KINDS);
const schedulesOf = (tx: Tx, sourceId: number) =>
  tx.select().from(paySchedule).where(eq(paySchedule.incomeSourceId, sourceId)).orderBy(paySchedule.effectiveFrom).all();

/** Flags expenses entered per check that this source funds, because those amounts are not converted. */
function flagPerCheck(tx: Tx, user: User, sourceId: number, on: string): number {
  const primary = ownSource(tx, user, sourceId).isPrimary;
  const versions = Map.groupBy(
    tx.select().from(expenseVersion).where(eq(expenseVersion.userId, user.id)).all(), (v) => v.expenseId);
  let count = 0;
  for (const e of tx.select().from(expense).where(eq(expense.userId, user.id)).all()) {
    const v = versionOn(versions.get(e.id) ?? [], on);
    if (!v || v.frequency !== "check" || (e.endDate && e.endDate < on)) continue;
    if (v.incomeSourceId === sourceId || (v.incomeSourceId === null && primary)) {
      tx.update(expense).set({ needsReview: true }).where(eq(expense.id, e.id)).run();
      count++;
    }
  }
  return count;
}

export const income = {
  listIncome: operation(z.object({}), ({ db, user }) => {
    const now = today(user);
    return db.select().from(incomeSource).where(eq(incomeSource.userId, user.id)).orderBy(incomeSource.id).all().map((s) => {
      const schedules = schedulesOf(db, s.id);
      const current = scheduleOn(schedules, now);
      return {
        id: s.id, name: s.name, kind: s.kind, isPrimary: s.isPrimary, schedules,
        currentScheduleId: current?.id ?? null,
        checksPerYear: current ? checksPerYear(current.cadence, now) : 0,
      };
    });
  }),

  createIncome: operation(z.object({ name: input.label("a name"), kind: kind.default("paycheck"), schedule: input.schedule }), ({ db, user }, { name, kind, schedule }) =>
    db.transaction((tx) => {
      // The first income with a schedule funds expenses until another one is chosen.
      const isPrimary = schedule.cadence.type !== "irregular"
        && !tx.select().from(incomeSource).where(and(eq(incomeSource.userId, user.id), eq(incomeSource.isPrimary, true))).get();
      const source = tx.insert(incomeSource).values({ userId: user.id, name, kind, isPrimary }).returning().get();
      tx.insert(paySchedule).values({ userId: user.id, incomeSourceId: source.id, ...schedule }).run();
      audit(tx, user.id, "income_source", source.id, "create", null, { name, kind, isPrimary, schedule });
      generateChecks(tx, user);
      generateBills(tx, user);
      return { id: source.id };
    })),

  updateIncome: operation(z.object({ id: input.id, name: input.label("a name"), kind }), ({ db, user }, { id, name, kind }) =>
    db.transaction((tx) => {
      const before = ownSource(tx, user, id);
      tx.update(incomeSource).set({ name, kind }).where(eq(incomeSource.id, id)).run();
      audit(tx, user.id, "income_source", id, "update", { name: before.name, kind: before.kind }, { name, kind });
    })),

  setPrimaryIncome: operation(z.object({ id: input.id }), ({ db, user }, { id }) =>
    db.transaction((tx) => {
      const { name } = ownSource(tx, user, id);
      if (schedulesOf(tx, id).some((s) => s.cadence.type === "irregular" && (!s.effectiveTo || s.effectiveTo >= today(user)))) throw new AppError("invalid", `${name} has no set schedule, so it cannot be the primary income.`);
      tx.update(incomeSource).set({ isPrimary: false }).where(eq(incomeSource.userId, user.id)).run();
      tx.update(incomeSource).set({ isPrimary: true }).where(eq(incomeSource.id, id)).run();
      audit(tx, user.id, "income_source", id, "set_primary", null, null);
      syncFrom(tx, user, today(user)); // earlier checks keep the source they were planned with
    })),

  changeSchedule: operation(z.object({ incomeSourceId: input.id, schedule: input.schedule }), ({ db, user }, { incomeSourceId, schedule }) =>
    db.transaction((tx) => {
      ownSource(tx, user, incomeSourceId);
      const from = schedule.effectiveFrom;
      if (schedule.cadence.type === "irregular") assertCanBeIrregular(tx, user, incomeSourceId, from);
      const before = schedulesOf(tx, incomeSourceId);
      const previous = scheduleOn(before, from);
      tx.delete(paySchedule).where(and(eq(paySchedule.incomeSourceId, incomeSourceId), gte(paySchedule.effectiveFrom, from))).run();
      for (const s of before) {
        if (s.effectiveFrom < from && (s.effectiveTo === null || s.effectiveTo >= from)) {
          tx.update(paySchedule).set({ effectiveTo: addDays(from, -1) }).where(eq(paySchedule.id, s.id)).run();
        }
      }
      tx.insert(paySchedule).values({ userId: user.id, incomeSourceId, ...schedule }).run();
      audit(tx, user.id, "income_source", incomeSourceId, "change_schedule", before, schedulesOf(tx, incomeSourceId));
      const keptChecks = rescheduleChecks(tx, user, incomeSourceId, from, schedule satisfies NewSchedule);
      generateBills(tx, user);
      const changed = previous && checksPerYear(previous.cadence, from) !== checksPerYear(schedule.cadence, from);
      return { keptChecks, toReview: changed ? flagPerCheck(tx, user, incomeSourceId, from) : 0 };
    })),

  endIncome: operation(z.object({ id: input.id, lastDate: input.date }), ({ db, user }, { id, lastDate }) =>
    db.transaction((tx) => {
      ownSource(tx, user, id);
      const before = schedulesOf(tx, id);
      if (!before.some((s) => s.effectiveFrom <= lastDate)) throw new AppError("invalid", "The last day must be after this income started.");
      tx.delete(paySchedule).where(and(eq(paySchedule.incomeSourceId, id), gte(paySchedule.effectiveFrom, addDays(lastDate, 1)))).run();
      const last = schedulesOf(tx, id).at(-1)!;
      tx.update(paySchedule).set({ effectiveTo: lastDate }).where(eq(paySchedule.id, last.id)).run();
      audit(tx, user.id, "income_source", id, "end", before, schedulesOf(tx, id));
      const keptChecks = rescheduleChecks(tx, user, id, addDays(lastDate, 1), null);
      generateBills(tx, user);
      return { keptChecks };
    })),
};
