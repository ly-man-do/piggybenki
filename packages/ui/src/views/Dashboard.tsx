import { ChevronRight, CircleCheck, CircleDashed, Upload } from "lucide-react";
import type { Output } from "@piggybenki/api";
import { Fragment } from "react";
import { Link } from "react-router";
import { useCall } from "../client.ts";
import { AlertItem, Alerts, Figures, LinkButton, Loaded, PageHead, Row, Rows, Section } from "../components.tsx";
import { cycleName, longDate, monthName, shortDate, useFormat, weekday } from "../session.tsx";
import { payWord } from "./IncomeSources.tsx";
import { BillRows } from "./Bills.tsx";

type Warning = Output<"dashboard">["warnings"][number];
const billLink = (w: Warning) => `/bills?year=${w.cycle.slice(0, 4)}&open=${w.instanceId}`;

/** One line for each problem. The same date problem in several months is one line that links to each month. */
function BillWarnings({ warnings }: { warnings: Warning[] }) {
  return [...Map.groupBy(warnings, (w) => (w.kind === "funding" ? w.text : `${w.kind}:${w.name}`))].map(([key, list]) => {
    const w = list[0]!;
    return (
      <AlertItem key={key}>
        {w.kind === "funding" ? <span>{w.text} <Link className="link" to={billLink(w)} aria-label={`View the ${w.name} bill`}>View bill</Link></span>
          : list.length === 1 ? <span><Link className="link" to={billLink(w)}>{w.name}, {cycleName(w.cycle)}</Link>: {w.text}</span>
          : <span>{w.name} has {list.length} {w.kind === "paid_date" ? "paid" : "due"} dates that are far from the month they belong to: {list.map((x, i) => <Fragment key={x.instanceId}>{i > 0 && ", "}<Link className="link" to={billLink(x)}>{monthName(x.cycle)}</Link></Fragment>)}</span>}
      </AlertItem>
    );
  });
}

export function Dashboard() {
  const query = useCall("dashboard", {});
  const { money } = useFormat();
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-5">
      <Loaded query={query}>
        {(d) => {
          const steps = [
            { done: d.hasIncome, to: "/income", text: "Add your income" },
            { done: d.hasExpenses, to: "/expenses", text: "Add your expenses" },
            { done: d.hasBills, to: "/bills", text: "Add your bills" },
          ];
          const alerts = d.overAllocated.length + d.warnings.length + (d.toReview ? 1 : 0);
          return (
            <>
              <PageHead title={`${weekday(d.today)}, ${longDate(d.today)}`} />
              {steps.some((s) => !s.done) && (
                <Section title="Set up" hint="Coming from the spreadsheet? Import it instead." action={<LinkButton icon={Upload} to="/import">Import workbook</LinkButton>} flush>
                  <Rows>{steps.map((s) => (
                    <Row key={s.to}><span className="flex items-center gap-2">
                      {s.done ? <CircleCheck className="size-4 text-success" aria-label="Done" /> : <CircleDashed className="size-4 text-muted-foreground" aria-label="To do" />}
                      {s.done ? s.text : <Link className="name-link" to={s.to}>{s.text}</Link>}
                    </span></Row>
                  ))}</Rows>
                </Section>
              )}
              {d.next && (
                <section className="grid gap-2">
                  <h2><Link className="name-link inline-flex items-center gap-1" to={`/income/${d.next.id}`}>Next {payWord(d.next.kind)}, {weekday(d.next.date)} {shortDate(d.next.date)}<ChevronRight aria-hidden className="size-4 text-muted-foreground" /></Link></h2>
                  <p className="text-muted-foreground">{d.next.source}</p>
                  <Figures items={[
                    { label: d.next.kind === "paycheck" ? "Check" : "Payment", value: money(d.next.amountCents) }, { label: "Planned", value: money(d.next.used) },
                    { label: d.next.unallocated < 0 ? "Over by" : "Unallocated", value: money(Math.abs(d.next.unallocated)), bad: d.next.unallocated < 0 },
                  ]} />
                </section>
              )}
              {d.hasBills && (
                <Section title="Bills due in the next 30 days" hint={d.bills.length ? undefined : "Nothing is due."} flush={d.bills.length > 0}>
                  {d.bills.length > 0 && <BillRows list={d.bills} />}
                </Section>
              )}
              {alerts > 0 && (
                <Section title="Needs attention">
                  <Alerts>
                    {d.overAllocated.map((c) => <AlertItem key={c.id}><Link className="link" to={`/income/${c.id}`}>The {longDate(c.date)} {payWord(c.kind)}</Link> is planned over by {money(c.cents)}.</AlertItem>)}
                    {d.toReview > 0 && <AlertItem>Your pay schedule changed. <Link className="link" to="/expenses">Review the amounts entered per check</Link></AlertItem>}
                    <BillWarnings warnings={d.warnings} />
                  </Alerts>
                </Section>
              )}
              {!alerts && d.hasIncome && d.hasBills && <p className="flex items-center gap-2 text-muted-foreground"><CircleCheck aria-hidden className="size-4 text-success" />No warnings.</p>}
            </>
          );
        }}
      </Loaded>
    </div>
  );
}
