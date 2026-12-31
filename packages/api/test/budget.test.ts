import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { copyFileSync, cpSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { addDays } from "@piggybenki/core";
import { listBackups, openDatabase, schema, type Db } from "@piggybenki/data";
import { createWeather, runJobs, type Input, type OperationName } from "../src/index.ts";
import { horizon } from "../src/sync.ts";
import { createApp, fixed, freezeClock, migrations, tempDir, type Client } from "./helper.ts";

beforeAll(freezeClock);
afterAll(() => void setSystemTime());

let db: Db;
let c: Client;
let env: ReturnType<typeof createApp>;
beforeEach(async () => {
  env = createApp();
  db = env.db;
  c = await env.signup("a@example.com");
});

const income = (call: Client["call"], effectiveFrom = "2026-01-01") => call("createIncome", {
  name: "Job", schedule: { cadence: { type: "semimonthly", day1: 14, day2: 28 }, weekendRule: "none", amountCents: 423_486, effectiveFrom },
});
const billInput = (extra: Partial<Input<"saveBill">> = {}): Input<"saveBill"> => ({
  name: "Mortgage", expectedCents: 169_099, intervalMonths: 1, firstDue: "2026-01-01", dueDay: 1, ...extra,
});
const year = async (y: number, client = c) => (await client.call("listBills", { year: y })).instances;
const at = async (cycle: string, billId?: number) => (await year(Number(cycle.slice(0, 4)))).find((i) => i.cycle === cycle && (!billId || i.billId === billId))!;

describe("bills", () => {
  test("one instance a cycle with a status", async () => {
    await c.call("saveBill", billInput({ firstDue: "2026-11-05", dueDay: 5 }));
    expect((await year(2026)).map((i) => [i.dueDate, i.status])).toEqual([["2026-11-05", "overdue"], ["2026-12-05", "overdue"]]);
    const next = (await year(2027)).map((i) => [i.dueDate, i.status]);
    expect(next[0]).toEqual(["2027-01-05", "due"]);
    expect(next[1]).toEqual(["2027-02-05", "upcoming"]);
  });

  test("a few months can be shown, even across years", async () => {
    await income(c.call, "2026-11-01");
    await c.call("saveBill", billInput({ firstDue: "2026-11-05", dueDay: 5 }));
    const show = async (input: Input<"listBills">) => [(await c.call("listBills", input)).instances.map((i) => i.dueDate), (await c.call("listChecks", input)).checks.map((x) => x.date)];
    expect(await show({ year: 2026, month: 12, months: 3 })).toEqual([["2026-12-05", "2027-01-05", "2027-02-05"], ["2026-12-14", "2026-12-28", "2027-01-14", "2027-01-28", "2027-02-14", "2027-02-28"]]);
    expect(await show({ year: 2027, month: 3, months: 1 })).toEqual([["2027-03-05"], ["2027-03-14", "2027-03-28"]]);
    expect(await show({ year: 2026 })).toEqual(await show({ year: 2026, month: 1, months: 12 }));
    expect((await c.raw("listBills", { year: 2026, month: 13 })).status).toBe(400);
  });

  test("a year is never half filled in, for bills or income", async () => {
    expect(["2026-01-01", "2026-07-01", "2026-07-02", "2026-12-30", "2027-01-01"].map(horizon)).toEqual(["2026-12-31", "2026-12-31", "2027-12-31", "2027-12-31", "2027-12-31"]);
    await income(c.call);
    await c.call("saveBill", billInput({ firstDue: "2027-01-01" }));
    expect((await year(2027)).map((i) => i.dueDate)).toEqual(Array.from({ length: 12 }, (_, i) => `2027-${String(i + 1).padStart(2, "0")}-01`));
    expect((await c.call("listChecks", { year: 2027 })).checks.length).toBe(24);
    expect([await year(2028), (await c.call("listChecks", { year: 2028 })).checks]).toEqual([[], []]);
  });

  test("warns when the linked expense sets aside less than the bill (criterion 4)", async () => {
    await income(c.call);
    const { id: expenseId } = await c.call("createExpense", { name: "Mortgage", amount: fixed(81_234), startDate: "2026-01-01" });
    await c.call("changeExpense", { id: expenseId, amount: fixed(84_550), effectiveDate: "2026-05-14" });
    await c.call("saveBill", billInput({ expenseId }));
    // For example, the bills need 1,690.99 and the checks set aside 1,624.68.
    expect((await at("2026-02")).warnings).toEqual([{ kind: "funding", text: "Mortgage sets aside $1,624.68 a month, and its bills need $1,690.99." }]);
    expect((await at("2026-06")).warnings).toEqual([]);
    expect((await c.call("dashboard", {})).warnings).toEqual([]);
    await c.call("changeExpense", { id: expenseId, amount: fixed(80_000), effectiveDate: "2027-01-01" });
    expect((await c.call("dashboard", {})).warnings.map((w) => w.cycle)).toEqual(["2027-01"]);
  });

  test("funding adds up every bill on the expense, by yearly share", async () => {
    await income(c.call);
    const { id: expenseId } = await c.call("createExpense", { name: "Insurance", amount: fixed(123_400, "year"), startDate: "2026-01-01" });
    await c.call("saveBill", billInput({ name: "Auto", expenseId, expectedCents: 123_400, intervalMonths: 12, firstDue: "2026-08-01" }));
    expect((await at("2026-08")).warnings).toEqual([]);
    await c.call("saveBill", billInput({ name: "Renters", expenseId, expectedCents: 1000, firstDue: "2026-08-01" }));
    expect((await at("2026-08")).warnings[0]!.text).toBe("Insurance sets aside $102.84 a month, and its bills need $112.84.");
  });

  test("a bill that varies is judged by its average, and nothing is judged before the expense starts", async () => {
    await income(c.call);
    const { id: expenseId } = await c.call("createExpense", { name: "Gas", amount: fixed(3000), startDate: "2026-02-01" });
    const { id } = await c.call("saveBill", billInput({ name: "Gas", expenseId, expectedCents: null, firstDue: "2026-01-05", dueDay: 5 }));
    const amounts = [2000, 2000, 2000, 9000, 9000, 9000];
    for (const [m, actualCents] of amounts.entries()) await c.call("updateBillInstance", { id: (await at(`2026-0${m + 1}`, id)).id, actualCents });
    const warned = (await year(2026)).filter((i) => i.warnings.length).map((i) => i.cycle);
    expect([warned.includes("2026-01"), warned.includes("2026-04"), warned.includes("2026-05")]).toEqual([false, false, false]);
    await c.call("updateBillInstance", { id: (await at("2026-07", id)).id, actualCents: 20_000 });
    expect((await at("2026-07", id)).warnings[0]!.text).toBe("Gas sets aside $60.00 a month, and its bills need $75.72.");
  });

  test("warns on dates far from the cycle", async () => {
    await c.call("saveBill", billInput({ firstDue: "2026-01-18", dueDay: 18 }));
    const jan = await at("2026-01");
    await c.call("updateBillInstance", { id: jan.id, dueDate: "1970-01-18", paidDate: "2029-10-30" });
    expect((await at("2026-01")).warnings.map((w) => w.kind)).toEqual(["due_date", "paid_date"]);
  });

  test("paying uses the expected amount, and undo restores what was there", async () => {
    await c.call("saveBill", billInput());
    const { id } = await at("2026-12");
    const { previous } = await c.call("updateBillInstance", { id, paidDate: "2026-12-02" });
    expect(await at("2026-12")).toMatchObject({ status: "paid", actualCents: 169_099 });
    await c.call("updateBillInstance", { id, ...previous });
    expect(await at("2026-12")).toMatchObject({ status: "overdue", actualCents: null });
    await c.call("updateBillInstance", { id, notApplicable: true });
    expect((await at("2026-12")).status).toBe("not_applicable");
    const { id: varies } = await c.call("saveBill", billInput({ name: "Gas", expectedCents: null }));
    expect((await c.raw("updateBillInstance", { id: (await at("2026-12", varies)).id, paidDate: "2026-12-02" })).status).toBe(400);
  });

  test("changing a bill leaves past and paid cycles alone", async () => {
    const { id } = await c.call("saveBill", billInput());
    await c.call("updateBillInstance", { id: (await at("2027-01")).id, paidDate: "2026-12-30" });
    await c.call("saveBill", billInput({ id, expectedCents: 300_000, firstDue: "2026-01-10", dueDay: 10 }));
    expect((await year(2026)).every((i) => i.expectedCents === 169_099)).toBe(true);
    expect((await year(2027)).map((i) => [i.dueDate, i.expectedCents]).slice(0, 2)).toEqual([["2027-01-01", 169_099], ["2027-02-10", 300_000]]);
    await c.call("saveBill", billInput({ id, firstDue: "2026-01-10", dueDay: 10, endDate: "2027-02-28" }));
    expect((await year(2027)).length).toBe(2);
    expect((await c.raw("removeBill", { id })).status).toBe(409);
  });

  test("autopay waits for confirmation unless auto-mark is on", async () => {
    const plain = (await c.call("saveBill", billInput({ name: "A", autopay: true }))).id;
    const auto = (await c.call("saveBill", billInput({ name: "B", autopay: true, autoMark: true }))).id;
    const varies = (await c.call("saveBill", billInput({ name: "C", autopay: true, autoMark: true, expectedCents: null }))).id;
    expect([(await at("2026-12", plain)).status, (await at("2026-12", auto)).status, (await at("2026-12", varies)).status]).toEqual(["overdue", "paid", "overdue"]);
    expect((await at("2027-01", auto)).status).toBe("due");
  });

  test("accounts refuse full numbers", async () => {
    await c.call("saveAccount", { name: "Checking 1234" });
    expect((await c.raw("saveAccount", { name: "Checking 1234 5678 9012" })).status).toBe(400);
    expect((await c.raw("saveAccount", { name: "Checking 1234" })).status).toBe(409);
  });

  test("accounts keep a nickname and only the last four digits", async () => {
    const accounts = async () => (await c.call("listBills", { year: 2026 })).accounts.map((a) => a.label);
    await c.call("saveAccount", { name: "Savings", last4: "1234" });
    await c.call("saveAccount", { name: "Savings", last4: "4321" });
    expect(await accounts()).toEqual(["Savings 1234", "Savings 4321"]);
    expect((await c.raw("saveAccount", { name: "Savings", last4: "4321" })).status).toBe(409);
    for (const last4 of ["123", "12345", "123456789012", "12a4"]) {
      expect((await c.raw("saveAccount", { name: "Bank", last4 })).status).toBe(400);
      expect((await c.raw("saveBill", billInput({ accountLast4: last4 }))).status).toBe(400);
    }
    for (const full of ["1234.5678.9012", "acct 1234 5678", "1234/5678"]) {
      expect((await c.raw("saveAccount", { name: full })).status).toBe(400);
      expect((await c.raw("saveBill", billInput({ accountNickname: full }))).status).toBe(400);
    }
    await c.call("saveBill", billInput({ accountNickname: "Family plan", accountLast4: "0071" }));
    expect((await c.call("listBills", { year: 2026 })).bills[0]).toMatchObject({ accountNickname: "Family plan", accountLast4: "0071" });
  });

  describe("percentage bills", () => {
    const tithe = (extra: Partial<Input<"saveBill">> = {}) => billInput({ name: "Tithing", expectedCents: null, percentBp: 1000, firstDue: "2026-01-31", dueDay: 31, ...extra });
    const check = async (date: string) => (await c.call("listChecks", { year: Number(date.slice(0, 4)) })).checks.find((x) => x.date === date)!;

    test("take a percent of that month's checks and follow changes to them", async () => {
      await income(c.call);
      const { id } = await c.call("saveBill", tithe());
      // Each check rounds alone, as the matching expense does: 423.49 twice.
      expect(await at("2027-02", id)).toMatchObject({ expectedCents: 84_698, percentBp: 1000 });
      await c.call("updateCheck", { id: (await check("2027-02-14")).id, amountCents: 1_000_000 });
      expect((await at("2027-02", id)).expectedCents).toBe(142_349);
      expect((await at("2027-01", id)).expectedCents).toBe(84_698);
    });

    test("paying records the amount, which later check changes leave alone", async () => {
      await income(c.call);
      const { id } = await c.call("saveBill", tithe());
      await c.call("updateBillInstance", { id: (await at("2027-01", id)).id, paidDate: "2026-12-30" });
      await c.call("updateCheck", { id: (await check("2027-01-14")).id, amountCents: 1 });
      expect(await at("2027-01", id)).toMatchObject({ status: "paid", actualCents: 84_698 });
    });

    test("auto-mark pays the worked-out amount, and waits when there are no checks", async () => {
      const { id: early } = await c.call("saveBill", tithe({ autopay: true, autoMark: true, firstDue: "2026-11-30", dueDay: 30 }));
      expect(await at("2026-11", early)).toMatchObject({ status: "overdue", expectedCents: null });
      expect((await c.raw("updateBillInstance", { id: (await at("2026-11", early)).id, paidDate: "2026-11-30" })).status).toBe(400);
      await income(c.call);
      const { id } = await c.call("saveBill", tithe({ name: "B", autopay: true, autoMark: true, firstDue: "2026-11-30", dueDay: 30 }));
      expect(await at("2026-11", id)).toMatchObject({ status: "paid", actualCents: 84_698 });
    });

    test("count one income or all of them, and every month in a longer cycle", async () => {
      await income(c.call);
      const { id: side } = await c.call("createIncome", { name: "Side", schedule: { cadence: { type: "monthly", day: 5 }, weekendRule: "none", amountCents: 10_000, effectiveFrom: "2026-01-01" } });
      const all = (await c.call("saveBill", tithe())).id;
      const one = (await c.call("saveBill", tithe({ name: "Side only", incomeSourceId: side }))).id;
      const quarter = (await c.call("saveBill", tithe({ name: "Quarterly", incomeSourceId: side, intervalMonths: 3 }))).id;
      expect([(await at("2027-01", all)).expectedCents, (await at("2027-01", one)).expectedCents, (await at("2027-01", quarter)).expectedCents]).toEqual([85_698, 1000, 3000]);
    });

    test("match an expense with the same percent, without a funding warning", async () => {
      await c.call("createIncome", { name: "Job", schedule: { cadence: { type: "biweekly", anchorDate: "2026-01-02" }, weekendRule: "none", amountCents: 423_486, effectiveFrom: "2026-01-01" } });
      const { id: expenseId } = await c.call("createExpense", { name: "Tithing", amount: { type: "percent", percentBp: 1000 }, startDate: "2026-01-01" });
      const { id } = await c.call("saveBill", tithe({ expenseId }));
      const list = [...(await year(2026)), ...(await year(2027))];
      expect(list.some((i) => i.expectedCents === 127_047)).toBe(true); // a month with three checks
      expect(list.flatMap((i) => i.warnings)).toEqual([]);
      await c.call("saveBill", tithe({ id, expenseId, percentBp: 1200 }));
      expect((await at("2027-01", id)).warnings.map((w) => w.kind)).toEqual(["funding"]);
      expect((await at("2026-03", id)).percentBp).toBe(1000); // earlier ones keep what they had
      const e = await c.call("estimate", { from: "2027-01-01", to: "2027-12-31", mode: "average" });
      expect(e.current.categories.flatMap((x) => x.items).find((i) => i.name === "Tithing")!.estimated).toBe(false);
    });

    test("refuse a percent with an amount, or outside 0 to 100", async () => {
      for (const extra of [{ expectedCents: 1 }, { percentBp: 0 }, { percentBp: 10_001 }]) expect((await c.raw("saveBill", tithe(extra))).status).toBe(400);
    });
  });

  describe("reminders", () => {
    const list = async (client = c) => (await client.call("listReminders", {})).map((r) => `${r.name} ${r.reminder.text}`);
    const on = (day: string) => setSystemTime(new Date(`${day}T18:00:00Z`));
    afterEach(freezeClock);
    const add = (name: string, firstDue: string, extra = {}) => c.call("saveBill", billInput({ name, firstDue, dueDay: Number(firstDue.slice(8)), endDate: firstDue, ...extra }));

    test("cover the chosen days ahead until a bill is paid", async () => {
      await add("Late", "2026-12-28");
      await add("Today", "2026-12-30");
      await add("Soon", "2027-01-02", { autopay: true });
      await add("Later", "2027-01-03");
      expect(await list()).toEqual(["Late 2 days overdue", "Today due today", "Soon due in 3 days"]);
      await c.call("updateProfile", { remindAutopay: false });
      expect(await list()).toEqual(["Late 2 days overdue", "Today due today"]);
      await c.call("updateProfile", { remindDays: 7, remindAutopay: true });
      expect((await list()).at(-1)).toBe("Later due in 4 days");
      const [late, now] = await c.call("listReminders", {});
      await c.call("updateBillInstance", { id: late!.id, paidDate: "2026-12-30" });
      await c.call("updateBillInstance", { id: now!.id, notApplicable: true });
      expect(await list()).toEqual(["Soon due in 3 days", "Later due in 4 days"]);
      await c.call("updateProfile", { remindDays: null });
      expect(await list()).toEqual([]);
      expect((await c.raw("updateProfile", { remindDays: 4 })).status).toBe(400);
    });

    test("stay dismissed until the next stage or a new due date, and belong to one person", async () => {
      await add("Power", "2027-01-01");
      const [r] = await c.call("listReminders", {});
      await c.call("setSignups", { open: true });
      const other = await env.signup("b@example.com");
      expect((await other.raw("dismissReminder", { id: r!.id, key: r!.reminder.key })).status).toBe(404);
      await c.call("dismissReminder", { id: r!.id, key: r!.reminder.key });
      expect(await list()).toEqual([]);
      on("2026-12-31");
      expect(await list()).toEqual([]);
      await c.call("dismissReminder", { id: r!.id, key: null });
      expect(await list()).toEqual(["Power due tomorrow"]);
      await c.call("dismissReminder", { id: r!.id, key: r!.reminder.key });
      on("2027-01-01");
      expect(await list()).toEqual(["Power due today"]);
      await c.call("dismissReminder", { id: r!.id, key: (await c.call("listReminders", {}))[0]!.reminder.key });
      on("2027-01-02");
      expect(await list()).toEqual(["Power 1 day overdue"]);
      await c.call("dismissReminder", { id: r!.id, key: (await c.call("listReminders", {}))[0]!.reminder.key });
      await c.call("updateBillInstance", { id: r!.id, dueDate: "2027-01-03" });
      expect(await list()).toEqual(["Power due tomorrow"]);
    });
  });

  describe("bills on every check", () => {
    const each = (extra: Partial<Input<"saveBill">> = {}) => billInput({ name: "Loan", expectedCents: 5000, intervalMonths: 0, firstDue: "2026-12-01", ...extra });
    const dues = async (id: number, y = 2027) => (await year(y)).filter((i) => i.billId === id).map((i) => i.dueDate);
    const checkOn = async (date: string) => (await c.call("listChecks", { year: Number(date.slice(0, 4)) })).checks.find((x) => x.date === date)!;
    const side = async () => (await c.call("createIncome", { name: "Side", schedule: { cadence: { type: "monthly", day: 5 }, weekendRule: "none", amountCents: 10_000, effectiveFrom: "2026-01-01" } })).id;

    test("are due on each pay date of the chosen income, or the primary one", async () => {
      expect((await c.raw("saveBill", each())).status).toBe(400); // there is no income to follow
      await income(c.call);
      const second = await side();
      const primary = (await c.call("saveBill", each())).id;
      const other = (await c.call("saveBill", each({ name: "Other", incomeSourceId: second }))).id;
      expect(await dues(primary, 2026)).toEqual(["2026-12-14", "2026-12-28"]);
      expect((await dues(primary)).slice(0, 4)).toEqual(["2027-01-14", "2027-01-28", "2027-02-14", "2027-02-28"]);
      expect((await dues(other)).slice(0, 2)).toEqual(["2027-01-05", "2027-02-05"]);
      runJobs({ db, backups: tempDir(), keep: 1 });
      expect((await dues(primary, 2026)).length).toBe(2);
    });

    test("follow a check that moves, is removed or is rescheduled, but keep what was paid", async () => {
      await income(c.call);
      const { id } = await c.call("saveBill", each());
      await c.call("updateCheck", { id: (await checkOn("2027-01-14")).id, date: "2027-01-12" });
      await c.call("removeCheck", { id: (await checkOn("2027-01-28")).id });
      expect((await dues(id)).slice(0, 2)).toEqual(["2027-01-12", "2027-02-14"]);
      const first = (await year(2027)).find((i) => i.dueDate === "2027-01-12")!;
      expect(first.warnings).toEqual([]);
      await c.call("updateBillInstance", { id: first.id, paidDate: "2026-12-30" });
      const { id: source } = (await c.call("listIncome", {}))[0]!;
      await c.call("changeSchedule", { incomeSourceId: source, schedule: { cadence: { type: "monthly", day: 20 }, weekendRule: "none", amountCents: 1_000_000, effectiveFrom: "2027-01-01" } });
      const after = await dues(id);
      expect(after.slice(0, 3)).toEqual(["2027-01-12", "2027-01-20", "2027-02-20"]);
      await c.call("endIncome", { id: source, lastDate: "2027-01-31" });
      expect(await dues(id)).toEqual(["2027-01-12", "2027-01-20"]);
    });

    test("take a percent of each check, and match an expense with the same percent", async () => {
      await income(c.call);
      const { id: expenseId } = await c.call("createExpense", { name: "Tithing", amount: { type: "percent", percentBp: 1000 }, startDate: "2026-01-01" });
      const { id } = await c.call("saveBill", each({ expectedCents: null, percentBp: 1000, expenseId }));
      await c.call("updateCheck", { id: (await checkOn("2027-01-14")).id, amountCents: 100_000 });
      const list = (await year(2027)).filter((i) => i.billId === id);
      expect(list.slice(0, 2).map((i) => i.expectedCents)).toEqual([10_000, 42_349]);
      expect(list.flatMap((i) => i.warnings)).toEqual([]);
      const fixedId = (await c.call("createExpense", { name: "Loan", amount: fixed(5000), startDate: "2026-01-01" })).id;
      const loan = (await c.call("saveBill", each({ expenseId: fixedId }))).id;
      const warned = async () => (await year(2027)).filter((i) => i.billId === loan && i.warnings.length).length;
      expect(await warned()).toBe(0);
      await c.call("saveBill", each({ id: loan, expenseId: fixedId, expectedCents: 6000 }));
      expect(await warned()).toBeGreaterThan(0);
    });

    test("switching to and from monthly, or between incomes, never bills a date twice", async () => {
      await income(c.call);
      const second = await side();
      const { id } = await c.call("saveBill", billInput({ firstDue: "2026-11-01" }));
      await c.call("updateBillInstance", { id: (await at("2026-12", id)).id, paidDate: "2026-12-01" });
      await c.call("saveBill", billInput({ id, firstDue: "2026-11-01", intervalMonths: 0 }));
      expect(await dues(id, 2026)).toEqual(["2026-11-01", "2026-12-01"]);
      expect((await dues(id)).slice(0, 2)).toEqual(["2027-01-14", "2027-01-28"]);
      await c.call("updateBillInstance", { id: (await year(2027)).find((i) => i.billId === id)!.id, paidDate: "2026-12-30" });
      await c.call("saveBill", billInput({ id, firstDue: "2026-11-01", intervalMonths: 0, incomeSourceId: second }));
      expect((await dues(id)).slice(0, 3)).toEqual(["2027-01-05", "2027-01-14", "2027-02-05"]);
      await c.call("saveBill", billInput({ id, firstDue: "2026-11-01" }));
      expect((await dues(id)).slice(0, 2)).toEqual(["2027-01-14", "2027-02-01"]);
      expect(await dues(id, 2026)).toEqual(["2026-11-01", "2026-12-01"]);
    });
  });

  test("the dashboard shows the next check and bills due", async () => {
    await income(c.call);
    await c.call("createExpense", { name: "Rent", amount: fixed(600_000), startDate: "2026-01-01" });
    await c.call("saveBill", billInput({ firstDue: "2026-12-05", dueDay: 5 }));
    const d = await c.call("dashboard", {});
    expect(d.next).toMatchObject({ date: "2027-01-14", unallocated: -176_514 });
    expect(d.overAllocated.length).toBe(6);
    expect(d.bills.map((b) => b.status)).toEqual(["overdue", "due"]);
    // Today is December 30, so 30 days ahead is January 29.
    for (const day of [29, 30]) await c.call("saveBill", billInput({ name: `Day ${day}`, firstDue: `2027-01-${day}`, dueDay: day }));
    expect((await c.call("dashboard", {})).bills.map((b) => b.dueDate)).toEqual(["2026-12-05", "2027-01-05", "2027-01-29"]);
  });
});

const powerBill = (providerId: number, extra: object = {}) => ({
  providerId, statementDate: "2026-12-10", dueDate: "2026-12-30", totalCents: 14_215,
  lines: [{ service: "power" as const, costCents: 9_000, usage: 764, unit: "kWh" as const }, { service: "water" as const, costCents: 5215, usage: 4, unit: "TGAL" as const }], ...extra,
});

describe("utilities", () => {
  test("a statement fills its bill once, and removing it takes the amount back", async () => {
    const { id: billId } = await c.call("saveBill", billInput({ name: "Utilities", expectedCents: null, firstDue: "2026-01-28", dueDay: 28 }));
    const { id: providerId } = await c.call("saveProvider", { name: "City Power", billId });
    const { id, onBill } = await c.call("saveStatement", powerBill(providerId));
    expect(onBill).toBe(true);
    expect(await at("2026-12")).toMatchObject({ actualCents: 14_215, dueDate: "2026-12-30", status: "due" });
    await c.call("saveStatement", powerBill(providerId, { id, totalCents: 25_000, lines: [{ service: "power" }] }));
    expect((await at("2026-12")).actualCents).toBe(25_000);
    expect((await c.call("listUtilities", {})).statements[0]!.lines).toEqual([{ service: "power", label: "", costCents: 25_000, usage: null, unit: null }]);
    await c.call("removeStatement", { id });
    expect((await at("2026-12")).actualCents).toBeNull();
  });
  test("an amount already paid is not replaced", async () => {
    const { id: billId } = await c.call("saveBill", billInput({ name: "Utilities", firstDue: "2026-12-28", dueDay: 28 }));
    await c.call("updateBillInstance", { id: (await at("2026-12")).id, actualCents: 100, paidDate: "2026-12-28" });
    const { id: providerId } = await c.call("saveProvider", { name: "City Power", billId });
    expect((await c.call("saveStatement", powerBill(providerId))).onBill).toBe(false);
    expect((await at("2026-12")).actualCents).toBe(100);
  });
  test("costs must add up, but may be left unsplit", async () => {
    const { id } = await c.call("saveProvider", { name: "City Power" });
    expect((await c.raw("saveStatement", powerBill(id, { totalCents: 1 }))).status).toBe(400);
    expect((await c.raw("saveStatement", powerBill(id, { statementDate: null, dueDate: null }))).status).toBe(400);
    expect((await c.raw("saveStatement", powerBill(id, { lines: [{ service: "power", usage: 764, unit: "kWh" }, { service: "water", usage: 4, unit: "TGAL" }] }))).status).toBe(200);
  });
});

describe("weather", () => {
  const urls: string[] = [];
  let offline = false;
  const fake = async (url: string) => {
    urls.push(url);
    if (offline) throw new Error("no network");
    const q = new URL(url).searchParams;
    if (url.includes("geocoding")) {
      return Response.json({ results: [
        { latitude: 43.191, longitude: -103.825, admin1: "South Dakota", country_code: "US" },
        { latitude: 39.78172, longitude: -89.65015, admin1: "Illinois", country_code: "US", postcodes: ["62701"] },
      ] });
    }
    const time: string[] = [];
    for (let d = q.get("start_date")!; d <= q.get("end_date")!; d = addDays(d, 1)) for (let h = 0; h < 24; h++) time.push(`${d}T${String(h).padStart(2, "0")}:00`);
    const all = (v: number) => time.map(() => v);
    return Response.json({ hourly: { time, temperature_2m: all(url.includes("archive") ? 10 : 20), relative_humidity_2m: all(50), precipitation: all(0), wind_speed_10m: all(5), cloud_cover: all(0), shortwave_radiation: all(100) } });
  };
  beforeEach(() => { urls.length = 0; offline = false; });

  test("backfills from the earliest statement, sends no street, and fills only gaps", async () => {
    const weather = createWeather(db, fake);
    await c.call("saveAddress", { street: "123 Private Lane", city: "Springfield", region: "IL", postalCode: "62701", effectiveDate: "2026-12-30" });
    const { id } = await c.call("saveProvider", { name: "City Power" });
    await c.call("saveStatement", powerBill(id, { statementDate: "2026-11-01", dueDate: null }));
    offline = true;
    await weather.refresh(1); // unreachable, and nothing breaks
    expect((await c.call("listUtilities", {})).weather).toBe("not_located");
    offline = false;
    await weather.refresh(1);
    expect(urls.join(" ")).not.toContain("Private");
    expect(urls.at(-1)).toContain("latitude=39.78&longitude=-89.65");
    const u = await c.call("listUtilities", {});
    expect(u.weather).toBe("ready");
    expect(u.statements[0]!.period).toEqual({ start: "2026-10-03", end: "2026-11-01", entered: false });
    expect(u.daily[0]).toEqual({ date: "2026-10-03", meanC: 10 });
    expect(u.daily.at(-1)).toEqual({ date: "2026-12-29", meanC: 20 });
    const day = await c.call("weatherHours", { from: "2026-12-01", to: "2026-12-01" });
    expect(day.map((h) => h.hour)).toEqual(Array.from({ length: 24 }, (_, i) => i));

    urls.length = 0;
    await weather.refresh(1);
    expect(urls.filter((x) => x.includes("archive"))).toEqual([]);
    db.$client.run("DELETE FROM weather_hour WHERE hour / 24 = 20740"); // 2026-10-14
    await weather.refresh(1);
    expect(urls.filter((x) => x.includes("archive")).map((x) => new URL(x).searchParams.get("start_date"))).toEqual(["2026-10-14"]);
  });
  test("a move keeps earlier weather at the old address", async () => {
    const weather = createWeather(db, fake);
    await c.call("saveAddress", { city: "Springfield", region: "IL", effectiveDate: "2020-01-01" });
    await c.call("saveAddress", { city: "Hot Springs", region: "South Dakota", effectiveDate: "2026-12-10" });
    await weather.refresh(1);
    const [old, current] = db.select().from(schema.profileAddress).all();
    expect([old!.latitude, current!.latitude]).toEqual([39.78, 43.19]);
    const hours = (id: number) => db.select().from(schema.weatherHour).all().filter((h) => h.addressId === id).map((h) => h.hour);
    expect(Math.max(...hours(old!.id))).toBeLessThan(Math.min(...hours(current!.id)));
  });
});

test("scenarios are saved and change no real records (criterion 11)", async () => {
  await income(c.call);
  const { id: expenseId } = await c.call("createExpense", { name: "Loan", amount: fixed(40_000), startDate: "2026-01-01" });
  await c.call("saveBill", billInput());
  await c.call("saveOneTime", { name: "Refund", date: "2027-02-01", amountCents: 50_000 });
  const real = async () => JSON.stringify([await c.call("listChecks", { year: 2027 }), await c.call("listExpenses", {}), await year(2027), await c.call("listIncome", {})]);
  const before = await real();
  const { id: scenarioId } = await c.call("saveScenario", { name: "Loan paid off" });
  await c.call("addScenarioChange", { scenarioId, change: { kind: "expense_end", expenseId, from: "2027-01-01" } });
  const period = { from: "2027-01-01", to: "2027-12-31", mode: "date" as const };
  const { current, scenario } = await c.call("estimate", { ...period, scenarioId });
  expect(current.incomeCents).toBe(423_486 * 24 + 50_000); // past the last generated check
  expect(scenario!.leftCents - current.leftCents).toBe(40_000 * 24);
  expect(await real()).toBe(before);
});

test("the administrator manages backups, and nobody else can download one", async () => {
  const backups = tempDir();
  env = createApp({ backups });
  const admin = await env.signup("a@example.com");
  await admin.call("setSignups", { open: true });
  const other = await env.signup("b@example.com");
  await admin.call("backupNow", {});
  const [file] = (await admin.call("listBackups", {})).files;
  const get = (name: string, cookie: string) => env.app.request(`/api/backups/${name}`, { headers: { cookie } });
  expect((await get(file!.name, admin.cookie)).status).toBe(200);
  expect((await get(file!.name, other.cookie)).status).toBe(403);
  expect((await get(file!.name, "")).status).toBe(401);
  expect((await get(encodeURIComponent("../savve.db"), admin.cookie)).status).toBe(404);
  for (const op of ["listBackups", "backupNow", "setBackupKeep"]) expect((await other.raw(op, { keep: 1 })).status).toBe(403);
  await admin.call("setBackupKeep", { keep: 1 });
  for (const day of ["2027-01-01", "2027-01-02"]) runJobs({ db: env.db, backups, keep: 14 }, new Date(`${day}T03:00:00Z`));
  expect(listBackups(backups, "nightly").length).toBe(1);
});

test("one user cannot reach another's bills, statements or scenarios (criterion 9)", async () => {
  await c.call("setSignups", { open: true });
  const b = await env.signup("b@example.com");
  await income(c.call);
  const expenseId = (await c.call("createExpense", { name: "Rent", amount: fixed(1), startDate: "2026-01-01" })).id;
  const accountId = (await c.call("saveAccount", { name: "Checking" })).id;
  const billId = (await c.call("saveBill", billInput({ expenseId, accountId }))).id;
  const providerId = (await c.call("saveProvider", { name: "Power", billId })).id;
  const statementId = (await c.call("saveStatement", powerBill(providerId))).id;
  const scenarioId = (await c.call("saveScenario", { name: "S" })).id;
  const changeId = (await c.call("addScenarioChange", { scenarioId, change: { kind: "bill_end", billId, from: "2027-01-01" } })).id;
  const oneTime = (await c.call("saveOneTime", { name: "x", date: "2027-01-01", amountCents: 1 })).id;
  const mine = (await b.call("saveScenario", { name: "Mine" })).id;
  const instance = (await at("2026-01")).id;
  const all = async (x: Client) => JSON.stringify([await year(2026, x), await x.call("listUtilities", {}), await x.call("estimatorSetup", {}), await x.call("dashboard", {})]);
  const before = await all(c);
  const attempts: [OperationName, object][] = [
    ["saveBill", billInput({ id: billId })], ["saveBill", billInput({ expenseId })], ["saveBill", billInput({ accountId })], ["saveBill", billInput({ expectedCents: null, percentBp: 1, incomeSourceId: 1 })], ["removeBill", { id: billId }],
    ["updateBillInstance", { id: instance, paidDate: "2026-01-01" }], ["saveAccount", { id: accountId, name: "x" }], ["removeAccount", { id: accountId }],
    ["saveProvider", { id: providerId, name: "x" }], ["saveProvider", { name: "x", billId }], ["removeProvider", { id: providerId }],
    ["saveStatement", powerBill(providerId)], ["removeStatement", { id: statementId }],
    ["estimate", { from: "2027-01-01", to: "2027-01-31", mode: "date", scenarioId }], ["saveScenario", { id: scenarioId, name: "x" }], ["removeScenario", { id: scenarioId }],
    ["addScenarioChange", { scenarioId, change: { kind: "one_time", name: "x", amountCents: 1, date: "2027-01-01" } }],
    ["addScenarioChange", { scenarioId: mine, change: { kind: "bill_end", billId, from: "2027-01-01" } }], ["removeScenarioChange", { id: changeId }],
    ["saveOneTime", { id: oneTime, name: "x", date: "2027-01-01", amountCents: 1 }], ["removeOneTime", { id: oneTime }],
  ];
  for (const [name, input] of attempts) expect([name, (await b.raw(name, input)).status]).toEqual([name, 404]);
  expect(await all(c)).toBe(before);
  expect(await year(2026, b)).toEqual([]);
  expect((await b.call("listUtilities", {})).statements).toEqual([]);
});

test("a 0.1 database upgrades with its data intact, after a backup", async () => {
  const dir = tempDir();
  const old = join(dir, "migrations-0.1");
  cpSync(migrations, old, { recursive: true });
  const journalPath = join(old, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.slice(0, 1) }));
  for (const f of readdirSync(old)) if (f.endsWith(".sql") && !f.startsWith("0000")) rmSync(join(old, f));
  const path = join(dir, "savve.db");
  const before = openDatabase({ path, migrations: old });
  before.$client.run("INSERT INTO user (id, email, name, password_hash, time_zone) VALUES (1, 'a@example.com', 'A', 'x', 'UTC')");
  before.$client.run("INSERT INTO profile_address (user_id, street, city, region, postal_code, effective_date) VALUES (1, 's', 'Springfield', 'IL', '62701', '2026-01-01')");
  before.$client.close();
  copyFileSync(path, join(dir, "copy.db"));
  const backups = join(dir, "backups");
  const after = openDatabase({ path, migrations, backups });
  expect(after.select().from(schema.user).all()[0]!.email).toBe("a@example.com");
  expect(after.select().from(schema.profileAddress).all()[0]).toMatchObject({ city: "Springfield", latitude: null });
  expect(listBackups(backups, "pre-migration").length).toBe(1);
  after.$client.close();
});
