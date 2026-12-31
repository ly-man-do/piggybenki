import type { Output } from "@piggybenki/api";
import type { IncomeKind } from "@piggybenki/core";
import { Banknote, CircleDollarSign, KeyRound, Landmark, Plus, Store, TrendingUp, type LucideIcon } from "lucide-react";
import { useState } from "react";
import { useAction, useCall } from "../client.ts";
import { Actions, Button, Dialog, Form, Loaded, Section, SelectField, TextField, useNotify } from "../components.tsx";
import { Badge } from "@/components/ui/badge";
import { longDate, useFormat } from "../session.tsx";
import { money as readMoney } from "./CheckView.tsx";
import { DAYS, ScheduleFields, TYPE_LABEL, useSchedule } from "./ScheduleFields.tsx";

type Source = Output<"listIncome">[number];
type Schedule = Source["schedules"][number];

export const KIND: Record<IncomeKind, { label: string; icon: LucideIcon; example: string }> = {
  paycheck: { label: "Paycheck", icon: Banknote, example: "Employer" },
  business: { label: "Business or side work", icon: Store, example: "Freelance design" },
  investment: { label: "Investment", icon: TrendingUp, example: "Index fund dividends" },
  rental: { label: "Rental", icon: KeyRound, example: "Main Street duplex" },
  benefits: { label: "Pension or benefits", icon: Landmark, example: "Social Security" },
  other: { label: "Other", icon: CircleDollarSign, example: "Child support" },
};
/** Only work pays in checks. */
export const payWord = (kind: IncomeKind) => (kind === "paycheck" ? "check" : "payment");

const KindField = ({ value, onChange }: { value: IncomeKind; onChange: (kind: IncomeKind) => void }) => (
  <SelectField label="Type" value={value} onChange={(e) => onChange(e.target.value as IncomeKind)}>
    {Object.entries(KIND).map(([k, { label }]) => <option key={k} value={k}>{label}</option>)}
  </SelectField>
);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const describe = ({ cadence: c }: Schedule) =>
  c.type === "weekly" ? `Weekly on ${DAYS[c.weekday]}`
  : c.type === "semimonthly" ? `Twice a month, on days ${[c.day1, c.day2].sort((a, b) => a - b).join(" and ")}`
  : c.type === "monthly" ? `Monthly, on day ${c.day}`
  : c.type === "custom" ? plural(c.dates.length, "custom date") : TYPE_LABEL[c.type];


/** Every income a person has, with its schedule. */
export function IncomeSources() {
  const query = useCall("listIncome", {});
  const setPrimary = useAction("setPrimaryIncome");
  const { money, today } = useFormat();
  const notify = useNotify();
  const [open, setOpen] = useState<{ kind: "add" } | { kind: "change" | "edit" | "end" | "payment"; source: Source } | null>(null);
  const done = () => setOpen(null);
  return (
    <Section title="Income" hint="Paychecks, rent, investment payouts and anything else you receive. piggybenki creates each payment from its schedule." action={<Button icon={Plus} onClick={() => setOpen({ kind: "add" })}>Add income</Button>} flush>
      <Loaded query={query}>
        {(sources) => (
          <div className="divide-y empty:hidden">
            {sources.map((s) => {
              const current = s.schedules.find((x) => x.id === s.currentScheduleId);
              const others = s.schedules.filter((x) => x !== current);
              const { icon: Icon, label } = KIND[s.kind];
              const loose = current?.cadence.type === "irregular";
              return (
                <article key={s.id} className="grid gap-1 p-4">
                  <h3 className="flex flex-wrap items-center gap-2"><Icon aria-hidden className="size-4 text-muted-foreground" />{s.name}<span className="text-xs font-normal text-muted-foreground">{label}</span>{s.isPrimary && sources.length > 1 && <Badge variant="secondary">Primary</Badge>}</h3>
                  {current && <p>{!loose && <><strong>{money(current.amountCents)}</strong> </>}{describe(current)}{current.effectiveTo && `, ${current.effectiveTo < today() ? "ended" : "until"} ${longDate(current.effectiveTo)}`}</p>}
                  {others.map((x) => (
                    <p key={x.id} className="text-xs text-muted-foreground">{x.effectiveFrom > today() ? "Upcoming" : "Earlier"}: {x.cadence.type !== "irregular" && `${money(x.amountCents)}, `}{describe(x)}, from {longDate(x.effectiveFrom)}{x.effectiveTo && ` to ${longDate(x.effectiveTo)}`}</p>
                  ))}
                  <Actions className="mt-2">
                    <Button icon={Plus} onClick={() => setOpen({ kind: "payment", source: s })}>Add payment</Button>
                    <Button onClick={() => setOpen({ kind: "change", source: s })}>Change schedule or amount</Button>
                    <Button onClick={() => setOpen({ kind: "edit", source: s })}>Edit name or type</Button>
                    {!s.isPrimary && !loose && <Button onClick={() => setPrimary.mutate({ id: s.id }, { onError: (e) => notify({ text: e.message, error: true }) })}>Make primary</Button>}
                    <Button variant="danger" onClick={() => setOpen({ kind: "end", source: s })}>End</Button>
                  </Actions>
                </article>
              );
            })}
          </div>
        )}
      </Loaded>
      {open?.kind === "add" && <AddIncome onClose={done} />}
      {open?.kind === "change" && <ChangeSchedule source={open.source} onClose={done} />}
      {open?.kind === "edit" && <EditIncome source={open.source} onClose={done} />}
      {open?.kind === "payment" && <AddPayment sources={[open.source]} onClose={done} />}
      {open?.kind === "end" && <End source={open.source} onClose={done} />}
    </Section>
  );
}

