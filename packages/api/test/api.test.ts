import { afterAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { addDays, todayIn } from "@piggybenki/core";
import { listBackups, openDatabase, schema, type Db } from "@piggybenki/data";
import { createHttpApi } from "../src/http.ts";
import { runJobs, type Input, type OperationName, type Output } from "../src/index.ts";

const migrations = join(import.meta.dir, "../../data/migrations");
// A fixed clock, so results do not depend on the day the tests run. Checks then exist through June of the next year.
setSystemTime(new Date("2026-12-30T18:00:00Z"));
afterAll(() => void setSystemTime());
const today = todayIn("America/Denver");
const year = 2027;
const start = `${year}-01-01`;

let db: Db;
let app: ReturnType<typeof createHttpApi>;
beforeEach(() => {
  db = openDatabase({ path: ":memory:", migrations });
  app = createHttpApi(db);
});

const post = (path: string, body: unknown, cookie = "") =>
  app.request(path, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });

async function signup(email: string) {
  const res = await post("/api/auth/signup", { name: "Test", email, password: "correct horse", timeZone: "America/Denver" });
  expect(res.status).toBe(200);
  const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
  const raw = (name: string, input: unknown = {}) => post(`/api/call/${name}`, input, cookie);
  const call = async <K extends OperationName>(name: K, input: Input<K>): Promise<Output<K>> => {
    const res = await raw(name, input);
    const json = (await res.json()) as any;
    if (res.status !== 200) throw new Error(`${res.status} ${json.error.message}`);
    return json.result;
  };
  return { cookie, raw, call };
}
type Client = Awaited<ReturnType<typeof signup>>;

const schedule = (extra: object = {}) => ({
  cadence: { type: "semimonthly" as const, day1: 14, day2: 28 }, weekendRule: "none" as const, amountCents: 423_486, effectiveFrom: start, ...extra,
});
const fixed = (amountCents: number, frequency: "check" | "month" | "half_year" | "year" = "check") => ({ type: "fixed" as const, amountCents, frequency });
const expense = (name: string, amount: Input<"createExpense">["amount"], extra: object = {}) => ({ name, amount, startDate: start, ...extra });
const line = async (c: Client, date: string, expenseId: number) => {
  const { checks } = await c.call("listChecks", { year });
  return checks.find((x) => x.date === date)?.lines.find((l) => l.expenseId === expenseId);
};
const checkOn = async (c: Client, date: string) => (await c.call("listChecks", { year })).checks.find((x) => x.date === date)!;

