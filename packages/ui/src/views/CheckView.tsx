import type { Output } from "@piggybenki/api";
import { formatAmount, parseMoney } from "@piggybenki/core";
import { ChevronLeft, ChevronRight, Lock, LockOpen, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate } from "react-router";
import { useAction, useCall } from "../client.ts";
import { Actions, Button, Check as CheckField, Dialog, Figures, Form, IconButton, Loaded, PageHead, TextField, useNotify } from "../components.tsx";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { longDate, shortDate, useFormat, weekday } from "../session.tsx";
import { IncomeActions, payWord } from "./IncomeSources.tsx";
import { NoChecks } from "./ChecksGrid.tsx";
import { LineEditor } from "./line.tsx";

type Check = NonNullable<Output<"getCheck">>;
type Line = Check["lines"][number];

export function money(text: string): number {
  const cents = parseMoney(text);
  if (cents === null) throw new Error("Enter an amount, such as 125.50.");
  return cents;
}

export function CheckView({ id }: { id: number | null }) {
  const query = useCall("getCheck", { id });
  return <Loaded query={query}>{(check) => (check ? <CheckPage check={check} /> : <div className="grid gap-4"><PageHead title="Income" /><NoChecks /></div>)}</Loaded>;
}

function CheckPage({ check }: { check: Check }) {
  const format = useFormat();
  const navigate = useNavigate();
  const notify = useNotify();
  const reopen = useAction("reopenCheck");
  const removeOneOff = useAction("removeOneOff");
  const [open, setOpen] = useState<"edit" | "close" | "remove" | "add" | Line | null>(null);
  const over = check.unallocated < 0;
  const word = payWord(check.kind);
  const done = () => setOpen(null);
  const attempt = (work: Promise<unknown>) => void work.catch((e: Error) => notify({ text: e.message, error: true }));

  return (
    <div className="grid max-w-2xl grid-cols-[minmax(0,1fr)] gap-4">
      <Link className="name-link flex w-fit items-center gap-1 text-muted-foreground max-md:hidden" to={`/income?year=${check.date.slice(0, 4)}`}><ChevronLeft aria-hidden className="size-4" />Income</Link>
      <IncomeActions className="md:hidden" />
      <header className="flex items-center gap-3">
        <IconButton icon={ChevronLeft} label="Previous payment" disabled={!check.previousId} onClick={() => navigate(`/income/${check.previousId}`)} />
        <div className="grid flex-1 justify-items-center gap-1">
          <h1>{weekday(check.date)}, {longDate(check.date)}</h1>
          <p className="flex items-center gap-2 text-muted-foreground">{check.source}{check.closed && <Badge variant="secondary"><Lock aria-hidden />Closed</Badge>}</p>
        </div>
        <IconButton icon={ChevronRight} label="Next payment" disabled={!check.nextId} onClick={() => navigate(`/income/${check.nextId}`)} />
      </header>

      <Figures items={[
        { label: word === "check" ? "Check" : "Payment", value: format.money(check.amountCents) }, { label: "Total", value: format.money(check.used) },
        { label: over ? "Over by" : "Unallocated", value: format.money(Math.abs(check.unallocated)), bad: over },
      ]} />

      {check.lines.length > 0 && (
        <Card className="py-0">
          <ul className="lines divide-y" data-grid>
            {check.lines.map((l, i) => (
              <li key={l.id} className="flex min-h-11 items-center pl-4">
                <span className="min-w-0 flex-1 wrap-anywhere">{l.name}</span>
                {l.expenseId === null && !check.closed && (
                  <>
                    <IconButton icon={Pencil} label={`Edit ${l.name}`} onClick={() => setOpen(l)} />
                    <IconButton icon={Trash2} label={`Remove ${l.name}`} onClick={() => attempt(removeOneOff.mutateAsync({ id: l.id }))} />
                  </>
                )}
                <LineEditor line={l} name={l.name} on={shortDate(check.date)} locked={check.closed} cell={`${i}:0`} />
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Actions>
        {check.closed ? (
          <Button icon={LockOpen} onClick={() => attempt(reopen.mutateAsync({ id: check.id }))}>Reopen {word}</Button>
        ) : (
          <>
            <Button variant="primary" icon={Lock} onClick={() => setOpen("close")}>Close {word}</Button>
            <Button icon={Plus} onClick={() => setOpen("add")}>Add one-off item</Button>
            <Button icon={Pencil} onClick={() => setOpen("edit")}>Edit date or amount</Button>
            <Button variant="danger" icon={Trash2} onClick={() => setOpen("remove")}>Remove {word}</Button>
          </>
        )}
      </Actions>

      {open === "edit" && <EditCheck check={check} onClose={done} />}
      {open === "close" && <CloseCheck check={check} onClose={done} />}
      {open === "remove" && <RemoveCheck check={check} onClose={done} />}
      {open === "add" && <OneOff checkId={check.id} onClose={done} />}
      {open && typeof open === "object" && <OneOff checkId={check.id} line={open} onClose={done} />}
    </div>
  );
}

function EditCheck({ check, onClose }: { check: Check; onClose: () => void }) {
  const update = useAction("updateCheck");
  const [date, setDate] = useState(check.date);
  const [amount, setAmount] = useState(formatAmount(check.amountCents));
  return (
    <Dialog title={`Edit ${payWord(check.kind)}`} onClose={onClose}>
      <Form submit="Save" onSubmit={async () => { await update.mutateAsync({ id: check.id, date, amountCents: money(amount) }); onClose(); }}>
        <TextField label="Date" type="date" required value={date} onChange={(e) => setDate(e.target.value)} />
        <TextField label={check.kind === "paycheck" ? "Take-home amount" : "Amount"} inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} hint="Percent expenses recalculate from this." />
      </Form>
    </Dialog>
  );
}

function CloseCheck({ check, onClose }: { check: Check; onClose: () => void }) {
  const close = useAction("closeCheck");
  const pending = check.lines.filter((l) => l.status === "pending").length;
  const [markDone, setMarkDone] = useState(true);
  return (
    <Dialog title={`Close this ${payWord(check.kind)}?`} onClose={onClose}>
      <Form submit={`Close ${payWord(check.kind)}`} onSubmit={async () => { await close.mutateAsync({ id: check.id, markDone: markDone && pending > 0 }); onClose(); }}>
        <p>Closing locks the {payWord(check.kind)}, so later changes to expenses leave it alone. You can reopen it.</p>
        {pending > 0 && (
          <CheckField checked={markDone} onChange={setMarkDone}>Mark {pending} pending {pending === 1 ? "line" : "lines"} as done</CheckField>
        )}
      </Form>
    </Dialog>
  );
}

function RemoveCheck({ check, onClose }: { check: Check; onClose: () => void }) {
  const remove = useAction("removeCheck");
  const navigate = useNavigate();
  return (
    <Dialog title={`Remove this ${payWord(check.kind)}?`} onClose={onClose}>
      <Form submit={`Remove ${payWord(check.kind)}`} onSubmit={async () => { navigate("/income"); await remove.mutateAsync({ id: check.id }); }}>
        <p>The {longDate(check.date)} {payWord(check.kind)} and what you recorded on it will no longer appear. This cannot be undone in the app.</p>
      </Form>
    </Dialog>
  );
}

function OneOff({ checkId, line, onClose }: { checkId: number; line?: Line; onClose: () => void }) {
  const add = useAction("addOneOff");
  const update = useAction("updateOneOff");
  const [label, setLabel] = useState(line?.name ?? "");
  const [amount, setAmount] = useState(line ? formatAmount(line.plannedCents) : "");
  const save = async () => {
    const values = { label, amountCents: money(amount) };
    await (line ? update.mutateAsync({ id: line.id, ...values }) : add.mutateAsync({ checkId, ...values }));
    onClose();
  };
  return (
    <Dialog title={line ? "Edit one-off item" : "Add one-off item"} onClose={onClose}>
      <Form submit={line ? "Save" : "Add item"} onSubmit={save}>
        <TextField label="Name" required value={label} onChange={(e) => setLabel(e.target.value)} />
        <TextField label="Planned amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} hint="Applies to this one only. Use a minus sign for a credit." />
      </Form>
    </Dialog>
  );
}
