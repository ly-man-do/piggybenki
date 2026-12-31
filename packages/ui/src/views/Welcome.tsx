import { perCheckAmount, type ExpenseAmount } from "@piggybenki/core";
import { ArrowRight, Banknote, Bell, Calculator, CalendarCheck, CircleCheck, Receipt, Upload, Zap, type LucideIcon } from "lucide-react";
import { useEffect } from "react";
import { Link } from "react-router";
import { useAction, useCall } from "../client.ts";
import { Actions, LinkButton, Logo, Section } from "../components.tsx";
import { useFormat, useUser } from "../session.tsx";
import { useDescribeAmount } from "./amount.tsx";

/** A made-up check, worked out with the same math as real ones so it can never disagree with them. */
const CHECK = 200_000;
const EXAMPLE: { name: string; amount: ExpenseAmount }[] = [
  { name: "Rent", amount: { type: "fixed", amountCents: 150_000, frequency: "month" } },
  { name: "Car insurance", amount: { type: "fixed", amountCents: 60_000, frequency: "half_year" } },
  { name: "Savings", amount: { type: "percent", percentBp: 1000 } },
];

const STEPS: { icon: LucideIcon; title: string; to: string; link: string; text: string }[] = [
  { icon: Banknote, title: "Add your income", to: "/income", link: "Income", text: "Paychecks, rent, investment payouts and anything else. Each one has its own schedule, and piggybenki creates its payments ahead of time." },
  { icon: Receipt, title: "Plan your budget", to: "/budget", link: "Budget", text: "Add an expense for each thing you set money aside for. Enter it once, by the check, month, 6 months or year, or as a percent. piggybenki puts its share on each check from the income that pays for it." },
  { icon: CalendarCheck, title: "Add your bills", to: "/bills", link: "Bills", text: "A bill is what you owe and when. Link it to the expense that saves for it, and you are warned if you are not setting aside enough." },
  { icon: CircleCheck, title: "Work through each check", to: "/income", link: "Income", text: "When you are paid, mark each line done as you move the money, then close the check. Closed checks stay as they were, even if your plan changes." },
];

const EXTRAS: { icon: LucideIcon; to: string; name: string; text: string }[] = [
  { icon: Bell, to: "/reminders", name: "Reminders", text: "Bills that are due soon or overdue." },
  { icon: Zap, to: "/utilities", name: "Utilities", text: "What you use and pay, compared with the weather." },
  { icon: Calculator, to: "/estimator", name: "Estimator", text: "What is left in the months ahead, and what a raise or a new bill would change." },
];

export function Welcome() {
  const { welcomed } = useUser();
  const { mutate } = useAction("updateProfile");
  const { money } = useFormat();
  const describe = useDescribeAmount();
  const income = useCall("listIncome", {}).data;
  // Seeing it once is enough. After that it opens only from the menu.
  useEffect(() => { if (!welcomed) mutate({ welcomed: true }); }, [welcomed, mutate]);

  const lines = EXAMPLE.map((e) => ({ ...e, cents: perCheckAmount(e.amount, 24, CHECK) }));
  const planned = lines.reduce((t, l) => t + l.cents, 0);
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-5 pb-4">
      <header className="grid justify-items-start gap-3 pt-2 md:pt-6">
        <Logo className="size-14" />
        <h1 className="text-3xl tracking-tight">Welcome to piggybenki</h1>
        <p className="max-w-prose text-base text-muted-foreground">piggybenki splits every payment you receive before you spend it, so the money for each bill is ready when the bill is due.</p>
      </header>

      <Section title="What one check looks like" hint={`An example: you are paid ${money(CHECK)} twice a month.`} flush>
        <table className="w-full border-t text-left">
          <thead className="sr-only"><tr><th scope="col">Expense</th><th scope="col">Set aside from this check</th></tr></thead>
          <tbody className="divide-y">
            {lines.map((l) => (
              <tr key={l.name}>
                <th scope="row" className="px-4 py-2.5 font-medium">{l.name}<span className="sub font-normal">{describe(l.amount)}</span></th>
                <td className="px-4 text-right tabular-nums">{money(l.cents)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t bg-muted font-semibold">
            <tr><th scope="row" className="px-4 py-2.5 font-semibold">Unallocated<span className="sub font-normal">Yours to spend or save</span></th><td className="px-4 text-right tabular-nums">{money(CHECK - planned)}</td></tr>
          </tfoot>
        </table>
      </Section>

      <Section title="How it works" flush>
        <ol className="divide-y border-t">
          {STEPS.map(({ icon: Icon, title, to, link, text }, i) => (
            <li key={title} className="flex gap-3.5 p-4">
              <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted"><Icon className="size-[18px]" /></span>
              <div className="grid gap-1">
                <h3>{i + 1}. {title}</h3>
                <p className="max-w-prose text-muted-foreground">{text}</p>
                <Link className="link w-fit" to={to} aria-label={`${title}: open ${link}`}>Open {link}</Link>
              </div>
            </li>
          ))}
        </ol>
      </Section>

      <Section title="Also in the menu">
        <ul className="grid gap-3">
          {EXTRAS.map(({ icon: Icon, to, name, text }) => (
            <li key={to} className="flex items-start gap-3"><Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" /><p><Link className="link" to={to}>{name}</Link> <span className="text-muted-foreground">{text}</span></p></li>
          ))}
        </ul>
        <p className="text-muted-foreground">Your budget stays on the computer that runs piggybenki. It never connects to your bank or moves money.</p>
      </Section>

      {income && (
        <Actions>
          {income.length ? <LinkButton variant="primary" icon={ArrowRight} to="/">Go to Home</LinkButton> : (
            <>
              <LinkButton variant="primary" icon={Banknote} to="/income">Add your income</LinkButton>
              <LinkButton icon={Upload} to="/import">Import a workbook</LinkButton>
              <LinkButton icon={ArrowRight} to="/">Go to Home</LinkButton>
            </>
          )}
        </Actions>
      )}
    </div>
  );
}
