import { billCycles, cycleOf, estimateVarying, PER_CHECK, percentBill, percentWindow, yearlyCost, type BillCheck, type BillSchedule, type Cycle } from "./bill.ts";
import { usedAmount, type LineLike } from "./check.ts";
import { addDays, addMonths, dateInMonth, daysInMonth, minDate, monthOf, yearOf, type ISODate } from "./dates.ts";
import { isActiveOn, isFundedBy, perCheckAmount, percentOf, versionOn, type ExpenseAmount, type Funding, type VersionLike } from "./expense.ts";
import type { Cents } from "./money.ts";
import { checksPerYear, clampRange, isBonus, payDates, scheduleOn, type Cadence, type EffectivePeriod, type WeekendRule } from "./schedule.ts";

export type EstimateMode = "date" | "average";

export interface EstimateSource {
  id: number;
  name: string;
  schedules: (EffectivePeriod & { cadence: Cadence; weekendRule: WeekendRule; amountCents: Cents })[];
  /** Pay changes from a scenario. */
  raises?: { from: ISODate; amountCents: Cents }[];
}
export interface EstimateCheck {
  incomeSourceId: number; scheduledDate: ISODate; date: ISODate; amountCents: Cents; closed: boolean; removed: boolean;
  /** Added by hand instead of by a schedule. */
  extra?: boolean;
  lines: (LineLike & { expenseId: number | null; label: string | null })[];
}
export interface EstimateExpense {
  id: number; name: string; category: string; startDate: ISODate; endDate: ISODate | null;
  versions: (VersionLike & Funding)[];
}
export interface EstimateBill extends BillSchedule {
  id: number; name: string; category: string; expenseId: number | null;
  /** Null when the amount varies or is a percentage. */
  expectedCents: Cents | null;
  /** Set when the bill is a percentage of the checks in its month. */
  percentBp?: number | null;
  /** The income a percentage counts, where null means all of it, or whose checks a bill on every check follows. */
  incomeSourceId?: number | null;
  instances: { cycle: Cycle; dueDate: ISODate; expectedCents: Cents | null; percentBp?: number | null; actualCents: Cents | null; paid: boolean; notApplicable: boolean }[];
  /** Known past amounts, for estimating a bill that varies. */
  history: { cycle: Cycle; cents: Cents }[];
  /** Amount changes from a scenario. */
  changes?: { from: ISODate; amountCents: Cents }[];
}
export interface Budget {
  primaryId: number | null;
  sources: EstimateSource[];
  checks: EstimateCheck[];
  expenses: EstimateExpense[];
  bills: EstimateBill[];
  oneTime: { name: string; date: ISODate; amountCents: Cents }[];
}

export type ScenarioChange =
  | { kind: "income_amount"; incomeSourceId: number; amountCents: Cents; from: ISODate }
  | { kind: "expense_amount"; expenseId: number; amount: ExpenseAmount; from: ISODate }
  | { kind: "expense_end"; expenseId: number; from: ISODate }
  | { kind: "expense_add"; name: string; amount: ExpenseAmount; from: ISODate }
  | { kind: "bill_amount"; billId: number; amountCents: Cents; from: ISODate }
  | { kind: "bill_end"; billId: number; from: ISODate }
  | { kind: "one_time"; name: string; amountCents: Cents; date: ISODate };

/** Returns a changed copy. The budget passed in is never modified. */
export function applyScenario(budget: Budget, changes: ScenarioChange[]): Budget {
  const next = structuredClone(budget);
  const HYPOTHETICAL = 1_000_000_000; // ids above any stored one, so these versions win ties
  changes.forEach((c, i) => {
    switch (c.kind) {
      case "income_amount": {
        const source = next.sources.find((s) => s.id === c.incomeSourceId);
        if (source) (source.raises ??= []).push({ from: c.from, amountCents: c.amountCents });
        break;
      }
      case "expense_amount": {
        const expense = next.expenses.find((e) => e.id === c.expenseId);
        if (!expense) break;
        const current = versionOn(expense.versions, c.from);
        expense.versions = expense.versions.filter((v) => v.effectiveDate <= c.from);
        expense.versions.push({ id: HYPOTHETICAL + i, effectiveDate: c.from, amount: c.amount, incomeSourceId: current?.incomeSourceId ?? null, allIncome: current?.allIncome });
        break;
      }
      case "expense_end": {
        const expense = next.expenses.find((e) => e.id === c.expenseId);
        if (expense) expense.endDate = earlier(expense.endDate, addDays(c.from, -1));
        break;
      }
      case "expense_add":
        next.expenses.push({
          id: HYPOTHETICAL + i, name: c.name, category: "", startDate: c.from, endDate: null,
          versions: [{ id: HYPOTHETICAL + i, effectiveDate: c.from, amount: c.amount, incomeSourceId: null }],
        });
        break;
      case "bill_amount": {
        const bill = next.bills.find((b) => b.id === c.billId);
        if (bill) (bill.changes ??= []).push({ from: c.from, amountCents: c.amountCents });
        break;
      }
      case "bill_end": {
        const bill = next.bills.find((b) => b.id === c.billId);
        if (!bill) break;
        bill.endDate = earlier(bill.endDate, addDays(c.from, -1));
        bill.instances = bill.instances.filter((x) => x.paid || x.dueDate < c.from);
        break;
      }
      case "one_time":
        next.oneTime.push({ name: c.name, date: c.date, amountCents: c.amountCents });
    }
  });
  return next;
}
const earlier = (a: ISODate | null, b: ISODate): ISODate => (a === null ? b : minDate(a, b));
const latestChange = <T extends { from: ISODate }>(changes: T[] | undefined, date: ISODate): T | undefined =>
  changes?.filter((c) => c.from <= date).sort((a, b) => (a.from < b.from ? -1 : 1)).at(-1);

