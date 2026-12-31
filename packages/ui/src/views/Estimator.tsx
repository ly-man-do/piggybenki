import type { Input, Output } from "@piggybenki/api";
import { addDays, addMonths, formatAmount, type ScenarioChange } from "@piggybenki/core";
import { Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useAction, useCall } from "../client.ts";
import { axisX, axisY, chartBase, EChart } from "../chart.tsx";
import { Actions, AlertItem, Alerts, Button, Dialog, FieldRow, Figures, Form, IconButton, Loaded, PageHead, Row, Rows, Section, Segments, SelectField, TextField, useNotify, Warning, WarnText } from "../components.tsx";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { longDate, monthName, shortDate, useFormat } from "../session.tsx";
import { AmountFields, useAmount, useDescribeAmount } from "./amount.tsx";
import { money as readMoney } from "./CheckView.tsx";

type Setup = Output<"estimatorSetup">;
type Estimate = Output<"estimate">["current"];
type Scenario = Setup["scenarios"][number];
type OneTime = Setup["oneTime"][number];

const PERIODS = [["1", "1 month"], ["3", "3 months"], ["6", "6 months"], ["12", "1 year"], ["custom", "Custom"]] as const;
const MODES = [["date", "By date"], ["average", "Average"]] as const;

export default function Estimator() {
  const setup = useCall("estimatorSetup", {});
  const { today } = useFormat();
  const [from, setFrom] = useState(today());
  const [length, setLength] = useState<string>("12");
  const [customTo, setCustomTo] = useState(addDays(addMonths(today(), 12), -1));
  const [mode, setMode] = useState<"date" | "average">("date");
  const [balance, setBalance] = useState("");
  const [scenarioId, setScenario] = useState<number | null>(null);
  const to = length === "custom" ? customTo : from && addDays(addMonths(from, Number(length)), -1);
  let startingBalanceCents = 0;
  try { startingBalanceCents = balance.trim() ? readMoney(balance) : 0; } catch { /* the estimate keeps using zero while the amount is being typed */ }
  const valid = !!from && !!to && from <= to;

  return (
    <Loaded query={setup}>
      {(s) => {
        const scenario = s.scenarios.find((x) => x.id === scenarioId) ?? null;
        return (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            <PageHead title="Estimator" />
            <div className="flex flex-wrap items-end gap-3">
              <TextField label="Starting" className="w-auto" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              <SelectField label="For" className="w-auto" value={length} onChange={(e) => setLength(e.target.value)}>
                {PERIODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </SelectField>
              {length === "custom" && <TextField label="Through" className="w-auto" type="date" min={from} value={customTo} onChange={(e) => setCustomTo(e.target.value)} />}
              <TextField label="Starting balance (optional)" className="w-44" inputMode="decimal" placeholder="0.00" value={balance} onChange={(e) => setBalance(e.target.value)} />
              <SelectField label="Compare with" className="w-auto max-w-full" value={scenarioId ?? ""} onChange={(e) => setScenario(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Current plan only</option>{s.scenarios.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </SelectField>
              <Segments label="How to count" value={mode} options={MODES} onChange={setMode} />
            </div>
            <p className="text-xs text-muted-foreground">{mode === "date" ? "Counts the checks and bills that fall inside the period, so a month with three checks shows three." : "Spreads yearly amounts evenly across the year."} This is a projection, not a guarantee.</p>
            {valid ? <Results input={{ from, to, mode, startingBalanceCents, scenarioId: scenario?.id ?? null }} scenario={scenario} /> : <p className="text-destructive">Choose an end date on or after the start.</p>}
            <div className="grid items-start gap-4 lg:grid-cols-2">
              <Scenarios setup={s} current={scenario} onPick={setScenario} />
              <OneTimeItems items={s.oneTime} />
            </div>
          </div>
        );
      }}
    </Loaded>
  );
}

function Results({ input, scenario }: { input: Input<"estimate">; scenario: Scenario | null }) {
  const query = useCall("estimate", input);
  const { money } = useFormat();
  return (
    <Loaded query={query}>
      {({ current, scenario: other }) => {
        const shown = other ?? current;
        const label = other && scenario ? scenario.name : "Current plan";
        const difference = other ? other.leftCents - current.leftCents : 0;
        return (
          <>
            <Figures items={([["Income", "incomeCents"], ["Costs", "costCents"], ["Left over", "leftCents"]] as const).map(([name, key]) => ({
              label: name, value: money(shown[key]), bad: key === "leftCents" && shown[key] < 0,
              note: `${key !== "incomeCents" && shown.estimated ? "Estimated" : "Fixed amounts"}${other ? `, ${money(current[key])} now` : ""}`,
            }))} />
            {other && <p><strong>{label}</strong> leaves you {difference === 0 ? "the same amount" : `${money(Math.abs(difference))} ${difference > 0 ? "more" : "less"}`} than your current plan over this period.</p>}
            {shown.unknown.length > 0 && <Warning>Counted as zero, because there is no past amount to go by: {shown.unknown.join(", ")}.</Warning>}
            <Section title="Running balance">
              <EChart label="Projected balance over the period. The table by month has the same values." deps={[current, other, label]} option={(c) => {
                const base = chartBase(c);
                const line = (e: Estimate, name: string, color: string, dashed: boolean) => ({
                  type: "line", name, step: input.mode === "date" ? "end" : undefined, showSymbol: false, lineStyle: { width: 2, color, type: dashed ? "dashed" : "solid" }, itemStyle: { color },
                  data: e.balance.map((p) => [p.date, p.cents / 100]),
                });
                const at = (e: Estimate, date: string) => e.balance.findLast((p) => p.date <= date)?.cents ?? 0;
                return {
                  ...base, grid: { ...base.grid, top: other ? 40 : 16 }, legend: other ? base.legend : undefined,
                  xAxis: { type: "time", ...axisX(c) }, yAxis: { type: "value", ...axisY(c), axisLabel: { color: c.muted, formatter: (v: number) => `${v < 0 ? "-" : ""}$${Math.abs(v).toLocaleString()}` } },
                  tooltip: { ...base.tooltip, trigger: "axis", formatter: (p: { value: [string, number] }[]) => { const date = p[0]!.value[0]; return `${longDate(date)}<br>${other ? `Current plan <b>${money(at(current, date))}</b><br>Scenario <b>${money(at(other, date))}</b>` : `<b>${money(at(current, date))}</b>`}`; } },
                  series: other ? [line(current, "Current plan", c.muted, true), line(other, label, c.accent, false)] : [line(current, "Current plan", c.accent, false)],
                };
              }} />
            </Section>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,31rem),1fr))] items-start gap-4">
              <Months estimate={shown} title={`By month${other ? `, ${label}` : ""}`} />
              <Section title={`By category${other ? `, ${label}` : ""}`} flush><Categories estimate={shown} /></Section>
            </div>
          </>
        );
      }}
    </Loaded>
  );
}

