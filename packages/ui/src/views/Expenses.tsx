import type { Output } from "@piggybenki/api";
import { ArrowDown, ArrowUp, Plus, Receipt, TriangleAlert } from "lucide-react";
import { Fragment, useState } from "react";
import { Link } from "react-router";
import { useAction, useCall } from "../client.ts";
import { Button, Dialog, Empty, FieldRow, Fold, Form, IconButton, Loaded, PageHead, Row, Rows, TextField, useNotify, Warning } from "../components.tsx";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { longDate, useFormat } from "../session.tsx";
import { AmountFields, useAmount, useDescribeAmount } from "./amount.tsx";

type Item = Output<"listExpenses">["items"][number];
const COLUMNS = [["perCheck", "Per check"], ["perMonth", "Monthly"], ["perHalfYear", "6 months"], ["perYear", "Yearly"]] as const;

export function Expenses() {
  const query = useCall("listExpenses", {});
  const { amount } = useFormat();
  const describe = useDescribeAmount();
  const reorder = useAction("reorderExpenses");
  const keep = useAction("keepExpenseAmount");
  const notify = useNotify();
  const [adding, setAdding] = useState(false);

  return (
    <Loaded query={query}>
      {({ items, totals }) => {
        const live = items.filter((i) => i.state !== "ended");
        const ended = items.filter((i) => i.state === "ended");
        // An income with no schedule has no monthly amount to compare with.
        const steady = totals.filter((t) => t.checksPerYear > 0);
        const sum = (of: "planned" | "income") => Object.fromEntries(COLUMNS.map(([k]) => [k, steady.reduce((n, t) => n + t[of][k], 0)])) as (typeof totals)[number]["planned"];
        const groups = steady.length > 1 ? [...steady, { id: 0, name: "all income", planned: sum("planned"), income: sum("income") }] : steady;
        // Checks from different incomes come at different times, so a total for each check means nothing.
        const cell = (id: number, k: string, cents: number) => (id === 0 && k === "perCheck" ? "" : amount(cents));
        const review = live.filter((i) => i.needsReview);
        const move = (item: Item, by: number) => {
          const ids = live.map((i) => i.id);
          const at = ids.indexOf(item.id);
          ids.splice(at + by, 0, ...ids.splice(at, 1));
          reorder.mutate({ ids: [...ids, ...ended.map((i) => i.id)] }, { onError: (e) => notify({ text: e.message, error: true }) });
        };
        return (
          <div className="grid max-w-5xl grid-cols-[minmax(0,1fr)] gap-4">
            <PageHead title="Budget"><Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Add expense</Button></PageHead>
            {!steady.length && items.length > 0 && (
              <Warning>piggybenki needs an income with a schedule to work out these amounts. <Link className="link" to="/income">Add income</Link></Warning>
            )}
            {review.length > 0 && (
              <Warning>
                <p>Your pay schedule changed. Amounts entered per check stay as they are, so check that these are still right.</p>
                <ul className="mt-2 grid gap-2">
                  {review.map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center gap-2"><Link className="link" to={`/budget/${i.id}`}>{i.name}</Link> {describe(i.amount)} <Button onClick={() => keep.mutate({ id: i.id })}>Keep amount</Button></li>
                  ))}
                </ul>
              </Warning>
            )}
            {!items.length ? (
              <Empty icon={Receipt} title="No budget yet" text="Add an expense for each thing you set money aside for. Enter each amount once, at whatever frequency you pay it. piggybenki works out what each check sets aside.">
                <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Add expense</Button>
              </Empty>
            ) : (
              <Card className="py-0">
                <Table className="ledger">
                  <TableHeader><TableRow><TableHead scope="col">Expense</TableHead>{COLUMNS.map(([k, label]) => <TableHead key={k} scope="col">{label}</TableHead>)}<TableHead scope="col"><span className="sr-only">Order</span></TableHead></TableRow></TableHeader>
                  <TableBody>
                    {live.map((i, index) => (
                      <TableRow key={i.id}>
                        <TableHead scope="row">
                          <Link className="name-link" to={`/budget/${i.id}`}>{i.name}</Link>
                          <span className="sub">
                            {[describe(i.amount, i.allIncome), i.category, i.state === "upcoming" && `starts ${longDate(i.startDate)}`, i.endDate && `ends ${longDate(i.endDate)}`,
                              i.next && `${describe(i.next.amount, i.next.allIncome)} from ${longDate(i.next.effectiveDate)}`,
                              i.incomeSourceId && `from ${totals.find((t) => t.id === i.incomeSourceId)?.name}`].filter(Boolean).join(", ")}
                          </span>
                        </TableHead>
                        {COLUMNS.map(([k]) => <TableCell key={k}>{i.equivalents?.[k] != null ? amount(i.equivalents[k]!) : ""}</TableCell>)}
                        <TableCell className="w-px px-1.5!">
                          <IconButton icon={ArrowUp} label={`Move ${i.name} up`} disabled={index === 0} onClick={() => move(i, -1)} />
                          <IconButton icon={ArrowDown} label={`Move ${i.name} down`} disabled={index === live.length - 1} onClick={() => move(i, 1)} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                  <TableFooter>
                    {groups.map((t) => (
                      <Fragment key={t.id}>
                        <TableRow><TableHead scope="row">Planned{groups.length > 1 && ` from ${t.name}`}</TableHead>{COLUMNS.map(([k]) => <TableCell key={k}>{cell(t.id, k, t.planned[k])}</TableCell>)}<TableCell /></TableRow>
                        <TableRow><TableHead scope="row">{t.id === 0 ? "All income" : <>Income{groups.length > 1 && ` from ${t.name}`}</>}</TableHead>{COLUMNS.map(([k]) => <TableCell key={k}>{cell(t.id, k, t.income[k])}</TableCell>)}<TableCell /></TableRow>
                        <TableRow className="font-semibold">
                          <TableHead scope="row" className="font-semibold">Remainder</TableHead>
                          {COLUMNS.map(([k]) => {
                            const left = t.income[k] - t.planned[k];
                            return <TableCell key={k} className={left < 0 ? "text-destructive" : undefined}>{left < 0 && !(t.id === 0 && k === "perCheck") && <TriangleAlert className="mr-1.5 inline size-3.5 align-[-2px]" aria-label="Over income" />}{cell(t.id, k, left)}</TableCell>;
                          })}
                          <TableCell />
                        </TableRow>
                      </Fragment>
                    ))}
                  </TableFooter>
                </Table>
              </Card>
            )}
            {ended.length > 0 && (
              <Fold summary={`Ended expenses (${ended.length})`}>
                <Card className="py-0"><Rows>{ended.map((i) => <Row key={i.id}><Link className="name-link" to={`/budget/${i.id}`}>{i.name}</Link> <span className="text-muted-foreground">ended {longDate(i.endDate!)}</span></Row>)}</Rows></Card>
              </Fold>
            )}
            {adding && <AddExpense categories={[...new Set(items.map((i) => i.category).filter(Boolean))]} onClose={() => setAdding(false)} />}
          </div>
        );
      }}
    </Loaded>
  );
}

function AddExpense({ categories, onClose }: { categories: string[]; onClose: () => void }) {
  const create = useAction("createExpense");
  const { today } = useFormat();
  const amount = useAmount();
  const [fields, setFields] = useState({ name: "", category: "", notes: "", startDate: today(), endDate: "" });
  return (
    <Dialog title="Add expense" onClose={onClose}>
      <Form submit="Add expense" onSubmit={async () => { await create.mutateAsync({ ...fields, endDate: fields.endDate || null, ...amount.read() }); onClose(); }}>
        <TextField label="Name" required value={fields.name} onChange={(e) => setFields({ ...fields, name: e.target.value })} />
        <AmountFields state={amount} />
        <DetailFields fields={fields} setFields={setFields} categories={categories} />
      </Form>
    </Dialog>
  );
}

export interface Details { name: string; category: string; notes: string; startDate: string; endDate: string }
export function DetailFields({ fields, setFields, categories = [] }: { fields: Details; setFields: (f: Details) => void; categories?: string[] }) {
  return (
    <>
      <FieldRow>
        <TextField label="Starts" type="date" required value={fields.startDate} onChange={(e) => setFields({ ...fields, startDate: e.target.value })} />
        <TextField label="Ends (optional)" type="date" value={fields.endDate} onChange={(e) => setFields({ ...fields, endDate: e.target.value })} />
      </FieldRow>
      <TextField label="Category (optional)" list="categories" value={fields.category} onChange={(e) => setFields({ ...fields, category: e.target.value })} />
      <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
      <TextField label="Notes (optional)" value={fields.notes} onChange={(e) => setFields({ ...fields, notes: e.target.value })} />
    </>
  );
}
