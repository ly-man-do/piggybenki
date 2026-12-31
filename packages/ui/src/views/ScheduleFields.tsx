import type { Input as CallInput } from "@piggybenki/api";
import { addDays, formatAmount, payDates, weekdayOf, type Cadence, type IncomeKind, type ScheduleType, type WeekendRule } from "@piggybenki/core";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import { Button, Field, FieldRow, SelectField, TextField } from "../components.tsx";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { longDate, useFormat, weekday } from "../session.tsx";
import { money } from "./CheckView.tsx";

type Schedule = CallInput<"changeSchedule">["schedule"];
export const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
export const TYPE_LABEL: Record<ScheduleType, string> = {
  weekly: "Weekly", biweekly: "Every two weeks", semimonthly: "Twice a month", monthly: "Monthly",
  quarterly: "Every 3 months", semiannual: "Every 6 months", yearly: "Yearly", custom: "Custom dates", irregular: "No set schedule",
};

export function useSchedule(initial?: { cadence: Cadence; weekendRule: WeekendRule; amountCents: number }, from?: string) {
  const { today } = useFormat();
  const c = initial?.cadence;
  const [type, setType] = useState<ScheduleType>(c?.type ?? "semimonthly");
  const [day, setDay] = useState(c?.type === "weekly" ? c.weekday : weekdayOf(today()));
  const [anchorDate, setAnchor] = useState(c && "anchorDate" in c ? c.anchorDate : today());
  const [day1, setDay1] = useState(String(c?.type === "semimonthly" ? c.day1 : c?.type === "monthly" ? c.day : 15));
  const [day2, setDay2] = useState(String(c?.type === "semimonthly" ? c.day2 : 31));
  const [dates, setDates] = useState<string[]>(c?.type === "custom" ? c.dates : []);
  const [weekendRule, setRule] = useState<WeekendRule>(initial?.weekendRule ?? "earlier");
  const [amount, setAmount] = useState(initial ? formatAmount(initial.amountCents) : "");
  const [effectiveFrom, setFrom] = useState(from ?? today());
  const cadence: Cadence =
    type === "weekly" ? { type, weekday: day }
    : type === "biweekly" ? { type, anchorDate }
    : type === "semimonthly" ? { type, day1: Number(day1), day2: Number(day2) }
    : type === "monthly" ? { type, day: Number(day1) }
    : type === "custom" ? { type, dates }
    : type === "irregular" ? { type }
    : { type, anchorDate };
  /** Starts a new income with what is usual for its type. */
  const suit = (kind: IncomeKind) => {
    setType(kind === "paycheck" ? "semimonthly" : kind === "investment" ? "quarterly" : kind === "business" ? "irregular" : "monthly");
    setDay1(kind === "paycheck" ? "15" : "1");
    setRule(kind === "paycheck" || kind === "benefits" ? "earlier" : "none");
  };
  const read = (): Schedule => ({ cadence, weekendRule, amountCents: type === "irregular" ? 0 : money(amount), effectiveFrom });
  return {
    type, setType, day, setDay, anchorDate, setAnchor, day1, setDay1, day2, setDay2, dates, setDates,
    suit, weekendRule, setRule, amount, setAmount, effectiveFrom, setFrom, cadence, read,
  };
}

