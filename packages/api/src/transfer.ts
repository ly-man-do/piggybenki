import { accountLabel, BILL_INTERVALS, cycleOf, daysBetween, INTERVAL_LABEL, PER_CHECK, splitAccount, type ISODate } from "@piggybenki/core";
import type { Table } from "@piggybenki/core/workbook";
import { schema } from "@piggybenki/data";
import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { expectedAmounts, generateBills, ownBill } from "./bills.ts";
import { audit, operation, today } from "./context.ts";
import { AppError, notFound } from "./errors.ts";
import { amountColumns, ownExpense } from "./expenses.ts";
import { ownSource } from "./income.ts";
import * as input from "./inputs.ts";
import { amountOf, fillLines, generateChecks, type Paycheck } from "./sync.ts";
import { insertStatement, statementFields } from "./utilities.ts";

const s = schema;
const key = z.string().min(1).max(200);
/** An existing record to add to, or null to create one. */
const use = input.id.nullable().default(null);
const month = z.object({ cycle: input.cycle, dueDate: input.date.nullable(), amountCents: input.cents.nullable(), paidDate: input.date.nullable() });

const workbookInput = z.object({
  income: z.discriminatedUnion("type", [
    z.object({ type: z.literal("new"), name: input.label("a name for the income"), schedule: input.schedule }),
    z.object({ type: z.literal("existing"), id: input.id }),
  ]),
  /** Marks past checks and past autopay bills as done, so they do not show up as waiting. */
  finishPast: z.boolean(),
  checks: z.array(z.object({ date: input.date, amountCents: input.cents, lines: z.array(z.object({ key, cents: input.cents })).max(300) })).max(500),
  expenses: z.array(z.object({
    key, use, name: input.label("a name for each expense"), startDate: input.date,
    versions: z.array(z.object({ amount: input.amount, effectiveDate: input.date })).min(1).max(200),
  })).max(300),
  bills: z.array(z.object({
    key, use, name: input.label("a name for each bill"), expectedCents: input.cents.nullable(), percentBp: input.percentBp.nullable().default(null),
    intervalMonths: z.number().refine((n) => n !== PER_CHECK && (BILL_INTERVALS as readonly number[]).includes(n), "Choose a frequency for each bill."),
    firstDue: input.date, dueDay: z.number().int().min(1).max(31), autopay: z.boolean(), account: input.accountName.nullable(), expenseKey: key.nullable(),
    months: z.array(month).max(36),
  })).max(300),
  providers: z.array(z.object({ use, name: input.label("a name for each provider"), billKey: key.nullable(), statements: z.array(statementFields).max(1000) })).max(50),
});

