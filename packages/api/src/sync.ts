import {
  addDays, checksPerYear, clampRange, dateInMonth, isActiveOn, isBonus, isFundedBy, payDates, perCheckAmount, scheduleOn, versionOn, yearOf,
  type Cadence, type ExpenseAmount, type ISODate, type WeekendRule,
} from "@piggybenki/core";
import { schema, type Tx } from "@piggybenki/data";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { today, type User } from "./context.ts";

const { checkLine, expense, expenseVersion, incomeSource, paycheck, paySchedule } = schema;
export type Paycheck = typeof paycheck.$inferSelect;
export type Version = typeof expenseVersion.$inferSelect;

export const amountOf = (v: Version): ExpenseAmount =>
  v.type === "percent"
    ? { type: "percent", percentBp: v.percentBp! }
    : { type: "fixed", amountCents: v.amountCents!, frequency: v.frequency! };

/** Checks and bills are created at least six months ahead, and always to the end of a year, so no year is half filled in. */
export const horizon = (from: ISODate): ISODate => dateInMonth(yearOf(addDays(from, 183)), 12, 31);

/** Creates any check the schedules call for that does not exist yet, and fills in its lines. Safe to repeat. */
export function generateChecks(tx: Tx, user: User): void {
  const until = horizon(today(user));
  const schedules = tx.select().from(paySchedule).where(eq(paySchedule.userId, user.id)).all();
  const existing = tx.select().from(paycheck).where(eq(paycheck.userId, user.id)).all();
  const known = new Set(existing.map((c) => `${c.incomeSourceId}:${c.scheduledDate}`));
  const created: Paycheck[] = [];
  for (const s of schedules) {
    for (const { scheduled, date } of payDates(s.cadence, s.weekendRule, ...clampRange(s, s.effectiveFrom, until))) {
      if (known.has(`${s.incomeSourceId}:${scheduled}`)) continue;
      created.push(tx.insert(paycheck).values({
        userId: user.id, incomeSourceId: s.incomeSourceId, scheduledDate: scheduled, date, amountCents: s.amountCents,
      }).returning().get());
    }
  }
  fillLines(tx, user, created);
}

/** Updates planned amounts on open checks dated on or after `from`. */
export function syncFrom(tx: Tx, user: User, from: ISODate): void {
  fillLines(tx, user, openChecks(tx, user).filter((c) => c.date >= from));
}

export const openChecks = (tx: Tx, user: User): Paycheck[] =>
  tx.select().from(paycheck).where(and(eq(paycheck.userId, user.id), isNull(paycheck.closedAt), isNull(paycheck.removedAt))).all();

/**
 * Makes each check's lines match the expense versions in effect on its date.
 * Actual amounts are never changed, and a line someone has worked on is never removed.
 * With `percentOnly`, only the plan of existing percent lines is recalculated.
 */
export function fillLines(tx: Tx, user: User, checks: Paycheck[], { percentOnly = false } = {}): void {
  const open = checks.filter((c) => !c.closedAt && !c.removedAt);
  if (!open.length) return;
  const mine = <T extends { userId: any }>(t: T) => eq(t.userId, user.id);
  const primaryId = tx.select().from(incomeSource).where(and(mine(incomeSource), eq(incomeSource.isPrimary, true))).get()?.id;
  const expenses = tx.select().from(expense).where(mine(expense)).all();
  const versions = Map.groupBy(tx.select().from(expenseVersion).where(mine(expenseVersion)).all(), (v) => v.expenseId);
  const schedules = Map.groupBy(tx.select().from(paySchedule).where(mine(paySchedule)).all(), (s) => s.incomeSourceId);
  const lines = Map.groupBy(
    tx.select().from(checkLine).where(and(mine(checkLine), inArray(checkLine.paycheckId, open.map((c) => c.id)))).all(),
    (l) => l.paycheckId,
  );

  for (const check of open) {
    const inEffect = scheduleOn(schedules.get(check.incomeSourceId) ?? [], check.scheduledDate);
    const perYear = inEffect ? checksPerYear(inEffect.cadence, check.date) : 1;
    const bonus = isBonus(check, schedules.get(check.incomeSourceId) ?? []);
    const current = new Map((lines.get(check.id) ?? []).filter((l) => l.expenseId !== null).map((l) => [l.expenseId, l]));
    for (const e of expenses) {
      const version = versionOn(versions.get(e.id) ?? [], check.date);
      if (!version) continue;
      const line = current.get(e.id);
      if (percentOnly && (!line || version.type !== "percent")) continue;
      const funded = isActiveOn(e, check.date) && isFundedBy({ ...version, amount: amountOf(version) }, check.incomeSourceId, primaryId) && !(bonus && version.type !== "percent");
      const planned = funded ? perCheckAmount(amountOf(version), perYear, check.amountCents) : 0;
      if (!line) {
        if (funded) tx.insert(checkLine).values({ userId: user.id, paycheckId: check.id, expenseId: e.id, plannedCents: planned }).run();
      } else if (!funded && line.actualCents === null && line.status === "pending") {
        tx.delete(checkLine).where(eq(checkLine.id, line.id)).run();
      } else if (line.plannedCents !== planned) {
        tx.update(checkLine).set({ plannedCents: planned }).where(eq(checkLine.id, line.id)).run();
      }
    }
  }
}

/** Lines someone has typed in, marked or added. A check with any of these is kept when its schedule changes. */
export function isTouched(tx: Tx, check: Paycheck): boolean {
  if (check.dateEdited || check.amountEdited || check.closedAt) return true;
  return tx.select().from(checkLine).where(eq(checkLine.paycheckId, check.id)).all()
    .some((l) => l.expenseId === null || l.actualCents !== null || l.status !== "pending");
}

export interface NewSchedule { cadence: Cadence; weekendRule: WeekendRule; amountCents: number; effectiveFrom: ISODate }

/** Matches a source's open checks to a schedule that starts at `from`. Returns how many off-schedule checks were kept. */
export function rescheduleChecks(tx: Tx, user: User, incomeSourceId: number, from: ISODate, next: NewSchedule | null): number {
  const wanted = new Map(
    next ? payDates(next.cadence, next.weekendRule, from, horizon(today(user))).map((d) => [d.scheduled, d.date]) : [],
  );
  let kept = 0;
  const affected = openChecks(tx, user).filter((c) => c.incomeSourceId === incomeSourceId && c.scheduledDate >= from && !c.extra);
  for (const check of affected) {
    const date = wanted.get(check.scheduledDate);
    if (date !== undefined && next) {
      tx.update(paycheck).set({
        date: check.dateEdited ? check.date : date,
        amountCents: check.amountEdited ? check.amountCents : next.amountCents,
      }).where(eq(paycheck.id, check.id)).run();
    } else if (isTouched(tx, check)) kept++;
    else tx.delete(paycheck).where(eq(paycheck.id, check.id)).run();
  }
  generateChecks(tx, user);
  fillLines(tx, user, openChecks(tx, user).filter((c) => c.incomeSourceId === incomeSourceId && c.scheduledDate >= from));
  return kept;
}