describe("accounts", () => {
  test("the first account is the administrator and sign-ups then close", async () => {
    const a = await signup("a@example.com");
    expect((await a.call("getProfile", {})).user.isAdmin).toBe(true);
    const refused = await post("/api/auth/signup", { name: "B", email: "b@example.com", password: "correct horse", timeZone: "UTC" });
    expect(refused.status).toBe(403);
    await a.call("setSignups", { open: true });
    const b = await signup("b@example.com");
    expect((await b.call("getProfile", {})).user.isAdmin).toBe(false);
    expect((await b.raw("setSignups", { open: true })).status).toBe(403);
    expect((await b.raw("adminOverview")).status).toBe(403);
  });
  test("each person keeps their own theme, and unknown colors are refused", async () => {
    const a = await signup("a@example.com");
    await a.call("setSignups", { open: true });
    const b = await signup("b@example.com");
    await a.call("updateProfile", { theme: "dark", themeColor: "teal", themeBase: "stone" });
    expect((await a.call("getProfile", {})).user).toMatchObject({ theme: "dark", themeColor: "teal", themeBase: "stone" });
    expect((await b.call("getProfile", {})).user).toMatchObject({ theme: "system", themeColor: "neutral", themeBase: "neutral" });
    expect((await a.raw("updateProfile", { themeColor: "url(x)" })).status).toBe(400);
  });

  test("the welcome screen is marked as seen for one person at a time", async () => {
    const a = await signup("a@example.com");
    await a.call("setSignups", { open: true });
    const b = await signup("b@example.com");
    expect((await a.call("getProfile", {})).user.welcomed).toBe(false);
    await a.call("updateProfile", { welcomed: true });
    expect((await a.call("getProfile", {})).user.welcomed).toBe(true);
    expect((await b.call("getProfile", {})).user.welcomed).toBe(false);
  });

  test("password hashes never leave the server", async () => {
    const a = await signup("a@example.com");
    expect(await (await a.raw("getProfile")).text()).not.toContain("argon2");
    expect(await (await a.raw("adminOverview")).text()).not.toContain("argon2");
  });
  test("login, logout, wrong password and attempt limit", async () => {
    const a = await signup("a@example.com");
    expect((await post("/api/auth/login", { email: "A@Example.com", password: "correct horse" })).status).toBe(200);
    await post("/api/auth/logout", {}, a.cookie);
    expect((await a.raw("getProfile")).status).toBe(401);
    // Stands in for ten real failures, which would each hash a password.
    const attempts = await Promise.all(Array.from({ length: 10 }, () => post("/api/auth/login", { email: "a@example.com", password: "nope" })));
    expect(attempts.every((r) => r.status === 401)).toBe(true);
    expect((await post("/api/auth/login", { email: "a@example.com", password: "correct horse" })).status).toBe(429);
  });
  test("a password can be any length but not empty", async () => {
    const account = { name: "A", email: "a@example.com", timeZone: "UTC" };
    expect((await post("/api/auth/signup", { ...account, password: "" })).status).toBe(400);
    expect((await post("/api/auth/signup", { ...account, password: "x" })).status).toBe(200);
  });
  test("changing the password signs out every session", async () => {
    const a = await signup("a@example.com");
    expect((await a.raw("changePassword", { currentPassword: "wrong", newPassword: "another good one" })).status).toBe(400);
    await a.call("changePassword", { currentPassword: "correct horse", newPassword: "another good one" });
    expect((await a.raw("getProfile")).status).toBe(401);
  });
  test("refuses requests that a form on another site could send", async () => {
    const a = await signup("a@example.com");
    const res = await app.request("/api/call/getProfile", { method: "POST", headers: { cookie: a.cookie, "content-type": "text/plain" }, body: "{}" });
    expect(res.status).toBe(400);
    expect((await a.raw("constructor")).status).toBe(404);
  });
});

