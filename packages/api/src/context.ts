import { todayIn } from "@piggybenki/core";
import { schema, type Db, type Tx } from "@piggybenki/data";
import type { z } from "zod";
import { AppError } from "./errors.ts";

export type User = typeof schema.user.$inferSelect;
/** What the host app provides besides the database. */
export interface System {
  /** Folder for backups, or null when the host has none. */
  backups: string | null;
  keep: number;
  /** Fetches missing weather for a user. Runs in the background and never throws. */
  refreshWeather: (userId: number) => Promise<void>;
}
export interface Context { db: Db; user: User; system: System }

export interface Operation<I extends z.ZodType, O> {
  input: I;
  admin: boolean;
  handler: (ctx: Context, input: z.output<I>) => O;
}

/** Defines one application service. The same operations are served over HTTP and, in Phase 2, over Electrobun RPC. */
export const operation = <I extends z.ZodType, O>(
  input: I, handler: (ctx: Context, input: z.output<I>) => O, options: { admin?: boolean } = {},
): Operation<I, O> => ({ input, handler, admin: options.admin ?? false });

/** Runs an operation after checking its input and the person's role. */
export async function run(op: Operation<z.ZodType, unknown>, ctx: Context, raw: unknown): Promise<unknown> {
  if (op.admin && !ctx.user.isAdmin) throw new AppError("forbidden", "Only the administrator can do this.");
  const parsed = op.input.safeParse(raw ?? {});
  if (!parsed.success) throw new AppError("invalid", parsed.error.issues[0]?.message ?? "Check the values you entered.");
  return op.handler(ctx, parsed.data);
}

export const today = (user: User) => todayIn(user.timeZone);

export function audit(
  tx: Tx, userId: number, entity: string, entityId: number, action: string, before: unknown, after: unknown, reason = "",
): void {
  tx.insert(schema.auditLog).values({ userId, entity, entityId, action, before: before ?? null, after: after ?? null, reason }).run();
}
