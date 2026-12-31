import { REMIND_DAYS } from "@piggybenki/core";
import { BellOff, CircleCheck } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useAction } from "../client.ts";
import { Check, Empty, IconButton, Loaded, PageHead, Section, SelectField, useNotify, Warning } from "../components.tsx";
import { notifyState, turnOff, turnOn, useReminders } from "../notifications.ts";
import { shortDate, useFormat, useUser } from "../session.tsx";
import { MarkPaid, STATUS, unknownAmount } from "./Bills.tsx";
import { cn } from "@/lib/utils";

const LEAD: Record<number, string> = { 0: "On the due date", 1: "1 day before", 7: "1 week before", 14: "2 weeks before" };

export function Reminders() {
  const query = useReminders();
  const user = useUser();
  const dismiss = useAction("dismissReminder");
  const notify = useNotify();
  const { money } = useFormat();
  return (
    <div className="grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHead title="Reminders" />
      <Loaded query={query}>
        {(list) => (list.length === 0
          ? <Empty icon={user.remindDays === null ? BellOff : CircleCheck} title={user.remindDays === null ? "Reminders are off" : "Nothing to pay right now"} text={user.remindDays === null ? "Choose when they start below to turn them on." : "Bills show up here when they are due soon."} />
          : (
            <Section title={`${list.length} ${list.length === 1 ? "bill" : "bills"} to pay`} flush>
              <ul className="divide-y">
                {list.map((i) => {
                  const { icon: Icon } = STATUS[i.status];
                  const cents = i.actualCents ?? i.expectedCents;
                  return (
                    <li key={i.id} className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 py-2 pr-2 pl-4">
                      <div className="min-w-0 flex-1 basis-48">
                        <Link className="name-link" to={`/bills?year=${i.cycle.slice(0, 4)}&open=${i.id}`}>{i.name}</Link>
                        <span className={cn("flex items-center gap-1.5 text-muted-foreground", i.status === "overdue" && "font-medium text-destructive")}>
                          <Icon aria-hidden className="size-4 shrink-0" /><span className="first-letter:uppercase">{i.reminder.text}, {shortDate(i.dueDate)}{i.autopay && ", autopay"}</span>
                        </span>
                      </div>
                      <span className="tabular-nums">{cents === null ? unknownAmount(i) : money(cents)}</span>
                      <span className="flex items-center gap-1">
                        <MarkPaid bill={i} />
                        <IconButton icon={BellOff} label={`Dismiss ${i.name}`} onClick={async () => {
                          try {
                            await dismiss.mutateAsync({ id: i.id, key: i.reminder.key });
                            notify({ text: `${i.name} dismissed`, undo: () => dismiss.mutateAsync({ id: i.id, key: null }) });
                          } catch (e) {
                            notify({ text: (e as Error).message, error: true });
                          }
                        }} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            </Section>
          ))}
      </Loaded>
      <When />
      <ThisDevice />
    </div>
  );
}

function When() {
  const user = useUser();
  const update = useAction("updateProfile");
  const notify = useNotify();
  const save = async (changes: { remindDays?: number | null; remindAutopay?: boolean }) => {
    try {
      await update.mutateAsync(changes);
      notify({ text: "Reminders saved" });
    } catch (e) {
      notify({ text: (e as Error).message, error: true });
    }
  };
  return (
    <Section title="When to remind you" hint="A bill stays here until you pay or dismiss it. A dismissed bill comes back on its due date, and again if it goes overdue.">
      <SelectField className="max-w-64" label="Start" value={user.remindDays ?? "off"} disabled={update.isPending} onChange={(e) => void save({ remindDays: e.target.value === "off" ? null : Number(e.target.value) })}>
        {REMIND_DAYS.map((d) => <option key={d} value={d}>{LEAD[d] ?? `${d} days before`}</option>)}
        <option value="off">Off</option>
      </SelectField>
      {user.remindDays !== null && <Check checked={user.remindAutopay} onChange={(remindAutopay) => void save({ remindAutopay })}>Include bills on autopay</Check>}
    </Section>
  );
}

function ThisDevice() {
  const { id } = useUser();
  const notify = useNotify();
  const [state, setState] = useState(() => notifyState(id));
  const change = async (on: boolean) => {
    try {
      setState(on ? await turnOn(id) : turnOff(id));
    } catch {
      notify({ text: "This browser could not turn on notifications.", error: true });
    }
  };
  return (
    <Section title="Notifications on this device" hint="Shown while piggybenki is open in a tab, even in the background. They name the bill but not the amount.">
      {state === "unsupported" ? <Warning>This browser only allows notifications when piggybenki is opened at localhost or over HTTPS.</Warning>
        : state === "blocked" ? <Warning>Notifications are blocked for this site. Allow them in your browser's site settings, then reload this page.</Warning>
        : <Check checked={state === "on"} onChange={(on) => void change(on)}>Notify me when a bill is due</Check>}
    </Section>
  );
}