export const UNCATEGORIZED = "Uncategorized";
export interface EstimateItem { key: string; name: string; category: string; cents: Cents; estimated: boolean }
export interface EstimateMonth {
  month: Cycle; incomeCents: Cents; costCents: Cents; leftCents: Cents; balanceCents: Cents; estimated: boolean;
  /**
   * Expenses whose linked bills took more this month than was set aside, counting anything left from earlier months.
   * A month that is already under way when the period starts is skipped, because its earlier checks are not counted.
   */
  short: { name: string; cents: Cents }[];
}
export interface Estimate {
  incomeCents: Cents; costCents: Cents; leftCents: Cents; endingBalanceCents: Cents; estimated: boolean;
  income: EstimateItem[]; categories: { category: string; cents: Cents; items: EstimateItem[] }[];
  months: EstimateMonth[]; balance: { date: ISODate; cents: Cents }[];
  /** Bills that vary and have no history or expected amount, so they count as zero. */
  unknown: string[];
}
interface Entry extends EstimateItem { date: ISODate; income: boolean }

export interface EstimateOptions { from: ISODate; to: ISODate; mode: EstimateMode; startingBalanceCents: Cents }

/**
 * Projects income, costs and what is left. An expense paid through linked bills is counted by those bills,
 * so it is never counted twice. Every entry depends only on its own date, so months always add up to the whole.
 */