export function AddIncome({ onClose }: { onClose: () => void }) {
  const create = useAction("createIncome");
  const schedule = useSchedule();
  const [name, setName] = useState("");
  const [kind, setKind] = useState<IncomeKind>("paycheck");
  return (
    <Dialog title="Add income" onClose={onClose}>
      <Form submit="Add income" onSubmit={async () => { await create.mutateAsync({ name, kind, schedule: schedule.read() }); onClose(); }}>
        <KindField value={kind} onChange={(k) => { setKind(k); schedule.suit(k); }} />
        <TextField label="Name" required placeholder={KIND[kind].example} value={name} onChange={(e) => setName(e.target.value)} />
        <ScheduleFields state={schedule} kind={kind} adding fromLabel={kind === "paycheck" ? "Create checks from" : "Create payments from"} fromHint={`Choose an earlier date to include past ${kind === "paycheck" ? "checks" : "payments"}.`} />
      </Form>
    </Dialog>
  );
}

function ChangeSchedule({ source, onClose }: { source: Source; onClose: () => void }) {
  const change = useAction("changeSchedule");
  const notify = useNotify();
  const schedule = useSchedule(source.schedules.at(-1));
  const save = async () => {
    const { keptChecks, toReview } = await change.mutateAsync({ incomeSourceId: source.id, schedule: schedule.read() });
    onClose();
    notify({ text: [
      "Schedule changed.",
      keptChecks > 0 && `${plural(keptChecks, source.kind === "paycheck" ? "check" : "payment")} you had already worked on ${keptChecks === 1 ? "was" : "were"} kept.`,
      toReview > 0 && `Review ${plural(toReview, "per-check amount")} in Expenses.`,
    ].filter(Boolean).join(" ") });
  };
  return (
    <Dialog title={`Change ${source.name}`} onClose={onClose}>
      <Form submit="Save change" onSubmit={save}>
        <ScheduleFields state={schedule} kind={source.kind} irregular={!source.isPrimary} fromLabel="Takes effect" fromHint="Payments before this date, and closed ones, stay as they are. Schedules that start on or after it are replaced." />
      </Form>
    </Dialog>
  );
}

function EditIncome({ source, onClose }: { source: Source; onClose: () => void }) {
  const update = useAction("updateIncome");
  const [name, setName] = useState(source.name);
  const [kind, setKind] = useState(source.kind);
  return (
    <Dialog title="Edit income" onClose={onClose}>
      <Form submit="Save" onSubmit={async () => { await update.mutateAsync({ id: source.id, name, kind }); onClose(); }}>
        <KindField value={kind} onChange={setKind} />
        <TextField label="Name" required value={name} onChange={(e) => setName(e.target.value)} />
      </Form>
    </Dialog>
  );
}

function End({ source, onClose }: { source: Source; onClose: () => void }) {
  const end = useAction("endIncome");
  const { today } = useFormat();
  const [lastDate, setLast] = useState(today());
  return (
    <Dialog title={`End ${source.name}?`} onClose={onClose}>
      <Form submit="End income" onSubmit={async () => { await end.mutateAsync({ id: source.id, lastDate }); onClose(); }}>
        <p>Open payments after the last day are removed unless you have already worked on them. Earlier ones are kept.</p>
        <TextField label="Last day" type="date" required value={lastDate} onChange={(e) => setLast(e.target.value)} />
      </Form>
    </Dialog>
  );
}

/** Records money that a schedule does not cover. */
export function AddPayment({ sources, onClose }: { sources: Source[]; onClose: () => void }) {
  const add = useAction("addPayment");
  const notify = useNotify();
  const { today, money } = useFormat();
  const loose = (s: Source) => s.schedules.find((x) => x.id === s.currentScheduleId)?.cadence.type === "irregular";
  const [id, setId] = useState((sources.find(loose) ?? sources[0]!).id);
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState("");
  const source = sources.find((s) => s.id === id)!;
  return (
    <Dialog title={sources.length === 1 ? `Add payment from ${source.name}` : "Add payment"} onClose={onClose}>
      <Form submit="Add payment" onSubmit={async () => {
        const amountCents = readMoney(amount);
        await add.mutateAsync({ incomeSourceId: id, date, amountCents });
        onClose();
        notify({ text: `${money(amountCents)} from ${source.name} added` });
      }}>
        {sources.length > 1 && <SelectField label="Income" value={id} onChange={(e) => setId(Number(e.target.value))}>{sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</SelectField>}
        <TextField label="Amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />
        <TextField label="Date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        <p className="text-xs text-muted-foreground">{loose(source) ? "Expenses set to come from this income per check, or as a percent, are planned from it." : `This is extra, on top of the scheduled ${payWord(source.kind)}s. Only percent expenses are taken from it.`}</p>
      </Form>
    </Dialog>
  );
}

/** Buttons for adding an income, or one payment to an income that exists. */
export function IncomeActions({ className }: { className?: string }) {
  const sources = useCall("listIncome", {}).data ?? [];
  const [open, setOpen] = useState<"income" | "payment" | null>(null);
  return (
    <Actions className={className}>
      {sources.length > 0 && <Button icon={Plus} onClick={() => setOpen("payment")}>Add payment</Button>}
      <Button icon={Plus} variant={sources.length ? "plain" : "primary"} onClick={() => setOpen("income")}>Add income</Button>
      {open === "income" && <AddIncome onClose={() => setOpen(null)} />}
      {open === "payment" && <AddPayment sources={sources} onClose={() => setOpen(null)} />}
    </Actions>
  );
}
