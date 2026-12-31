import { describe, expect, test } from "bun:test";
import {
  addDays, bankHolidays, checksPerYear, checkTotals, equivalents, isISODate, parseMoney, parsePercent, payDates,
  perCheckAmount, percentOf, scheduleOn, suggestTimeZone, todayIn, versionOn, weekdayOf, type Cadence,
} from "../src/index.ts";

const year = (c: Cadence, rule: "earlier" | "later" | "none" = "none", y = 2026) =>
  payDates(c, rule, `${y}-01-01`, `${y}-12-31`);

describe("pay dates", () => {
  test("weekly lands on the weekday", () => {
    const d = year({ type: "weekly", weekday: 5 });
    expect(d.length).toBe(52);
    expect(d.every((x) => weekdayOf(x.date) === 5)).toBe(true);
    expect(d[0]!.date).toBe("2026-01-02");
  });
  test("every two weeks follows the anchor in both directions", () => {
    const before = year({ type: "biweekly", anchorDate: "2027-03-05" });
    const after = year({ type: "biweekly", anchorDate: "2025-02-07" });
    expect(before).toEqual(after);
    expect(before.length).toBe(26);
    expect(before[1]!.date).toBe(addDays(before[0]!.date, 14));
  });
  test("twice a month gives 24, and day 31 means the last day", () => {
    const d = year({ type: "semimonthly", day1: 15, day2: 31 });
    expect(d.length).toBe(24);
    expect(d[3]!.date).toBe("2026-02-28");
  });
  test("monthly gives 12", () => expect(year({ type: "monthly", day: 30 })[1]!.date).toBe("2026-02-28"));
  test("custom uses the list, sorted and without repeats", () => {
    const c: Cadence = { type: "custom", dates: ["2026-05-02", "2026-01-14", "2026-05-02", "2027-01-01"] };
    expect(year(c, "earlier").map((x) => x.date)).toEqual(["2026-01-14", "2026-05-02"]);
    expect(checksPerYear(c, "2026-06-01")).toBe(2);
  });
  test("weekend rule moves the date but keeps the scheduled one", () => {
    const at = (rule: "earlier" | "later" | "none") => year({ type: "monthly", day: 15 }, rule)[7]; // Saturday 2026-08-15
    expect(at("earlier")).toEqual({ scheduled: "2026-08-15", date: "2026-08-14" });
    expect(at("later")).toEqual({ scheduled: "2026-08-15", date: "2026-08-17" });
    expect(at("none")).toEqual({ scheduled: "2026-08-15", date: "2026-08-15" });
  });
  test("holiday at the new year crosses into the previous year", () =>
    expect(payDates({ type: "monthly", day: 1 }, "earlier", "2027-01-01", "2027-01-31")[0]!.date).toBe("2026-12-31"));
  test("quarterly, twice-yearly and yearly payments count from a known date in either direction", () => {
    const on = (type: "quarterly" | "semiannual" | "yearly", anchorDate: string, from = "2026-01-01", to = "2026-12-31") =>
      payDates({ type, anchorDate }, "none", from, to).map((d) => d.date);
    expect(on("quarterly", "2027-05-31")).toEqual(["2026-02-28", "2026-05-31", "2026-08-31", "2026-11-30"]);
    expect(on("semiannual", "2024-03-15")).toEqual(["2026-03-15", "2026-09-15"]);
    expect(on("yearly", "2024-02-29", "2026-01-01", "2028-12-31")).toEqual(["2026-02-28", "2027-02-28", "2028-02-29"]);
    expect(on("quarterly", "2026-01-15", "2026-01-16", "2026-04-14")).toEqual([]);
    expect((["quarterly", "semiannual", "yearly"] as const).map((type) => checksPerYear({ type, anchorDate: "2026-01-01" }, "2026-01-01"))).toEqual([4, 2, 1]);
  });
  test("income with no set schedule has no dates and nothing to divide by", () => {
    expect(payDates({ type: "irregular" }, "none", "2026-01-01", "2026-12-31")).toEqual([]);
    expect(checksPerYear({ type: "irregular" }, "2026-01-01")).toBe(0);
    expect(perCheckAmount({ type: "fixed", amountCents: 1200, frequency: "year" }, 0, 0)).toBe(0);
  });
  test("2026 bank holidays", () =>
    expect([...bankHolidays(2026)].sort()).toEqual([
      "2026-01-01", "2026-01-19", "2026-02-16", "2026-05-25", "2026-06-19", "2026-07-04", "2026-09-07",
      "2026-10-12", "2026-11-11", "2026-11-26", "2026-12-25",
    ]));
  test("scheduleOn picks the one in effect", () => {
    const s = [{ effectiveFrom: "2026-06-01", effectiveTo: null }, { effectiveFrom: "2026-01-01", effectiveTo: "2026-05-31" }];
    expect(scheduleOn(s, "2026-05-31")).toBe(s[1]!);
    expect(scheduleOn(s, "2026-06-01")).toBe(s[0]!);
  });
});

