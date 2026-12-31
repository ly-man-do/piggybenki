import { applyScenario, daysBetween, estimate, type EstimateOptions, type ScenarioChange } from "@piggybenki/core";
import { schema, type Tx } from "@piggybenki/data";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { loadBudget } from "./budget.ts";
import { operation, today, type User } from "./context.ts";
import { AppError, notFound } from "./errors.ts";
import * as input from "./inputs.ts";

const { oneTimeItem, scenario, scenarioChange } = schema;

function ownScenario(tx: Tx, user: User, id: number) {
  const row = tx.select().from(scenario).where(and(eq(scenario.id, id), eq(scenario.userId, user.id))).get();
  if (!row) throw notFound("That scenario");
  return row;
}

const name = input.label("a name");
const change = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("income_amount"), incomeSourceId: input.id, amountCents: input.cents, from: input.date }),
  z.object({ kind: z.literal("expense_amount"), expenseId: input.id, amount: input.amount, from: input.date }),
  z.object({ kind: z.literal("expense_end"), expenseId: input.id, from: input.date }),
  z.object({ kind: z.literal("expense_add"), name, amount: input.amount, from: input.date }),
  z.object({ kind: z.literal("bill_amount"), billId: input.id, amountCents: input.cents, from: input.date }),
  z.object({ kind: z.literal("bill_end"), billId: input.id, from: input.date }),
  z.object({ kind: z.literal("one_time"), name, amountCents: input.signedCents, date: input.date }),
]);

export const estimator = {
  estimatorSetup: operation(z.object({}), ({ db, user }) => {
    const budget = loadBudget(db, user);
    const now = today(user);
    const changes = Map.groupBy(db.select().from(scenarioChange).where(eq(scenarioChange.userId, user.id)).orderBy(scenarioChange.id).all(), (c) => c.scenarioId);
    const active = (endDate: string | null) => !endDate || endDate >= now;
    return {
      today: now,
      // Only income with a schedule has an amount to change.
      sources: budget.sources.filter((s) => s.schedules.some((x) => x.cadence.type !== "irregular")).map((s) => ({ id: s.id, name: s.name })),
      // An expense paid through a bill is changed by changing the bill, because the bill is what is counted.
      expenses: budget.expenses.filter((e) => active(e.endDate) && !budget.bills.some((b) => b.expenseId === e.id && active(b.endDate))).map((e) => ({ id: e.id, name: e.name })),
      bills: budget.bills.filter((b) => active(b.endDate)).map((b) => ({ id: b.id, name: b.name })),
      names: {
        expenses: Object.fromEntries(budget.expenses.map((e) => [e.id, e.name])),
        bills: Object.fromEntries(budget.bills.map((b) => [b.id, b.name])),
      },
      oneTime: db.select({ id: oneTimeItem.id, name: oneTimeItem.name, date: oneTimeItem.date, amountCents: oneTimeItem.amountCents })
        .from(oneTimeItem).where(eq(oneTimeItem.userId, user.id)).orderBy(oneTimeItem.date).all(),
      scenarios: db.select().from(scenario).where(eq(scenario.userId, user.id)).orderBy(scenario.name).all()
        .map((s) => ({ id: s.id, name: s.name, changes: (changes.get(s.id) ?? []).map((c) => ({ id: c.id, change: c.change })) })),
    };
  }),

  estimate: operation(
    z.object({
      from: input.date, to: input.date, mode: z.enum(["date", "average"]), startingBalanceCents: input.signedCents.default(0),
      scenarioId: input.id.nullable().default(null),
    }).refine((v) => v.from <= v.to, "The end date must be on or after the start date.")
      .refine((v) => daysBetween(v.from, v.to) <= 366 * 5, "Choose a period of five years or less."),
    ({ db, user }, { scenarioId, ...options }) => {
      const budget = loadBudget(db, user);
      const current = estimate(budget, options satisfies EstimateOptions);
      if (scenarioId === null) return { current, scenario: null };
      ownScenario(db, user, scenarioId);
      const changes = db.select().from(scenarioChange).where(eq(scenarioChange.scenarioId, scenarioId)).orderBy(scenarioChange.id).all().map((c) => c.change);
      return { current, scenario: estimate(applyScenario(budget, changes), options) };
    }),

  saveScenario: operation(z.object({ id: input.id.nullable().default(null), name }), ({ db, user }, { id, name }) => {
    if (id === null) return { id: db.insert(scenario).values({ userId: user.id, name }).returning().get().id };
    ownScenario(db, user, id);
    db.update(scenario).set({ name }).where(eq(scenario.id, id)).run();
    return { id };
  }),
  removeScenario: operation(z.object({ id: input.id }), ({ db, user }, { id }) => {
    ownScenario(db, user, id);
    db.delete(scenario).where(eq(scenario.id, id)).run();
  }),
  addScenarioChange: operation(z.object({ scenarioId: input.id, change }), ({ db, user }, { scenarioId, change }) => {
    ownScenario(db, user, scenarioId);
    const budget = loadBudget(db, user);
    const c: ScenarioChange = change;
    const known = "incomeSourceId" in c ? budget.sources.some((s) => s.id === c.incomeSourceId)
      : "expenseId" in c ? budget.expenses.some((e) => e.id === c.expenseId)
      : "billId" in c ? budget.bills.some((b) => b.id === c.billId) : true;
    if (!known) throw notFound("That item");
    return { id: db.insert(scenarioChange).values({ userId: user.id, scenarioId, change }).returning().get().id };
  }),
  removeScenarioChange: operation(z.object({ id: input.id }), ({ db, user }, { id }) => {
    if (!db.delete(scenarioChange).where(and(eq(scenarioChange.id, id), eq(scenarioChange.userId, user.id))).returning().get()) throw notFound("That change");
  }),

  saveOneTime: operation(z.object({ id: input.id.nullable().default(null), name, date: input.date, amountCents: input.signedCents }), ({ db, user }, { id, ...values }) => {
    if (values.amountCents === 0) throw new AppError("invalid", "Enter an amount other than zero.");
    if (id === null) return { id: db.insert(oneTimeItem).values({ userId: user.id, ...values }).returning().get().id };
    if (!db.update(oneTimeItem).set(values).where(and(eq(oneTimeItem.id, id), eq(oneTimeItem.userId, user.id))).returning().get()) throw notFound("That item");
    return { id };
  }),
  removeOneTime: operation(z.object({ id: input.id }), ({ db, user }, { id }) => {
    if (!db.delete(oneTimeItem).where(and(eq(oneTimeItem.id, id), eq(oneTimeItem.userId, user.id))).returning().get()) throw notFound("That item");
  }),
};