describe("checks and expenses", () => {
  let c: Client;
  let sourceId: number;
  beforeEach(async () => {
    c = await signup("a@example.com");
    sourceId = (await c.call("createIncome", { name: "Job", schedule: schedule() })).id;
  });

  test("a new expense appears on every open check from its effective date (criterion 1)", async () => {
    const { id } = await c.call("createExpense", expense("Gas", fixed(3000), { startDate: `${year}-02-14` }));
    expect(await line(c, `${year}-01-28`, id)).toBeUndefined();
    const { checks } = await c.call("listChecks", { year });
    const later = checks.filter((x) => x.date >= `${year}-02-14`);
    expect(later.length).toBeGreaterThan(5);
    expect(later.every((x) => x.lines.some((l) => l.expenseId === id && l.plannedCents === 3000))).toBe(true);
  });

  test("changing an amount keeps earlier and closed checks and adds history (criterion 2)", async () => {
    const { id } = await c.call("createExpense", expense("Mortgage", fixed(81_234)));
    await c.call("closeCheck", { id: (await checkOn(c, `${year}-05-14`)).id });
    await c.call("changeExpense", { id, amount: fixed(84_550), effectiveDate: `${year}-05-14`, reason: "Escrow" });
    expect((await line(c, `${year}-04-28`, id))!.plannedCents).toBe(81_234);
    expect((await line(c, `${year}-05-14`, id))!.plannedCents).toBe(81_234); // closed
    expect((await line(c, `${year}-05-28`, id))!.plannedCents).toBe(84_550);
    const h = await c.call("expenseHistory", { id });
    expect(h.versions.map((v) => v.effectiveDate)).toEqual([start, `${year}-05-14`]);
    expect(h.versions[1]!.reason).toBe("Escrow");
  });

  test("a correction replaces the value and stays in the log", async () => {
    const { id } = await c.call("createExpense", expense("Gas", fixed(300)));
    const [v] = (await c.call("expenseHistory", { id })).versions;
    await c.call("correctExpense", { versionId: v!.id, amount: fixed(3000), effectiveDate: start, reason: "Typo" });
    const h = await c.call("expenseHistory", { id });
    expect(h.versions.length).toBe(1);
    expect(h.corrections[0]!.before.amount).toEqual(fixed(300));
    expect((await line(c, `${year}-01-14`, id))!.plannedCents).toBe(3000);
  });

  test("typed amounts survive every kind of plan change", async () => {
    const { id } = await c.call("createExpense", expense("Gas", fixed(3000)));
    const l = (await line(c, `${year}-02-14`, id))!;
    await c.call("updateLine", { id: l.id, actualCents: 2750 });
    await c.call("changeExpense", { id, amount: fixed(4000), effectiveDate: start });
    expect(await line(c, `${year}-02-14`, id)).toMatchObject({ plannedCents: 4000, actualCents: 2750 });
    await c.call("updateExpense", { id, name: "Gas", startDate: start, endDate: `${year}-01-31` });
    expect(await line(c, `${year}-02-14`, id)).toMatchObject({ plannedCents: 0, actualCents: 2750 });
    expect(await line(c, `${year}-02-28`, id)).toBeUndefined();
    expect(await line(c, `${year}-01-28`, id)).toBeDefined();
  });

  test("percent lines follow the check amount and unallocated can go negative", async () => {
    const { id } = await c.call("createExpense", expense("Tithing", { type: "percent", percentBp: 1000 }));
    await c.call("createExpense", expense("Rent", fixed(500_000)));
    const check = await checkOn(c, `${year}-01-14`);
    expect(check).toMatchObject({ used: 542_349, unallocated: -118_863 });
    await c.call("updateCheck", { id: check.id, amountCents: 381_783 });
    expect((await line(c, `${year}-01-14`, id))!.plannedCents).toBe(38_178);
    expect((await line(c, `${year}-01-28`, id))!.plannedCents).toBe(42_349);
  });

  test("moving a check uses the amounts in effect on its new date", async () => {
    const { id } = await c.call("createExpense", expense("Gas", fixed(3000)));
    await c.call("changeExpense", { id, amount: fixed(3500), effectiveDate: `${year}-03-01` });
    await c.call("updateCheck", { id: (await checkOn(c, `${year}-02-28`)).id, date: `${year}-03-01` });
    expect((await line(c, `${year}-03-01`, id))!.plannedCents).toBe(3500);
    runJobs({ db, backups: tempDir(), keep: 1 });
    expect(await checkOn(c, `${year}-02-28`)).toBeUndefined(); // not generated twice
  });

  test("closed checks refuse edits until reopened, and both are logged", async () => {
    const { id } = await c.call("createExpense", expense("Gas", fixed(3000)));
    const check = await checkOn(c, `${year}-01-14`);
    await c.call("closeCheck", { id: check.id, markDone: true });
    const l = (await line(c, `${year}-01-14`, id))!;
    expect(l).toMatchObject({ status: "done", actualCents: 3000 });
    for (const [name, input] of [
      ["updateLine", { id: l.id, actualCents: 1 }], ["updateCheck", { id: check.id, amountCents: 1 }],
      ["addOneOff", { checkId: check.id, label: "x", amountCents: 1 }], ["removeCheck", { id: check.id }],
    ] as const) expect((await c.raw(name, input)).status).toBe(409);
    await c.call("reopenCheck", { id: check.id });
    await c.call("updateLine", { id: l.id, actualCents: 1 });
    const actions = db.select().from(schema.auditLog).all().filter((a) => a.entity === "paycheck").map((a) => a.action);
    expect(actions).toEqual(["close", "reopen"]);
  });

  test("done records the plan, and undoing it restores the plan", async () => {
    const { id } = await c.call("createExpense", expense("Gas", fixed(3000)));
    const l = (await line(c, `${year}-01-14`, id))!;
    await c.call("updateLine", { id: l.id, status: "done" });
    await c.call("updateLine", { id: l.id, status: "pending" });
    expect(await line(c, `${year}-01-14`, id)).toMatchObject({ status: "pending", actualCents: null });
    const { previous } = await c.call("updateLine", { id: l.id, actualCents: 5 });
    await c.call("updateLine", { id: l.id, ...previous });
    expect(await line(c, `${year}-01-14`, id)).toMatchObject({ status: "pending", actualCents: null });
  });

  test("one-off lines and removed checks", async () => {
    const check = await checkOn(c, `${year}-01-14`);
    const { id } = await c.call("addOneOff", { checkId: check.id, label: "Car repair", amountCents: 40_000 });
    expect((await checkOn(c, `${year}-01-14`)).used).toBe(40_000);
    await c.call("updateOneOff", { id, label: "Car repair", amountCents: 45_000 });
    await c.call("removeOneOff", { id });
    expect((await checkOn(c, `${year}-01-14`)).used).toBe(0);
    await c.call("removeCheck", { id: check.id });
    runJobs({ db, backups: tempDir(), keep: 1 });
    expect(await checkOn(c, `${year}-01-14`)).toBeUndefined();
  });

  test("one check at a time, starting from the next one due", async () => {
    await c.call("createExpense", expense("Gas", fixed(3000)));
    const next = (await c.call("getCheck", {}))!;
    expect(next).toMatchObject({ date: `${year}-01-14`, previousId: null, source: "Job", lines: [{ name: "Gas" }] });
    expect(await c.call("getCheck", { id: next.nextId })).toMatchObject({ date: `${year}-01-28`, previousId: next.id });
  });

  test("a new schedule converts yearly amounts and flags per-check ones", async () => {
    const insurance = (await c.call("createExpense", expense("Insurance", fixed(123_400, "year")))).id;
    const gas = (await c.call("createExpense", expense("Gas", fixed(3000)))).id;
    const touched = await checkOn(c, `${year}-03-28`);
    await c.call("addOneOff", { checkId: touched.id, label: "Gift", amountCents: 100 });
    const from = `${year}-03-01`;
    const result = await c.call("changeSchedule", {
      incomeSourceId: sourceId, schedule: schedule({ cadence: { type: "monthly", day: 5 }, amountCents: 900_000, effectiveFrom: from }),
    });
    expect(result).toEqual({ keptChecks: 1, toReview: 1 });
    const { checks } = await c.call("listChecks", { year });
    expect(checks.filter((x) => x.date < from).map((x) => x.date)).toEqual(["01-14", "01-28", "02-14", "02-28"].map((d) => `${year}-${d}`));
    expect(checks.filter((x) => x.date > from && x.date < `${year}-05-01`).map((x) => x.date.slice(5))).toEqual(["03-05", "03-28", "04-05"]);
    expect((await line(c, `${year}-02-28`, insurance))!.plannedCents).toBe(5142);
    expect((await line(c, `${year}-03-05`, insurance))!.plannedCents).toBe(10_284);
    const flagged = async () => (await c.call("listExpenses", {})).items.filter((i) => i.needsReview).map((i) => i.id);
    expect(await flagged()).toEqual([gas]);
    await c.call("keepExpenseAmount", { id: gas });
    expect(await flagged()).toEqual([]);
  });

  test("a raise on the same dates updates untouched checks in place", async () => {
    const { id } = await checkOn(c, `${year}-03-14`);
    const edited = await checkOn(c, `${year}-03-28`);
    await c.call("updateCheck", { id: edited.id, amountCents: 1 });
    await c.call("changeSchedule", { incomeSourceId: sourceId, schedule: schedule({ amountCents: 600_000, effectiveFrom: `${year}-03-01` }) });
    expect(await checkOn(c, `${year}-03-14`)).toMatchObject({ id, amountCents: 600_000 });
    expect((await checkOn(c, `${year}-03-28`)).amountCents).toBe(1);
    expect((await checkOn(c, `${year}-02-28`)).amountCents).toBe(423_486);
  });

  test("a second income funds only the expenses that name it, and can end", async () => {
    const side = (await c.call("createIncome", { name: "Side", schedule: schedule({ cadence: { type: "monthly", day: 10 }, amountCents: 50_000 }) })).id;
    const main = (await c.call("createExpense", expense("Gas", fixed(3000)))).id;
    const hobby = (await c.call("createExpense", expense("Hobby", fixed(1000), { incomeSourceId: side }))).id;
    expect((await checkOn(c, `${year}-01-10`)).lines.map((l) => l.expenseId)).toEqual([hobby]);
    expect((await checkOn(c, `${year}-01-14`)).lines.map((l) => l.expenseId)).toEqual([main]);
    await c.call("endIncome", { id: side, lastDate: `${year}-02-28` });
    expect((await c.call("listChecks", { year })).checks.filter((x) => x.incomeSourceId === side).length).toBe(2);
  });

  test("rent, a quarterly payout and a paycheck sit side by side, each with its type", async () => {
    await c.call("createIncome", { name: "Duplex", kind: "rental", schedule: schedule({ cadence: { type: "monthly", day: 1 }, amountCents: 120_000 }) });
    const fund = (await c.call("createIncome", { name: "Fund", kind: "investment", schedule: schedule({ cadence: { type: "quarterly", anchorDate: `${year}-03-31` }, amountCents: 40_000 }) })).id;
    const { checks, sources } = await c.call("listChecks", { year });
    expect(sources.map((s) => s.kind)).toEqual(["paycheck", "rental", "investment"]);
    expect(checks.filter((x) => x.incomeSourceId === fund).map((x) => x.date)).toEqual([`${year}-03-31`, `${year}-06-30`, `${year}-09-30`, `${year}-12-31`]);
    // An expense can come from the payout at its own rate.
    const tax = (await c.call("createExpense", expense("Tax", fixed(40_000, "year"), { incomeSourceId: fund }))).id;
    expect((await line(c, `${year}-03-31`, tax))!.plannedCents).toBe(10_000);
    await c.call("updateIncome", { id: fund, name: "Index fund", kind: "other" });
    expect((await c.call("listIncome", {})).at(-1)).toMatchObject({ name: "Index fund", kind: "other", isPrimary: false });
  });

  test("a payment added by hand takes percentages but not a second helping of the regular amounts", async () => {
    const food = (await c.call("createExpense", expense("Food", fixed(3000)))).id;
    const savings = (await c.call("createExpense", expense("Savings", { type: "percent", percentBp: 1000 }))).id;
    const bonus = { incomeSourceId: sourceId, date: `${year}-02-20`, amountCents: 100_000 };
    const { id } = await c.call("addPayment", bonus);
    expect((await checkOn(c, bonus.date)).lines.map((l) => [l.expenseId, l.plannedCents])).toEqual([[savings, 10_000]]);
    expect((await c.raw("addPayment", bonus)).status).toBe(409);
    expect((await c.raw("addPayment", { ...bonus, date: `${year}-02-14` })).status).toBe(409);
    // It survives a schedule change, and can be removed and added again.
    await c.call("changeSchedule", { incomeSourceId: sourceId, schedule: schedule({ cadence: { type: "monthly", day: 3 } }) });
    expect((await checkOn(c, bonus.date)).amountCents).toBe(100_000);
    expect(await line(c, bonus.date, food)).toBeUndefined();
    await c.call("removeCheck", { id });
    await c.call("addPayment", { ...bonus, amountCents: 50_000 });
    expect((await checkOn(c, bonus.date)).lines.map((l) => l.plannedCents)).toEqual([5000]);
  });

  test("a percent of all income comes out of every payment, including income added later", async () => {
    const early = (await c.call("createIncome", { name: "Gigs", kind: "business", schedule: schedule({ cadence: { type: "irregular" }, amountCents: 0 }) })).id;
    const tithing = (await c.call("createExpense", expense("Tithing", { type: "percent", percentBp: 1000 }, { startDate: today }))).id;
    await c.call("createIncome", { name: "Duplex", kind: "rental", schedule: schedule({ cadence: { type: "monthly", day: 1 }, amountCents: 120_000, effectiveFrom: today }) });
    expect(await line(c, `${year}-02-01`, tithing)).toBeUndefined();
    const all = { amount: { type: "percent" as const, percentBp: 1000 }, allIncome: true };
    await c.call("changeExpense", { id: tithing, ...all, effectiveDate: `${year}-02-01` });
    await c.call("addPayment", { incomeSourceId: early, date: `${year}-03-09`, amountCents: 70_000 });
    await c.call("createIncome", { name: "Fund", kind: "investment", schedule: schedule({ cadence: { type: "quarterly", anchorDate: `${year}-03-31` }, amountCents: 40_000 }) });
    const planned = async (d: string) => (await line(c, d, tithing))?.plannedCents;
    expect(await Promise.all([`${year}-01-01`, `${year}-01-14`, `${year}-02-01`, `${year}-02-14`, `${year}-03-09`, `${year}-03-31`].map(planned)))
      .toEqual([undefined, 42_349, 12_000, 42_349, 7000, 4000]);
    await c.call("correctExpense", { versionId: (await c.call("expenseHistory", { id: tithing })).versions[0]!.id, ...all, effectiveDate: today });
    const { items, totals } = await c.call("listExpenses", {});
    expect(items[0]).toMatchObject({ allIncome: true, incomeSourceId: null, equivalents: { perCheck: null, perYear: 42_349 * 24 + 12_000 * 12 + 4000 * 4 } });
    expect(totals.map((t) => t.planned.perYear)).toEqual([42_349 * 24, 0, 144_000, 16_000]);
    expect((await c.raw("createExpense", expense("Gas", fixed(3000), { allIncome: true }))).status).toBe(400);
  });

  test("income with no set schedule takes payments as they come and cannot fund monthly amounts", async () => {
    const loose = schedule({ cadence: { type: "irregular" }, amountCents: 0 });
    const gigs = (await c.call("createIncome", { name: "Gigs", kind: "business", schedule: loose })).id;
    expect((await c.call("listChecks", { year })).checks.some((x) => x.incomeSourceId === gigs)).toBe(false);
    const gear = (await c.call("createExpense", expense("Gear", fixed(2000), { incomeSourceId: gigs }))).id;
    expect((await c.raw("createExpense", expense("Rent", fixed(2000, "month"), { incomeSourceId: gigs }))).status).toBe(400);
    await c.call("addPayment", { incomeSourceId: gigs, date: `${year}-03-09`, amountCents: 70_000 });
    expect((await line(c, `${year}-03-09`, gear))!.plannedCents).toBe(2000);
    expect((await c.raw("setPrimaryIncome", { id: gigs })).status).toBe(400);
    expect((await c.raw("changeSchedule", { incomeSourceId: sourceId, schedule: loose })).status).toBe(400);
    expect((await c.call("listExpenses", {})).totals.find((t) => t.id === gigs)!.checksPerYear).toBe(0);
  });

  test("the first income with a schedule becomes primary, even after one without", async () => {
    await c.call("setSignups", { open: true });
    const b = await signup("other@example.com");
    await b.call("createIncome", { name: "Gigs", kind: "business", schedule: schedule({ cadence: { type: "irregular" }, amountCents: 0 }) });
    await b.call("createIncome", { name: "Job", schedule: schedule() });
    expect((await b.call("listIncome", {})).map((s) => s.isPrimary)).toEqual([false, true]);
  });

  test("totals compare the plan with income", async () => {
    await c.call("createExpense", expense("Tithing", { type: "percent", percentBp: 1000 }, { startDate: today }));
    await c.call("createExpense", expense("Insurance", fixed(123_400, "year"), { startDate: today }));
    const { totals } = await c.call("listExpenses", {});
    expect(totals[0]!.planned).toMatchObject({ perCheck: 42_349 + 5142, perYear: 42_349 * 24 + 123_400 });
    expect(totals[0]!.income.perYear).toBe(423_486 * 24);
  });

  test("bad input is refused with a readable message", async () => {
    const res = await c.raw("createExpense", expense("", fixed(1)));
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.message).toBe("Enter a name.");
    expect((await c.raw("createExpense", expense("x", fixed(-1)))).status).toBe(400);
    expect((await c.raw("createExpense", expense("x", fixed(1.5)))).status).toBe(400);
    expect((await c.raw("createIncome", { name: "x", schedule: schedule({ cadence: { type: "semimonthly", day1: 29, day2: 31 } }) })).status).toBe(400);
  });
});

