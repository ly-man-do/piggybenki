import type { Input, Output } from "@piggybenki/api";
import { addDays, addMonths, daysInMonth, formatAmount, formatPercent, INTERVAL_LABEL, isCheckCycle, PER_CHECK, parsePercent, weekdayOf, type BillStatus } from "@piggybenki/core";
import { CalendarCheck, CalendarDays, Check as CheckIcon, CircleCheck, CircleDashed, CircleMinus, Clock, List, Plus, Table2, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link, useSearchParams } from "react-router";
import { useAction, useCall } from "../client.ts";
import { Button, Check, Dialog, Empty, FieldRow, Fold, Form, LastFour, Loaded, NARROW, PageHead, Row, Rows, Section, Segments, SelectField, Stepper, TextField, useMedia, useNotify, Warning, WarnText } from "../components.tsx";
import { Card } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { RangePicker, useRange, type Range } from "../range.tsx";
import { cycleName, longDate, monthName, shortDate, shortMonth, useFormat } from "../session.tsx";
import { DAYS } from "./ScheduleFields.tsx";
import { money as readMoney } from "./CheckView.tsx";

type Data = Output<"listBills">;
type Bill = Data["bills"][number];
type Instance = Data["instances"][number];

export const STATUS: Record<BillStatus, { icon: LucideIcon; label: string }> = {
  upcoming: { icon: CircleDashed, label: "Upcoming" }, due: { icon: Clock, label: "Due" }, paid: { icon: CircleCheck, label: "Paid" },
  overdue: { icon: TriangleAlert, label: "Overdue" }, not_applicable: { icon: CircleMinus, label: "Not applicable" },
};
const amountText = (i: Instance) => { const cents = i.actualCents ?? i.expectedCents; return cents === null ? unknownAmount(i) : formatAmount(cents); };
/** A percentage has no amount until its month has a check. */
export const unknownAmount = (i: Instance) => (i.percentBp === null ? "Varies" : formatPercent(i.percentBp));

/** Saves a change to one bill and offers to undo it. */
function useInstanceEdit() {
  const update = useAction("updateBillInstance");
  const notify = useNotify();
  return async (i: Pick<Instance, "id" | "name">, change: Omit<Input<"updateBillInstance">, "id">, text: string) => {
    const { previous } = await update.mutateAsync({ id: i.id, ...change });
    notify({ text: `${i.name}: ${text}`, undo: () => update.mutateAsync({ id: i.id, ...previous }) });
  };
}

export function MarkPaid({ bill }: { bill: Instance }) {
  const edit = useInstanceEdit();
  const [asking, setAsking] = useState(false);
  const { today } = useFormat();
  const notify = useNotify();
  if (bill.status === "paid" || bill.status === "not_applicable") return null;
  const known = bill.actualCents !== null || bill.expectedCents !== null;
  return (
    <>
      <Button icon={CheckIcon} onClick={() => (known ? void edit(bill, { paidDate: today() }, "paid").catch((e: Error) => notify({ text: e.message, error: true })) : setAsking(true))}>Mark paid</Button>
      {asking && <EditInstance instance={bill} onClose={() => setAsking(false)} paying />}
    </>
  );
}

const VIEWS = [["grid", "Months", Table2], ["list", "List", List], ["calendar", "Calendar", CalendarDays]] as const;

