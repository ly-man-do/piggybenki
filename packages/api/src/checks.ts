import { checkTotals, clampRange, LINE_STATUSES, payDates, type LineStatus } from "@piggybenki/core";
import { schema, type Tx } from "@piggybenki/data";
import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { generateBills } from "./bills.ts";
import { audit, operation, today, type User } from "./context.ts";
import { AppError, notFound } from "./errors.ts";
import { ownSource } from "./income.ts";
import * as input from "./inputs.ts";
import { fillLines, type Paycheck } from "./sync.ts";

const { checkLine, expense, incomeSource, paycheck, paySchedule } = schema;
type Line = typeof checkLine.$inferSelect;

function ownCheck(tx: Tx, user: User, id: number): Paycheck {
  const row = tx.select().from(paycheck).where(and(eq(paycheck.id, id), eq(paycheck.userId, user.id), isNull(paycheck.removedAt))).get();
  if (!row) throw notFound("That check");
  return row;
}

function openCheck(tx: Tx, user: User, id: number): Paycheck {
  const row = ownCheck(tx, user, id);
  if (row.closedAt) throw new AppError("conflict", "This check is closed. Reopen it to make changes.");
  return row;
}

function ownLine(tx: Tx, user: User, id: number): Line {
  const row = tx.select().from(checkLine).where(and(eq(checkLine.id, id), eq(checkLine.userId, user.id))).get();
  if (!row) throw notFound("That line");
  openCheck(tx, user, row.paycheckId);
  return row;
}

function ownOneOff(tx: Tx, user: User, id: number): Line {
  const row = ownLine(tx, user, id);
  if (row.expenseId !== null) throw new AppError("invalid", "This line comes from an expense. Change it in Expenses.");
  return row;
}

const lineState = (l: Line) => ({ actualCents: l.actualCents, status: l.status });

const present = (c: Paycheck, lines: Line[]) => ({
  id: c.id, incomeSourceId: c.incomeSourceId, date: c.date, scheduledDate: c.scheduledDate, amountCents: c.amountCents,
  closed: c.closedAt !== null,
  lines: lines.map(({ id, expenseId, label, plannedCents, actualCents, status }) => ({ id, expenseId, label, plannedCents, actualCents, status })),
  ...checkTotals(c.amountCents, lines),
});

const oneOff = z.object({ label: input.label("a name"), amountCents: input.signedCents });

