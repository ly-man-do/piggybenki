import { addMonths } from "@piggybenki/core";
import { useSearchParams } from "react-router";
import { NativeSelect } from "@/components/ui/native-select";
import { Stepper } from "./components.tsx";
import { monthName, shortMonth, useFormat } from "./session.tsx";

const YEAR = 12;
const SPANS: [number, string][] = [[1, "1 month"], [3, "3 months"], [6, "6 months"], [YEAR, "Year"]];
const KEY = "savve-span";
const spanOf = (v: string | null) => SPANS.find(([n]) => String(n) === v)?.[0];
const later = (month: string, by: number) => addMonths(`${month}-01`, by).slice(0, 7);

/**
 * The months a page shows, kept in its address. A year is a calendar year; anything shorter starts at the current month
 * and can run into the next year. A link that names only a year shows all of it, whatever this device last used.
 */
export function useRange(wholeYear = false) {
  const [params, setParams] = useSearchParams();
  const now = useFormat().today().slice(0, 7);
  const thisYear = now.slice(0, 4);
  const asked = params.get("start");
  const span = wholeYear ? YEAR : spanOf(params.get("span")) ?? (params.has("year") ? YEAR : spanOf(localStorage.getItem(KEY)) ?? YEAR);
  const picked = asked && /^\d{4}-(0[1-9]|1[0-2])$/.test(asked) ? asked : null;
  const start = span === YEAR ? `${Number(params.get("year")) || (picked ?? thisYear).slice(0, 4)}-01` : picked ?? now;
  const end = later(start, span - 1);
  const [from, to] = [start.slice(0, 4), end.slice(0, 4)];

  const go = (month: string, next = span) => setParams((old) => {
    const p = new URLSearchParams(old);
    for (const k of ["year", "span", "start"]) p.delete(k);
    if (next === YEAR) p.set("year", month.slice(0, 4));
    else { p.set("span", String(next)); p.set("start", month); }
    return p;
  }, { replace: true });

  return {
    span, start, end, go,
    /** Whether the address says where to be, so the page should not move by itself. */
    chosen: params.has("year") || picked !== null,
    input: { year: Number(from), month: Number(start.slice(5)), months: span },
    months: Array.from({ length: span }, (_, i) => later(start, i)),
    crossesYears: from !== to,
    label: span === YEAR ? from : span === 1 ? monthName(start) : `${shortMonth(start)}${from === to ? "" : ` ${from}`} to ${shortMonth(end)} ${to}`,
    choose(next: number) {
      localStorage.setItem(KEY, String(next));
      if (next !== span) go(span === YEAR && from === thisYear ? now : start, next);
    },
    step: (by: 1 | -1) => go(later(start, by * span)),
  };
}
export type Range = ReturnType<typeof useRange>;

export const RangePicker = ({ range, years }: { range: Range; years: number[] }) => (
  <>
    <Stepper unit={SPANS.find(([n]) => n === range.span)![1].toLowerCase()} atStart={range.start <= `${years[0]}-01`} atEnd={range.end >= `${years.at(-1)}-12`} onStep={range.step}>
      <strong className="text-center font-medium" aria-live="polite">{range.label}</strong>
    </Stepper>
    <NativeSelect aria-label="Time shown" value={range.span} onChange={(e) => range.choose(Number(e.target.value))}>
      {SPANS.map(([n, text]) => <option key={n} value={n}>{text}</option>)}
    </NativeSelect>
  </>
);
