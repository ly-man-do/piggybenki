import type { Input as CallInput, Output } from "@piggybenki/api";
import { addMonths, formatAmount, formatPercent, INTERVAL_LABEL, PER_CHECK, parsePercent } from "@piggybenki/core";
import { nameKey, planWorkbook, type PlanBill, type WorkbookPlan } from "@piggybenki/core/workbook";
import { FileSpreadsheet, Upload } from "lucide-react";
import { useState } from "react";
import { useAction, useCall } from "../client.ts";
import { Actions, AlertItem, Alerts, Button, Check, FieldRow, Fold, Form, LinkButton, Loaded, PageHead, Row, Rows, Section, SelectField, TextField, useNotify } from "../components.tsx";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { longDate, monthName, shortDate, useFormat } from "../session.tsx";
import { useDescribeAmount } from "./amount.tsx";
import { ScheduleFields, useSchedule } from "./ScheduleFields.tsx";
import { money as readMoney } from "./CheckView.tsx";

type Counts = Output<"importWorkbook">;
interface Existing { expenses: Named[]; bills: Named[]; providers: Named[]; income: Named[] }
interface Named { id: number; name: string }

export default function Import() {
  const { today } = useFormat();
  const notify = useNotify();
  const [plan, setPlan] = useState<WorkbookPlan | null>(null);
  const [done, setDone] = useState<Counts | null>(null);
  const expenses = useCall("listExpenses", {});
  const bills = useCall("listBills", { year: Number(today().slice(0, 4)) });
  const utilities = useCall("listUtilities", {});
  const income = useCall("listIncome", {});
  const open = async (file: File | undefined) => {
    if (!file) return;
    try {
      setPlan(planWorkbook(new Uint8Array(await file.arrayBuffer()), today()));
    } catch (e) {
      notify({ text: (e as Error).message, error: true });
    }
  };
  if (done) return <Finished counts={done} />;
  return (
    <div className="grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead title="Import workbook" />
      {!plan ? (
        <>
          <p>Choose the 2026 budget workbook. You can review and change everything before it is saved.</p>
          <label className={cn(buttonVariants(), "relative w-fit focus-within:ring-3 focus-within:ring-ring/50")}><Upload aria-hidden data-icon="inline-start" />Choose file<input type="file" className="sr-only" accept=".xlsx" onChange={(e) => { void open(e.target.files?.[0]); e.target.value = ""; }} /></label>
        </>
      ) : (
        <Loaded query={{ data: expenses.data && bills.data && utilities.data && income.data, error: expenses.error ?? bills.error ?? utilities.error ?? income.error }}>
          {() => (
            <Review plan={plan} onDone={setDone} onCancel={() => setPlan(null)}
              existing={{ expenses: expenses.data!.items, bills: bills.data!.bills, providers: utilities.data!.providers, income: income.data! }} />
          )}
        </Loaded>
      )}
    </div>
  );
}

const Finished = ({ counts: c }: { counts: Counts }) => (
  <div className="grid max-w-3xl gap-4">
    <PageHead title="Import finished" />
    <Card className="py-0"><Rows>
      <Row>{c.checks} checks{c.closedChecks > 0 && `, and ${c.closedChecks} already closed in piggybenki left as they were`}</Row>
      <Row>{c.expenses} new expenses</Row><Row>{c.bills} new bills</Row>
      <Row>{c.statements} utility statements{c.repeatedStatements > 0 && `, and ${c.repeatedStatements} you already had`}</Row>
    </Rows></Card>
    <Actions><LinkButton variant="primary" to="/income">Open income</LinkButton><LinkButton to="/bills">Open bills</LinkButton></Actions>
  </div>
);

