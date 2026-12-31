import { cycleDue, cycleOf, DUE_ALLOWANCE_DAYS, isFarFromCycle, type BillInterval, type Cycle } from "./bill.ts";
import { addMonths, dateInMonth, monthOf, yearOf, type ISODate } from "./dates.ts";
import { percentOf, type ExpenseAmount } from "./expense.ts";
import { formatAmount, type Cents } from "./money.ts";
import type { Service, Unit } from "./utility.ts";
import { columnName, fromSerial, readXlsx, type Sheet } from "./xlsx.ts";

export * from "./xlsx.ts";

export interface PlanCheck { date: ISODate; amountCents: Cents; lines: { key: string; cents: Cents }[] }
export interface PlanExpense { key: string; name: string; startDate: ISODate; versions: { amount: ExpenseAmount; effectiveDate: ISODate }[] }
export interface PlanMonth { cycle: Cycle; dueDate: ISODate | null; amountCents: Cents | null; paidDate: ISODate | null }
export interface DateFix { name: string; cycle: Cycle; field: "dueDate" | "paidDate"; found: ISODate; proposed: ISODate }
export interface PlanBill {
  key: string; name: string; expectedCents: Cents | null; /** Set when the sheet lists a rate, such as 10% for tithing. */ percentBp: number | null; intervalMonths: BillInterval; firstDue: ISODate; dueDay: number;
  autopay: boolean; account: string | null; expenseKey: string | null; months: PlanMonth[];
  /** What was guessed, for the person to check. */
  guesses: string[];
  /** Marked not applicable all year, so it is left out unless the person adds it. */
  unused: boolean;
}
export interface PlanStatement { statementDate: ISODate | null; dueDate: ISODate | null; totalCents: Cents; lines: { service: Service; label: string; usage: number | null; unit: Unit | null }[] }
export interface PlanProvider { name: string; billKey: string | null; statements: PlanStatement[] }
export interface WorkbookPlan {
  checks: PlanCheck[]; expenses: PlanExpense[]; bills: PlanBill[]; providers: PlanProvider[]; dateFixes: DateFix[];
  payDays: { day1: number; day2: number };
  notes: string[];
}

export const nameKey = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const cents = (n: number): Cents => Math.round(Number((n * 100).toFixed(6)));
const wholeCents = (n: number) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6;

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}
/** Matches names that differ by a typo or by extra words, such as "internet (city fiber)" and "city fiber". */
export function closestKey(name: string, keys: Iterable<string>): string | null {
  const key = nameKey(name);
  const all = [...keys];
  return all.find((k) => k === key)
    ?? all.find((k) => ` ${key} `.includes(` ${k} `) || ` ${k} `.includes(` ${key} `))
    ?? all.find((k) => Math.min(k.length, key.length) > 6 && distance(k, key) <= 2) ?? null;
}

const text = (s: Sheet, ref: string) => String(s.get(ref) ?? "").trim();
const number = (s: Sheet, ref: string) => { const v = s.get(ref); return typeof v === "number" && Number.isFinite(v) ? v : null; };
const lastRow = (s: Sheet) => Math.max(0, ...[...s.keys()].map((k) => Number(/\d+/.exec(k)![0])));
const mostCommon = <T,>(values: T[]): T | undefined => [...Map.groupBy(values, (v) => v)].sort((a, b) => b[1].length - a[1].length)[0]?.[0];