const MonthDay = ({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) => (
  <SelectField label={label} value={value} onChange={(e) => onChange(e.target.value)}>
    {Array.from({ length: 31 }, (_, i) => <option key={i} value={i + 1}>{i === 30 ? "31 or last day" : i + 1}</option>)}
  </SelectField>
);

export function ScheduleFields({ state: s, fromLabel, fromHint, kind = "paycheck", adding = false, irregular = true }: {
  state: ReturnType<typeof useSchedule>; fromLabel: string; fromHint: string; kind?: IncomeKind; adding?: boolean; irregular?: boolean;
}) {
  const [newDate, setNewDate] = useState("");
  const pay = kind === "paycheck";
  const loose = s.type === "irregular";
  const anchored = s.type === "biweekly" || s.type === "quarterly" || s.type === "semiannual" || s.type === "yearly";
  const valid = s.effectiveFrom && (!anchored || s.anchorDate);
  const preview = valid ? payDates(s.cadence, s.weekendRule, s.effectiveFrom, addDays(s.effectiveFrom, s.type === "yearly" ? 1500 : 800)).slice(0, 4) : [];
  return (
    <>
      <SelectField label={pay ? "How often you are paid" : "How often it comes"} value={s.type} onChange={(e) => s.setType(e.target.value as ScheduleType)}>
        {Object.entries(TYPE_LABEL).filter(([value]) => irregular || value !== "irregular").map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </SelectField>
      {s.type === "weekly" && (
        <SelectField label={pay ? "Payday" : "Day of the week"} value={s.day} onChange={(e) => s.setDay(Number(e.target.value))}>{DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}</SelectField>
      )}
      {anchored && <TextField label={pay ? "Any one of your pay dates" : "Any one of the payment dates"} type="date" required value={s.anchorDate} onChange={(e) => s.setAnchor(e.target.value)} />}
      {s.type === "semimonthly" && (
        <FieldRow><MonthDay label="First day" value={s.day1} onChange={s.setDay1} /><MonthDay label="Second day" value={s.day2} onChange={s.setDay2} /></FieldRow>
      )}
      {s.type === "monthly" && <MonthDay label="Day of the month" value={s.day1} onChange={s.setDay1} />}
      {s.type === "custom" && (
        <>
          <Field label={pay ? "Add a pay date" : "Add a payment date"}>
            {(id) => (
              <div className="flex gap-2">
                <Input id={id} type="date" value={newDate} onChange={(e) => setNewDate(e.target.value)} />
                <Button icon={Plus} disabled={!newDate || s.dates.includes(newDate)} onClick={() => { s.setDates([...s.dates, newDate].sort()); setNewDate(""); }}>Add date</Button>
              </div>
            )}
          </Field>
          {s.dates.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {s.dates.map((d) => <li key={d}><Badge variant="secondary" className="h-7 pr-1">{longDate(d)}<button type="button" className="grid size-6 place-items-center rounded-full outline-none hover:bg-muted-foreground/20 focus-visible:ring-3 focus-visible:ring-ring/50" aria-label={`Remove ${longDate(d)}`} title="Remove" onClick={() => s.setDates(s.dates.filter((x) => x !== d))}><X aria-hidden className="size-3" /></button></Badge></li>)}
            </ul>
          )}
        </>
      )}
      {!loose && <TextField label={pay ? "Usual take-home amount" : "Usual amount"} inputMode="decimal" required value={s.amount} onChange={(e) => s.setAmount(e.target.value)} hint={`You can change the amount on any single ${pay ? "check" : "payment"}.`} />}
      {s.type !== "custom" && !loose && (
        <SelectField label={`If ${pay ? "payday" : "the date"} is a weekend or bank holiday`} value={s.weekendRule} onChange={(e) => s.setRule(e.target.value as WeekendRule)}>
          <option value="earlier">Paid the business day before</option>
          <option value="later">Paid the business day after</option>
          <option value="none">No change</option>
        </SelectField>
      )}
      {!(adding && loose) && <TextField label={fromLabel} type="date" required value={s.effectiveFrom} onChange={(e) => s.setFrom(e.target.value)} hint={fromHint} />}
      <p className="rounded-lg bg-muted px-3 py-2" aria-live="polite">
        {loose ? "Add each payment as it comes, with its own date and amount." : preview.length ? `Next ${pay ? "checks" : "payments"}: ${preview.map((d) => `${weekday(d.date)} ${longDate(d.date)}`).join("; ")}` : "No dates after that day yet."}
      </p>
    </>
  );
}
