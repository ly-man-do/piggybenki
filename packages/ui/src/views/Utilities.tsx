import type { Output } from "@piggybenki/api";
import { DEFAULT_UNIT, formatAmount, SERVICES, UNITS, type Service, type Unit } from "@piggybenki/core";
import { Plus, RefreshCw, Trash2, Zap } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useAction, useCall } from "../client.ts";
import { Button, Dialog, Empty, Field, FieldRow, Form, IconButton, Loaded, PageHead, Row, Rows, Section, SelectField, TextField, useNotify, Warning } from "../components.tsx";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { longDate, shortDate, useFormat } from "../session.tsx";
import { money as readMoney } from "./CheckView.tsx";
import { UtilityCharts } from "./UtilityCharts.tsx";

export type UtilityData = Output<"listUtilities">;
export type Statement = UtilityData["statements"][number];
type Provider = UtilityData["providers"][number];
export const SERVICE_LABEL: Record<Service, string> = { power: "Power", gas: "Gas", water: "Water", trash: "Trash", internet: "Internet", custom: "Other" };

export default function Utilities() {
  const query = useCall("listUtilities", {});
  const refresh = useAction("refreshWeather");
  const notify = useNotify();
  const { money } = useFormat();
  const [open, setOpen] = useState<{ statement: Statement | null } | { provider: Provider | null } | null>(null);
  const [all, setAll] = useState(false);
  const done = () => setOpen(null);
  return (
    <Loaded query={query}>
      {(d) => {
        const names = new Map(d.providers.map((p) => [p.id, p.name]));
        const shown = all ? d.statements : d.statements.slice(0, 12);
        return (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
            <PageHead title="Utilities"><Button variant="primary" icon={Plus} onClick={() => setOpen(d.providers.length ? { statement: null } : { provider: null })}>{d.providers.length ? "Add statement" : "Add provider"}</Button></PageHead>
            {d.weather === "no_address" && <Warning>Add your home city to compare usage with the weather. <Link className="link" to="/profile">Add address</Link></Warning>}
            {d.weather === "not_located" && (
              <Warning action={
                <Button icon={RefreshCw} disabled={refresh.isPending} onClick={async () => {
                  const { located } = await refresh.mutateAsync({});
                  notify(located ? { text: "Weather updated" } : { text: "That place was not found, or the weather service could not be reached. Check the city and state in your profile.", error: true });
                }}>{refresh.isPending ? "Loading" : "Load weather"}</Button>
              }>Weather has not loaded for your address yet.</Warning>
            )}
            {!d.providers.length ? (
              <Empty icon={Zap} title="No utilities yet" text="Add a provider such as your power company, then enter its statements to see cost and usage over time.">
                <Button variant="primary" icon={Plus} onClick={() => setOpen({ provider: null })}>Add provider</Button></Empty>
            ) : (
              <>
                <UtilityCharts data={d} />
                <Section title="Statements" hint={d.statements.length ? undefined : "No statements yet."} flush>
                  {d.statements.length > 0 && (
                    <Table className="ledger">
                        <TableHeader><TableRow><TableHead scope="col">Provider</TableHead><TableHead scope="col">Service period</TableHead><TableHead scope="col">Due</TableHead><TableHead scope="col">Usage</TableHead><TableHead scope="col">Total</TableHead></TableRow></TableHeader>
                        <TableBody>
                          {shown.map((s) => (
                            <TableRow key={s.id}>
                              <TableHead scope="row"><button type="button" className="name-link" onClick={() => setOpen({ statement: s })}>{names.get(s.providerId)}</button>{s.onBill && <span className="sub">Added to its bill</span>}</TableHead>
                              <TableCell>{shortDate(s.period.start)} to {longDate(s.period.end)}{!s.period.entered && <span className="sub">Estimated dates</span>}</TableCell>
                              <TableCell>{s.dueDate ? shortDate(s.dueDate) : ""}</TableCell>
                              <TableCell>{s.lines.filter((l) => l.usage !== null).map((l) => <span key={l.service + l.label} className="block">{l.usage!.toLocaleString()} {l.unit}</span>)}</TableCell>
                              <TableCell>{money(s.totalCents)}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                  )}
                  {d.statements.length > shown.length && <div className="border-t p-3"><Button onClick={() => setAll(true)}>Show all {d.statements.length}</Button></div>}
                </Section>
                <Section title="Providers" action={<Button icon={Plus} onClick={() => setOpen({ provider: null })}>Add provider</Button>} flush>
                  <Rows>
                    {d.providers.map((p) => <Row key={p.id}><button type="button" className="name-link" onClick={() => setOpen({ provider: p })}>{p.name}</button> <span className="text-muted-foreground">{p.billId ? `fills the ${d.bills.find((b) => b.id === p.billId)?.name} bill` : "not linked to a bill"}</span></Row>)}
                  </Rows>
                </Section>
                {d.daily.length > 0 && <p className="text-xs text-muted-foreground">Weather data by <a className="link" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Open-Meteo.com</a>, licensed under <a className="link" href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. Temperatures are modeled for your area, not measured at your house.</p>}
              </>
            )}
            {open && "statement" in open && <EditStatement statement={open.statement} data={d} onClose={done} />}
            {open && "provider" in open && <EditProvider provider={open.provider} data={d} onClose={done} />}
          </div>
        );
      }}
    </Loaded>
  );
}

function EditProvider({ provider, data, onClose }: { provider: Provider | null; data: UtilityData; onClose: () => void }) {
  const save = useAction("saveProvider");
  const remove = useAction("removeProvider");
  const notify = useNotify();
  const [name, setName] = useState(provider?.name ?? "");
  const [billId, setBill] = useState(provider?.billId ?? null);
  return (
    <Dialog title={provider ? `Edit ${provider.name}` : "Add provider"} onClose={onClose}>
      <Form submit={provider ? "Save" : "Add provider"} onSubmit={async () => { await save.mutateAsync({ id: provider?.id ?? null, name, billId }); onClose(); }}
        extra={provider && <Button variant="danger" onClick={() => remove.mutateAsync({ id: provider.id }).then(onClose, (e: Error) => notify({ text: e.message, error: true }))}>Remove</Button>}>
        <TextField label="Name" required placeholder="City Power" value={name} onChange={(e) => setName(e.target.value)} />
        <SelectField label="Linked bill" value={billId ?? ""} onChange={(e) => setBill(e.target.value ? Number(e.target.value) : null)} hint="Each statement fills in that month's amount and due date on the bill.">
          <option value="">Not linked</option>{data.bills.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </SelectField>
      </Form>
    </Dialog>
  );
}

interface LineText { service: Service; label: string; cost: string; usage: string; unit: Unit | "" }
const blank = (service: Service): LineText => ({ service, label: "", cost: "", usage: "", unit: DEFAULT_UNIT[service] ?? "" });

function EditStatement({ statement: s, data, onClose }: { statement: Statement | null; data: UtilityData; onClose: () => void }) {
  const save = useAction("saveStatement");
  const remove = useAction("removeStatement");
  const { today } = useFormat();
  const [providerId, setProvider] = useState(s?.providerId ?? data.providers[0]!.id);
  const [dates, setDates] = useState({ statementDate: s ? (s.statementDate ?? "") : today(), dueDate: s?.dueDate ?? "", periodStart: s?.periodStart ?? "", periodEnd: s?.periodEnd ?? "" });
  const [total, setTotal] = useState(s ? formatAmount(s.totalCents) : "");
  // A new statement starts with the services on the provider's last one.
  const template = (id: number): LineText[] => {
    const last = data.statements.find((x) => x.providerId === id);
    return last ? last.lines.map((l) => ({ ...blank(l.service), label: l.label, unit: l.unit ?? DEFAULT_UNIT[l.service] ?? "" })) : [blank("power")];
  };
  const [lines, setLines] = useState<LineText[]>(s
    ? s.lines.map((l) => ({ service: l.service, label: l.label, cost: l.costCents === null ? "" : formatAmount(l.costCents), usage: l.usage === null ? "" : String(l.usage), unit: l.unit ?? DEFAULT_UNIT[l.service] ?? "" }))
    : template(providerId));
  const setLine = (i: number, change: Partial<LineText>) => setLines(lines.map((l, n) => (n === i ? { ...l, ...change } : l)));
  const submit = async () => {
    const d = Object.fromEntries(Object.entries(dates).map(([k, v]) => [k, v || null])) as Record<keyof typeof dates, string | null>;
    await save.mutateAsync({
      id: s?.id ?? null, providerId, ...d, totalCents: readMoney(total),
      lines: lines.map((l) => {
        const usage = l.usage.trim() ? Number(l.usage.replaceAll(",", "")) : null;
        if (usage !== null && !Number.isFinite(usage)) throw new Error("Enter usage as a number, such as 764.");
        return { service: l.service, label: l.label, usage, unit: l.unit || null, costCents: lines.length > 1 && l.cost.trim() ? readMoney(l.cost) : null };
      }),
    });
    onClose();
  };
  const date = (key: keyof typeof dates, label: string) => <TextField label={label} type="date" value={dates[key]} onChange={(e) => setDates({ ...dates, [key]: e.target.value })} />;
  return (
    <Dialog title={s ? "Edit statement" : "Add statement"} onClose={onClose}>
      <Form submit={s ? "Save" : "Add statement"} onSubmit={submit} extra={s && <Button variant="danger" onClick={() => void remove.mutateAsync({ id: s.id }).then(onClose)}>Remove</Button>}>
        <SelectField label="Provider" value={providerId} onChange={(e) => { const id = Number(e.target.value); setProvider(id); if (!s) setLines(template(id)); }}>
          {data.providers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </SelectField>
        <FieldRow>{date("statementDate", "Statement date")}{date("dueDate", "Due date")}</FieldRow>
        <FieldRow>{date("periodStart", "Service from (optional)")}{date("periodEnd", "Service to (optional)")}</FieldRow>
        <TextField label="Total" inputMode="decimal" required value={total} onChange={(e) => setTotal(e.target.value)} />
        {lines.map((l, i) => (
          <fieldset key={i} className="grid min-w-0 gap-3 rounded-lg border p-3">
            <legend className="px-1 font-medium">{SERVICE_LABEL[l.service]}</legend>
            <FieldRow>
              <SelectField label="Service" value={l.service} onChange={(e) => { const service = e.target.value as Service; setLine(i, { service, unit: DEFAULT_UNIT[service] ?? "" }); }}>
                {SERVICES.map((x) => <option key={x} value={x}>{SERVICE_LABEL[x]}</option>)}
              </SelectField>
              {lines.length > 1 && <TextField label="Cost (optional)" inputMode="decimal" value={l.cost} onChange={(e) => setLine(i, { cost: e.target.value })} />}
              <Field label="Usage (optional)">
                {(id) => (
                  <div className="flex gap-2">
                    <Input id={id} inputMode="decimal" value={l.usage} onChange={(e) => setLine(i, { usage: e.target.value })} />
                    <NativeSelect aria-label="Unit" className="shrink-0" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value as Unit })}><option value="">Unit</option>{UNITS.map((u) => <option key={u}>{u}</option>)}</NativeSelect>
                  </div>
                )}
              </Field>
            </FieldRow>
            {l.service === "custom" && <TextField label="Service name" value={l.label} onChange={(e) => setLine(i, { label: e.target.value })} />}
            {lines.length > 1 && <IconButton icon={Trash2} label={`Remove ${SERVICE_LABEL[l.service]}`} onClick={() => setLines(lines.filter((_, n) => n !== i))} />}
          </fieldset>
        ))}
        <div><Button icon={Plus} onClick={() => setLines([...lines, blank(SERVICES.find((x) => !lines.some((l) => l.service === x)) ?? "custom")])}>Add another service</Button></div>
        {lines.length > 1 && <p className="text-xs text-muted-foreground">If the statement gives one total for these services, leave the costs empty.</p>}
      </Form>
    </Dialog>
  );
}
