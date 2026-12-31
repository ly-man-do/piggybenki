import { describe, expect, test } from "bun:test";
import {
  addDays, addMonths, applyScenario, billCycles, billStatus, estimate, estimateVarying, isFarFromCycle, periodDays, servicePeriod,
  type Budget, type EstimateBill, type EstimateMode,
} from "../src/index.ts";

const bill = (extra: Partial<EstimateBill>): EstimateBill => ({
  id: 1, name: "Bill", category: "", expenseId: null, expectedCents: 10_000, instances: [], history: [],
  firstDue: "2026-01-05", dueDay: 5, intervalMonths: 1, endDate: null, ...extra,
});
const fixed = (amountCents: number, frequency: "check" | "month" | "year" = "check") => ({ type: "fixed" as const, amountCents, frequency });
const expense = (id: number, name: string, amount: ReturnType<typeof fixed> | { type: "percent"; percentBp: number }) => ({
  id, name, category: "", startDate: "2026-01-01", endDate: null, versions: [{ id, effectiveDate: "2026-01-01", amount, incomeSourceId: null }],
});
const budget = (extra: Partial<Budget> = {}): Budget => ({
  primaryId: 1,
  sources: [{ id: 1, name: "Job", schedules: [{ cadence: { type: "biweekly", anchorDate: "2026-01-02" }, weekendRule: "none", amountCents: 200_000, effectiveFrom: "2026-01-01", effectiveTo: null }] }],
  checks: [],
  expenses: [expense(1, "Rent", fixed(81_234)), expense(2, "Tithing", { type: "percent", percentBp: 1000 }), expense(3, "Insurance", fixed(123_400, "year")), expense(4, "Power", fixed(6000))],
  bills: [
    bill({ id: 1, name: "Rent", expenseId: 1, expectedCents: 169_099 }),
    bill({ id: 2, name: "Power", expenseId: 4, expectedCents: null, history: [{ cycle: "2025-07", cents: 33_333 }, { cycle: "2025-12", cents: 21_001 }], dueDay: 31 }),
    bill({ id: 3, name: "Registration", intervalMonths: 12, firstDue: "2026-09-10", dueDay: 10 }),
  ],
  oneTime: [{ name: "Bonus", date: "2026-03-15", amountCents: 50_000 }, { name: "Trip", date: "2026-08-01", amountCents: -80_000 }],
  ...extra,
});
const run = (b: Budget, from: string, to: string, mode: EstimateMode = "date") => estimate(b, { from, to, mode, startingBalanceCents: 0 });

describe("bills", () => {
  test("day 31 returns to the last day after a short month", () =>
    expect(billCycles({ firstDue: "2026-01-31", dueDay: 31, intervalMonths: 1, endDate: "2026-04-30" }, "2026-01-01", "2026-12-31").map((c) => c.dueDate))
      .toEqual(["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"]));
  test("every six months", () =>
    expect(billCycles({ firstDue: "2025-08-15", dueDay: 15, intervalMonths: 6, endDate: null }, "2026-01-01", "2026-12-31").map((c) => c.cycle)).toEqual(["2026-02", "2026-08"]));
  test("status", () => {
    const at = (dueDate: string, extra = {}) => billStatus({ dueDate, paidDate: null, notApplicable: false, ...extra }, "2026-06-10");
    expect([at("2026-06-09"), at("2026-06-10"), at("2026-06-17"), at("2026-06-18"), at("2026-06-01", { paidDate: "2026-06-02" }), at("2026-06-01", { notApplicable: true })])
      .toEqual(["overdue", "due", "due", "upcoming", "paid", "not_applicable"]);
  });
  test("catches the sheet's two bad dates", () => {
    expect(isFarFromCycle("1936-01-18", "2026-01", 18, 25)).toBe(true);
    expect(isFarFromCycle("2029-10-30", "2026-10", 13, 62)).toBe(true);
    expect(isFarFromCycle("2026-01-14", "2026-01", 18, 25)).toBe(false);
  });
  test("varying bills use the same month last year, then the recent average", () => {
    const h = [{ cycle: "2025-07", cents: 300 }, { cycle: "2026-04", cents: 100 }, { cycle: "2026-05", cents: 200 }];
    expect(estimateVarying(h, "2026-07")).toBe(300);
    expect(estimateVarying(h, "2026-06")).toBe(200);
    expect(estimateVarying([], "2026-06")).toBeNull();
  });
  test("service periods", () => {
    const s = (statementDate: string | null, dueDate: string | null = null) => ({ statementDate, dueDate, periodStart: null, periodEnd: null });
    expect(servicePeriod(s("2026-02-12"), s("2026-01-15"))).toEqual({ start: "2026-01-16", end: "2026-02-12", entered: false });
    expect(periodDays(servicePeriod(s(null, "2026-02-12"), s("2025-08-01")))).toBe(30);
  });
});