/** Reads the 2026 budget workbook into changes a person can review. Nothing is saved here. */
export function planWorkbook(bytes: Uint8Array, today: ISODate): WorkbookPlan {
  const sheets = new Map([...readXlsx(bytes)].map(([name, sheet]) => [nameKey(name), sheet]));
  const tracking = sheets.get("tracking");
  if (!tracking) throw new Error('This workbook has no "Tracking" tab, so it is not the budget workbook piggybenki can read.');
  const notes: string[] = [];
  const rates = readExpensesTab(sheets.get("expenses"));
  const billAmounts = new Map<string, number>();
  const billSheet = sheets.get("bills tracking");
  for (let r = 3; billSheet && r <= lastRow(billSheet); r++) if (text(billSheet, `A${r}`)) billAmounts.set(nameKey(text(billSheet, `A${r}`)), number(billSheet, `B${r}`) ?? 0);

  // Tracking: one column per check.
  const found: { date: ISODate; label: string; column: string; amount: number }[] = [];
  for (let c = 1; c < 400; c++) {
    const column = columnName(c);
    const [serial, amount] = [number(tracking, `${column}3`), number(tracking, `${column}4`)];
    if (serial !== null && amount !== null) found.push({ date: fromSerial(serial), label: text(tracking, `${column}1`), column, amount });
  }
  const year = mostCommon(found.map((f) => yearOf(f.date))) ?? yearOf(today);
  const kept = found.filter((f) => {
    const near = Math.abs(yearOf(f.date) - year) <= 1;
    if (!near) notes.push(`Check ${f.label} is dated ${f.date}, which is far from the rest, so it is left out.`);
    return near;
  }).sort((a, b) => (a.date < b.date ? -1 : 1));
  if (!kept.length) throw new Error("The Tracking tab has no checks with a date and an amount.");
  const names: { key: string; name: string; row: number }[] = [];
  for (let r = 5; r <= lastRow(tracking); r++) {
    const name = text(tracking, `A${r}`);
    if (nameKey(name) === "total") break;
    if (name && nameKey(name) !== "expenses" && !names.some((n) => n.key === nameKey(name))) names.push({ key: nameKey(name), name, row: r });
  }
  const checks: PlanCheck[] = kept.map((f) => ({
    date: f.date, amountCents: cents(f.amount), lines: names.map((n) => ({ key: n.key, cents: cents(number(tracking, `${f.column}${n.row}`) ?? 0) })),
  }));
  const expenses = names.flatMap((n) => {
    const tab = rates.rows.get(closestKey(n.name, rates.rows.keys()) ?? "");
    return planExpense(n.key, n.name, checks, tab, billAmounts.get(n.key) ?? 0) ?? [];
  });
  const known = new Set(expenses.map((e) => e.key));
  const empty = names.filter((n) => !known.has(n.key)).map((n) => n.name);
  if (empty.length) notes.push(`Left out because no ${year} check funds them: ${empty.join(", ")}.`);

  const last = checks.at(-1)!;
  if (rates.incomeCents !== null && rates.incomeCents !== last.amountCents) {
    notes.push(`The Expenses tab lists income of ${formatAmount(rates.incomeCents)} a check, but the latest check is ${formatAmount(last.amountCents)}. The checks are used.`);
  }
  for (const n of names) {
    const tab = rates.rows.get(closestKey(n.name, rates.rows.keys()) ?? "");
    const line = last.lines.find((l) => l.key === n.key)!;
    if (tab && !tab.rate && known.has(n.key) && Math.abs(cents(tab.perCheck) - line.cents) > 1) {
      notes.push(`${n.name} is ${formatAmount(cents(tab.perCheck))} a check on the Expenses tab and ${formatAmount(line.cents)} on the latest check. The checks are used.`);
    }
  }

  const { providers, spans } = readUtilities(sheets.get("utilities"), notes);
  const { bills, dateFixes } = readBills(billSheet, year, today, known, rates, spans, notes);
  for (const p of providers) p.billKey = bills.find((b) => b.key === spans.find((s) => s.provider === p.name)?.billKey)?.key ?? null;

  const days = checks.map((c) => Number(c.date.slice(8)));
  return {
    checks, expenses, bills, providers, dateFixes, notes,
    payDays: { day1: mostCommon(days.filter((d) => d <= 15)) ?? 15, day2: mostCommon(days.filter((d) => d > 15)) ?? 31 },
  };
}

interface TabRow { rate: number | null; perCheck: number; perMonth: number; perHalfYear: number; perYear: number }
function readExpensesTab(sheet: Sheet | undefined) {
  const rows = new Map<string, TabRow>();
  if (!sheet) return { rows, incomeCents: null };
  for (let r = 4; r <= lastRow(sheet); r++) {
    const name = nameKey(text(sheet, `A${r}`));
    if (!name || name === "total spent" || name === "remainder") continue;
    const [rate, perCheck, perMonth, perHalfYear, perYear] = ["C", "D", "E", "F", "G"].map((c) => number(sheet, `${c}${r}`));
    if (perCheck != null) rows.set(name, { rate: rate ?? null, perCheck, perMonth: perMonth ?? 0, perHalfYear: perHalfYear ?? 0, perYear: perYear ?? 0 });
  }
  const income = number(sheet, "D2");
  return { rows, incomeCents: income === null ? null : cents(income) };
}

/** The frequency the amount was really set in: the first one that comes out in whole cents. */
function tabAmount(tab: TabRow, billAmount: number): ExpenseAmount {
  const options = ([["check", tab.perCheck], ["month", tab.perMonth], ["half_year", tab.perHalfYear], ["year", tab.perYear]] as const).filter(([, v]) => v > 0 && wholeCents(v));
  const pick = wholeCents(tab.perCheck) ? options[0] : (options.find(([, v]) => billAmount > 0 && cents(v) === cents(billAmount)) ?? options[0]);
  return pick ? { type: "fixed", amountCents: cents(pick[1]), frequency: pick[0] } : { type: "fixed", amountCents: Math.ceil(tab.perCheck * 100), frequency: "check" };
}

/**
 * Finds when an expense really changed. One check that differs, or a check or two at zero, before the amount goes back
 * is an exception on those checks and is left for their actual amounts. A longer pause is a change.
 */
