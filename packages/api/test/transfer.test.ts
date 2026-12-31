import { afterAll, beforeAll, beforeEach, expect, setSystemTime, test } from "bun:test";
import { daysBetween, type ISODate } from "@piggybenki/core";
import { columnName, planWorkbook, readXlsx, toCsv, writeCsvZip, writeXlsx, type Table, type WorkbookPlan } from "@piggybenki/core/workbook";
import { strFromU8, unzipSync } from "fflate";
import type { Input } from "../src/index.ts";
import { createApp, fixed, freezeClock, type Client } from "./helper.ts";

beforeAll(freezeClock);
afterAll(() => void setSystemTime());
let c: Client;
let env: ReturnType<typeof createApp>;
beforeEach(async () => { env = createApp(); c = await env.signup("a@example.com"); });

type V = string | number | null;
const d = (date: ISODate) => daysBetween("1899-12-30", date);
/** The writer puts column names in row 1, so the first row of each tab is its header. */
const tab = (name: string, [head, ...rows]: V[][]): Table => {
  const width = Math.max(head!.length, ...rows.map((r) => r.length));
  const pad = (r: V[]) => Array.from({ length: width }, (_, i) => r[i] ?? null);
  return { name, columns: pad(head!).map((n) => ({ name: String(n ?? ""), type: "number" })), rows: rows.map(pad) };
};
const dates = ["2026-01-10", "2026-01-25", "2026-02-10", "2026-02-25", "2026-03-10", "2026-03-25", "2026-04-10"];
const workbook = () => writeXlsx([
  tab("Tracking", [
    ["check #", "#00", 1, 2, 3, 4, 5, 6, 7], ["check month"], ["check date", 44561, ...dates.map(d)], ["check amount", 3817.83, 4234.86, 4234.87, 4234.86, 4234.87, 4234.86, 4234.87, 4234.85],
    [], ["expenses", "per check"],
    ["tithing", 381.783, 423.486, 423.487, 423.486, 423.487, 423.486, 423.487, 423.485],
    ["savings", 381.783, 423.486, 423.487, 0, 0, 0, 423.487, 423.485],
    ["mortgage", 845.50, 812.34, 812.34, 812.34, 812.34, 845.50, 845.50, 845.50],
    ["auto insurance", 51.42, 51.42, 51.42, 51.42, 51.42, 51.42, 51.42, 51.42],
    ["Kid's & co", 25, 25, 25, 0, null, 25, 30, 25], ["gift", 250], ["total", 1], ["not an expense", 1, 1, 1, 1],
  ]),
  tab("Expenses", [["income"], [null, null, null, 4000], ["expense"], ["tithing", null, 0.1, 400, 800], ["savings", null, 0.1, 400, 800], ["mortgage", null, null, 812.34, 1624.68, 9748.08, 19496.16], ["auto insurace", null, null, 51.41666667, 102.8333333, 617, 1234]]),
  tab("Bills Tracking", [
    [null, null, null, null, "January"], [null, "amount"],
    ["mortgage", 1624.68, "no", "Checking 1234", 1624.68, d("2026-01-01"), d("2026-01-04"), 1690.99, d("2026-02-01"), d("2026-02-10")],
    ["utilities", "varies", "yes", "Checking 1234"], ["auto insurance", 1234, "yes"], ["auto loan", 412.30, "yes", null, "x", "x", "x"],
    ["phone", 75, "no", null, 58.25, d("1936-01-16"), d("2026-02-25"), 58.25, d("2026-02-16"), d("2029-02-19")],
  ]),
  tab("Utilities", [
    ["Utility", "Date", "Bill Amount", "Due Date", "kWh", "TGAL", "DTH"],
    ["City Power", d("2026-02-11"), 142.37, d("2026-03-04"), 812, 7], ["City Power", d("2026-01-12"), 131.18, d("2026-02-04"), 764, 4], ["City Power", d("2025-01-17"), 118.06, d("2025-02-07")],
    ["Valley Gas", null, 64.5, d("2025-01-08")],
  ]),
]);

const asInput = (p: WorkbookPlan): Input<"importWorkbook"> => ({
  income: { type: "new", name: "Paycheck", schedule: { cadence: { type: "semimonthly", ...p.payDays }, weekendRule: "none", amountCents: 423_485, effectiveFrom: "2026-05-01" } },
  finishPast: true, checks: p.checks, expenses: p.expenses, bills: p.bills.filter((b) => !b.unused), providers: p.providers,
});