/** "skip", "new", or the id of a record to add to. */
type Choice = string;
const Choose = ({ label, value, options, onChange }: { label: string; value: Choice; options: Named[]; onChange: (v: Choice) => void }) => (
  <NativeSelect className="w-full" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="new">Create new</option><option value="skip">Leave out</option>
    {options.length > 0 && <optgroup label="Use existing">{options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</optgroup>}
  </NativeSelect>
);
const idOf = (c: Choice) => (c === "new" ? null : Number(c));

interface BillEdit { choice: Choice; amount: string; firstDue: string; intervalMonths: number; expense: string }

function Review({ plan, existing, onDone, onCancel }: { plan: WorkbookPlan; existing: Existing; onDone: (c: Counts) => void; onCancel: () => void }) {
  const save = useAction("importWorkbook");
  const describe = useDescribeAmount();
  const same = (name: string, list: Named[]) => String(list.find((x) => nameKey(x.name) === nameKey(name))?.id ?? "new");
  const last = plan.checks.at(-1)!;
  const [income, setIncome] = useState<Choice>(String(existing.income[0]?.id ?? "new"));
  const [incomeName, setIncomeName] = useState("Paycheck");
  const schedule = useSchedule({ cadence: { type: "semimonthly", ...plan.payDays }, weekendRule: "none", amountCents: last.amountCents }, addMonths(`${last.date.slice(0, 7)}-01`, 1));
  const [finishPast, setFinish] = useState(true);
  const [included, setIncluded] = useState(plan.checks.map(() => true));
  const [expenses, setExpenses] = useState<Record<string, { choice: Choice; name: string }>>(() => Object.fromEntries(plan.expenses.map((e) => [e.key, { choice: same(e.name, existing.expenses), name: e.name }])));
  const [fixes, setFixes] = useState(plan.dateFixes.map((f) => f.proposed));
  const [bills, setBills] = useState<Record<string, BillEdit>>(() => Object.fromEntries(plan.bills.map((b) => [b.key, {
    choice: b.unused ? "skip" : same(b.name, existing.bills), amount: b.percentBp !== null ? formatPercent(b.percentBp) : b.expectedCents === null ? "" : formatAmount(b.expectedCents), firstDue: b.firstDue, intervalMonths: b.intervalMonths, expense: b.expenseKey ?? "",
  }])));
  const [providers, setProviders] = useState(plan.providers.map((p) => ({ choice: same(p.name, existing.providers), bill: p.billKey ?? "" })));
  const setBill = (key: string, change: Partial<BillEdit>) => setBills({ ...bills, [key]: { ...bills[key]!, ...change } });
  const usedBills = plan.bills.filter((b) => bills[b.key]!.choice !== "skip");
  const usedExpenses = plan.expenses.filter((e) => expenses[e.key]!.choice !== "skip");

  const months = (b: PlanBill) => b.months.map((m) => {
    const fixed = { ...m };
    plan.dateFixes.forEach((f, i) => { if (f.name === b.name && f.cycle === m.cycle) fixed[f.field] = fixes[i] || null; });
    return fixed;
  });
  const submit = async () => {
    const checks = plan.checks.filter((_, i) => included[i]);
    const input: CallInput<"importWorkbook"> = {
      income: income === "new" ? { type: "new", name: incomeName, schedule: schedule.read() } : { type: "existing", id: Number(income) },
      finishPast, checks,
      expenses: usedExpenses.map((e) => ({ ...e, name: expenses[e.key]!.name, use: idOf(expenses[e.key]!.choice) })),
      bills: usedBills.map((b) => {
        const edit = bills[b.key]!;
        const percentBp = edit.amount.includes("%") ? parsePercent(edit.amount) : null;
        if (edit.amount.includes("%") && !percentBp) throw new Error(`Enter a percent above 0 and up to 100 for ${b.name}.`);
        return {
          key: b.key, name: b.name, use: idOf(edit.choice), autopay: b.autopay, account: b.account, months: months(b), intervalMonths: edit.intervalMonths,
          percentBp, expectedCents: edit.amount.trim() && percentBp === null ? readMoney(edit.amount) : null, expenseKey: edit.expense || null,
          firstDue: edit.firstDue, dueDay: edit.firstDue === b.firstDue ? b.dueDay : Number(edit.firstDue.slice(8)),
        };
      }),
      providers: plan.providers.flatMap((p, i) => {
        const { choice, bill } = providers[i]!;
        return choice === "skip" ? [] : [{ name: p.name, statements: p.statements, use: idOf(choice), billKey: bill || null }];
      }),
    };
    onDone(await save.mutateAsync(input));
  };

  return (
    <Form submit={save.isPending ? "Importing" : "Import"} onSubmit={submit} extra={<Button onClick={onCancel}>Choose another file</Button>}>
      <p className="flex gap-2 text-muted-foreground"><FileSpreadsheet aria-hidden className="mt-0.5 size-4 shrink-0" /><span>Found {plan.checks.length} checks, {plan.expenses.length} expenses, {plan.bills.length} bills and {plan.providers.reduce((t, p) => t + p.statements.length, 0)} utility statements. Nothing is saved until you select Import.</span></p>
      {plan.notes.length > 0 && <Section title="Worth knowing"><Alerts>{plan.notes.map((n) => <AlertItem key={n}>{n}</AlertItem>)}</Alerts></Section>}
      {plan.dateFixes.length > 0 && (
        <Section title="Dates to check" hint="These are far from the month they belong to. piggybenki suggests a date for each. Empty a box to leave the date out.">
          <FieldRow>
            {plan.dateFixes.map((f, i) => (
              <TextField key={`${f.name}${f.cycle}${f.field}`} type="date" label={`${f.name}, ${monthName(f.cycle)}, ${f.field === "dueDate" ? "due" : "paid"}`} hint={`The sheet has ${longDate(f.found)}.`}
                value={fixes[i]} onChange={(e) => setFixes(fixes.map((x, n) => (n === i ? e.target.value : x)))} />
            ))}
          </FieldRow>
        </Section>
      )}
      <Section title="Pay schedule">
        {existing.income.length > 0 && (
          <SelectField label="These checks belong to" value={income} onChange={(e) => setIncome(e.target.value)} hint={income === "new" ? undefined : "Each one updates the check within six days of it. Closed checks are left alone."}>
            {existing.income.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}<option value="new">New income</option>
          </SelectField>
        )}
        {income === "new" && (
          <>
            <TextField label="Name" required value={incomeName} onChange={(e) => setIncomeName(e.target.value)} />
            <ScheduleFields irregular={false} state={schedule} fromLabel="Schedule starts" fromHint={`Creates checks after the last one in the sheet, ${longDate(last.date)}.`} />
          </>
        )}
        <Check checked={finishPast} onChange={(checked) => setFinish(checked)}>Mark past checks as done and close them, and past autopay bills as paid</Check>
        <Fold summary={`Checks (${included.filter(Boolean).length} of ${plan.checks.length})`}>
          <Table className="ledger">
            <TableHeader><TableRow><TableHead scope="col">Check</TableHead><TableHead scope="col">Amount</TableHead><TableHead scope="col">Expenses</TableHead><TableHead scope="col">Left</TableHead></TableRow></TableHeader>
            <TableBody>{plan.checks.map((c, i) => {
              const used = c.lines.reduce((t, l) => t + l.cents, 0);
              return (
                <TableRow key={c.date}><TableHead scope="row"><Check checked={included[i]!} onChange={(checked) => setIncluded(included.map((x, n) => (n === i ? checked : x)))}>{longDate(c.date)}</Check></TableHead>
                  <TableCell>{formatAmount(c.amountCents)}</TableCell><TableCell>{formatAmount(used)}</TableCell><TableCell>{formatAmount(c.amountCents - used)}</TableCell></TableRow>
              );
            })}</TableBody>
          </Table>
        </Fold>
      </Section>
      <Section title="Expenses" flush>
        <Table className="ledger text">
          <TableHeader><TableRow><TableHead scope="col">Name</TableHead><TableHead scope="col">Import as</TableHead><TableHead scope="col">Amounts over time</TableHead></TableRow></TableHeader>
          <TableBody>{plan.expenses.map((e) => {
            const edit = expenses[e.key]!;
            return (
              <TableRow key={e.key}>
                <TableHead scope="row"><Input aria-label={`Name for ${e.name}`} value={edit.name} disabled={edit.choice !== "new"} onChange={(x) => setExpenses({ ...expenses, [e.key]: { ...edit, name: x.target.value } })} /></TableHead>
                <TableCell><Choose label={`Import ${e.name} as`} value={edit.choice} options={existing.expenses} onChange={(choice) => setExpenses({ ...expenses, [e.key]: { ...edit, choice } })} /></TableCell>
                <TableCell>{e.versions.map((v) => <span key={v.effectiveDate} className="block">{describe(v.amount)}{e.versions.length > 1 && <span className="text-muted-foreground"> from {shortDate(v.effectiveDate)}</span>}</span>)}</TableCell>
              </TableRow>
            );
          })}</TableBody>
        </Table>
      </Section>
      <Section title="Bills" hint="Months with nothing in the sheet, before today, are marked not applicable. Empty an amount for a bill that varies, or enter a percent of your checks, such as 10%." flush>
        <Table className="ledger text">
          <TableHeader><TableRow><TableHead scope="col">Bill</TableHead><TableHead scope="col">Import as</TableHead><TableHead scope="col">Amount</TableHead><TableHead scope="col">Frequency</TableHead><TableHead scope="col">First due</TableHead><TableHead scope="col">Budget expense</TableHead></TableRow></TableHeader>
          <TableBody>{plan.bills.map((b) => {
            const edit = bills[b.key]!;
            const off = edit.choice !== "new";
            return (
              <TableRow key={b.key}>
                <TableHead scope="row">{b.name}<span className="sub">{[b.months.length ? `${b.months.length} ${b.months.length === 1 ? "month" : "months"} recorded` : "", b.autopay && "autopay", b.account].filter(Boolean).join(", ")}</span>{!off && b.guesses.map((g) => <span key={g} className="sub text-warning">{g}</span>)}</TableHead>
                <TableCell><Choose label={`Import ${b.name} as`} value={edit.choice} options={existing.bills} onChange={(choice) => setBill(b.key, { choice })} /></TableCell>
                <TableCell><Input aria-label={`Amount for ${b.name}`} className="w-24 text-right" inputMode="decimal" placeholder="Varies" disabled={off} value={edit.amount} onChange={(e) => setBill(b.key, { amount: e.target.value })} /></TableCell>
                <TableCell><NativeSelect className="w-full" aria-label={`Frequency of ${b.name}`} disabled={off} value={edit.intervalMonths} onChange={(e) => setBill(b.key, { intervalMonths: Number(e.target.value) })}>{Object.entries(INTERVAL_LABEL).filter(([v]) => Number(v) !== PER_CHECK).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</NativeSelect></TableCell>
                <TableCell><Input aria-label={`First due date for ${b.name}`} type="date" required disabled={off} value={edit.firstDue} onChange={(e) => setBill(b.key, { firstDue: e.target.value })} /></TableCell>
                <TableCell><NativeSelect className="w-full" aria-label={`Expense that sets money aside for ${b.name}`} disabled={off} value={edit.expense} onChange={(e) => setBill(b.key, { expense: e.target.value })}><option value="">No expense</option>{usedExpenses.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}</NativeSelect></TableCell>
              </TableRow>
            );
          })}</TableBody>
        </Table>
      </Section>
      {plan.providers.length > 0 && (
        <Section title="Utilities" flush>
          <Table className="ledger text">
            <TableHeader><TableRow><TableHead scope="col">Provider</TableHead><TableHead scope="col">Import as</TableHead><TableHead scope="col">Fills in this bill</TableHead></TableRow></TableHeader>
            <TableBody>{plan.providers.map((p, i) => {
              const set = (change: Partial<(typeof providers)[number]>) => setProviders(providers.map((x, n) => (n === i ? { ...x, ...change } : x)));
              return (
                <TableRow key={p.name}><TableHead scope="row">{p.name}<span className="sub">{p.statements.length} statements</span></TableHead>
                  <TableCell><Choose label={`Import ${p.name} as`} value={providers[i]!.choice} options={existing.providers} onChange={(choice) => set({ choice })} /></TableCell>
                  <TableCell><NativeSelect className="w-full" aria-label={`Bill for ${p.name}`} disabled={providers[i]!.choice !== "new"} value={providers[i]!.bill} onChange={(e) => set({ bill: e.target.value })}><option value="">No bill</option>{usedBills.map((b) => <option key={b.key} value={b.key}>{b.name}</option>)}</NativeSelect></TableCell></TableRow>
              );
            })}</TableBody>
          </Table>
        </Section>
      )}
    </Form>
  );
}