export const transfer = {
  /** Saves a reviewed workbook in one step: all of it, or nothing if any part fails. */
  importWorkbook: operation(workbookInput, ({ db, user, system }, plan) => {
    const result = db.transaction((tx) => {
      const now = today(user);
      const counts = { checks: 0, closedChecks: 0, expenses: 0, bills: 0, statements: 0, repeatedStatements: 0 };

      let sourceId: number;
      if (plan.income.type === "new") {
        const isPrimary = !tx.select().from(s.incomeSource).where(and(eq(s.incomeSource.userId, user.id), eq(s.incomeSource.isPrimary, true))).get();
        if (plan.income.schedule.cadence.type === "irregular") throw new AppError("invalid", "Choose how often you are paid.");
        sourceId = tx.insert(s.incomeSource).values({ userId: user.id, name: plan.income.name, isPrimary }).returning().get().id;
        const last = plan.checks.reduce((d, c) => (c.date > d ? c.date : d), "");
        if (plan.income.schedule.effectiveFrom <= last) throw new AppError("invalid", "The schedule must start after the last imported check.");
        tx.insert(s.paySchedule).values({ userId: user.id, incomeSourceId: sourceId, ...plan.income.schedule }).run();
      } else sourceId = ownSource(tx, user, plan.income.id).id;
      const isPrimary = ownSource(tx, user, sourceId).isPrimary;
      if (tx.select().from(s.paySchedule).where(eq(s.paySchedule.incomeSourceId, sourceId)).all().some((p) => p.cadence.type === "irregular")) {
        throw new AppError("invalid", "The workbook holds regular paychecks, so choose an income with a schedule.");
      }

      const expenseIds = new Map<string, number>();
      let order = tx.select().from(s.expense).where(eq(s.expense.userId, user.id)).orderBy(desc(s.expense.sortOrder)).get()?.sortOrder ?? 0;
      for (const e of plan.expenses) {
        if (e.use !== null) { expenseIds.set(e.key, ownExpense(tx, user, e.use).id); continue; }
        const { id } = tx.insert(s.expense).values({ userId: user.id, name: e.name, startDate: e.startDate, sortOrder: ++order }).returning().get();
        for (const v of e.versions) {
          tx.insert(s.expenseVersion).values({ userId: user.id, expenseId: id, ...amountColumns(v.amount), incomeSourceId: isPrimary ? null : sourceId, effectiveDate: v.effectiveDate, reason: "Imported from the workbook" }).run();
        }
        expenseIds.set(e.key, id);
        counts.expenses++;
      }

      // Each sheet check updates the check it belongs to, or becomes a new one.
      const free = tx.select().from(s.paycheck).where(and(eq(s.paycheck.incomeSourceId, sourceId), isNull(s.paycheck.removedAt))).all();
      const imported: { check: Paycheck; lines: { key: string; cents: number }[] }[] = [];
      for (const c of plan.checks) {
        const match = free.map((p) => ({ p, away: Math.abs(daysBetween(p.date, c.date)) })).filter((x) => x.away <= 6).sort((a, b) => a.away - b.away)[0]?.p;
        if (match) free.splice(free.indexOf(match), 1);
        if (match?.closedAt) { counts.closedChecks++; continue; }
        const values = { date: c.date, amountCents: c.amountCents };
        const check = match
          ? tx.update(s.paycheck).set({ ...values, dateEdited: true, amountEdited: true }).where(eq(s.paycheck.id, match.id)).returning().get()
          : tx.insert(s.paycheck).values({ userId: user.id, incomeSourceId: sourceId, scheduledDate: c.date, ...values, dateEdited: true, amountEdited: true })
            // A check the person removed earlier comes back when the sheet has it.
            .onConflictDoUpdate({ target: [s.paycheck.incomeSourceId, s.paycheck.scheduledDate], set: { ...values, removedAt: null } }).returning().get();
        imported.push({ check, lines: c.lines });
        counts.checks++;
      }
      generateChecks(tx, user);
      fillLines(tx, user, tx.select().from(s.paycheck).where(eq(s.paycheck.userId, user.id)).all());

      for (const { check, lines } of imported) {
        const existing = new Map(tx.select().from(s.checkLine).where(eq(s.checkLine.paycheckId, check.id)).all().map((l) => [l.expenseId, l]));
        for (const l of lines) {
          const expenseId = expenseIds.get(l.key);
          if (expenseId === undefined) continue;
          const line = existing.get(expenseId);
          if (!line) {
            if (l.cents) tx.insert(s.checkLine).values({ userId: user.id, paycheckId: check.id, expenseId, plannedCents: 0, actualCents: l.cents }).run();
          } else if ((line.actualCents ?? line.plannedCents) !== l.cents) {
            tx.update(s.checkLine).set({ actualCents: l.cents === line.plannedCents ? null : l.cents }).where(eq(s.checkLine.id, line.id)).run();
          }
        }
        if (!plan.finishPast || check.date >= now) continue;
        for (const l of tx.select().from(s.checkLine).where(and(eq(s.checkLine.paycheckId, check.id), eq(s.checkLine.status, "pending"))).all()) {
          tx.update(s.checkLine).set({ status: "done", actualCents: l.actualCents ?? l.plannedCents }).where(eq(s.checkLine.id, l.id)).run();
        }
        tx.update(s.paycheck).set({ closedAt: new Date().toISOString() }).where(eq(s.paycheck.id, check.id)).run();
      }

      const accountIds = new Map(tx.select().from(s.account).where(eq(s.account.userId, user.id)).all().map((a) => [accountLabel(a).toLowerCase(), a.id]));
      const billIds = new Map<string, number>();
      const created = new Set<number>();
      for (const b of plan.bills) {
        if (b.use !== null) { billIds.set(b.key, ownBill(tx, user, b.use).id); continue; }
        const name = b.account ? accountLabel(splitAccount(b.account)).toLowerCase() : undefined;
        if (name && !accountIds.has(name)) accountIds.set(name, tx.insert(s.account).values({ userId: user.id, ...splitAccount(b.account!) }).returning().get().id);
        const { id } = tx.insert(s.bill).values({
          userId: user.id, name: b.name, expectedCents: b.percentBp === null ? b.expectedCents : null, percentBp: b.percentBp, intervalMonths: b.intervalMonths, firstDue: b.firstDue, dueDay: b.dueDay,
          autopay: b.autopay, accountId: name ? accountIds.get(name)! : null, expenseId: expenseIds.get(b.expenseKey ?? "") ?? null,
        }).returning().get();
        billIds.set(b.key, id);
        created.add(id);
        counts.bills++;
      }
      generateBills(tx, user);
      const expected = expectedAmounts(tx, user);
      for (const b of plan.bills) {
        const id = billIds.get(b.key)!;
        const saved = ownBill(tx, user, id);
        for (const m of b.months) {
          const i = tx.select().from(s.billInstance).where(and(eq(s.billInstance.billId, id), eq(s.billInstance.cycle, m.cycle))).get();
          if (i && (i.actualCents !== null || i.paidDate !== null)) continue; // already recorded in piggybenki
          const terms = { cycle: m.cycle, expectedCents: saved.expectedCents, percentBp: saved.percentBp };
          const values = {
            actualCents: m.amountCents ?? (m.paidDate ? expected(saved, i ?? terms) : null), paidDate: m.paidDate, notApplicable: false,
            ...(m.dueDate && { dueDate: m.dueDate, dueEdited: true }),
          };
          if (i) tx.update(s.billInstance).set(values).where(eq(s.billInstance.id, i.id)).run();
          else tx.insert(s.billInstance).values({ userId: user.id, billId: id, ...terms, dueDate: m.dueDate ?? `${m.cycle}-01`, ...values }).run();
        }
      }

      for (const p of plan.providers) {
        const billId = billIds.get(p.billKey ?? "") ?? null;
        let providerId = p.use;
        if (providerId === null) providerId = tx.insert(s.provider).values({ userId: user.id, name: p.name, billId }).onConflictDoNothing().returning().get()?.id ?? null;
        else if (!tx.select().from(s.provider).where(and(eq(s.provider.id, providerId), eq(s.provider.userId, user.id))).get()) throw notFound("That provider");
        if (providerId === null) throw new AppError("conflict", `You already have a provider named ${p.name}. Choose it instead of creating another.`);
        const same = (x: { statementDate: ISODate | null; dueDate: ISODate | null; totalCents: number }) => `${x.statementDate}:${x.dueDate}:${x.totalCents}`;
        const have = new Set(tx.select().from(s.statement).where(eq(s.statement.providerId, providerId)).all().map(same));
        for (const statement of p.statements) {
          if (have.has(same(statement))) { counts.repeatedStatements++; continue; }
          insertStatement(tx, user, { ...statement, providerId });
          counts.statements++;
        }
      }

      // Past months with nothing recorded would otherwise all show as overdue.
      for (const id of created) {
        const { autopay } = ownBill(tx, user, id);
        for (const i of tx.select().from(s.billInstance).where(and(eq(s.billInstance.billId, id), isNull(s.billInstance.paidDate))).all()) {
          if (i.dueDate >= now) continue;
          if (i.actualCents === null) tx.update(s.billInstance).set({ notApplicable: true }).where(eq(s.billInstance.id, i.id)).run();
          else if (plan.finishPast && autopay) tx.update(s.billInstance).set({ paidDate: i.dueDate }).where(eq(s.billInstance.id, i.id)).run();
        }
      }
      audit(tx, user.id, "import", sourceId, "workbook", null, counts);
      return counts;
    });
    void system.refreshWeather(user.id); // statements may go back further than the weather does
    return result;
  }),

  /** Everything a person has entered, as tables for a workbook or CSV files. Money stays in cents here. */
  exportData: operation(z.object({}), ({ db, user }): Table[] => {
    const all = <T extends typeof s.expense | typeof s.expenseVersion | typeof s.incomeSource | typeof s.paySchedule | typeof s.paycheck | typeof s.checkLine | typeof s.account | typeof s.bill | typeof s.billInstance | typeof s.provider | typeof s.statement | typeof s.statementLine | typeof s.oneTimeItem | typeof s.scenario | typeof s.scenarioChange | typeof s.profileAddress>(t: T) =>
      db.select().from(t as any).where(eq((t as any).userId, user.id)).all() as T["$inferSelect"][];
    const by = <T extends { id: number }>(rows: T[]) => new Map(rows.map((r) => [r.id, r]));
    const sorted = <T,>(rows: T[], value: (r: T) => string) => [...rows].sort((a, b) => (value(a) < value(b) ? -1 : value(a) > value(b) ? 1 : 0));
    const expected = expectedAmounts(db, user);
    const yes = (v: boolean) => (v ? "yes" : "no");
    const [sources, expenses, bills, accounts, providers, checks, statements, scenarios] = [
      by(all(s.incomeSource)), by(all(s.expense)), by(all(s.bill)), by(all(s.account)), by(all(s.provider)), by(all(s.paycheck)), by(all(s.statement)), by(all(s.scenario))];
    const live = [...checks.values()].filter((c) => !c.removedAt);
    const table = (name: string, columns: string, rows: Table["rows"]): Table => ({
      name, rows, columns: columns.split(", ").map((c) => { const [n, type] = c.split(":"); return { name: n!, type: (type ?? "text") as Table["columns"][number]["type"] }; }),
    });
    const amount = (v: typeof s.expenseVersion.$inferSelect) => { const a = amountOf(v); return a.type === "percent" ? [null, a.percentBp / 100, "check"] : [a.amountCents, null, a.frequency]; };
    return [
      table("Checks", "Income, Date:date, Amount:money, Closed", sorted(live, (c) => c.date).map((c) => [sources.get(c.incomeSourceId)!.name, c.date, c.amountCents, yes(c.closedAt !== null)])),
      table("Check lines", "Income, Check date:date, Expense, Planned:money, Actual:money, Status", sorted(all(s.checkLine).filter((l) => !checks.get(l.paycheckId)!.removedAt), (l) => checks.get(l.paycheckId)!.date).map((l) => {
        const c = checks.get(l.paycheckId)!;
        return [sources.get(c.incomeSourceId)!.name, c.date, l.expenseId ? expenses.get(l.expenseId)!.name : l.label, l.plannedCents, l.actualCents, l.status];
      })),
      table("Pay schedules", "Income, Type, From:date, To:date, Amount:money, Schedule, Weekend rule", sorted(all(s.paySchedule), (p) => p.effectiveFrom).map((p) => [sources.get(p.incomeSourceId)!.name, sources.get(p.incomeSourceId)!.kind, p.effectiveFrom, p.effectiveTo, p.amountCents, JSON.stringify(p.cadence), p.weekendRule])),
      table("Expenses", "Expense, Category, Starts:date, Ends:date, Notes", [...expenses.values()].sort((a, b) => a.sortOrder - b.sortOrder).map((e) => [e.name, e.category, e.startDate, e.endDate, e.notes])),
      table("Expense history", "Expense, From:date, Amount:money, Percent:number, Per, Income, Reason, Recorded", sorted(all(s.expenseVersion), (v) => `${expenses.get(v.expenseId)!.name}\n${v.effectiveDate}`).map((v) => [
        expenses.get(v.expenseId)!.name, v.effectiveDate, ...amount(v), v.allIncome ? "All income" : v.incomeSourceId ? sources.get(v.incomeSourceId)!.name : "", v.reason, v.recordedAt])),
      table("Bills", "Bill, Category, Expected:money, Percent of checks:number, Income, Frequency, First due:date, Due day:number, Ends:date, Autopay, Paid from, Budget expense, Account nickname, Account last 4, Notes", sorted([...bills.values()], (b) => b.name).map((b) => [
        b.name, b.category, b.expectedCents, b.percentBp === null ? null : b.percentBp / 100, b.incomeSourceId ? sources.get(b.incomeSourceId)!.name : b.percentBp === null ? "" : "All income", INTERVAL_LABEL[b.intervalMonths]!, b.firstDue, b.dueDay, b.endDate, yes(b.autopay), accounts.has(b.accountId ?? 0) ? accountLabel(accounts.get(b.accountId!)!) : "", expenses.get(b.expenseId ?? 0)?.name ?? "", b.accountNickname, b.accountLast4, b.notes])),
      table("Bill payments", "Bill, Month, Due:date, Expected:money, Actual:money, Paid:date, Not applicable", sorted(all(s.billInstance), (i) => `${i.dueDate}\n${bills.get(i.billId)!.name}`).map((i) => [
        bills.get(i.billId)!.name, cycleOf(i.cycle), i.dueDate, expected(bills.get(i.billId)!, i), i.actualCents, i.paidDate, yes(i.notApplicable)])),
      table("Statements", "Provider, Statement date:date, Service from:date, Service to:date, Due:date, Total:money", sorted([...statements.values()], (x) => (x.statementDate ?? x.periodEnd ?? x.dueDate)!).map((x) => [
        providers.get(x.providerId)!.name, x.statementDate, x.periodStart, x.periodEnd, x.dueDate, x.totalCents])),
      table("Utility usage", "Provider, Statement date:date, Due:date, Service, Usage:number, Unit, Cost:money", all(s.statementLine).map((l) => {
        const x = statements.get(l.statementId)!;
        return [providers.get(x.providerId)!.name, x.statementDate, x.dueDate, l.label || l.service, l.usage, l.unit, l.costCents];
      })),
      table("One-time items", "Name, Date:date, Amount:money", sorted(all(s.oneTimeItem), (i) => i.date).map((i) => [i.name, i.date, i.amountCents])),
      table("Scenarios", "Scenario, Change", all(s.scenarioChange).map((c) => [scenarios.get(c.scenarioId)!.name, JSON.stringify(c.change)])),
      table("Addresses", "From:date, Street, City, State, Postal code", sorted(all(s.profileAddress), (a) => a.effectiveDate).map((a) => [a.effectiveDate, a.street, a.city, a.region, a.postalCode])),
    ];
  }),
};