export function estimate(budget: Budget, { from, to, mode, startingBalanceCents }: EstimateOptions): Estimate {
  const entries: Entry[] = [];
  const unknown = new Set<string>();
  const setAside: { expenseId: number; date: ISODate; cents: Cents }[] = [];
  const billed: { expenseId: number; date: ISODate; cents: Cents }[] = [];
  const checks = checksIn(budget, from, to);
  const hasBill = (expenseId: number, date: ISODate) => budget.bills.some((b) => b.expenseId === expenseId && (!b.endDate || b.endDate >= date));

  for (const c of checks) {
    // An average spreads the schedule, so payments outside it are counted on their own dates.
    if (mode === "date" || c.extra) {
      entries.push({ key: `income:${c.source.id}`, name: c.source.name, category: "Income", cents: c.amountCents, estimated: false, date: c.date, income: true });
    }
    for (const line of c.lines) {
      if (line.expense && hasBill(line.expense.id, c.date)) setAside.push({ expenseId: line.expense.id, date: c.date, cents: line.cents });
      else if (mode === "date" || c.extra || !line.expense) {
        entries.push({
          key: line.expense ? `expense:${line.expense.id}` : `oneoff:${line.name}`, name: line.name,
          category: line.expense?.category || (line.expense ? UNCATEGORIZED : "One-off"), cents: line.cents, estimated: false, date: c.date, income: false,
        });
      }
    }
  }

  // Bills on every check follow these too. A percentage bill can count checks from before the period, such as earlier in its first month.
  const first = budget.bills.filter((b) => b.intervalMonths === PER_CHECK || b.percentBp != null || b.instances.some((i) => i.percentBp != null)).map((b) => percentWindow(cycleOf(from), b.intervalMonths)[0]).sort()[0];
  const paid: (BillCheck & { extra: boolean })[] = first ? checksIn(budget, first, monthEnd(to)).map((c) => ({ incomeSourceId: c.source.id, scheduledDate: c.scheduledDate, date: c.date, amountCents: c.amountCents, bonus: c.bonus, extra: c.extra })) : [];
  for (const bill of budget.bills) {
    for (const due of billsIn(bill, from, to, paid)) {
      if (due.cents === null) unknown.add(bill.name);
      if (bill.expenseId !== null) billed.push({ expenseId: bill.expenseId, date: due.dueDate, cents: due.cents ?? 0 });
      if (mode === "date") {
        entries.push({ key: `bill:${bill.id}`, name: bill.name, category: bill.category || UNCATEGORIZED, cents: due.cents ?? 0, estimated: due.estimated, date: due.dueDate, income: false });
      }
    }
  }
  if (mode === "average") {
    entries.push(...averages(budget, from, to, hasBill, unknown));
    for (const c of paid) {
      if (!c.extra || c.date < from || c.date > to) continue;
      for (const b of budget.bills) {
        if (c.date < b.firstDue || (b.endDate && c.date > b.endDate) || (b.incomeSourceId != null && b.incomeSourceId !== c.incomeSourceId)) continue;
        const changed = latestChange(b.changes, c.date)?.amountCents;
        const share = b.percentBp != null && changed === undefined ? percentOf(c.amountCents, b.percentBp)
          : b.intervalMonths === PER_CHECK && !c.bonus ? (changed ?? b.expectedCents ?? estimateVarying(b.history, c.scheduledDate) ?? 0) : 0;
        if (share) entries.push({ key: `bill:${b.id}`, name: b.name, category: b.category || UNCATEGORIZED, cents: share, estimated: b.expectedCents === null && b.percentBp == null, date: c.date, income: false });
      }
    }
  }

  for (const o of budget.oneTime) {
    if (o.date < from || o.date > to || o.amountCents === 0) continue;
    entries.push({ key: `once:${o.name}`, name: o.name, category: o.amountCents > 0 ? "Income" : "One-time", cents: Math.abs(o.amountCents), estimated: false, date: o.date, income: o.amountCents > 0 });
  }

  return summarize(entries, budget, { from, to, startingBalanceCents, setAside, billed, unknown: [...unknown] });
}

function checksIn(budget: Budget, from: ISODate, to: ISODate) {
  const result = [];
  for (const source of budget.sources) {
    const mine = budget.checks.filter((c) => c.incomeSourceId === source.id);
    const known = new Set(mine.map((c) => c.scheduledDate));
    const all: EstimateCheck[] = mine.filter((c) => !c.removed);
    // Padded, because the weekend rule can move a date into or out of the range.
    for (const s of source.schedules) {
      for (const d of payDates(s.cadence, s.weekendRule, ...clampRange(s, addDays(from, -10), addDays(to, 10)))) {
        if (known.has(d.scheduled)) continue;
        all.push({ incomeSourceId: source.id, scheduledDate: d.scheduled, date: d.date, amountCents: s.amountCents, closed: false, removed: false, lines: [] });
      }
    }
    for (const c of all) {
      if (c.date < from || c.date > to) continue;
      const raise = c.closed || c.extra ? undefined : latestChange(source.raises, c.date);
      const amountCents = raise?.amountCents ?? c.amountCents;
      const schedule = scheduleOn(source.schedules, c.scheduledDate);
      const perYear = schedule ? checksPerYear(schedule.cadence, c.date) : 1;
      const bonus = isBonus(c, source.schedules);
      const lines: { expense: EstimateExpense | null; name: string; cents: Cents }[] = [];
      const recorded = new Map(c.lines.filter((l) => l.expenseId !== null).map((l) => [l.expenseId, l]));
      for (const e of budget.expenses) {
        const line = recorded.get(e.id);
        if (line && (c.closed || line.actualCents !== null || line.status !== "pending")) {
          lines.push({ expense: e, name: e.name, cents: usedAmount(line) });
          continue;
        }
        const version = c.closed ? undefined : versionOn(e.versions, c.date);
        if (!version || !isActiveOn(e, c.date) || !isFundedBy(version, source.id, budget.primaryId) || (bonus && version.amount.type !== "percent")) continue;
        lines.push({ expense: e, name: e.name, cents: perCheckAmount(version.amount, perYear, amountCents) });
      }
      for (const l of c.lines) if (l.expenseId === null) lines.push({ expense: null, name: l.label ?? "One-off", cents: usedAmount(l) });
      result.push({ source, scheduledDate: c.scheduledDate, date: c.date, amountCents, lines, bonus, extra: !!c.extra });
    }
  }
  return result;
}

