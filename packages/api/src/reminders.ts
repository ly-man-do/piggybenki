import { addDays, reminderFor } from "@piggybenki/core";
import { schema } from "@piggybenki/data";
import { and, asc, eq, gte, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import { present } from "./bills.ts";
import { operation, today } from "./context.ts";
import { notFound } from "./errors.ts";
import * as input from "./inputs.ts";

const { bill, billInstance } = schema;

export const reminders = {
  /** Unpaid bills to be reminded of now, oldest first. Ones over a year late are left to the Bills page. */
  listReminders: operation(z.object({}), ({ db, user }) => {
    if (user.remindDays === null) return [];
    const now = today(user);
    const autopay = new Map(db.select({ id: bill.id, autopay: bill.autopay }).from(bill).where(eq(bill.userId, user.id)).all().map((b) => [b.id, b.autopay]));
    const due = new Map(db.select().from(billInstance)
      .where(and(eq(billInstance.userId, user.id), isNull(billInstance.paidDate), eq(billInstance.notApplicable, false),
        gte(billInstance.dueDate, addDays(now, -365)), lte(billInstance.dueDate, addDays(now, user.remindDays))))
      .orderBy(asc(billInstance.dueDate), asc(billInstance.id)).all()
      .filter((i) => user.remindAutopay || !autopay.get(i.billId))
      .flatMap((i) => {
        const reminder = reminderFor(i, now, user.remindDays);
        return reminder && reminder.key !== i.reminderDismissed ? [[i.id, { i, reminder }] as const] : [];
      }));
    return present(db, user, [...due.values()].map((d) => d.i), null).map((i) => ({ ...i, reminder: due.get(i.id)!.reminder }));
  }),

  /** Hides a reminder until its key changes. A null key brings it back. */
  dismissReminder: operation(z.object({ id: input.id, key: z.string().max(40).nullable() }), ({ db, user }, { id, key }) => {
    const row = db.update(billInstance).set({ reminderDismissed: key })
      .where(and(eq(billInstance.id, id), eq(billInstance.userId, user.id))).returning().get();
    if (!row) throw notFound("That bill");
  }),
};
