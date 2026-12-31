import { Database } from "bun:sqlite";
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "./schema.ts";

export * as schema from "./schema.ts";

export type Db = ReturnType<typeof connect>;
/** Either the database or an open transaction. */
export type Tx = Db | Parameters<Parameters<Db["transaction"]>[0]>[0];

function connect(client: Database) {
  return drizzle({ client, schema });
}

export interface OpenOptions { path: string; migrations: string; backups?: string; keep?: number }

/** Opens the database and brings it up to date, backing it up first when there is something to lose. */
export function openDatabase({ path, migrations, backups, keep = 14 }: OpenOptions): Db {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const client = new Database(path, { create: true, strict: true });
  client.run("PRAGMA journal_mode = WAL");
  client.run("PRAGMA busy_timeout = 5000");
  client.run("PRAGMA foreign_keys = ON");
  const db = connect(client);
  if (backups && hasPendingMigrations(client, migrations)) backupDatabase(db, backups, "pre-migration", keep);
  migrate(db, { migrationsFolder: migrations });
  return db;
}

function hasPendingMigrations(client: Database, folder: string): boolean {
  const known = client.query("SELECT 1 FROM sqlite_master WHERE name = '__drizzle_migrations'").get();
  if (!known) return false; // a new database has nothing to back up
  const { n } = client.query("SELECT count(*) AS n FROM __drizzle_migrations").get() as { n: number };
  const journal = JSON.parse(readFileSync(join(folder, "meta/_journal.json"), "utf8")) as { entries: unknown[] };
  return journal.entries.length > n;
}

export const BACKUP_KINDS = ["nightly", "manual", "pre-migration"] as const;
export type BackupKind = (typeof BACKUP_KINDS)[number];

/** Writes a consistent copy while the app runs, then keeps the newest `keep` copies of that kind. */
export function backupDatabase(db: Db, folder: string, kind: BackupKind, keep: number, now = new Date()): string {
  mkdirSync(folder, { recursive: true });
  const stamp = now.toISOString().replace(/\.\d+Z$/, "Z").replaceAll(":", "-");
  const file = join(folder, `savve-${kind}-${stamp}.db`);
  const partial = `${file}.partial`;
  rmSync(partial, { force: true });
  db.$client.query("VACUUM INTO ?").run(partial);
  renameSync(partial, file);
  for (const old of listBackups(folder, kind).slice(0, -Math.max(1, keep))) rmSync(join(folder, old));
  return file;
}

/** Oldest first. */
export function listBackups(folder: string, kind: BackupKind): string[] {
  try {
    return readdirSync(folder).filter((f) => f.startsWith(`savve-${kind}-`) && f.endsWith(".db")).sort();
  } catch {
    return [];
  }
}
