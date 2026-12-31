import { backupDatabase, listBackups, schema, type Db } from "@piggybenki/data";
import { backupsToKeep } from "./backups.ts";
import { generateBills } from "./bills.ts";
import { generateChecks } from "./sync.ts";
import type { Weather } from "./weather.ts";

export interface JobOptions { db: Db; backups: string; keep: number; weather?: Weather }

/** Repeats safely: creates upcoming checks and bills for each user, and one backup per UTC day. */
export function runJobs({ db, backups, keep }: JobOptions, now = new Date()): void {
  const day = now.toISOString().slice(0, 10);
  if (!listBackups(backups, "nightly").some((f) => f.startsWith(`savve-nightly-${day}`))) {
    backupDatabase(db, backups, "nightly", backupsToKeep(db, keep), now);
  }
  for (const user of db.select().from(schema.user).all()) {
    db.transaction((tx) => {
      generateChecks(tx, user);
      generateBills(tx, user);
    });
  }
}

export function startJobs(options: JobOptions): () => void {
  const tick = () => {
    try {
      runJobs(options);
    } catch (error) {
      console.error("Scheduled jobs failed:", error);
    }
    void options.weather?.refreshAll();
  };
  tick();
  const timer = setInterval(tick, 60 * 60_000);
  return () => clearInterval(timer);
}