test("one user cannot view or change another user's data (criterion 9)", async () => {
  const a = await signup("a@example.com");
  await a.call("setSignups", { open: true });
  const b = await signup("b@example.com");
  const source = (await a.call("createIncome", { name: "Job", schedule: schedule() })).id;
  const id = (await a.call("createExpense", expense("Private", fixed(3000)))).id;
  const versionId = (await a.call("expenseHistory", { id })).versions[0]!.id;
  const check = await checkOn(a, `${year}-01-14`);
  const oneOff = (await a.call("addOneOff", { checkId: check.id, label: "Private", amountCents: 1 })).id;
  await a.call("saveAddress", { city: "Springfield", effectiveDate: start });
  const address = (await a.call("getProfile", {})).addresses[0]!.id;
  const snapshot = async () => JSON.stringify([
    await a.call("listChecks", { year }), await a.call("listExpenses", {}), await a.call("listIncome", {}), await a.call("getProfile", {}),
  ]);
  const before = await snapshot();

  const attempts: [OperationName, object][] = [
    ["expenseHistory", { id }], ["updateExpense", { id, name: "x", startDate: start }], ["keepExpenseAmount", { id }],
    ["changeExpense", { id, amount: fixed(1), effectiveDate: start }], ["correctExpense", { versionId, amount: fixed(1), effectiveDate: start }],
    ["reorderExpenses", { ids: [id] }], ["createExpense", expense("x", fixed(1), { incomeSourceId: source })],
    ["updateIncome", { id: source, name: "x", kind: "other" }], ["addPayment", { incomeSourceId: source, date: "2027-01-02", amountCents: 1 }], ["setPrimaryIncome", { id: source }], ["changeSchedule", { incomeSourceId: source, schedule: schedule() }],
    ["endIncome", { id: source, lastDate: start }], ["updateCheck", { id: check.id, amountCents: 1 }], ["closeCheck", { id: check.id }],
    ["getCheck", { id: check.id }], ["reopenCheck", { id: check.id }], ["removeCheck", { id: check.id }], ["addOneOff", { checkId: check.id, label: "x", amountCents: 1 }],
    ["updateLine", { id: check.lines[0]!.id, status: "done" }], ["updateOneOff", { id: oneOff, label: "x", amountCents: 1 }],
    ["removeOneOff", { id: oneOff }], ["removeAddress", { id: address }],
  ];
  for (const [name, input] of attempts) expect([name, (await b.raw(name, input)).status]).toEqual([name, 404]);
  expect(await snapshot()).toBe(before);
  expect((await b.call("listChecks", { year })).checks).toEqual([]);
  expect((await b.call("listExpenses", {})).items).toEqual([]);
});

const dirs: string[] = [];
function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "piggybenki-test-"));
  dirs.push(dir);
  return dir;
}
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

test("backups run once a day, keep the newest, and open as a database", async () => {
  const c = await signup("a@example.com");
  await c.call("createIncome", { name: "Job", schedule: schedule() });
  const backups = tempDir();
  for (const day of [0, 0, 1, 2]) runJobs({ db, backups, keep: 2 }, new Date(`${addDays("2026-01-01", day)}T03:00:00Z`));
  const files = listBackups(backups, "nightly");
  expect(files.length).toBe(2);
  const copy = openDatabase({ path: join(backups, files[1]!), migrations });
  expect(copy.select().from(schema.incomeSource).all().length).toBe(1);
  copy.$client.close();
});
