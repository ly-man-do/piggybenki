import { cycleOf, daysBetween, SERVICES, servicePeriod, statementAnchor, UNITS, type ISODate } from "@piggybenki/core";
import { schema, type Tx } from "@piggybenki/data";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { ownBill } from "./bills.ts";
import { audit, operation, today, type User } from "./context.ts";
import { AppError, notFound } from "./errors.ts";
import * as input from "./inputs.ts";
import { localHours } from "./weather.ts";

const { bill, billInstance, profileAddress, provider, statement, statementLine } = schema;
type Statement = typeof statement.$inferSelect;

function ownProvider(tx: Tx, user: User, id: number) {
  const row = tx.select().from(provider).where(and(eq(provider.id, id), eq(provider.userId, user.id))).get();
  if (!row) throw notFound("That provider");
  return row;
}
function ownStatement(tx: Tx, user: User, id: number): Statement {
  const row = tx.select().from(statement).where(and(eq(statement.id, id), eq(statement.userId, user.id))).get();
  if (!row) throw notFound("That statement");
  return row;
}

/**
 * Puts a statement's total on its provider's bill for that month, so it is entered once.
 * An amount someone already recorded on a paid bill is left alone.
 */
export function fillBill(tx: Tx, user: User, s: Statement): void {
  const { billId } = ownProvider(tx, user, s.providerId);
  if (billId === null) return;
  const wanted = s.dueDate ?? statementAnchor(s);
  const taken = new Set(tx.select().from(statement).where(eq(statement.userId, user.id)).all().filter((x) => x.id !== s.id).map((x) => x.billInstanceId));
  const target = tx.select().from(billInstance).where(eq(billInstance.billId, billId)).all()
    .filter((i) => !taken.has(i.id) && !i.notApplicable)
    .map((i) => ({ i, away: i.cycle === cycleOf(wanted) ? 0 : Math.abs(daysBetween(i.dueDate, wanted)) }))
    .filter((x) => x.away <= 20).sort((a, b) => a.away - b.away)[0]?.i;
  if (!target || (target.paidDate !== null && target.actualCents !== null && target.actualCents !== s.totalCents)) return;
  tx.update(billInstance).set({ actualCents: s.totalCents, ...(s.dueDate && { dueDate: s.dueDate, dueEdited: true }) }).where(eq(billInstance.id, target.id)).run();
  tx.update(statement).set({ billInstanceId: target.id }).where(eq(statement.id, s.id)).run();
}

/** Takes back an amount that came from a statement, unless it has been paid or changed since. */
function releaseBill(tx: Tx, s: Statement): void {
  if (s.billInstanceId === null) return;
  tx.update(statement).set({ billInstanceId: null }).where(eq(statement.id, s.id)).run();
  const i = tx.select().from(billInstance).where(eq(billInstance.id, s.billInstanceId)).get();
  if (i && i.paidDate === null && i.actualCents === s.totalCents) tx.update(billInstance).set({ actualCents: null }).where(eq(billInstance.id, i.id)).run();
}

const line = z.object({
  service: z.enum(SERVICES),
  label: z.string().trim().max(60).default(""),
  costCents: input.signedCents.nullable().default(null),
  usage: z.number().min(0, "Enter usage of zero or more.").max(1e9).nullable().default(null),
  unit: z.enum(UNITS).nullable().default(null),
}).refine((l) => l.usage === null || l.unit !== null, "Choose a unit for the usage.");

export const statementFields = z.object({
  statementDate: input.date.nullable().default(null),
  periodStart: input.date.nullable().default(null),
  periodEnd: input.date.nullable().default(null),
  dueDate: input.date.nullable().default(null),
  totalCents: input.signedCents,
  lines: z.array(line).min(1, "Add at least one service.").max(12),
}).refine((s) => s.statementDate || s.periodEnd || s.dueDate, "Enter a statement date or a due date.")
  .refine((s) => !s.periodStart || (s.periodEnd ?? s.statementDate ?? s.dueDate)! >= s.periodStart, "The service period must end after it starts.")
  .refine((s) => {
    const known = s.lines.filter((l) => l.costCents !== null);
    const sum = known.reduce((t, l) => t + l.costCents!, 0);
    return known.length < s.lines.length ? sum <= Math.max(s.totalCents, 0) || sum === s.totalCents : sum === s.totalCents;
  }, "The service costs must add up to the total. Put any fees on the service they belong to.");
const statementInput = z.intersection(statementFields, z.object({ providerId: input.id }));
export type StatementInput = z.output<typeof statementInput>;

export function insertStatement(tx: Tx, user: User, { lines, ...values }: StatementInput): number {
  const row = tx.insert(statement).values({ userId: user.id, ...values }).returning().get();
  writeLines(tx, user, row.id, values.totalCents, lines);
  fillBill(tx, user, row);
  return row.id;
}
function writeLines(tx: Tx, user: User, statementId: number, totalCents: number, lines: StatementInput["lines"]): void {
  // With a single service there is nothing to split, so it carries the whole total.
  const rows = lines.length === 1 ? [{ ...lines[0]!, costCents: totalCents }] : lines;
  tx.insert(statementLine).values(rows.map((l) => ({ userId: user.id, statementId, ...l, unit: l.usage === null ? null : l.unit }))).run();
}