test("column names go past Z", () => expect([0, 25, 26, 51, 52, 701, 702].map(columnName)).toEqual(["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]));

test("the plan finds changes, frequencies, wrong dates and mismatches", () => {
  const p = planWorkbook(workbook(), "2026-12-30");
  const versions = Object.fromEntries(p.expenses.map((e) => [e.key, e.versions.map((v) => [v.effectiveDate, ...Object.values(v.amount).slice(1)])]));
  expect(versions).toEqual({
    tithing: [["2026-01-10", 1000]],
    savings: [["2026-01-10", 1000], ["2026-02-10", 0], ["2026-03-25", 1000]],
    mortgage: [["2026-01-10", 81_234, "check"], ["2026-03-10", 84_550, "check"]],
    "auto insurance": [["2026-01-10", 123_400, "year"]],
    "kid s co": [["2026-01-10", 2500, "check"]],
  });
  expect(p.dateFixes.map((f) => [f.name, f.field, f.found, f.proposed])).toEqual([["phone", "dueDate", "1936-01-16", "2026-01-16"], ["phone", "paidDate", "2029-02-19", "2026-02-19"]]);
  expect(p.bills.find((b) => b.key === "mortgage")).toMatchObject({ expectedCents: 169_099, dueDay: 1, account: "Checking 1234", expenseKey: "mortgage" });
  expect(p.bills.find((b) => b.key === "auto insurance")).toMatchObject({ intervalMonths: 12 });
  expect(p.bills.find((b) => b.key === "auto loan")!.unused).toBe(true);
  expect(p.providers.map((x) => [x.name, x.billKey])).toEqual([["City Power", "utilities"], ["Valley Gas", null]]);
  const notes = p.notes.join("\n");
  for (const part of ["Check #00", "gift", "4,000.00", "812.34", "one combined amount", "no statement date", "auto loan"]) expect(notes).toContain(part);
  expect(() => planWorkbook(new Uint8Array([1, 2, 3]), "2026-12-30")).toThrow("not an Excel workbook");
  expect(() => planWorkbook(writeXlsx([tab("Other", [["a"]])]), "2026-12-30")).toThrow("Tracking");
});

test("imported checks match the sheet to the cent (criterion 3)", async () => {
  const plan = planWorkbook(workbook(), "2026-12-30");
  const counts = await c.call("importWorkbook", asInput(plan));
  expect(counts).toEqual({ checks: 7, closedChecks: 0, expenses: 5, bills: 4, statements: 4, repeatedStatements: 0 });
  const { items } = await c.call("listExpenses", {});
  const id = new Map(plan.expenses.map((e) => [e.key, items.find((i) => i.name === e.name)!.id]));
  const { checks } = await c.call("listChecks", { year: 2026 });
  for (const p of plan.checks) {
    const check = checks.find((x) => x.date === p.date)!;
    expect([check.amountCents, check.closed]).toEqual([p.amountCents, true]);
    for (const l of p.lines) if (id.has(l.key)) {
      const line = check.lines.find((x) => x.expenseId === id.get(l.key));
      expect([p.date, l.key, line ? (line.actualCents ?? line.plannedCents) : 0]).toEqual([p.date, l.key, l.cents]);
    }
  }
  expect(checks.filter((x) => x.date > "2026-04-10")[0]).toMatchObject({ date: "2026-05-10", closed: false });

  const bills = (await c.call("listBills", { year: 2026 })).instances;
  const of = (name: string) => bills.filter((b) => b.name === name);
  expect(of("mortgage").map((b) => b.status)).toEqual(["paid", "paid", ...Array(10).fill("not_applicable")]);
  expect(of("utilities").slice(0, 4).map((b) => [b.dueDate, b.actualCents, b.status])).toEqual([["2026-01-04", null, "not_applicable"], ["2026-02-04", 13_118, "paid"], ["2026-03-04", 14_237, "paid"], ["2026-04-04", null, "not_applicable"]]);
  expect(of("phone")[0]!.warnings).toEqual([]);

  const usage = (await c.call("listUtilities", {})).statements.find((s) => s.statementDate === "2026-02-11")!;
  expect(usage.lines).toEqual([{ service: "power", label: "", costCents: null, usage: 812, unit: "kWh" }, { service: "water", label: "", costCents: null, usage: 7, unit: "TGAL" }]);
});

test("importing again repeats nothing, and a failed import saves nothing", async () => {
  const plan = planWorkbook(workbook(), "2026-12-30");
  const bad = asInput(plan);
  const broken = { ...bad, providers: [...plan.providers, plan.providers[0]!] };
  expect((await c.raw("importWorkbook", broken)).status).toBe(409);
  expect(await c.call("listIncome", {})).toEqual([]);

  await c.call("importWorkbook", bad);
  const find = async () => {
    const [e, b, u, i] = [await c.call("listExpenses", {}), await c.call("listBills", { year: 2026 }), await c.call("listUtilities", {}), await c.call("listIncome", {})];
    return { e: e.items, b: b.bills, u: u.providers, i };
  };
  const have = await find();
  const before = JSON.stringify([await c.call("listChecks", { year: 2026 }), await c.call("listBills", { year: 2026 })]);
  const again = await c.call("importWorkbook", {
    ...bad, income: { type: "existing", id: have.i[0]!.id },
    expenses: plan.expenses.map((e) => ({ ...e, use: have.e.find((x) => x.name === e.name)!.id })),
    bills: bad.bills.map((b) => ({ ...b, use: have.b.find((x) => x.name === b.name)!.id })),
    providers: plan.providers.map((p) => ({ ...p, use: have.u.find((x) => x.name === p.name)!.id })),
  });
  expect(again).toEqual({ checks: 0, closedChecks: 7, expenses: 0, bills: 0, statements: 0, repeatedStatements: 4 });
  expect(JSON.stringify([await c.call("listChecks", { year: 2026 }), await c.call("listBills", { year: 2026 })])).toBe(before);
});

test("an import cannot reach another user's records (criterion 9)", async () => {
  await c.call("setSignups", { open: true });
  const b = await env.signup("b@example.com");
  const plan = asInput(planWorkbook(workbook(), "2026-12-30"));
  await c.call("importWorkbook", plan);
  const [expense, bill, provider, source] = [(await c.call("listExpenses", {})).items[0]!.id, (await c.call("listBills", { year: 2026 })).bills[0]!.id, (await c.call("listUtilities", {})).providers[0]!.id, (await c.call("listIncome", {}))[0]!.id];
  const attempts = [
    { ...plan, income: { type: "existing", id: source } }, { ...plan, expenses: [{ ...plan.expenses[0]!, use: expense }] },
    { ...plan, bills: [{ ...plan.bills[0]!, use: bill }] }, { ...plan, providers: [{ ...plan.providers[0]!, use: provider }] },
  ];
  for (const x of attempts) expect((await b.raw("importWorkbook", x)).status).toBe(404);
  expect((await b.call("exportData", {})).every((t) => t.rows.length === 0)).toBe(true);
});

test("an export holds everything, and text can never run as a formula", async () => {
  await c.call("importWorkbook", asInput(planWorkbook(workbook(), "2026-12-30")));
  await c.call("createExpense", { name: "=1+1", amount: fixed(1050), startDate: "2026-12-01", notes: 'a "quote", and\nline' });
  const tables = await c.call("exportData", {});
  const sheets = readXlsx(writeXlsx(tables));
  expect([...sheets.keys()]).toEqual(tables.map((t) => t.name));
  const checks = sheets.get("Checks")!;
  expect([checks.get("A2"), checks.get("B2"), checks.get("C2"), checks.get("D2")]).toEqual(["Paycheck", d("2026-01-10"), 4234.86, "yes"]);
  expect([...sheets.get("Expenses")!.values()]).toContain("=1+1");
  const expenses = toCsv(tables.find((t) => t.name === "Expenses")!);
  expect(expenses).toContain(`'=1+1,,2026-12-01,,"a ""quote"", and\nline"`);
  const files = unzipSync(writeCsvZip(tables));
  expect(Object.keys(files).length).toBe(tables.length);
  expect(strFromU8(files["Checks.csv"]!)).toContain("Paycheck,2026-01-10,4234.86,yes");
});