function billsIn(bill: EstimateBill, from: ISODate, to: ISODate, checks: BillCheck[]): { dueDate: ISODate; cents: Cents | null; estimated: boolean }[] {
  const known = new Set(bill.instances.map((i) => i.cycle));
  const cycles = bill.intervalMonths === PER_CHECK
    ? checks.filter((c) => c.incomeSourceId === bill.incomeSourceId && !(c.bonus && bill.percentBp == null) && c.date >= bill.firstDue && (!bill.endDate || c.date <= bill.endDate) && !known.has(cycleOf(c.scheduledDate)))
      .map((c) => ({ cycle: c.scheduledDate, dueDate: c.date }))
    : billCycles(bill, from, to);
  const all = [
    ...bill.instances.filter((i) => !i.notApplicable),
    ...cycles.filter((c) => !known.has(c.cycle)).map((c) => ({ ...c, expectedCents: bill.expectedCents, percentBp: bill.percentBp, actualCents: null, paid: false })),
  ].filter((i) => i.dueDate >= from && i.dueDate <= to);
  return all.map((i) => {
    const change = i.paid ? undefined : latestChange(bill.changes, i.dueDate);
    const fixed = change?.amountCents ?? i.actualCents ?? i.expectedCents;
    if (fixed !== null) return { dueDate: i.dueDate, cents: fixed, estimated: false };
    if (i.percentBp != null) {
      const terms = { percentBp: i.percentBp, incomeSourceId: bill.incomeSourceId ?? null, intervalMonths: bill.intervalMonths };
      return { dueDate: i.dueDate, cents: percentBill(checks, i.cycle, terms) ?? 0, estimated: false };
    }
    return { dueDate: i.dueDate, cents: estimateVarying(bill.history, i.cycle), estimated: true };
  });
}

/** Spreads yearly amounts evenly: a twelfth a month, by the day within a partial month. */
function averages(
  budget: Budget, from: ISODate, to: ISODate, hasBill: (id: number, date: ISODate) => boolean, unknown: Set<string>,
): Entry[] {
  const totals = new Map<string, Entry & { exact: number }>();
  const add = (entry: Omit<Entry, "cents">, exact: number) => {
    const id = `${entry.key}|${cycleOf(entry.date)}`;
    const existing = totals.get(id);
    if (existing) existing.exact += exact;
    else totals.set(id, { ...entry, cents: 0, exact });
  };
  const varying = new Map(budget.bills.map((b) => {
    const recent = [...b.history].sort((x, y) => (x.cycle < y.cycle ? 1 : -1)).slice(0, b.intervalMonths === PER_CHECK ? 26 : Math.max(1, 12 / b.intervalMonths));
    return [b.id, recent.length ? recent.reduce((t, h) => t + h.cents, 0) / recent.length : null];
  }));

  for (let date = from; date <= to; date = addDays(date, 1)) {
    const share = 1 / 12 / daysInMonth(yearOf(date), monthOf(date));
    const pay = new Map(budget.sources.map((s) => {
      const schedule = scheduleOn(s.schedules, date);
      const active = schedule && schedule.cadence.type !== "irregular" && schedule.effectiveFrom <= date && (!schedule.effectiveTo || schedule.effectiveTo >= date);
      if (!active) return [s.id, null];
      return [s.id, { perYear: checksPerYear(schedule.cadence, date), cents: latestChange(s.raises, date)?.amountCents ?? schedule.amountCents }];
    }));
    for (const s of budget.sources) {
      const p = pay.get(s.id);
      if (p) add({ key: `income:${s.id}`, name: s.name, category: "Income", estimated: false, date, income: true }, p.cents * p.perYear * share);
    }
    for (const e of budget.expenses) {
      if (!isActiveOn(e, date) || hasBill(e.id, date)) continue;
      const version = versionOn(e.versions, date);
      if (!version) continue;
      const funding = budget.sources.flatMap((s) => (isFundedBy(version, s.id, budget.primaryId) && pay.get(s.id)) || []);
      if (!funding.length) continue;
      const perCheck = version.amount.type === "percent" || version.amount.frequency === "check";
      const yearly = funding.reduce((sum, p) => sum + (perCheck
        ? perCheckAmount(version.amount, p.perYear, p.cents) * p.perYear
        : perCheckAmount(version.amount, 1, 0)), 0);
      add({ key: `expense:${e.id}`, name: e.name, category: e.category || UNCATEGORIZED, estimated: false, date, income: false }, yearly * share);
    }
    for (const b of budget.bills) {
      if (date < dateInMonth(yearOf(b.firstDue), monthOf(b.firstDue), 1) || (b.endDate && date > b.endDate)) continue;
      const changed = latestChange(b.changes, date)?.amountCents;
      if (b.percentBp != null && changed === undefined) {
        const yearly = budget.sources.reduce((sum, s) => {
          const p = b.incomeSourceId == null || b.incomeSourceId === s.id ? pay.get(s.id) : null;
          return sum + (p ? percentOf(p.cents, b.percentBp!) * p.perYear : 0);
        }, 0);
        add({ key: `bill:${b.id}`, name: b.name, category: b.category || UNCATEGORIZED, estimated: false, date, income: false }, yearly * share);
        continue;
      }
      const perYear = b.intervalMonths === PER_CHECK ? pay.get(b.incomeSourceId!)?.perYear : 0;
      if (perYear === undefined) continue; // no checks from that income then
      const known = changed ?? b.expectedCents;
      const cents = known ?? varying.get(b.id) ?? null;
      if (cents === null) unknown.add(b.name);
      add({ key: `bill:${b.id}`, name: b.name, category: b.category || UNCATEGORIZED, estimated: known === null, date, income: false }, yearlyCost(cents ?? 0, b.intervalMonths, perYear) * share);
    }
  }
  // Rounded once a month, so separate months always add up to the year.
  return [...totals.values()].map(({ exact, ...entry }) => ({ ...entry, date: minDate(to, monthEnd(entry.date)), cents: Math.round(exact + 1e-6) }));
}