export const utilities = {
  listUtilities: operation(z.object({}), ({ db, user }) => {
    const providers = db.select({ id: provider.id, name: provider.name, billId: provider.billId }).from(provider).where(eq(provider.userId, user.id)).orderBy(provider.name).all();
    const lines = Map.groupBy(db.select().from(statementLine).where(eq(statementLine.userId, user.id)).orderBy(statementLine.id).all(), (l) => l.statementId);
    const byProvider = Map.groupBy(db.select().from(statement).where(eq(statement.userId, user.id)).all(), (s) => s.providerId);
    const statements = [...byProvider.values()].flatMap((own) => {
      const sorted = own.sort((a, b) => (statementAnchor(a) < statementAnchor(b) ? -1 : 1));
      return sorted.map((s, i) => ({
        id: s.id, providerId: s.providerId, statementDate: s.statementDate, periodStart: s.periodStart, periodEnd: s.periodEnd, dueDate: s.dueDate,
        totalCents: s.totalCents, onBill: s.billInstanceId !== null, anchor: statementAnchor(s), period: servicePeriod(s, sorted[i - 1]),
        lines: (lines.get(s.id) ?? []).map(({ service, label, costCents, usage, unit }) => ({ service, label, costCents, usage, unit })),
      }));
    }).sort((a, b) => (a.anchor < b.anchor ? 1 : -1));
    const starts = statements.map((s) => s.period.start);
    const daily = new Map<ISODate, { total: number; n: number }>();
    if (starts.length) {
      for (const h of localHours(db, user, starts.reduce((a, b) => (a < b ? a : b)), today(user))) {
        const d = daily.get(h.date) ?? { total: 0, n: 0 };
        daily.set(h.date, { total: d.total + h.temperatureC, n: d.n + 1 });
      }
    }
    const addresses = db.select().from(profileAddress).where(eq(profileAddress.userId, user.id)).all();
    return {
      today: today(user), providers, statements,
      bills: db.select({ id: bill.id, name: bill.name }).from(bill).where(eq(bill.userId, user.id)).orderBy(bill.name).all(),
      /** Mean temperature by local day. Days with too few hours are left out rather than guessed. */
      daily: [...daily].filter(([, d]) => d.n >= 20).map(([date, d]) => ({ date, meanC: Math.round((d.total / d.n) * 100) / 100 })),
      weather: !addresses.length ? ("no_address" as const) : addresses.some((a) => a.latitude === null) ? ("not_located" as const) : ("ready" as const),
    };
  }),

  weatherHours: operation(z.object({ from: input.date, to: input.date }).refine((v) => v.from <= v.to && daysBetween(v.from, v.to) <= 366, "Choose a range of a year or less."),
    ({ db, user }, { from, to }) => localHours(db, user, from, to)),

  refreshWeather: operation(z.object({}), async ({ db, user, system }) => {
    await system.refreshWeather(user.id);
    return { located: !db.select().from(profileAddress).where(eq(profileAddress.userId, user.id)).all().some((a) => a.latitude === null) };
  }),

  saveProvider: operation(z.object({ id: input.id.nullable().default(null), name: input.label("a name"), billId: input.id.nullable().default(null) }),
    ({ db, user }, { id, name, billId }) => db.transaction((tx) => {
      if (billId !== null) ownBill(tx, user, billId);
      const same = tx.select().from(provider).where(and(eq(provider.userId, user.id), eq(provider.name, name))).get();
      if (same && same.id !== id) throw new AppError("conflict", "You already have a provider with that name.");
      if (id === null) return { id: tx.insert(provider).values({ userId: user.id, name, billId }).returning().get().id };
      const before = ownProvider(tx, user, id);
      tx.update(provider).set({ name, billId }).where(eq(provider.id, id)).run();
      if (before.billId !== billId) {
        const own = tx.select().from(statement).where(eq(statement.providerId, id)).all();
        for (const s of own) releaseBill(tx, s);
        for (const s of own) fillBill(tx, user, s);
      }
      return { id };
    })),

  removeProvider: operation(z.object({ id: input.id }), ({ db, user }, { id }) => db.transaction((tx) => {
    ownProvider(tx, user, id);
    if (tx.select().from(statement).where(eq(statement.providerId, id)).get()) throw new AppError("conflict", "Remove this provider's statements first.");
    tx.delete(provider).where(eq(provider.id, id)).run();
  })),

  saveStatement: operation(z.intersection(statementInput, z.object({ id: input.id.nullable().default(null) })), ({ db, user, system }, { id, ...values }) => {
    const saved = db.transaction((tx) => {
      ownProvider(tx, user, values.providerId);
      if (id === null) {
        const created = insertStatement(tx, user, values);
        audit(tx, user.id, "statement", created, "create", null, values);
        return created;
      }
      const before = ownStatement(tx, user, id);
      releaseBill(tx, before);
      const { lines, ...fields } = values;
      const after = tx.update(statement).set(fields).where(eq(statement.id, id)).returning().get();
      tx.delete(statementLine).where(eq(statementLine.statementId, id)).run();
      writeLines(tx, user, id, fields.totalCents, lines);
      fillBill(tx, user, after);
      audit(tx, user.id, "statement", id, "update", before, values);
      return id;
    });
    void system.refreshWeather(user.id); // an older statement needs older weather
    return { id: saved, onBill: db.select().from(statement).where(eq(statement.id, saved)).get()!.billInstanceId !== null };
  }),

  removeStatement: operation(z.object({ id: input.id }), ({ db, user }, { id }) => db.transaction((tx) => {
    const before = ownStatement(tx, user, id);
    releaseBill(tx, before);
    const lines = tx.select().from(statementLine).where(inArray(statementLine.statementId, [id])).all();
    tx.delete(statement).where(eq(statement.id, id)).run();
    audit(tx, user.id, "statement", id, "remove", { ...before, lines }, null);
  })),
};