export function Bills() {
  const [params, setParams] = useSearchParams();
  const narrow = useMedia(NARROW);
  const chosen = params.get("view");
  const view = VIEWS.some(([v]) => v === chosen) ? chosen! : narrow ? "list" : "grid";
  // The calendar has its own month control.
  const range = useRange(view === "calendar");
  const year = range.input.year;
  const query = useCall("listBills", range.input);
  const [editing, setEditing] = useState<Bill | "new" | null>(null);
  const opened = Number(params.get("open"));
  const set = (changes: Record<string, string | null>) => setParams((old) => {
    const next = new URLSearchParams(old);
    for (const [k, v] of Object.entries(changes)) if (v === null) next.delete(k); else next.set(k, v);
    return next;
  }, { replace: true });
  const open = (id: number) => set({ open: String(id) });

  return (
    <Loaded query={query}>
      {(d) => {
        const instance = d.instances.find((i) => i.id === opened);
        const years = d.years.length ? d.years : [year];
        return (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            <PageHead title="Bills">
              {d.bills.length > 0 && (
                <>
                  {view !== "calendar" && <RangePicker range={range} years={years} />}
                  <Segments label="View" className="max-md:order-1 max-md:w-full" value={view} options={VIEWS} onChange={(v) => set({ view: v, ...(view === "calendar" && v !== view && { year: null }) })} />
                </>
              )}
              <Button variant="primary" icon={Plus} onClick={() => setEditing("new")}>Add bill</Button>
            </PageHead>
            {!d.bills.length ? (
              <Empty icon={CalendarCheck} title="No bills yet" text="Add each recurring bill once. piggybenki lists every due date, and warns you when a check does not set aside enough.">
                <Button variant="primary" icon={Plus} onClick={() => setEditing("new")}>Add bill</Button>
              </Empty>
            ) : view === "grid" ? <MonthGrid data={d} range={range} onOpen={open} onEdit={setEditing} />
              : view === "list" ? <DueList data={d} range={range} onOpen={open} onEdit={setEditing} />
              : <Calendar data={d} year={year} years={years} picked={params.get("month") ?? params.get("start")} narrow={narrow} onPick={(m) => set({ month: m, year: m.slice(0, 4), span: null, start: null })} onOpen={open} />}
            {editing && <EditBill bill={editing === "new" ? null : editing} data={d} onClose={() => setEditing(null)} />}
            {instance && <EditInstance key={instance.id} instance={instance} data={d} onClose={() => set({ open: null })} />}
          </div>
        );
      }}
    </Loaded>
  );
}

const describe = (i: Instance) => `${i.name}, ${cycleName(i.cycle)}: ${STATUS[i.status].label}, ${amountText(i)}${i.warnings.map((w) => `. ${w.text}`).join("")}`;

