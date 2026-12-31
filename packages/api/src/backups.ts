import { statSync } from "node:fs";
import { join } from "node:path";
import { BACKUP_KINDS, backupDatabase, listBackups, schema, type Db } from "@piggybenki/data";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { operation, type System } from "./context.ts";
import { AppError } from "./errors.ts";

const { appSetting } = schema;

/** The number chosen in Settings, or the server's default. */
export function backupsToKeep(db: Db, fallback: number): number {
  const saved = Number(db.select().from(appSetting).where(eq(appSetting.key, "backup_keep")).get()?.value);
  return Number.isInteger(saved) && saved > 0 ? saved : fallback;
}

const folder = (system: System): string => {
  if (!system.backups) throw new AppError("conflict", "Backups are not set up here.");
  return system.backups;
};

/** A listed backup's full path, or null. Only names from the list are accepted, so a path cannot be passed in. */
export function backupPath(system: System, name: string): string | null {
  return system.backups && BACKUP_KINDS.some((k) => listBackups(system.backups!, k).includes(name)) ? join(system.backups, name) : null;
}

export const backups = {
  listBackups: operation(z.object({}), ({ db, system }) => {
    const dir = folder(system);
    return {
      keep: backupsToKeep(db, system.keep),
      files: BACKUP_KINDS.flatMap((kind) => listBackups(dir, kind).map((name) => {
        const { size, mtime } = statSync(join(dir, name));
        return { name, kind, bytes: size, at: mtime.toISOString() };
      })).sort((a, b) => (a.at < b.at ? 1 : -1)),
    };
  }, { admin: true }),
  backupNow: operation(z.object({}), ({ db, system }) => {
    backupDatabase(db, folder(system), "manual", backupsToKeep(db, system.keep));
  }, { admin: true }),
  setBackupKeep: operation(z.object({ keep: z.number().int().min(1, "Keep at least one backup.").max(365, "Keep 365 backups or fewer.") }), ({ db }, { keep }) => {
    const value = String(keep);
    db.insert(appSetting).values({ key: "backup_keep", value }).onConflictDoUpdate({ target: appSetting.key, set: { value } }).run();
  }, { admin: true }),
};