describe("estimate", () => {
  test("several incomes: scheduled ones add up, and payments added by hand count once in both views", () => {
    const check = (incomeSourceId: number, date: string, amountCents: number) =>
      ({ incomeSourceId, scheduledDate: date, date, amountCents, closed: false, removed: false, extra: true, lines: [] });
    const from = { effectiveFrom: "2026-01-01", effectiveTo: null, weekendRule: "none" as const };
    const gym = { ...expense(8, "Gym", fixed(1000)), versions: [{ id: 8, effectiveDate: "2026-01-01", amount: fixed(1000), incomeSourceId: 4 }] };
    const b = budget({
      sources: [
        { id: 1, name: "Job", schedules: [{ ...from, cadence: { type: "monthly", day: 5 }, amountCents: 300_000 }] },
        { id: 2, name: "Rent", schedules: [{ ...from, cadence: { type: "monthly", day: 1 }, amountCents: 120_000 }] },
        { id: 3, name: "Fund", schedules: [{ ...from, cadence: { type: "quarterly", anchorDate: "2026-03-31" }, amountCents: 40_000 }] },
        { id: 4, name: "Freelance", schedules: [{ ...from, cadence: { type: "irregular" }, amountCents: 0 }] },
      ],
      // A bonus from the job, which only percentages come out of, and one freelance payment.
      checks: [check(1, "2026-02-10", 50_000), check(4, "2026-06-20", 75_000)],
      expenses: [expense(5, "Food", fixed(20_000)), expense(6, "Savings", { type: "percent", percentBp: 1000 }), gym],
      bills: [bill({ id: 9, name: "Tithing", expectedCents: null, percentBp: 1000, firstDue: "2026-01-31", dueDay: 31 })], oneTime: [],
    });
    const income = 12 * 300_000 + 12 * 120_000 + 4 * 40_000 + 50_000 + 75_000;
    const costs = 12 * 20_000 + 12 * 30_000 + 5000 + 1000 + income / 10;
    for (const mode of ["date", "average"] as const) {
      const result = run(b, "2026-01-01", "2026-12-31", mode);
      expect(result.income.length).toBe(4);
      // The average view rounds once a month, so a quarterly payout can be off by a cent each month.
      expect(Math.abs(result.incomeCents - income)).toBeLessThanOrEqual(mode === "date" ? 0 : 12);
      expect(Math.abs(result.costCents - costs)).toBeLessThanOrEqual(12);
    }
  });

  test("a percent of all income comes out of every income, in both views", () => {
    const from = { effectiveFrom: "2026-01-01", effectiveTo: null, weekendRule: "none" as const };
    const tithing = { ...expense(5, "Tithing", { type: "percent", percentBp: 1000 }), versions: [{ id: 5, effectiveDate: "2026-01-01", amount: { type: "percent" as const, percentBp: 1000 }, incomeSourceId: null, allIncome: true }] };
    const b = budget({
      sources: [
        { id: 1, name: "Job", schedules: [{ ...from, cadence: { type: "monthly", day: 5 }, amountCents: 300_000 }] },
        { id: 2, name: "Rent", schedules: [{ ...from, cadence: { type: "monthly", day: 1 }, amountCents: 120_000 }] },
      ],
      checks: [{ incomeSourceId: 2, scheduledDate: "2026-02-10", date: "2026-02-10", amountCents: 50_000, closed: false, removed: false, extra: true, lines: [] }],
      expenses: [tithing], bills: [], oneTime: [],
    });
    for (const mode of ["date", "average"] as const) expect(run(b, "2026-01-01", "2026-12-31", mode).costCents).toBe(12 * 42_000 + 5000);
    // A scenario that makes it a fixed amount goes back to one income.
    const fixedNow = applyScenario(b, [{ kind: "expense_amount", expenseId: 5, amount: fixed(1000), from: "2026-01-01" }]);
    expect(run(fixedNow, "2026-01-01", "2026-12-31").costCents).toBe(12_000);
  });

  test("a bill on every check counts once a check, including ones not created yet", () => {
    const loan = bill({ id: 9, name: "Loan", expectedCents: 5000, intervalMonths: 0, incomeSourceId: 1, firstDue: "2026-01-01" });
    const b = budget({ expenses: [], oneTime: [], bills: [loan] });
    expect(run(b, "2026-01-01", "2026-03-31").months.map((m) => m.costCents)).toEqual([15_000, 10_000, 10_000]);
    expect(run(b, "2026-01-01", "2026-12-31", "average").costCents).toBe(12 * 10_833);
    const kept = budget({ expenses: [], oneTime: [], bills: [{ ...loan, instances: [{ cycle: "2026-01-02", dueDate: "2026-01-02", expectedCents: 5000, actualCents: 7000, paid: true, notApplicable: false }] }] });
    expect(run(kept, "2026-01-01", "2026-01-31").costCents).toBe(17_000);
    const tithing = { ...loan, expectedCents: null, percentBp: 1000 };
    expect(run(budget({ expenses: [], oneTime: [], bills: [tithing] }), "2026-01-01", "2026-01-31").costCents).toBe(60_000);
  });

  test("a percentage bill follows the checks in its month, even ones before the period, and any raise", () => {
    const tithing = bill({ id: 9, name: "Tithing", expectedCents: null, percentBp: 1000, firstDue: "2026-01-31", dueDay: 31 });
    const b = budget({ expenses: [], oneTime: [], bills: [tithing] });
    expect(run(b, "2026-01-01", "2026-03-31").months.map((m) => m.costCents)).toEqual([60_000, 40_000, 40_000]);
    expect(run(b, "2026-01-10", "2026-01-31").costCents).toBe(60_000);
    const raised = applyScenario(b, [{ kind: "income_amount", incomeSourceId: 1, amountCents: 400_000, from: "2026-03-01" }]);
    expect(run(raised, "2026-02-01", "2026-03-31").months.map((m) => m.costCents)).toEqual([40_000, 80_000]);
    const average = run(b, "2026-01-01", "2026-12-31", "average");
    expect([average.costCents, average.unknown, average.estimated]).toEqual([12 * 43_333, [], false]); // rounded once a month
  });

  test("a month with three checks shows three", () => {
    expect(run(budget(), "2026-01-01", "2026-01-31").income[0]!.cents).toBe(600_000);
    expect(run(budget(), "2026-02-01", "2026-02-28").income[0]!.cents).toBe(400_000);
  });
  test.each(["date", "average"] as const)("a year equals its twelve months run separately, by %s (criterion 10)", (mode) => {
    const year = run(budget(), "2026-01-01", "2026-12-31", mode);
    const months = Array.from({ length: 12 }, (_, i) => {
      const from = addMonths("2026-01-01", i);
      return run(budget(), from, addDays(addMonths(from, 1), -1), mode);
    });
    for (const key of ["incomeCents", "costCents", "leftCents"] as const) {
      expect(months.reduce((t, m) => t + m[key], 0)).toBe(year[key]);
      expect(year.months.reduce((t, m) => t + m[key], 0)).toBe(year[key]);
    }
    expect(year.months.at(-1)!.balanceCents).toBe(year.endingBalanceCents);
    expect(year.balance.at(-1)!.cents).toBe(year.endingBalanceCents);
    expect(year.categories.reduce((t, c) => t + c.cents, 0)).toBe(year.costCents);
  });
  test("a bill linked to an expense is counted once", () => {
    const r = run(budget({ oneTime: [] }), "2026-02-01", "2026-02-28");
    const items = Object.fromEntries(r.categories.flatMap((c) => c.items).map((i) => [i.key, i.cents]));
    expect(items).toEqual({ "bill:1": 169_099, "expense:2": 40_000, "expense:3": 9494, "bill:2": 27_167 });
    expect(r.categories.flatMap((c) => c.items).filter((i) => i.estimated).map((i) => i.name)).toEqual(["Power"]);
  });
  test("a shortfall is reported in its own month, and not for a month already under way", () => {
    const rent = (from: string) => run(budget(), from, "2026-04-30").months.map((m) => m.short.find((s) => s.name === "Rent")?.cents ?? 0);
    const gap = 169_099 - 2 * 81_234;
    expect(rent("2026-03-01")).toEqual([gap, gap]);
    expect(rent("2026-02-28")).toEqual([0, gap, gap]);
  });
  test("reports months where linked bills outrun what was set aside", () => {
    const r = run(budget(), "2026-02-01", "2026-03-31");
    expect(r.months[0]!.short).toEqual(expect.arrayContaining([{ name: "Rent", cents: 169_099 - 2 * 81_234 }]));
  });
  test("average spreads yearly amounts evenly", () => {
    const r = run(budget({ bills: [], oneTime: [] }), "2026-04-01", "2026-04-30", "average");
    expect(r.incomeCents).toBe(Math.round((200_000 * 26) / 12));
    expect(r.categories.flatMap((c) => c.items).find((i) => i.name === "Insurance")!.cents).toBe(10_283);
  });
  test("scenarios change the copy and not the original (criterion 11)", () => {
    const original = budget();
    const before = structuredClone(original);
    const changed = applyScenario(original, [
      { kind: "income_amount", incomeSourceId: 1, amountCents: 250_000, from: "2026-07-01" },
      { kind: "bill_end", billId: 1, from: "2026-07-01" }, { kind: "expense_end", expenseId: 1, from: "2026-07-01" },
      { kind: "bill_amount", billId: 2, amountCents: 1, from: "2026-07-01" },
      { kind: "expense_amount", expenseId: 3, amount: fixed(0), from: "2026-07-01" },
      { kind: "expense_add", name: "Gym", amount: fixed(1000), from: "2026-07-01" },
      { kind: "one_time", name: "Refund", amountCents: 5000, date: "2026-07-20" },
    ]);
    expect(original).toEqual(before);
    expect(run(changed, "2026-01-01", "2026-06-30")).toEqual(run(original, "2026-01-01", "2026-06-30"));
    const july = run(changed, "2026-07-01", "2026-07-31");
    expect(july.incomeCents).toBe(3 * 250_000 + 5000);
    expect(Object.fromEntries(july.categories.flatMap((c) => c.items).map((i) => [i.name, i.cents]))).toEqual({ Tithing: 75_000, Insurance: 0, Power: 1, Gym: 3000 });
  });
  test("recorded checks and paid bills beat the plan", () => {
    const b = budget({
      oneTime: [], bills: [bill({ instances: [{ cycle: "2026-02", dueDate: "2026-02-05", expectedCents: 10_000, actualCents: 12_345, paid: true, notApplicable: false }] })],
      checks: [{ incomeSourceId: 1, scheduledDate: "2026-02-13", date: "2026-02-13", amountCents: 1, closed: true, removed: false, lines: [{ expenseId: 1, label: null, plannedCents: 5, actualCents: 7, status: "done" }] }],
    });
    const r = run(b, "2026-02-05", "2026-02-20");
    expect(r.incomeCents).toBe(1);
    expect(r.costCents).toBe(12_345 + 7);
  });
});
