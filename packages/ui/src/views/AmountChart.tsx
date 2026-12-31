import type { Output } from "@piggybenki/api";
import { addDays, equivalents, maxDate, type ExpenseAmount } from "@piggybenki/core";
import { axisX, axisY, chartBase, EChart } from "../chart.tsx";
import { longDate, useFormat } from "../session.tsx";
import { useDescribeAmount } from "./amount.tsx";

type Version = Output<"expenseHistory">["versions"][number];

/**
 * A stepped line, because an amount holds until the next change. The list below it is the table view.
 * Mixed frequencies are compared as yearly amounts, and percent versions are left out since they have no fixed amount.
 */
export default function AmountChart({ versions, endDate }: { versions: Version[]; endDate: string | null }) {
  const { money, today } = useFormat();
  const describe = useDescribeAmount();
  const kinds = new Set(versions.map((v) => (v.amount.type === "percent" ? "percent" : v.amount.frequency)));
  const percent = kinds.size === 1 && kinds.has("percent");
  const comparable = kinds.size === 1 || (!kinds.has("percent") && !kinds.has("check"));
  const value = (a: ExpenseAmount) =>
    a.type === "percent" ? a.percentBp / 100 : kinds.size === 1 ? a.amountCents / 100 : equivalents(a, 12, 0).perYear / 100;

  const label = (v: number) => (percent ? `${v}%` : money(Math.round(v * 100)));
  // The last of several versions on one date is the one in effect.
  const steps = versions.filter((v, i) => versions[i + 1]?.effectiveDate !== v.effectiveDate);
  const last = steps.at(-1)!;
  const end = endDate ?? maxDate(addDays(last.effectiveDate, 60), today());

  if (!comparable) return <p className="text-muted-foreground">These amounts were entered in different ways, so they are listed instead of charted.</p>;
  return (
    <figure>
      {kinds.size > 1 && <figcaption className="text-xs text-muted-foreground">Shown as yearly amounts</figcaption>}
      <EChart
        label="Amount over time. The list that follows has the same values." height={200} deps={[versions, endDate]}
        option={(c) => {
          const base = chartBase(c);
          return {
            ...base,
            xAxis: { type: "time", splitNumber: 4, ...axisX(c) },
            yAxis: { type: "value", min: 0, ...axisY(c), axisLabel: { color: c.muted, formatter: label } },
            tooltip: {
              ...base.tooltip, trigger: "axis", axisPointer: { type: "line", lineStyle: { color: c.muted } },
              formatter: (p: { dataIndex: number }[]) => {
                const v = steps[Math.min(p[0]!.dataIndex, steps.length - 1)]!;
                return `${describe(v.amount)}<br>from ${longDate(v.effectiveDate)}`;
              },
            },
            series: [{
              type: "line", step: "end", symbol: "circle", symbolSize: 8, lineStyle: { width: 2, color: c.accent }, itemStyle: { color: c.accent },
              data: [
                ...steps.map((v) => [v.effectiveDate, value(v.amount)]),
                ...(end > last.effectiveDate ? [{ value: [end, value(last.amount)], symbol: "none" }] : []),
              ],
            }],
          };
        }}
      />
    </figure>
  );
}