const monthEnd = (date: ISODate) => dateInMonth(yearOf(date), monthOf(date), 31);

function summarize(
  entries: Entry[], budget: Budget,
  o: { from: ISODate; to: ISODate; startingBalanceCents: Cents; setAside: { expenseId: number; date: ISODate; cents: Cents }[]; billed: { expenseId: number; date: ISODate; cents: Cents }[]; unknown: string[] },
): Estimate {
  const sum = (list: { cents: Cents }[]) => list.reduce((t, e) => t + e.cents, 0);
  const items = (list: Entry[]): EstimateItem[] =>
    [...Map.groupBy(list, (e) => e.key).values()].map((group) => {
      const { key, name, category } = group[0]!;
      return { key, name, category, cents: sum(group), estimated: group.some((e) => e.estimated) };
    }).sort((a, b) => b.cents - a.cents);
  const income = entries.filter((e) => e.income);
  const costs = entries.filter((e) => !e.income);

  let balance = o.startingBalanceCents;
  const months: EstimateMonth[] = [];
  const saved = new Map<number, Cents>();
  for (let first = dateInMonth(yearOf(o.from), monthOf(o.from), 1); first <= o.to; first = addMonths(first, 1)) {
    const month = cycleOf(first);
    const inMonth = entries.filter((e) => cycleOf(e.date) === month);
    const incomeCents = sum(inMonth.filter((e) => e.income));
    const costCents = sum(inMonth.filter((e) => !e.income));
    balance += incomeCents - costCents;
    const short = budget.expenses.flatMap((e) => {
      const own = (x: { expenseId: number; date: ISODate }) => x.expenseId === e.id && cycleOf(x.date) === month;
      const left = (saved.get(e.id) ?? 0) + sum(o.setAside.filter(own)) - sum(o.billed.filter(own));
      saved.set(e.id, Math.max(0, left));
      return left < 0 && first >= o.from ? [{ name: e.name, cents: -left }] : [];
    });
    months.push({ month, incomeCents, costCents, leftCents: incomeCents - costCents, balanceCents: balance, estimated: inMonth.some((e) => e.estimated), short });
  }

  let running = o.startingBalanceCents;
  const points = [{ date: o.from, cents: running }];
  for (const [date, group] of [...Map.groupBy(entries, (e) => e.date)].sort(([a], [b]) => (a < b ? -1 : 1))) {
    running += sum(group.filter((e) => e.income)) - sum(group.filter((e) => !e.income));
    if (date === o.from) points[0]!.cents = running;
    else points.push({ date, cents: running });
  }
  if (points.at(-1)!.date < o.to) points.push({ date: o.to, cents: running });

  const incomeCents = sum(income);
  const costCents = sum(costs);
  return {
    incomeCents, costCents, leftCents: incomeCents - costCents, endingBalanceCents: o.startingBalanceCents + incomeCents - costCents,
    estimated: entries.some((e) => e.estimated),
    income: items(income),
    categories: [...Map.groupBy(items(costs), (i) => i.category)].map(([category, list]) => ({ category, cents: sum(list), items: list })).sort((a, b) => b.cents - a.cents),
    months, balance: points, unknown: o.unknown,
  };
}
