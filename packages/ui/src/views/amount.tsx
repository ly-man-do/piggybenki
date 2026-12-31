import type { Output } from "@piggybenki/api";
import { formatAmount, formatPercent, parsePercent, type ExpenseAmount, type Frequency } from "@piggybenki/core";
import { useState } from "react";
import { useCall } from "../client.ts";
import { FieldRow, SelectField, TextField } from "../components.tsx";
import { useFormat } from "../session.tsx";
import { money } from "./CheckView.tsx";

export const FREQUENCY_LABEL: Record<Frequency, string> = { check: "per check", month: "a month", half_year: "every 6 months", year: "a year" };

export function useDescribeAmount() {
  const format = useFormat();
  return (a: ExpenseAmount, allIncome = false) => (a.type === "percent" ? `${formatPercent(a.percentBp)} of ${allIncome ? "all income" : "check"}` : `${format.money(a.amountCents)} ${FREQUENCY_LABEL[a.frequency]}`);
}

/** State for the amount, its frequency and the income that funds it. `read` throws a message the form can show. */
export function useAmount(initial?: { amount: ExpenseAmount; incomeSourceId: number | null; allIncome: boolean }) {
  const a = initial?.amount;
  const [text, setText] = useState(a ? (a.type === "percent" ? String(a.percentBp / 100) : formatAmount(a.amountCents)) : "");
  const [unit, setUnit] = useState<Frequency | "percent">(a ? (a.type === "percent" ? "percent" : a.frequency) : "month");
  const [source, setSource] = useState<number | "all" | null>(initial?.allIncome ? "all" : (initial?.incomeSourceId ?? null));
  const read = (): { amount: ExpenseAmount; incomeSourceId: number | null; allIncome: boolean } => {
    const allIncome = source === "all" && unit === "percent"; // only a percent can come from all of it
    const from = { allIncome, incomeSourceId: source === "all" ? null : source };
    if (unit !== "percent") return { amount: { type: "fixed", amountCents: money(text), frequency: unit }, ...from };
    const percentBp = parsePercent(text);
    if (percentBp === null) throw new Error("Enter a percent from 0 to 100.");
    return { amount: { type: "percent", percentBp }, ...from };
  };
  return { text, setText, unit, setUnit, source, setSource, read };
}

/** `single` hides the choice of income, where only the amount matters. */
export function AmountFields({ state, single = false }: { state: ReturnType<typeof useAmount>; single?: boolean }) {
  const income = useCall("listIncome", {}).data as Output<"listIncome"> | undefined;
  const percent = state.unit === "percent";
  return (
    <>
      <FieldRow>
        <TextField label={state.unit === "percent" ? "Percent" : "Amount"} inputMode="decimal" required value={state.text} onChange={(e) => state.setText(e.target.value)} />
        <SelectField label="Frequency" value={state.unit} onChange={(e) => state.setUnit(e.target.value as Frequency | "percent")}>
          <option value="check">Per check</option>
          <option value="month">Monthly</option>
          <option value="half_year">Every 6 months</option>
          <option value="year">Yearly</option>
          <option value="percent">Percent of check</option>
        </SelectField>
      </FieldRow>
      {!single && income && (income.length > 1 || (percent && income.length > 0)) && (
        <SelectField label="Paid from" value={(state.source === "all" && !percent ? null : state.source) ?? ""} onChange={(e) => state.setSource(e.target.value === "all" ? "all" : e.target.value ? Number(e.target.value) : null)}
          hint={percent && state.source === "all" ? "Taken from every payment you receive, including income you add later." : undefined}>
          <option value="">Primary income</option>
          {percent && <option value="all">All income</option>}
          {income.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SelectField>
      )}
    </>
  );
}
