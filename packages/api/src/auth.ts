import { schema, type Db } from "@piggybenki/data";
import { count, eq, lt } from "drizzle-orm";
import { z } from "zod";
import type { User } from "./context.ts";
import { AppError } from "./errors.ts";
import * as input from "./inputs.ts";
import { signupsOpen } from "./profile.ts";

const { session, user: userTable } = schema;

export const SESSION_DAYS = 30;
const SESSION_MS = SESSION_DAYS * 86_400_000;
const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 10;

const signupInput = z.object({ name: input.label("your name"), email: input.email, password: input.password, timeZone: input.timeZone });
const loginInput = z.object({ email: z.string().trim().toLowerCase(), password: z.string() });

const parse = <T extends z.ZodType>(shape: T, raw: unknown): z.output<T> => {
  const result = shape.safeParse(raw);
  if (!result.success) throw new AppError("invalid", result.error.issues[0]?.message ?? "Check the values you entered.");
  return result.data;
};
const hashToken = (token: string) => new Bun.CryptoHasher("sha256").update(token).digest("hex");

export function createAuth(db: Db) {
  const failures = new Map<string, { count: number; until: number }>();
  // Checked when an email is unknown, so a reply takes as long as it does for a real account.
  const decoy = Bun.password.hash(crypto.randomUUID());
  const hasUsers = () => db.select({ n: count() }).from(userTable).get()!.n > 0;

  function startSession(userId: number): string {
    const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    db.delete(session).where(lt(session.expiresAt, Date.now())).run();
    db.insert(session).values({ tokenHash: hashToken(token), userId, expiresAt: Date.now() + SESSION_MS }).run();
    return token;
  }

  return {
    state: () => ({ needsSetup: !hasUsers(), signupsOpen: !hasUsers() || signupsOpen(db) }),

    async signup(raw: unknown): Promise<string> {
      const { password, ...fields } = parse(signupInput, raw);
      const refuse = () => { if (hasUsers() && !signupsOpen(db)) throw new AppError("forbidden", "New sign-ups are turned off. Ask the administrator."); };
      refuse();
      const passwordHash = await Bun.password.hash(password);
      const created = db.transaction((tx) => {
        refuse(); // hashing takes time, so another first account may have been created meanwhile
        if (tx.select().from(userTable).where(eq(userTable.email, fields.email)).get()) {
          throw new AppError("conflict", "That email address is already in use.");
        }
        return tx.insert(userTable).values({ ...fields, passwordHash, isAdmin: !hasUsers() }).returning().get();
      }, { behavior: "immediate" });
      return startSession(created.id);
    },

    async login(raw: unknown): Promise<string> {
      const { email, password } = parse(loginInput, raw);
      const now = Date.now();
      for (const [key, f] of failures) if (f.until < now) failures.delete(key);
      if ((failures.get(email)?.count ?? 0) >= MAX_FAILURES) {
        throw new AppError("rate_limited", "Too many attempts. Wait 15 minutes and try again.");
      }
      const found = db.select().from(userTable).where(eq(userTable.email, email)).get();
      const valid = await Bun.password.verify(password, found?.passwordHash ?? (await decoy));
      if (!found || !valid) {
        const previous = failures.get(email)?.count ?? 0;
        failures.set(email, { count: previous + 1, until: now + WINDOW_MS });
        throw new AppError("unauthenticated", "The email or password is not correct.");
      }
      failures.delete(email);
      return startSession(found.id);
    },

    logout: (token: string) => void db.delete(session).where(eq(session.tokenHash, hashToken(token))).run(),

    /** The signed-in user. Sessions extend while in use and lapse after 30 idle days. */
    authenticate(token: string | undefined): { user: User; renewed: boolean } | null {
      if (!token) return null;
      const tokenHash = hashToken(token);
      const row = db.select().from(session).innerJoin(userTable, eq(session.userId, userTable.id)).where(eq(session.tokenHash, tokenHash)).get();
      if (!row || row.session.expiresAt < Date.now()) return null;
      const renewed = row.session.expiresAt - Date.now() < SESSION_MS - 86_400_000;
      if (renewed) db.update(session).set({ expiresAt: Date.now() + SESSION_MS }).where(eq(session.tokenHash, tokenHash)).run();
      return { user: row.user, renewed };
    },
  };
}
export type Auth = ReturnType<typeof createAuth>;