function planExpense(key: string, name: string, checks: PlanCheck[], tab: TabRow | undefined, billAmount: number): PlanExpense | null {
  const values = checks.map((c) => ({ date: c.date, check: c.amountCents, cents: c.lines.find((l) => l.key === key)!.cents }));
  const first = values.findIndex((v) => v.cents !== 0);
  if (first < 0) return null;
  const lastFunded = values.findLastIndex((v) => v.cents !== 0);
  const bp = tab?.rate ? Math.round(tab.rate * 10_000) : null;
  const id = (v: (typeof values)[number]) => (bp && v.cents !== 0 && Math.abs(percentOf(v.check, bp) - v.cents) <= 1 ? "percent" : String(v.cents));
  const runs: { id: string; date: ISODate; cents: Cents; length: number }[] = [];
  for (const v of values.slice(first, lastFunded + 1)) {
    if (runs.at(-1)?.id === id(v)) runs.at(-1)!.length++;
    else runs.push({ id: id(v), date: v.date, cents: v.cents, length: 1 });
  }
  const nothing: ExpenseAmount = bp ? { type: "percent", percentBp: 0 } : { type: "fixed", amountCents: 0, frequency: "check" };
  const versions: PlanExpense["versions"] = [];
  let current = "";
  runs.forEach((r, i) => {
    const returns = i > 0 && runs[i + 1]?.id === runs[i - 1]!.id;
    if (r.id === current || (returns && r.length < (r.cents === 0 ? 3 : 2))) return;
    current = r.id;
    const fromTab = tab && !tab.rate && Math.abs(Math.ceil(Number((tab.perCheck * 100).toFixed(4))) - r.cents) === 0 ? tabAmount(tab, billAmount) : null;
    versions.push({ effectiveDate: r.date, amount: r.cents === 0 ? nothing : r.id === "percent" ? { type: "percent", percentBp: bp! } : (fromTab ?? { type: "fixed", amountCents: r.cents, frequency: "check" }) });
  });
  const stopped = values[lastFunded + 1];
  if (stopped) versions.push({ effectiveDate: stopped.date, amount: nothing });
  return { key, name, startDate: values[first]!.date, versions };
}

interface Span { provider: string; service: Service | null; dues: ISODate[]; billKey: string | null }
const serviceOf = (name: string): Service | null => (/gas/i.test(name) ? "gas" : /power|electric|energy/i.test(name) ? "power" : /water/i.test(name) ? "water" : /trash|waste/i.test(name) ? "trash" : /fiber|internet/i.test(name) ? "internet" : null);
const METERS = [{ column: "E", service: "power", unit: "kWh" }, { column: "F", service: "water", unit: "TGAL" }, { column: "G", service: "gas", unit: "DTH" }] as const;

function readUtilities(sheet: Sheet | undefined, notes: string[]) {
  const rows: { name: string; date: ISODate | null; due: ISODate | null; total: Cents; usage: (number | null)[] }[] = [];
  for (let r = 2; sheet && r <= lastRow(sheet); r++) {
    const [name, total] = [text(sheet, `A${r}`), number(sheet, `C${r}`)];
    const [date, due] = ["B", "D"].map((c) => { const n = number(sheet, `${c}${r}`); return n === null ? null : fromSerial(n); });
    if (!name || total === null) continue;
    if (!date && !due) { notes.push(`${name}, row ${r} on Utilities, has no date, so it is left out.`); continue; }
    rows.push({ name, date: date ?? null, due: due ?? null, total: cents(total), usage: METERS.map((m) => number(sheet, `${m.column}${r}`)) });
  }
  const providers: PlanProvider[] = [];
  const spans: Span[] = [];
  for (const [name, own] of Map.groupBy(rows, (r) => r.name)) {
    const metered = METERS.filter((_, i) => own.some((r) => r.usage[i] !== null));
    const service = serviceOf(name);
    providers.push({
      name, billKey: null,
      statements: own.map((r) => ({
        statementDate: r.date, dueDate: r.due, totalCents: r.total,
        lines: metered.length
          ? metered.map((m) => { const usage = r.usage[METERS.indexOf(m)]!; return { service: m.service, label: "", usage, unit: usage === null ? null : m.unit }; })
          : [{ service: service ?? "custom", label: service ? "" : name, usage: null, unit: null }],
      })).sort((a, b) => ((a.statementDate ?? a.dueDate)! < (b.statementDate ?? b.dueDate)! ? -1 : 1)),
    });
    spans.push({ provider: name, service, dues: own.flatMap((r) => r.due ?? []).sort(), billKey: null });
    if (metered.length > 1) notes.push(`${name} gives one total for ${metered.map((m) => m.service).join(" and ")}, so the cost is kept as one combined amount.`);
    const undated = own.filter((r) => !r.date).length;
    if (undated) notes.push(`${undated} ${name} ${undated === 1 ? "row has" : "rows have"} no statement date. The due date is used.`);
  }
  return { providers, spans };
}

