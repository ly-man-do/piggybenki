import { expect, setSystemTime } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase, type Db } from "@piggybenki/data";
import { createHttpApi } from "../src/http.ts";
import type { Input, OperationName, Output, System } from "../src/index.ts";

export const migrations = join(import.meta.dir, "../../data/migrations");
export const freezeClock = () => setSystemTime(new Date("2026-12-30T18:00:00Z"));

const dirs: string[] = [];
export function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "piggybenki-test-"));
  dirs.push(dir);
  return dir;
}
process.on("exit", () => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

export function createApp(system: Partial<System> = {}, db: Db = openDatabase({ path: ":memory:", migrations })) {
  const app = createHttpApi(db, { backups: null, keep: 14, refreshWeather: async () => {}, ...system });
  const post = (path: string, body: unknown, cookie = "") =>
    app.request(path, { method: "POST", headers: { "content-type": "application/json", cookie }, body: JSON.stringify(body) });
  async function signup(email: string) {
    const res = await post("/api/auth/signup", { name: "Test", email, password: "correct horse", timeZone: "America/Denver" });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie")!.split(";")[0]!;
    const raw = (name: string, input: unknown = {}) => post(`/api/call/${name}`, input, cookie);
    const call = async <K extends OperationName>(name: K, input: Input<K>): Promise<Output<K>> => {
      const res = await raw(name, input);
      const json = (await res.json()) as any;
      if (res.status !== 200) throw new Error(`${res.status} ${json.error.message}`);
      return json.result;
    };
    return { cookie, raw, call };
  }
  return { db, app, post, signup };
}
export type Client = Awaited<ReturnType<ReturnType<typeof createApp>["signup"]>>;
export const fixed = (amountCents: number, frequency: "check" | "month" | "half_year" | "year" = "check") => ({ type: "fixed" as const, amountCents, frequency });
