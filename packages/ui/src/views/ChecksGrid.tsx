import { CalendarClock, Lock, TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { Link, useSearchParams } from "react-router";
import { useCall } from "../client.ts";
import { Empty, Loaded, PageHead, Stepper, Warning } from "../components.tsx";
import { NativeSelect } from "@/components/ui/native-select";
import { Kbd } from "@/components/ui/kbd";
import { shortDate, useFormat, weekday } from "../session.tsx";
import { IncomeActions } from "./IncomeSources.tsx";
import { LineEditor } from "./line.tsx";
import { usedAmount } from "@piggybenki/core";

export const NoChecks = () => (
  <Empty icon={CalendarClock} title="No income yet" text="Add a paycheck, rent, an investment payout or any other income. piggybenki creates each payment from its schedule.">
    <IncomeActions className="justify-center" />
  </Empty>
);

export function ChecksGrid() {
  const { amount, money, today } = useFormat();
  const [params, setParams] = useSearchParams();
  const now = today();
  const year = Number(params.get("year")) || Number(now.slice(0, 4));
  const query = useCall("listChecks", { year });
  const nextColumn = useRef<HTMLTableCellElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const loadedYear = query.isPlaceholderData ? undefined : query.data?.checks[0]?.date.slice(0, 4);

  useEffect(() => {
    const column = nextColumn.current;
    if (!scroller.current) return;
    if (column) scroller.current.scrollLeft = column.offsetLeft - 360;
    // Every check this year has passed, so open at the latest.
    else if (loadedYear === now.slice(0, 4)) scroller.current.scrollLeft = scroller.current.scrollWidth;
  }, [loadedYear, now]);

  // With nothing in the current year, start at the nearest year that has checks.
  const years = query.data?.years ?? [];
  const fallback = !params.has("year") && !query.isPlaceholderData && years.length > 0 && !years.includes(year)
    ? years.reduce((a, b) => (Math.abs(b - year) < Math.abs(a - year) ? b : a)) : null;
  useEffect(() => {
    if (fallback) setParams({ year: String(fallback) }, { replace: true });
  }, [fallback, setParams]);

  return (
    <Loaded query={query}>
      {({ checks: all, expenses: every, sources, years }) => {
        if (!years.length) return <div className="grid gap-4"><PageHead title="Income" /><NoChecks /></div>;
        const only = sources.find((s) => s.id === Number(params.get("from")));
        const checks = only ? all.filter((c) => c.incomeSourceId === only.id) : all;
        const expenses = only ? every.filter((e) => checks.some((c) => c.lines.some((l) => l.expenseId === e.id))) : every;
        const next = checks.find((c) => c.date >= now);
        const hasOneOffs = checks.some((c) => c.lines.some((l) => l.expenseId === null));
        const go = (y: number) => setParams({ year: String(y), ...(only && { from: String(only.id) }) });
        return (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            <PageHead title="Income">
              <Stepper unit="year" atStart={year <= years[0]!} atEnd={year >= years.at(-1)!} onStep={(by) => go(year + by)}><strong className="font-medium">{year}</strong></Stepper>
              {sources.length > 1 && (
                <NativeSelect aria-label="Show income from" value={only?.id ?? ""} onChange={(e) => setParams({ year: String(year), ...(e.target.value && { from: e.target.value }) })}>
                  <option value="">All income</option>{sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </NativeSelect>
              )}
              <IncomeActions className="ml-auto" />
            </PageHead>
            <p className="text-xs text-muted-foreground"><Kbd>Enter</Kbd> and arrows move. <Kbd>D</Kbd> done, <Kbd>S</Kbd> skipped, <Kbd>P</Kbd> pending.</p>
            {only && !checks.length && <p className="text-muted-foreground">Nothing from {only.name} in {year}.</p>}
            {!every.length && <Warning>This income has no expenses yet. <Link className="link" to="/expenses">Add your expenses</Link></Warning>}
            <div className="sheet-scroll" ref={scroller}>
              <table className="sheet" data-grid>
                <thead>
                  <tr>
                    <th scope="col" className="corner">Expense</th>
                    {checks.map((c) => (
                      <th key={c.id} scope="col" ref={c === next ? nextColumn : undefined} className={c === next ? "next" : undefined}>
                        <Link to={`/income/${c.id}`}>
                          <span className="day">{weekday(c.date)}{c === next && ", next"}{c.closed && <Lock size={12} aria-label="Closed" />}</span>
                          <span className="date text-sm">{shortDate(c.date)}</span>
                          <span className="pay font-normal">{amount(c.amountCents)}</span>
                          {sources.length > 1 && <span className="day">{sources.find((s) => s.id === c.incomeSourceId)?.name}</span>}
                        </Link>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {expenses.map((e, r) => (
                    <tr key={e.id}>
                      <th scope="row"><Link className="name-link" to={`/expenses/${e.id}`}>{e.name}</Link></th>
                      {checks.map((c, i) => {
                        const line = c.lines.find((l) => l.expenseId === e.id);
                        return (
                          <td key={c.id} className={c.closed ? "closed" : undefined}>
                            {line && <LineEditor line={line} name={e.name} on={shortDate(c.date)} locked={c.closed} cell={`${r}:${i}`} />}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                  {hasOneOffs && (
                    <tr>
                      <th scope="row">One-off items</th>
                      {checks.map((c) => {
                        const own = c.lines.filter((l) => l.expenseId === null);
                        return (
                          <td key={c.id} className={c.closed ? "closed" : undefined}>
                            {own.length > 0 && <Link className="name-link px-3 font-normal" to={`/income/${c.id}`}>{amount(own.reduce((t, l) => t + usedAmount(l), 0))}</Link>}
                          </td>
                        );
                      })}
                    </tr>
                  )}
                </tbody>
                <tfoot>
                  <tr><th scope="row">Total</th>{checks.map((c) => <td key={c.id}>{amount(c.used)}</td>)}</tr>
                  <tr>
                    <th scope="row">Unallocated</th>
                    {checks.map((c) => (
                      <td key={c.id} className={c.unallocated < 0 ? "over" : undefined} title={c.unallocated < 0 ? `Over by ${money(-c.unallocated)}` : undefined}>
                        {c.unallocated < 0 && <TriangleAlert className="mr-1.5 inline size-3.5 align-[-2px]" aria-label="Over the amount received" />}{amount(c.unallocated)}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        );
      }}
    </Loaded>
  );
}
