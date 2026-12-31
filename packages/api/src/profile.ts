import { REMIND_DAYS, THEME_BASES, THEME_COLORS, THEME_MODES } from "@piggybenki/core";
import { schema, type Db } from "@piggybenki/data";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { audit, operation, type User } from "./context.ts";
import { AppError, notFound } from "./errors.ts";
import * as input from "./inputs.ts";
import { generateBills } from "./bills.ts";
import { generateChecks } from "./sync.ts";

const { appSetting, profileAddress, session, user: userTable, weatherHour } = schema;

export const publicUser = ({ passwordHash: _, ...rest }: User) => rest;
export type PublicUser = ReturnType<typeof publicUser>;

export const signupsOpen = (db: Db): boolean =>
  db.select().from(appSetting).where(eq(appSetting.key, "signups")).get()?.value === "on";

async function confirmPassword(user: User, given: string) {
  if (!(await Bun.password.verify(given, user.passwordHash))) throw new AppError("invalid", "The current password is not correct.");
}

const address = z.object({
  street: z.string().trim().max(200).default(""),
  city: input.label("a city"),
  region: z.string().trim().max(60).default(""),
  postalCode: z.string().trim().max(20).default(""),
  effectiveDate: input.date,
});

const movedPlace = (a: z.output<typeof address>, b: z.output<typeof address>) =>
  a.city !== b.city || a.region !== b.region || a.postalCode !== b.postalCode;

export const profile = {
  getProfile: operation(z.object({}), ({ db, user }) => ({
    user: publicUser(user),
    addresses: db.select().from(profileAddress).where(eq(profileAddress.userId, user.id)).orderBy(desc(profileAddress.effectiveDate)).all(),
  })),

  updateProfile: operation(
    z.object({
      name: input.label("your name").optional(),
      timeZone: input.timeZone.optional(),
      currency: z.string().refine((c) => Intl.supportedValuesOf("currency").includes(c), "Choose a valid currency.").optional(),
      temperatureUnit: z.enum(["F", "C"]).optional(),
      theme: z.enum(THEME_MODES).optional(),
      themeColor: z.enum(THEME_COLORS).optional(),
      themeBase: z.enum(THEME_BASES).optional(),
      remindDays: z.number().refine((n) => (REMIND_DAYS as readonly number[]).includes(n), "Choose when reminders start.").nullable().optional(),
      remindAutopay: z.boolean().optional(),
      welcomed: z.boolean().optional(),
    }),
    ({ db, user }, changes) => db.transaction((tx) => {
      if (!Object.keys(changes).length) return;
      const after = tx.update(userTable).set(changes).where(eq(userTable.id, user.id)).returning().get();
      if (changes.timeZone) {
        generateChecks(tx, after);
        generateBills(tx, after);
      }
    })),

  changeEmail: operation(z.object({ email: input.email, currentPassword: z.string() }), async ({ db, user }, { email, currentPassword }) => {
    await confirmPassword(user, currentPassword);
    const taken = db.select().from(userTable).where(eq(userTable.email, email)).get();
    if (taken && taken.id !== user.id) throw new AppError("conflict", "That email address is already in use.");
    db.update(userTable).set({ email }).where(eq(userTable.id, user.id)).run();
  }),

  /** Signs out every device, including this one. */
  changePassword: operation(z.object({ currentPassword: z.string(), newPassword: input.password }), async ({ db, user }, { currentPassword, newPassword }) => {
    await confirmPassword(user, currentPassword);
    const passwordHash = await Bun.password.hash(newPassword);
    db.transaction((tx) => {
      tx.update(userTable).set({ passwordHash }).where(eq(userTable.id, user.id)).run();
      tx.delete(session).where(eq(session.userId, user.id)).run();
    });
  }),

  /** One address per effective date: saving the same date again corrects it, a new date records a move. */
  saveAddress: operation(address, ({ db, user, system }, values) => {
    db.transaction((tx) => {
      const same = and(eq(profileAddress.userId, user.id), eq(profileAddress.effectiveDate, values.effectiveDate));
      const before = tx.select().from(profileAddress).where(same).get();
      const row = before
        ? tx.update(profileAddress).set({ ...values, ...(movedPlace(before, values) && { latitude: null, longitude: null }) }).where(eq(profileAddress.id, before.id)).returning().get()
        : tx.insert(profileAddress).values({ userId: user.id, ...values }).returning().get();
      if (before && movedPlace(before, values)) tx.delete(weatherHour).where(eq(weatherHour.addressId, before.id)).run();
      audit(tx, user.id, "profile_address", row.id, before ? "correct" : "create", before ?? null, values);
    });
    void system.refreshWeather(user.id);
  }),

  removeAddress: operation(z.object({ id: input.id }), ({ db, user }, { id }) =>
    db.transaction((tx) => {
      const before = tx.delete(profileAddress).where(and(eq(profileAddress.id, id), eq(profileAddress.userId, user.id))).returning().get();
      if (!before) throw notFound("That address");
      audit(tx, user.id, "profile_address", id, "remove", before, null);
    })),

  adminOverview: operation(z.object({}), ({ db }) => ({
    signupsOpen: signupsOpen(db),
    users: db.select({ id: userTable.id, name: userTable.name, email: userTable.email, isAdmin: userTable.isAdmin, createdAt: userTable.createdAt })
      .from(userTable).orderBy(userTable.id).all(),
  }), { admin: true }),

  setSignups: operation(z.object({ open: z.boolean() }), ({ db }, { open }) => {
    const value = open ? "on" : "off";
    db.insert(appSetting).values({ key: "signups", value }).onConflictDoUpdate({ target: appSetting.key, set: { value } }).run();
  }, { admin: true }),
};