function Months({ estimate, title }: { estimate: Estimate; title: string }) {
  const { money } = useFormat();
  const short = Map.groupBy(estimate.months.flatMap((m) => m.short), (s) => s.name);
  // A shortfall that keeps coming back is said once, below the table.
  const recurring = [...short].filter(([, list]) => list.length > 2);
  const often = new Set(recurring.map(([name]) => name));
  const estimated = estimate.months.length > 0 && estimate.months.every((m) => m.estimated);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
    <Section title={title} flush>
      <Table className="ledger">
        <TableHeader><TableRow><TableHead scope="col">Month</TableHead><TableHead scope="col">Income</TableHead><TableHead scope="col">Costs{estimated && <span className="sub">Estimated</span>}</TableHead><TableHead scope="col">Left</TableHead><TableHead scope="col">Balance</TableHead></TableRow></TableHeader>
        <TableBody>
          {estimate.months.map((m) => (
            <TableRow key={m.month}>
              <TableHead scope="row">{monthName(m.month)}
                {m.short.filter((s) => !often.has(s.name)).map((s) => <WarnText key={s.name}>{s.name}: bills are {money(s.cents)} more than is set aside</WarnText>)}
              </TableHead>
              <TableCell>{formatAmount(m.incomeCents)}</TableCell><TableCell>{formatAmount(m.costCents)}{m.estimated && !estimated && <span className="sub">Estimated</span>}</TableCell>
              <TableCell className={m.leftCents < 0 ? "text-destructive" : undefined}>{formatAmount(m.leftCents)}</TableCell><TableCell className={m.balanceCents < 0 ? "text-destructive" : undefined}>{formatAmount(m.balanceCents)}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Section>
    {recurring.length > 0 && (
      <Alerts>
        {recurring.map(([name, list]) => {
          const most = Math.max(...list.map((s) => s.cents));
          return <AlertItem key={name}>{name}: bills are {list.every((s) => s.cents === most) ? "" : "up to "}{money(most)} a month more than is set aside, in {list.length} of {estimate.months.length} months.</AlertItem>;
        })}
      </Alerts>
    )}
    </div>
  );
}

const Categories = ({ estimate }: { estimate: Estimate }) => (
  <Table className="ledger">
      <TableHeader><TableRow><TableHead scope="col">Item</TableHead><TableHead scope="col">Amount</TableHead></TableRow></TableHeader>
      {[{ category: "Income", cents: estimate.incomeCents, items: estimate.income }, ...estimate.categories].map((c) => (
        <TableBody key={c.category}>
          <TableRow className="group-row bg-muted font-medium"><TableHead scope="rowgroup">{c.category}</TableHead><TableCell>{formatAmount(c.cents)}</TableCell></TableRow>
          {c.items.map((i) => <TableRow key={i.key}><TableHead scope="row" className="pl-7! font-normal">{i.name}</TableHead><TableCell>{formatAmount(i.cents)}{i.estimated && <span className="sub">Estimated</span>}</TableCell></TableRow>)}
        </TableBody>
      ))}
    </Table>
);

function useDescribeChange(setup: Setup) {
  const { money } = useFormat();
  const describe = useDescribeAmount();
  return (c: ScenarioChange): string => {
    switch (c.kind) {
      case "income_amount": return `${setup.sources.find((s) => s.id === c.incomeSourceId)?.name ?? "Removed income"} pays ${money(c.amountCents)} a check from ${longDate(c.from)}`;
      case "expense_amount": return `${setup.names.expenses[c.expenseId] ?? "Removed expense"} becomes ${describe(c.amount)} from ${longDate(c.from)}`;
      case "expense_end": return `${setup.names.expenses[c.expenseId] ?? "Removed expense"} ends ${longDate(c.from)}`;
      case "expense_add": return `Add ${c.name}, ${describe(c.amount)}, from ${longDate(c.from)}`;
      case "bill_amount": return `${setup.names.bills[c.billId] ?? "Removed bill"} becomes ${money(c.amountCents)} a bill from ${longDate(c.from)}`;
      case "bill_end": return `${setup.names.bills[c.billId] ?? "Removed bill"} ends ${longDate(c.from)}`;
      case "one_time": return `${c.amountCents < 0 ? "Pay" : "Receive"} ${money(Math.abs(c.amountCents))} once on ${longDate(c.date)}: ${c.name}`;
    }
  };
}

function Scenarios({ setup, current, onPick }: { setup: Setup; current: Scenario | null; onPick: (id: number | null) => void }) {
  const save = useAction("saveScenario");
  const remove = useAction("removeScenario");
  const removeChange = useAction("removeScenarioChange");
  const describe = useDescribeChange(setup);
  const [open, setOpen] = useState<"new" | "rename" | "change" | null>(null);
  const [name, setName] = useState("");
  const naming = open === "new" || open === "rename";
  return (
    <Section title="What if" hint="Try a raise or a paid-off loan and compare it with your plan. Scenarios never change your real records." flush
      action={<Button icon={Plus} onClick={() => { setName(""); setOpen("new"); }}>New scenario</Button>}>
      {setup.scenarios.length > 0 && !current && <Rows>{setup.scenarios.map((s) => <Row key={s.id}><button type="button" className="name-link" onClick={() => onPick(s.id)}>{s.name}</button> <span className="text-muted-foreground">{s.changes.length} {s.changes.length === 1 ? "change" : "changes"}</span></Row>)}</Rows>}
      {current && (
        <article className="divide-y">
          <div className="px-4 py-3"><h3>{current.name}</h3>
          {!current.changes.length && <p className="text-muted-foreground">No changes yet, so this matches your current plan.</p>}</div>
          <Rows>{current.changes.map((c) => <Row key={c.id} action={<IconButton icon={Trash2} label={`Remove: ${describe(c.change)}`} onClick={() => removeChange.mutate({ id: c.id })} />}>{describe(c.change)}</Row>)}</Rows>
          <Actions className="p-4">
            <Button variant="primary" icon={Plus} onClick={() => setOpen("change")}>Add change</Button>
            <Button onClick={() => { setName(current.name); setOpen("rename"); }}>Rename</Button>
            <Button onClick={() => onPick(null)}>Close</Button>
            <Button variant="danger" onClick={() => { onPick(null); remove.mutate({ id: current.id }); }}>Delete</Button>
          </Actions>
        </article>
      )}
      {naming && (
        <Dialog title={open === "new" ? "New scenario" : "Rename scenario"} onClose={() => setOpen(null)}>
          <Form submit={open === "new" ? "Create" : "Save"} onSubmit={async () => { const { id } = await save.mutateAsync({ id: open === "rename" ? current!.id : null, name }); setOpen(null); onPick(id); }}>
            <TextField label="Name" required placeholder="Raise in March" value={name} onChange={(e) => setName(e.target.value)} />
          </Form>
        </Dialog>
      )}
      {open === "change" && current && <AddChange setup={setup} scenarioId={current.id} onClose={() => setOpen(null)} />}
    </Section>
  );
}

const KINDS = [
  ["income_amount", "Change my pay"], ["bill_amount", "Change a bill"], ["bill_end", "End a bill"], ["expense_amount", "Change an expense"],
  ["expense_end", "End an expense"], ["expense_add", "Add an expense"], ["one_time", "One-time income or cost"],
] as const;

function AddChange({ setup, scenarioId, onClose }: { setup: Setup; scenarioId: number; onClose: () => void }) {
  const add = useAction("addScenarioChange");
  const { today } = useFormat();
  const kinds = KINDS.filter(([k]) => (k === "income_amount" ? setup.sources.length : k.startsWith("bill") ? setup.bills.length : k === "expense_amount" || k === "expense_end" ? setup.expenses.length : true));
  const [kind, setKind] = useState<ScenarioChange["kind"]>(kinds[0]![0]);
  const targets = kind === "income_amount" ? setup.sources : kind.startsWith("bill") ? setup.bills : kind === "expense_amount" || kind === "expense_end" ? setup.expenses : [];
  const [target, setTarget] = useState<number | null>(null);
  const id = targets.find((t) => t.id === target)?.id ?? targets[0]?.id ?? 0;
  const [from, setFrom] = useState(today());
  const [name, setName] = useState("");
  const [cents, setCents] = useState("");
  const [direction, setDirection] = useState<"cost" | "income">("cost");
  const amount = useAmount();
  const build = (): ScenarioChange => {
    switch (kind) {
      case "income_amount": return { kind, incomeSourceId: id, amountCents: readMoney(cents), from };
      case "bill_amount": return { kind, billId: id, amountCents: readMoney(cents), from };
      case "bill_end": return { kind, billId: id, from };
      case "expense_amount": return { kind, expenseId: id, amount: amount.read().amount, from };
      case "expense_end": return { kind, expenseId: id, from };
      case "expense_add": return { kind, name, amount: amount.read().amount, from };
      case "one_time": return { kind, name, amountCents: Math.abs(readMoney(cents)) * (direction === "cost" ? -1 : 1), date: from };
    }
  };
  return (
    <Dialog title="Add change" onClose={onClose}>
      <Form submit="Add change" onSubmit={async () => { await add.mutateAsync({ scenarioId, change: build() }); onClose(); }}>
        <SelectField label="What changes" value={kind} onChange={(e) => setKind(e.target.value as ScenarioChange["kind"])}>{kinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</SelectField>
        {targets.length > 0 && <SelectField label="Which one" value={id} onChange={(e) => setTarget(Number(e.target.value))}>{targets.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</SelectField>}
        {(kind === "expense_add" || kind === "one_time") && <TextField label="Name" required value={name} onChange={(e) => setName(e.target.value)} />}
        {kind === "one_time" && <Direction value={direction} onChange={setDirection} />}
        {(kind === "income_amount" || kind === "bill_amount" || kind === "one_time") && <TextField label={kind === "income_amount" ? "New take-home amount a check" : "Amount"} inputMode="decimal" required value={cents} onChange={(e) => setCents(e.target.value)} />}
        {(kind === "expense_amount" || kind === "expense_add") && <AmountFields state={amount} single />}
        <TextField label={kind === "one_time" ? "Date" : "From"} type="date" required value={from} onChange={(e) => setFrom(e.target.value)} />
        {kind.startsWith("expense") && kind !== "expense_add" && <p className="text-xs text-muted-foreground">Expenses paid through a bill are not listed, because the bill is what the estimate counts. Change the bill instead.</p>}
      </Form>
    </Dialog>
  );
}

const Direction = ({ value, onChange }: { value: "cost" | "income"; onChange: (v: "cost" | "income") => void }) => (
  <SelectField label="Type" value={value} onChange={(e) => onChange(e.target.value as "cost" | "income")}><option value="cost">Cost</option><option value="income">Income</option></SelectField>
);

function OneTimeItems({ items }: { items: OneTime[] }) {
  const remove = useAction("removeOneTime");
  const notify = useNotify();
  const { money } = useFormat();
  const [open, setOpen] = useState<OneTime | "new" | null>(null);
  return (
    <Section title="One-time income and costs" hint="Used only in estimates, such as a tax refund or a trip." action={<Button icon={Plus} onClick={() => setOpen("new")}>Add item</Button>} flush>
      {items.length > 0 && <Rows>
        {items.map((i) => (
          <Row key={i.id} action={<IconButton icon={Trash2} label={`Remove ${i.name}`} onClick={() => remove.mutate({ id: i.id }, { onError: (e) => notify({ text: e.message, error: true }) })} />}>
            <button type="button" className="name-link" onClick={() => setOpen(i)}>{i.name}</button> <span className="text-muted-foreground">{i.amountCents < 0 ? "costs" : "brings in"} {money(Math.abs(i.amountCents))} on {shortDate(i.date)}, {i.date.slice(0, 4)}</span>
          </Row>
        ))}
      </Rows>}
      {open && <EditOneTime item={open === "new" ? null : open} onClose={() => setOpen(null)} />}
    </Section>
  );
}

function EditOneTime({ item, onClose }: { item: OneTime | null; onClose: () => void }) {
  const save = useAction("saveOneTime");
  const { today } = useFormat();
  const [name, setName] = useState(item?.name ?? "");
  const [amount, setAmount] = useState(item ? formatAmount(Math.abs(item.amountCents)) : "");
  const [direction, setDirection] = useState<"cost" | "income">(item && item.amountCents > 0 ? "income" : "cost");
  const [date, setDate] = useState(item?.date ?? today());
  return (
    <Dialog title={item ? `Edit ${item.name}` : "Add one-time item"} onClose={onClose}>
      <Form submit="Save" onSubmit={async () => { await save.mutateAsync({ id: item?.id ?? null, name, date, amountCents: Math.abs(readMoney(amount)) * (direction === "cost" ? -1 : 1) }); onClose(); }}>
        <TextField label="Name" required value={name} onChange={(e) => setName(e.target.value)} />
        <FieldRow><Direction value={direction} onChange={setDirection} /><TextField label="Amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} /></FieldRow>
        <TextField label="Date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
      </Form>
    </Dialog>
  );
}