function readBills(sheet: Sheet | undefined, year: number, today: ISODate, expenseKeys: Set<string>, rates: ReturnType<typeof readExpensesTab>, spans: Span[], notes: string[]) {
  const bills: PlanBill[] = [];
  const dateFixes: DateFix[] = [];
  for (let r = 3; sheet && r <= lastRow(sheet); r++) {
    const name = text(sheet, `A${r}`);
    if (!name) continue;
    const key = nameKey(name);
    const listed = number(sheet, `B${r}`);
    const raw = Array.from({ length: 12 }, (_, m) => {
      const at = (offset: number) => `${columnName(4 + m * 3 + offset)}${r}`;
      const day = (ref: string) => { const n = number(sheet, ref); return n === null ? null : fromSerial(n); };
      return {
        cycle: `${year}-${String(m + 1).padStart(2, "0")}`, amount: number(sheet, at(0)), due: day(at(1)), paid: day(at(2)),
        skipped: /^x$/i.test(text(sheet, at(0))), noDue: /^n\/?a$/i.test(text(sheet, at(1))),
      };
    });
    const span = spans.find((s) => s.billKey === null && s.service !== null && (s.service === key || (key === "utilities" && s.service === "power") || serviceOf(name) === s.service));
    if (span) span.billKey = key;
    const days = (raw.some((m) => m.due) ? raw.flatMap((m) => m.due ?? []) : (span?.dues ?? [])).map((d) => Number(d.slice(8)));
    const guesses: string[] = [];
    let dueDay = mostCommon(days);
    if (dueDay === undefined) {
      dueDay = raw.some((m) => m.noDue) ? 31 : 1;
      guesses.push(raw.some((m) => m.noDue) ? "It has no due date, so the last day of the month is used." : "Due day not in the sheet.");
    }
    const months: PlanMonth[] = raw.filter((m) => m.amount !== null || m.due || m.paid).map((m) => {
      const fix = (field: DateFix["field"], date: ISODate | null, allowed: number): ISODate | null => {
        if (!date || !isFarFromCycle(date, m.cycle, dueDay!, allowed)) return date;
        const [y, mo] = [Number(m.cycle.slice(0, 4)), monthOf(date)];
        const proposed = field === "dueDate" ? cycleDue(m.cycle, Number(date.slice(8))) : dateInMonth(y, mo, Number(date.slice(8)));
        dateFixes.push({ name, cycle: m.cycle, field, found: date, proposed });
        return proposed;
      };
      return { cycle: m.cycle, amountCents: m.amount === null ? null : cents(m.amount), dueDate: fix("dueDate", m.due, DUE_ALLOWANCE_DAYS), paidDate: fix("paidDate", m.paid, 200) };
    });

    const latest = months.findLast((m) => m.amountCents !== null)?.amountCents ?? null;
    const rate = listed !== null && listed > 0 && listed < 1;
    let expectedCents = listed === null || rate ? null : cents(listed);
    if (expectedCents !== null && latest !== null && latest !== expectedCents) {
      guesses.push(`Listed as ${formatAmount(expectedCents)}, latest is ${formatAmount(latest)}.`);
      expectedCents = latest;
    }
    const expenseKey = closestKey(name, expenseKeys);
    const tab = rates.rows.get(closestKey(name, rates.rows.keys()) ?? "");
    const same = (v: number | undefined) => v !== undefined && listed !== null && cents(v) === cents(listed);
    const intervalMonths: BillInterval = same(tab?.perMonth) ? 1 : same(tab?.perHalfYear) ? 6 : same(tab?.perYear) ? 12 : 1;
    const start = months[0]?.cycle ?? (span?.dues[0] ? cycleOf(span.dues[0]) : null);
    // Without any history it starts with the next one to come.
    const next = cycleDue(cycleOf(today), dueDay) >= today ? cycleOf(today) : cycleOf(addMonths(`${cycleOf(today)}-01`, 1));
    if (intervalMonths > 1 && !start) guesses.push("The month it is due is not in the sheet.");
    const account = text(sheet, `D${r}`);
    bills.push({
      key, name, expectedCents, percentBp: rate ? Math.round(listed * 10_000) : null, intervalMonths, dueDay, firstDue: cycleDue(start ?? next, dueDay), autopay: /^y/i.test(text(sheet, `C${r}`)),
      account: account || null, expenseKey, months, guesses, unused: !months.length && raw.some((m) => m.skipped),
    });
  }
  const skipped = bills.filter((b) => b.unused).map((b) => b.name);
  if (skipped.length) notes.push(`Marked x for the whole year, so not selected: ${skipped.join(", ")}.`);
  return { bills, dateFixes };
}