function MonthGrid({ data, range, onOpen, onEdit }: { data: Data; range: Range; onOpen: (id: number) => void; onEdit: (b: Bill) => void }) {
  const { months } = range;
  const cells = Map.groupBy(data.instances, (i) => `${i.billId}:${i.cycle.slice(0, 7)}`);
  const accounts = new Map(data.accounts.map((a) => [a.id, a.label]));
  const due = new Set(data.instances.map((i) => i.billId));
  const shown = data.bills.filter((b) => due.has(b.id));
  const idle = data.bills.filter((b) => !due.has(b.id) && (!b.endDate || b.endDate >= `${range.start}-01`));
  const now = data.today.slice(0, 7);
  const scroller = useRef<HTMLDivElement>(null);
  // Opens at the current month, with a few earlier ones in view.
  useEffect(() => {
    const column = scroller.current?.querySelector<HTMLElement>("th.next");
    if (column) scroller.current!.scrollLeft = column.offsetLeft - Math.min(480, scroller.current!.clientWidth - column.offsetWidth);
  }, [range.start, range.span]);
  const onKey = (e: KeyboardEvent<HTMLTableElement>) => {
    const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[e.key];
    const from = (e.target as HTMLElement).closest<HTMLElement>("[data-cell]")?.dataset.cell?.split(":").map(Number);
    if (!step || !from) return;
    e.preventDefault();
    // A month can hold several bills when there is one for every check.
    const beside = step[0] === 0 ? null : (e.target as HTMLElement)[step[0]! > 0 ? "nextElementSibling" : "previousElementSibling"];
    if (beside instanceof HTMLElement) return beside.focus();
    for (let r = from[0]! + step[0]!, c = from[1]! + step[1]!; r >= 0 && c >= 0 && r < shown.length && c < months.length; r += step[0]!, c += step[1]!) {
      const next = e.currentTarget.querySelector<HTMLElement>(`[data-cell="${r}:${c}"]`);
      if (next) return next.focus();
    }
  };
  return (
    <>
    {shown.length > 0 && <div className="sheet-scroll" ref={scroller}>
      <table className="sheet bills" onKeyDown={onKey}>
        <thead><tr><th scope="col" className="corner">Bill</th>{months.map((m) => <th key={m} scope="col" className={m === now ? "next" : undefined}><span className="block px-3 py-2.5">{shortMonth(m)}{range.crossesYears && ` ${m.slice(0, 4)}`}</span></th>)}</tr></thead>
        <tbody>
          {shown.map((b, r) => (
            <tr key={b.id}>
              <th scope="row">
                <button type="button" className="name-link" onClick={() => onEdit(b)}>{b.name}</button>
                <span className="sub">{[b.percentBp !== null && `${formatPercent(b.percentBp)} of ${b.intervalMonths === PER_CHECK ? "each check" : "checks"}`, b.intervalMonths === PER_CHECK && b.percentBp === null && "Per check", b.intervalMonths === PER_CHECK && data.sources.length > 1 && data.sources.find((x) => x.id === b.incomeSourceId)?.name, b.autopay && "Autopay", accounts.get(b.accountId ?? 0)].filter(Boolean).join(", ") || INTERVAL_LABEL[b.intervalMonths]}</span>
              </th>
              {months.map((m, c) => {
                return (
                  <td key={m}>{(cells.get(`${b.id}:${m}`) ?? []).map((i) => {
                    const { icon: Icon } = STATUS[i.status];
                    return <button key={i.id} type="button" className={`bill-cell ${i.status}`} data-cell={`${r}:${c}`} onClick={() => onOpen(i.id)} aria-label={describe(i)} title={[STATUS[i.status].label, ...i.warnings.map((w) => w.text)].join(". ")}>
                      <span><Icon aria-hidden size={13} />{i.status === "not_applicable" ? "N/A" : amountText(i)}</span>
                      {i.status !== "not_applicable" && <span className="text-xs font-normal">{i.warnings.length > 0 && <TriangleAlert className="text-warning" aria-hidden size={12} />}{shortDate(i.paidDate ?? i.dueDate)}</span>}
                    </button>;
                  })}</td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>}
    {idle.length > 0 && <p className="text-xs text-muted-foreground">Nothing due in {range.label}: {idle.map((b, i) => <span key={b.id}>{i > 0 && ", "}<button type="button" className="link font-normal" onClick={() => onEdit(b)}>{b.name}</button></span>)}</p>}
    </>
  );
}

const STATE_COLOR: Record<BillStatus, string> = {
  upcoming: "text-muted-foreground", due: "font-medium", paid: "text-success", overdue: "font-medium text-destructive", not_applicable: "text-muted-foreground",
};

/** Bills by due date. Without `onOpen`, names link to the bill on the Bills page, and warnings are left to that page. */
export function BillRows({ list, onOpen }: { list: Instance[]; onOpen?: (id: number) => void }) {
  const { money } = useFormat();
  return (
    <ul className="divide-y empty:hidden">
      {list.map((i) => {
        const { icon: Icon, label } = STATUS[i.status];
        const cents = i.actualCents ?? i.expectedCents;
        return (
          <li key={i.id} className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-2 md:grid-cols-[7rem_minmax(0,1fr)_auto_7rem]">
            <span className={cn("flex items-center gap-1.5 max-md:row-start-2", STATE_COLOR[i.status])}><Icon aria-hidden className="size-4 shrink-0" />{label}</span>
            <span>
              {onOpen ? <button type="button" className="name-link" onClick={() => onOpen(i.id)}>{i.name}</button> : <Link className="name-link" to={`/bills?year=${i.cycle.slice(0, 4)}&open=${i.id}`}>{i.name}</Link>}
              {" "}<span className="text-muted-foreground">{shortDate(i.dueDate)}{i.autopay && ", autopay"}</span>
              {onOpen && i.warnings.map((w) => <WarnText key={w.kind}>{w.text}</WarnText>)}
            </span>
            <span className="text-right tabular-nums">{i.status === "not_applicable" ? "" : cents === null ? unknownAmount(i) : money(cents)}</span>
            <span className="justify-self-end"><MarkPaid bill={i} /></span>
          </li>
        );
      })}
    </ul>
  );
}

function DueList({ data, range, onOpen, onEdit }: { data: Data; range: Range; onOpen: (id: number) => void; onEdit: (b: Bill) => void }) {
  const [showPaid, setShowPaid] = useState(false);
  const rows = data.instances.filter((i) => showPaid || (i.status !== "paid" && i.status !== "not_applicable"));
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
      <Check checked={showPaid} onChange={setShowPaid}>Show paid and not applicable</Check>
      {!rows.length && <p className="text-muted-foreground">Nothing is waiting to be paid in {range.label}.</p>}
      {[...Map.groupBy(rows, (i) => i.dueDate.slice(0, 7))].map(([month, list]) => <Section key={month} title={monthName(month)} flush><BillRows list={list} onOpen={onOpen} /></Section>)}
      <Fold summary={`All bills (${data.bills.length})`}>
        <Card className="py-0"><Rows>{data.bills.map((b) => <Row key={b.id}><button type="button" className="name-link" onClick={() => onEdit(b)}>{b.name}</button> <span className="text-muted-foreground">{[INTERVAL_LABEL[b.intervalMonths], b.percentBp !== null && `${formatPercent(b.percentBp)} of checks`, billAccount(b), b.endDate && `ends ${longDate(b.endDate)}`].filter(Boolean).join(", ")}</span></Row>)}</Rows></Card>
      </Fold>
    </div>
  );
}

function Calendar({ data, year, years, picked, narrow, onPick, onOpen }: {
  data: Data; year: number; years: number[]; picked: string | null; narrow: boolean; onPick: (month: string) => void; onOpen: (id: number) => void;
}) {
  const start = data.today.startsWith(String(year)) ? data.today.slice(0, 7) : `${year}-01`;
  const month = picked && /^\d{4}-(0[1-9]|1[0-2])$/.test(picked) && picked.startsWith(String(year)) ? picked : start;
  const first = `${month}-01`;
  const days = daysInMonth(Number(month.slice(0, 4)), Number(month.slice(5)));
  const byDay = Map.groupBy(data.instances, (i) => i.dueDate);
  const step = (n: number) => onPick(addMonths(first, n).slice(0, 7));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Stepper unit="month" atStart={month <= `${years[0]}-01`} atEnd={month >= `${years.at(-1)}-12`} onStep={step}><h2 className="min-w-36 text-center">{monthName(month)}</h2></Stepper>
      <Card className="overflow-x-auto py-0">
        <table className="calendar">
          <thead><tr>{DAYS.map((d) => <th key={d} scope="col"><abbr title={d}>{d.slice(0, 3)}</abbr></th>)}</tr></thead>
          <tbody>
            {Array.from({ length: Math.ceil((weekdayOf(first) + days) / 7) }, (_, w) => (
              <tr key={w}>
                {DAYS.map((name, d) => {
                  const date = addDays(first, w * 7 + d - weekdayOf(first));
                  if (!date.startsWith(month)) return <td key={name} className="outside" />;
                  return (
                    <td key={name} className={date === data.today ? "today" : undefined}>
                      <span className="date">{Number(date.slice(8))}{date === data.today && <span className="sr-only">, today</span>}</span>
                      {(byDay.get(date) ?? []).map((i) => {
                        const { icon: Icon } = STATUS[i.status];
                        return <button key={i.id} type="button" className={`entry ${i.status}`} aria-label={describe(i)} title={STATUS[i.status].label} onClick={() => onOpen(i.id)}><Icon aria-hidden size={12} /><span>{i.name}</span></button>;
                      })}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {narrow && <Card className="py-0 empty:hidden"><BillRows list={data.instances.filter((i) => i.dueDate.startsWith(month))} onOpen={onOpen} /></Card>}
    </div>
  );
}

/** The account with the company, such as "Family plan ending 1234". */
const billAccount = (b: Bill) => [b.accountNickname, b.accountLast4 && `${b.accountNickname ? "ending" : "account ending"} ${b.accountLast4}`].filter(Boolean).join(" ");

function EditInstance({ instance: i, data, onClose, paying = false }: { instance: Instance; data?: Data; onClose: () => void; paying?: boolean }) {
  const bill = data?.bills.find((b) => b.id === i.billId);
  const from = data?.accounts.find((a) => a.id === bill?.accountId)?.label;
  const details = bill ? [["Account with the company", billAccount(bill)], ["Paid from", from], ["Autopay", bill.autopay ? "Yes" : ""]].filter(([, v]) => v) : [];
  const edit = useInstanceEdit();
  const { today } = useFormat();
  const [amount, setAmount] = useState(i.actualCents === null ? "" : formatAmount(i.actualCents));
  const [dueDate, setDue] = useState(i.dueDate);
  const [paidDate, setPaid] = useState(i.paidDate ?? (paying ? today() : ""));
  const [notApplicable, setNA] = useState(i.notApplicable);
  const save = async () => {
    await edit(i, { dueDate, notApplicable, paidDate: notApplicable ? null : paidDate || null, actualCents: amount.trim() ? readMoney(amount) : null }, "saved");
    onClose();
  };
  return (
    <Dialog title={`${i.name}, ${cycleName(i.cycle)}`} onClose={onClose}>
      <Form submit="Save" onSubmit={save}>
        {details.length > 0 && <dl className="flex flex-wrap gap-x-6 gap-y-1">{details.map(([k, v]) => <div key={k} className="flex gap-1.5"><dt className="text-muted-foreground">{k}</dt><dd>{v}</dd></div>)}</dl>}
        {i.warnings.map((w) => <Warning key={w.kind}>{w.text}</Warning>)}
        <TextField label="Amount" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} disabled={notApplicable}
          placeholder={i.expectedCents === null ? unknownAmount(i) : formatAmount(i.expectedCents)}
          hint={i.percentBp !== null ? (i.expectedCents === null ? "There are no checks to take a percent of yet." : `${formatPercent(i.percentBp)} of ${isCheckCycle(i.cycle) ? "this check" : "your checks"}. Leave empty to use it.`) : i.expectedCents === null ? "This bill varies." : "Leave empty to use the expected amount."} />
        <FieldRow>
          <TextField label="Due" type="date" required value={dueDate} onChange={(e) => setDue(e.target.value)} />
          <TextField label="Paid on" type="date" value={paidDate} onChange={(e) => setPaid(e.target.value)} disabled={notApplicable} />
        </FieldRow>
        {!paidDate && !notApplicable && <div><Button icon={CheckIcon} onClick={() => setPaid(today())}>Paid today</Button></div>}
        <Check checked={notApplicable} onChange={(checked) => setNA(checked)}>Not applicable this time</Check>
      </Form>
    </Dialog>
  );
}

function EditBill({ bill, data, onClose }: { bill: Bill | null; data: Data; onClose: () => void }) {
  const save = useAction("saveBill");
  const remove = useAction("removeBill");
  const notify = useNotify();
  const { today } = useFormat();
  const [f, setF] = useState({
    name: bill?.name ?? "", category: bill?.category ?? "", notes: bill?.notes ?? "", intervalMonths: bill?.intervalMonths ?? 1,
    firstDue: bill?.firstDue ?? today(), lastDay: bill?.dueDay === 31, endDate: bill?.endDate ?? "",
    autopay: bill?.autopay ?? false, autoMark: bill?.autoMark ?? false, accountId: bill?.accountId ?? null, expenseId: bill?.expenseId ?? null,
    incomeSourceId: bill?.incomeSourceId ?? null, accountNickname: bill?.accountNickname ?? "", accountLast4: bill?.accountLast4 ?? "",
  });
  const [kind, setKind] = useState<"fixed" | "percent" | "varies">(!bill || bill.expectedCents !== null ? "fixed" : bill.percentBp !== null ? "percent" : "varies");
  const [amount, setAmount] = useState(bill?.expectedCents != null ? formatAmount(bill.expectedCents) : "");
  const [percent, setPercent] = useState(bill?.percentBp != null ? String(bill.percentBp / 100) : "");
  const perCheck = f.intervalMonths === PER_CHECK;
  const monthEnd = !perCheck && f.firstDue !== "" && addDays(f.firstDue, 1).endsWith("-01");
  const submit = async () => {
    const { lastDay, endDate, ...rest } = f;
    const percentBp = kind === "percent" ? parsePercent(percent) : null;
    if (kind === "percent" && !percentBp) throw new Error("Enter a percent above 0 and up to 100.");
    await save.mutateAsync({
      ...rest, id: bill?.id ?? null, endDate: endDate || null, expectedCents: kind === "fixed" ? readMoney(amount) : null, percentBp,
      dueDay: monthEnd && lastDay ? 31 : bill && bill.firstDue === f.firstDue && !(bill.dueDay === 31 && !lastDay) ? bill.dueDay : Number(f.firstDue.slice(8)),
    });
    onClose();
  };
  const id = (v: string) => (v ? Number(v) : null);
  return (
    <Dialog title={bill ? `Edit ${bill.name}` : "Add bill"} onClose={onClose}>
      <Form submit={bill ? "Save" : "Add bill"} onSubmit={submit} extra={bill && (
        <Button variant="danger" onClick={() => remove.mutateAsync({ id: bill.id }).then(onClose, (e: Error) => notify({ text: e.message, error: true }))}>Remove</Button>
      )}>
        <TextField label="Name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        <FieldRow>
          <SelectField label="Amount type" value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="fixed">Fixed amount</option><option value="percent">Percent of checks</option><option value="varies">Varies</option>
          </SelectField>
          {kind === "fixed" && <TextField label="Expected amount" inputMode="decimal" required value={amount} onChange={(e) => setAmount(e.target.value)} />}
          {kind === "percent" && <TextField label="Percent" inputMode="decimal" required placeholder="10" value={percent} onChange={(e) => setPercent(e.target.value)} />}
        </FieldRow>
        <FieldRow>
          <SelectField label="Frequency" value={f.intervalMonths} onChange={(e) => setF({ ...f, intervalMonths: Number(e.target.value) })}>
            {Object.entries(INTERVAL_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </SelectField>
          <TextField label={perCheck ? "Starting" : "First due date"} type="date" required value={f.firstDue} onChange={(e) => setF({ ...f, firstDue: e.target.value })} />
        </FieldRow>
        {(perCheck || kind === "percent") && data.sources.length > 1 && (
          <SelectField label="Income" value={f.incomeSourceId ?? (perCheck ? data.sources.find((s) => s.isPrimary)?.id : null) ?? ""} onChange={(e) => setF({ ...f, incomeSourceId: id(e.target.value) })}>
            {!perCheck && <option value="">All income</option>}{data.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </SelectField>
        )}
        {perCheck && <p className="text-xs text-muted-foreground">{kind === "percent" ? "Takes the percent from the take-home amount of each check, due the day you are paid." : "One bill for each check, due the day you are paid."}</p>}
        {kind === "percent" && !perCheck && <p className="text-xs text-muted-foreground">{f.intervalMonths === 1 ? "Counts the take-home amount of every check dated in the month the bill is due." : "Counts the take-home amount of every check since the month after the last bill, through the month this one is due."}</p>}
        {monthEnd && <Check checked={f.lastDay} onChange={(checked) => setF({ ...f, lastDay: checked })}>Due on the last day of every month</Check>}
        <SelectField label="Paid from" value={f.accountId ?? ""} onChange={(e) => setF({ ...f, accountId: id(e.target.value) })} hint="Add accounts in Settings.">
          <option value="">Not set</option>{data.accounts.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </SelectField>
        <Check checked={f.autopay} onChange={(checked) => setF({ ...f, autopay: checked })}>Paid automatically</Check>
        {f.autopay && <Check checked={f.autoMark} onChange={(checked) => setF({ ...f, autoMark: checked })}>Mark it paid on the due date without asking me</Check>}
        <SelectField label="Budget expense" value={f.expenseId ?? ""} onChange={(e) => setF({ ...f, expenseId: id(e.target.value) })} hint="Where your checks set money aside for this bill. piggybenki warns you when it is not enough.">
          <option value="">No expense</option>{data.expenses.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </SelectField>
        <Fold summary="Your account with this company (optional)" open={Boolean(bill?.accountNickname || bill?.accountLast4)}>
          <FieldRow>
            <TextField label="Nickname with the company" placeholder="Family plan" value={f.accountNickname} onChange={(e) => setF({ ...f, accountNickname: e.target.value })} />
            <LastFour label="Last 4 with the company" value={f.accountLast4} onChange={(accountLast4) => setF({ ...f, accountLast4 })} />
          </FieldRow>
        </Fold>
        <FieldRow>
          <TextField label="Ends (optional)" type="date" value={f.endDate} onChange={(e) => setF({ ...f, endDate: e.target.value })} />
          <TextField label="Category (optional)" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} />
        </FieldRow>
        <TextField label="Notes (optional)" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} />
        {bill && <p className="text-xs text-muted-foreground">Changes apply to unpaid bills from today on. Earlier and paid ones keep what they had.</p>}
      </Form>
    </Dialog>
  );
}
