import type { Output } from "@piggybenki/api";
import { CalendarClock, ChevronLeft, Pencil, Settings2, Square } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { Link } from "react-router";
import { useAction, useCall } from "../client.ts";
import { Actions, Button, Dialog, Fold, Form, IconButton, Loaded, Loading, Row, Rows, Section, TextField } from "../components.tsx";
import { longDate, useFormat } from "../session.tsx";
import { AmountFields, useAmount, useDescribeAmount } from "./amount.tsx";
import { DetailFields } from "./Expenses.tsx";

const AmountChart = lazy(() => import("./AmountChart.tsx"));
type Item = Output<"listExpenses">["items"][number];
type Version = Output<"expenseHistory">["versions"][number];

export function ExpenseView({ id }: { id: number }) {
  const history = useCall("expenseHistory", { id });
  const list = useCall("listExpenses", {});
  const describe = useDescribeAmount();
  const { moment, today } = useFormat();
  const [open, setOpen] = useState<"change" | "details" | "end" | Version | null>(null);
  const item = list.data?.items.find((i) => i.id === id);
  const done = () => setOpen(null);

  return (
    <div className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-4">
      <Link className="name-link flex w-fit items-center gap-1 text-muted-foreground" to="/expenses"><ChevronLeft aria-hidden className="size-4" />Expenses</Link>
      <Loaded query={history}>
        {(h) => (
          <>
            <header className="grid gap-1">
              <h1>{h.name}</h1>
              {item && (
                <>
                  <p className="text-lg font-medium">{describe(item.amount, item.allIncome)}</p>
                  <p className="text-muted-foreground">
                    {[item.category, `Started ${longDate(h.startDate)}`, h.endDate && `${h.endDate < today() ? "Ended" : "Ends"} ${longDate(h.endDate)}`].filter(Boolean).join(", ")}
                  </p>
                  {item.notes && <p>{item.notes}</p>}
                  <Actions className="mt-2">
                    <Button variant="primary" icon={CalendarClock} onClick={() => setOpen("change")}>Change amount</Button>
                    <Button icon={Settings2} onClick={() => setOpen("details")}>Edit details</Button>
                    {item.state !== "ended" && <Button variant="danger" icon={Square} onClick={() => setOpen("end")}>End expense</Button>}
                  </Actions>
                </>
              )}
            </header>
            <Section title="Amount over time">
              <Suspense fallback={<div className="h-[200px]"><Loading /></div>}><AmountChart versions={h.versions} endDate={h.endDate} /></Suspense>
            </Section>
            <Section title="Changes" flush>
              <Rows>
                {h.versions.map((v, i) => ({ v, old: h.versions[i - 1] })).reverse().map(({ v, old }) => (
                  <Row key={v.id} action={<IconButton icon={Pencil} label={`Fix a mistake in the ${longDate(v.effectiveDate)} amount`} onClick={() => setOpen(v)} />}>
                    <p><strong className="font-medium">{describe(v.amount, v.allIncome)}</strong>{old && <span className="text-muted-foreground">, was {describe(old.amount, old.allIncome)}</span>}</p>
                    <p>From {longDate(v.effectiveDate)}{v.reason && `: ${v.reason}`}</p>
                    <p className="sub">Recorded {moment(v.recordedAt)}</p>
                  </Row>
                ))}
              </Rows>
            </Section>
            {h.corrections.length > 0 && (
              <Fold summary={`Corrections (${h.corrections.length})`}>
                <ul className="grid gap-2">
                  {h.corrections.map((c) => (
                    <li key={c.id}>{describe(c.before.amount, c.before.allIncome)} from {longDate(c.before.effectiveDate)} was corrected to {describe(c.after.amount, c.after.allIncome)} from {longDate(c.after.effectiveDate)}{c.reason && `: ${c.reason}`}
                      <span className="sub">{moment(c.recordedAt)}</span></li>
                  ))}
                </ul>
              </Fold>
            )}
            {item && open === "change" && <Change item={item} onClose={done} />}
            {item && open === "details" && <EditDetails item={item} onClose={done} />}
            {item && open === "end" && <End item={item} onClose={done} />}
            {open && typeof open === "object" && <Correct version={open} onClose={done} />}
          </>
        )}
      </Loaded>
    </div>
  );
}

function Change({ item, onClose }: { item: Item; onClose: () => void }) {
  const change = useAction("changeExpense");
  const { today } = useFormat();
  const amount = useAmount(item);
  const [effectiveDate, setDate] = useState(item.startDate > today() ? item.startDate : today());
  const [reason, setReason] = useState("");
  return (
    <Dialog title={`Change ${item.name}`} onClose={onClose}>
      <Form submit="Save change" onSubmit={async () => { await change.mutateAsync({ id: item.id, ...amount.read(), effectiveDate, reason }); onClose(); }}>
        <AmountFields state={amount} />
        <TextField label="Takes effect" type="date" required min={item.startDate} value={effectiveDate} onChange={(e) => setDate(e.target.value)} hint="Open checks from this date use the new amount. Earlier and closed checks stay the same." />
        <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Form>
    </Dialog>
  );
}

function Correct({ version, onClose }: { version: Version; onClose: () => void }) {
  const correct = useAction("correctExpense");
  const amount = useAmount(version);
  const [effectiveDate, setDate] = useState(version.effectiveDate);
  const [reason, setReason] = useState("");
  return (
    <Dialog title="Fix a mistake" onClose={onClose}>
      <Form submit="Save correction" onSubmit={async () => { await correct.mutateAsync({ versionId: version.id, ...amount.read(), effectiveDate, reason }); onClose(); }}>
        <p>This replaces the wrong value, including on open checks it applied to. If the amount really changed, use Change amount instead.</p>
        <AmountFields state={amount} />
        <TextField label="Takes effect" type="date" required value={effectiveDate} onChange={(e) => setDate(e.target.value)} />
        <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Form>
    </Dialog>
  );
}

function EditDetails({ item, onClose }: { item: Item; onClose: () => void }) {
  const update = useAction("updateExpense");
  const { name, category, notes, startDate, endDate } = item;
  const [fields, setFields] = useState({ name, category, notes, startDate, endDate: endDate ?? "" });
  return (
    <Dialog title={`Edit ${name}`} onClose={onClose}>
      <Form submit="Save" onSubmit={async () => { await update.mutateAsync({ id: item.id, ...fields, endDate: fields.endDate || null }); onClose(); }}>
        <TextField label="Name" required value={fields.name} onChange={(e) => setFields({ ...fields, name: e.target.value })} />
        <DetailFields fields={fields} setFields={setFields} />
      </Form>
    </Dialog>
  );
}

function End({ item, onClose }: { item: Item; onClose: () => void }) {
  const update = useAction("updateExpense");
  const { today } = useFormat();
  const [endDate, setEnd] = useState(item.startDate > today() ? item.startDate : today());
  const { id, name, category, notes, startDate } = item;
  return (
    <Dialog title={`End ${name}?`} onClose={onClose}>
      <Form submit="End expense" onSubmit={async () => { await update.mutateAsync({ id, name, category, notes, startDate, endDate }); onClose(); }}>
        <p>Checks after the last day will not include it. Past checks and its history are kept.</p>
        <TextField label="Last day" type="date" required min={startDate} value={endDate} onChange={(e) => setEnd(e.target.value)} />
      </Form>
    </Dialog>
  );
}