export const checks = {
  listChecks: operation(z.object({ year: z.number().int().min(1970).max(2199) }), ({ db, user }, { year }) => {
    const mine = and(eq(paycheck.userId, user.id), isNull(paycheck.removedAt));
    const rows = db.select().from(paycheck)
      .where(and(mine, gte(paycheck.date, `${year}-01-01`), lte(paycheck.date, `${year}-12-31`)))
      .orderBy(asc(paycheck.date), asc(paycheck.id)).all();
    const lines = rows.length
      ? Map.groupBy(db.select().from(checkLine).where(inArray(checkLine.paycheckId, rows.map((r) => r.id))).orderBy(checkLine.id).all(), (l) => l.paycheckId)
      : new Map<number, Line[]>();
    const used = new Set([...lines.values()].flat().map((l) => l.expenseId));
    return {
      today: today(user),
      years: [...new Set(db.select({ date: paycheck.date }).from(paycheck).where(mine).all().map((r) => Number(r.date.slice(0, 4))))].sort(),
      sources: db.select({ id: incomeSource.id, name: incomeSource.name, kind: incomeSource.kind }).from(incomeSource).where(eq(incomeSource.userId, user.id)).orderBy(incomeSource.id).all(),
      expenses: db.select({ id: expense.id, name: expense.name, category: expense.category }).from(expense)
        .where(eq(expense.userId, user.id)).orderBy(expense.sortOrder, expense.id).all().filter((e) => used.has(e.id)),
      checks: rows.map((c) => present(c, lines.get(c.id) ?? [])),
    };
  }),

  /** One check with its neighbours. Without an id, the next check due, or the latest one if none is ahead. */
  getCheck: operation(z.object({ id: input.id.nullable().default(null) }), ({ db, user }, { id }) => {
    const now = today(user);
    const all = db.select().from(paycheck).where(and(eq(paycheck.userId, user.id), isNull(paycheck.removedAt)))
      .orderBy(asc(paycheck.date), asc(paycheck.id)).all();
    const ahead = all.findIndex((c) => c.date >= now);
    const index = id === null ? (ahead === -1 ? all.length - 1 : ahead) : all.findIndex((c) => c.id === id);
    const check = all[index];
    if (!check) {
      if (id !== null) throw notFound("That check");
      return null;
    }
    const rows = db.select({ line: checkLine, name: expense.name, order: expense.sortOrder }).from(checkLine)
      .leftJoin(expense, eq(checkLine.expenseId, expense.id)).where(eq(checkLine.paycheckId, check.id)).all()
      .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.line.id - b.line.id);
    const { lines, ...rest } = present(check, rows.map((r) => r.line));
    const source = db.select().from(incomeSource).where(eq(incomeSource.id, check.incomeSourceId)).get()!;
    return {
      ...rest,
      lines: lines.map((l, i) => ({ ...l, name: rows[i]!.name ?? l.label ?? "" })),
      source: source.name, kind: source.kind,
      previousId: all[index - 1]?.id ?? null,
      nextId: all[index + 1]?.id ?? null,
    };
  }),

  /** Records a payment the schedule does not cover, such as a payout, a late rent or a bonus. */
  addPayment: operation(z.object({ incomeSourceId: input.id, date: input.date, amountCents: input.cents }), ({ db, user }, { incomeSourceId, date, amountCents }) =>
    db.transaction((tx) => {
      const { name } = ownSource(tx, user, incomeSourceId);
      const same = tx.select().from(paycheck).where(and(eq(paycheck.incomeSourceId, incomeSourceId), eq(paycheck.scheduledDate, date))).get();
      const planned = tx.select().from(paySchedule).where(eq(paySchedule.incomeSourceId, incomeSourceId)).all()
        .some((s) => payDates(s.cadence, s.weekendRule, ...clampRange(s, date, date)).length > 0);
      if ((same && !same.removedAt) || (!same && planned)) {
        throw new AppError("conflict", `${name} already has a payment on that date. Change its amount instead, or choose another date.`);
      }
      // A removed payment leaves a marker with the same date, so it is reused, without its old lines.
      if (same) tx.delete(checkLine).where(eq(checkLine.paycheckId, same.id)).run();
      const values = { date, amountCents, extra: true, dateEdited: true, amountEdited: true, closedAt: null, removedAt: null };
      const row = same
        ? tx.update(paycheck).set(values).where(eq(paycheck.id, same.id)).returning().get()
        : tx.insert(paycheck).values({ userId: user.id, incomeSourceId, scheduledDate: date, ...values }).returning().get();
      audit(tx, user.id, "paycheck", row.id, "add", null, { incomeSourceId, date, amountCents });
      fillLines(tx, user, [row]);
      generateBills(tx, user);
      return { id: row.id };
    })),

  updateCheck: operation(z.object({ id: input.id, date: input.date.optional(), amountCents: input.cents.optional() }),
    ({ db, user }, { id, date, amountCents }) => db.transaction((tx) => {
      const before = openCheck(tx, user, id);
      const newDate = date !== undefined && date !== before.date;
      const newAmount = amountCents !== undefined && amountCents !== before.amountCents;
      if (!newDate && !newAmount) return;
      const after = tx.update(paycheck).set({
        ...(newDate && { date, dateEdited: true }), ...(newAmount && { amountCents, amountEdited: true }),
      }).where(eq(paycheck.id, id)).returning().get();
      audit(tx, user.id, "paycheck", id, "update",
        { date: before.date, amountCents: before.amountCents }, { date: after.date, amountCents: after.amountCents });
      fillLines(tx, user, [after], { percentOnly: !newDate });
      generateBills(tx, user);
    })),

  updateLine: operation(
    z.object({ id: input.id, actualCents: input.signedCents.nullable().optional(), status: z.enum(LINE_STATUSES).optional() }),
    ({ db, user }, { id, actualCents, status }) => db.transaction((tx) => {
      const before = ownLine(tx, user, id);
      const next: { actualCents: number | null; status: LineStatus } = {
        actualCents: actualCents === undefined ? before.actualCents : actualCents,
        status: status ?? before.status,
      };
      if (actualCents === undefined && status !== undefined && status !== before.status) {
        // Done records what was planned, so a later change to the expense cannot alter it. Undoing that restores the plan.
        if (status === "done") next.actualCents ??= before.plannedCents;
        else if (before.status === "done" && before.actualCents === before.plannedCents) next.actualCents = null;
      }
      tx.update(checkLine).set(next).where(eq(checkLine.id, id)).run();
      audit(tx, user.id, "check_line", id, "update", lineState(before), next);
      return { previous: lineState(before) };
    })),

  addOneOff: operation(oneOff.extend({ checkId: input.id }), ({ db, user }, { checkId, label, amountCents }) =>
    db.transaction((tx) => {
      openCheck(tx, user, checkId);
      const row = tx.insert(checkLine).values({ userId: user.id, paycheckId: checkId, label, plannedCents: amountCents }).returning().get();
      audit(tx, user.id, "check_line", row.id, "create", null, { checkId, label, amountCents });
      return { id: row.id };
    })),

  updateOneOff: operation(oneOff.extend({ id: input.id }), ({ db, user }, { id, label, amountCents }) =>
    db.transaction((tx) => {
      const before = ownOneOff(tx, user, id);
      tx.update(checkLine).set({ label, plannedCents: amountCents }).where(eq(checkLine.id, id)).run();
      audit(tx, user.id, "check_line", id, "edit", { label: before.label, amountCents: before.plannedCents }, { label, amountCents });
    })),

  removeOneOff: operation(z.object({ id: input.id }), ({ db, user }, { id }) =>
    db.transaction((tx) => {
      const before = ownOneOff(tx, user, id);
      tx.delete(checkLine).where(eq(checkLine.id, id)).run();
      audit(tx, user.id, "check_line", id, "remove", before, null);
    })),

  closeCheck: operation(z.object({ id: input.id, markDone: z.boolean().default(false) }), ({ db, user }, { id, markDone }) =>
    db.transaction((tx) => {
      openCheck(tx, user, id);
      if (markDone) {
        const pending = tx.select().from(checkLine).where(and(eq(checkLine.paycheckId, id), eq(checkLine.status, "pending"))).all();
        for (const l of pending) {
          tx.update(checkLine).set({ status: "done", actualCents: l.actualCents ?? l.plannedCents }).where(eq(checkLine.id, l.id)).run();
        }
      }
      tx.update(paycheck).set({ closedAt: new Date().toISOString() }).where(eq(paycheck.id, id)).run();
      audit(tx, user.id, "paycheck", id, "close", null, { markDone });
    })),

  reopenCheck: operation(z.object({ id: input.id }), ({ db, user }, { id }) =>
    db.transaction((tx) => {
      const before = ownCheck(tx, user, id);
      if (!before.closedAt) return;
      tx.update(paycheck).set({ closedAt: null }).where(eq(paycheck.id, id)).run();
      audit(tx, user.id, "paycheck", id, "reopen", { closedAt: before.closedAt }, null);
    })),

  removeCheck: operation(z.object({ id: input.id }), ({ db, user }, { id }) =>
    db.transaction((tx) => {
      const before = openCheck(tx, user, id);
      tx.update(paycheck).set({ removedAt: new Date().toISOString() }).where(eq(paycheck.id, id)).run();
      audit(tx, user.id, "paycheck", id, "remove", before, null);
      generateBills(tx, user);
    })),
};
