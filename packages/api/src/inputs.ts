import { addMonths, FREQUENCIES, isISODate, isTimeZone, WEEKEND_RULES } from "@piggybenki/core";
import { z } from "zod";

const MAX_CENTS = 100_000_000_00;

export const id = z.number().int().positive();
export const date = z.string().refine((v) => isISODate(v) && v >= "1970-01-01" && v <= "2199-12-31", "Enter a valid date.");
export const cents = z.number().int().min(0, "Enter an amount of zero or more.").max(MAX_CENTS, "That amount is too large.");
/** Allows refunds and credits. */
export const signedCents = z.number().int().min(-MAX_CENTS, "That amount is too large.").max(MAX_CENTS, "That amount is too large.");
export const label = (what: string) => z.string().trim().min(1, `Enter ${what}.`).max(120, `Use 120 characters or fewer for ${what}.`);
export const optionalText = z.string().trim().max(2000, "Use 2,000 characters or fewer.").default("");
export const timeZone = z.string().refine(isTimeZone, "Choose a valid time zone.");
export const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address."));
export const password = z.string().min(1, "Enter a password.").max(200, "Use 200 characters or fewer for the password.");

export const amount = z.discriminatedUnion("type", [
  z.object({ type: z.literal("fixed"), amountCents: cents, frequency: z.enum(FREQUENCIES) }),
  z.object({ type: z.literal("percent"), percentBp: z.number().int().min(0).max(10_000, "Enter a percent from 0 to 100.") }),
]);

const monthDay = z.number().int().min(1, "Choose a day from 1 to 31.").max(31, "Choose a day from 1 to 31.");
export const cadence = z.discriminatedUnion("type", [
  z.object({ type: z.literal("weekly"), weekday: z.number().int().min(0).max(6) }),
  z.object({ type: z.literal("biweekly"), anchorDate: date }),
  // Two days past the 27th could both fall on the last day of February.
  z.object({ type: z.literal("semimonthly"), day1: monthDay, day2: monthDay })
    .refine((v) => v.day1 !== v.day2 && Math.min(v.day1, v.day2) <= 27, "Choose two different days, with the first on or before the 27th."),
  z.object({ type: z.literal("monthly"), day: monthDay }),
  ...(["quarterly", "semiannual", "yearly"] as const).map((type) => z.object({ type: z.literal(type), anchorDate: date })),
  z.object({ type: z.literal("irregular") }),
  z.object({ type: z.literal("custom"), dates: z.array(date).min(1, "Enter at least one pay date.").max(400, "Enter 400 dates or fewer.") }),
]);

export const schedule = z.object({
  cadence, weekendRule: z.enum(WEEKEND_RULES), amountCents: cents, effectiveFrom: date,
});

export const cycle = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a valid month.");
/** Nicknames may hold the last four digits, never a full account number, however it is spaced. */
const shortNumbers = (v: string) => !/\d{5,}/.test(v.replace(/[^\p{L}\d]/gu, ""));
const LAST_FOUR = "Use only the last four digits of an account number.";
export const accountName = label("an account nickname").refine(shortNumbers, LAST_FOUR);
export const accountNickname = z.string().trim().max(120, "Use 120 characters or fewer for the account nickname.").refine(shortNumbers, LAST_FOUR).default("");
export const last4 = z.string().trim().regex(/^(\d{4})?$/, "Enter exactly the last four digits of the account, or leave it empty.").default("");
/** Zero would be a bill that is never owed. */
export const percentBp = z.number().int().min(1, "Enter a percent above 0.").max(10_000, "Enter a percent up to 100.");

/** Some months in a row, from January of a year unless it says otherwise. `end` is the last month. */
export const months = z.object({ year: z.number().int().min(1970).max(2199), month: z.number().int().min(1).max(12).default(1), months: z.number().int().min(1).max(12).default(12) })
  .transform(({ year, month, months }) => {
    const start = `${year}-${String(month).padStart(2, "0")}`;
    return { start, end: addMonths(`${start}-01`, months - 1).slice(0, 7) };
  });
