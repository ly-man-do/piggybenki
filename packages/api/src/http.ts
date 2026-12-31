import type { Db } from "@piggybenki/data";
import { Hono, type Context as HonoContext } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { z } from "zod";
import { createAuth, SESSION_DAYS } from "./auth.ts";
import { backupPath } from "./backups.ts";
import { run, type Operation, type System } from "./context.ts";
import { AppError, type ErrorCode } from "./errors.ts";
import { operations } from "./index.ts";

const COOKIE = "savve_session";
const STATUS = { invalid: 400, unauthenticated: 401, forbidden: 403, not_found: 404, conflict: 409, rate_limited: 429 } as const satisfies Record<ErrorCode, number>;

/** The HTTP side of the services. Everything that changes data is a JSON POST, which other sites cannot send. */
export function createHttpApi(db: Db, system: System = { backups: null, keep: 14, refreshWeather: async () => {} }): Hono {
  const auth = createAuth(db);
  const app = new Hono();

  const remember = (c: HonoContext, token: string) =>
    setCookie(c, COOKIE, token, {
      httpOnly: true, sameSite: "Lax", path: "/", maxAge: SESSION_DAYS * 86_400,
      secure: new URL(c.req.url).protocol === "https:" || c.req.header("x-forwarded-proto") === "https",
    });
  const body = async (c: HonoContext): Promise<unknown> => {
    try {
      return await c.req.json();
    } catch {
      throw new AppError("invalid", "The request was not valid JSON.");
    }
  };

  app.onError((error, c) => {
    if (error instanceof AppError) return c.json({ error: { code: error.code, message: error.message } }, STATUS[error.code]);
    console.error(error);
    return c.json({ error: { code: "internal", message: "Something went wrong. Try again." } }, 500);
  });

  app.get("/health", (c) => {
    db.$client.query("SELECT 1").get();
    return c.json({ status: "ok" });
  });

  app.use("/api/*", bodyLimit({ maxSize: 4 * 1024 * 1024 }));
  app.use("/api/*", async (c, next) => {
    c.header("Cache-Control", "no-store");
    if (c.req.method === "POST" && !c.req.header("content-type")?.toLowerCase().startsWith("application/json")) {
      throw new AppError("invalid", "Send requests as JSON.");
    }
    await next();
  });

  app.get("/api/auth", (c) => {
    const signedIn = auth.authenticate(getCookie(c, COOKIE));
    return c.json({ ...auth.state(), signedIn: signedIn !== null });
  });
  app.post("/api/auth/signup", async (c) => { remember(c, await auth.signup(await body(c))); return c.json({ ok: true }); });
  app.post("/api/auth/login", async (c) => { remember(c, await auth.login(await body(c))); return c.json({ ok: true }); });
  app.post("/api/auth/logout", (c) => {
    const token = getCookie(c, COOKIE);
    if (token) auth.logout(token);
    deleteCookie(c, COOKIE, { path: "/" });
    return c.json({ ok: true });
  });

  app.post("/api/call/:name", async (c) => {
    const token = getCookie(c, COOKIE);
    const found = auth.authenticate(token);
    if (!found) throw new AppError("unauthenticated", "Sign in to continue.");
    if (found.renewed) remember(c, token!);
    const name = c.req.param("name");
    if (!Object.hasOwn(operations, name)) throw new AppError("not_found", "That action does not exist.");
    const op = operations[name as keyof typeof operations] as unknown as Operation<z.ZodType, unknown>;
    return c.json({ result: (await run(op, { db, user: found.user, system }, await body(c))) ?? null });
  });

  app.get("/api/backups/:name", (c) => {
    const found = auth.authenticate(getCookie(c, COOKIE));
    if (!found) throw new AppError("unauthenticated", "Sign in to continue.");
    if (!found.user.isAdmin) throw new AppError("forbidden", "Only the administrator can do this.");
    const name = c.req.param("name");
    const path = backupPath(system, name);
    if (!path) throw new AppError("not_found", "That backup was not found.");
    return new Response(Bun.file(path), {
      headers: { "Content-Type": "application/vnd.sqlite3", "Content-Disposition": `attachment; filename="${name}"`, "Cache-Control": "no-store" },
    });
  });

  app.all("/api/*", () => { throw new AppError("not_found", "That address does not exist."); });
  return app;
}