describe("expense math", () => {
  const fixed = (amountCents: number, frequency: "check" | "month" | "half_year" | "year") => ({ type: "fixed" as const, amountCents, frequency });
  test("matches the workbook with 24 checks", () => {
    expect(perCheckAmount(fixed(123_400, "year"), 24, 0)).toBe(5142);
    expect(perCheckAmount(fixed(10_175, "month"), 24, 0)).toBe(5088);
    expect(perCheckAmount(fixed(2_399, "month"), 24, 0)).toBe(1200);
    expect(perCheckAmount(fixed(162_468, "month"), 24, 0)).toBe(81_234);
    expect(perCheckAmount(fixed(61_700, "half_year"), 24, 0)).toBe(5142);
  });
  test("percent rounds to the nearest cent like the sheet", () => {
    expect(percentOf(381_783, 1000)).toBe(38_178);
    expect(percentOf(423_487, 1000)).toBe(42_349);
    expect(percentOf(423_801, 1000)).toBe(42_380);
  });
  test.each([[52, 2374], [26, 4747], [24, 5142], [12, 10_284]])("yearly 1,234.00 over %i checks", (n, cents) =>
    expect(perCheckAmount(fixed(123_400, "year"), n, 0)).toBe(cents));
  test("equivalents keep the entered yearly amount exact", () =>
    expect(equivalents(fixed(123_400, "year"), 24, 0)).toEqual({ perCheck: 5142, perMonth: 10_283, perHalfYear: 61_700, perYear: 123_400 }));
  test("versions: latest effective wins, then latest recorded", () => {
    const v = [{ id: 1, effectiveDate: "2026-01-01" }, { id: 3, effectiveDate: "2026-05-14" }, { id: 2, effectiveDate: "2026-05-14" }];
    expect(versionOn(v, "2026-05-13")!.id).toBe(1);
    expect(versionOn(v, "2026-05-14")!.id).toBe(3);
    expect(versionOn(v, "2025-01-01")!.id).toBe(1);
  });
  test("skipped lines use nothing and actuals beat the plan", () =>
    expect(checkTotals(1000, [
      { plannedCents: 300, actualCents: null, status: "pending" },
      { plannedCents: 300, actualCents: 900, status: "done" },
      { plannedCents: 300, actualCents: 300, status: "skipped" },
    ])).toEqual({ used: 1200, unallocated: -200 }));
});

describe("input", () => {
  test.each([["1,234.56", 123_456], ["$25", 2500], [".5", 50], ["-3", -300], ["0", 0], ["1.005", null], ["", null], [".", null], ["x", null]])(
    "parseMoney(%p)", (text, cents) => expect(parseMoney(text as string)).toBe(cents as number | null));
  test("parsePercent", () => {
    expect(parsePercent("10")).toBe(1000);
    expect(parsePercent("7.5%")).toBe(750);
    expect(parsePercent("101")).toBeNull();
  });
  test("dates and zones", () => {
    expect(isISODate("2026-02-29")).toBe(false);
    expect(todayIn("America/Denver", new Date("2026-12-31T05:00:00Z"))).toBe("2026-12-30");
    expect(suggestTimeZone("ut")).toBe("America/Denver");
  });
});
