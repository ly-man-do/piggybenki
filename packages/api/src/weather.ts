import { addDays, daysBetween, maxDate, minDate, statementAnchor, type ISODate } from "@piggybenki/core";
import { schema, type Db } from "@piggybenki/data";
import { and, count, eq, gte, lt, sql } from "drizzle-orm";
import type { User } from "./context.ts";

const { profileAddress, statement, user: userTable, weatherHour } = schema;
export type Address = typeof profileAddress.$inferSelect;
export type Fetch = (url: string) => Promise<Response>;

const HOURLY = "temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,cloud_cover,shortwave_radiation";
/** The archive trails the present by about five days. Newer hours come from the forecast model until then. */
const ARCHIVE_DELAY_DAYS = 7;
const MAX_CHUNK_DAYS = 366;

export const hourOf = (date: ISODate): number => Date.parse(`${date}T00:00:00Z`) / 3_600_000;
const utcToday = (now: Date): ISODate => now.toISOString().slice(0, 10);

/** Each address covers the days until the next move. The first one also covers everything before it. */
export function addressPeriods(addresses: Address[]): { address: Address; from: ISODate; to: ISODate }[] {
  const sorted = [...addresses].sort((a, b) => (a.effectiveDate < b.effectiveDate ? -1 : 1));
  return sorted.map((address, i) => ({
    address, from: i === 0 ? "0000-01-01" : address.effectiveDate,
    to: sorted[i + 1] ? addDays(sorted[i + 1]!.effectiveDate, -1) : "9999-12-31",
  }));
}

/** Keeps each user's hourly weather up to date. Failures are left for the next hourly run. */
export function createWeather(db: Db, fetcher: Fetch = (url) => fetch(url, { signal: AbortSignal.timeout(30_000) })) {
  const running = new Map<number, Promise<void>>();

  async function getJson(url: string): Promise<any> {
    const res = await fetcher(url);
    if (!res.ok) throw new Error(`The weather service answered ${res.status}`);
    return res.json();
  }

  /** Sends only the city or postal code, never the street. */
  async function locate(a: Address): Promise<Address | null> {
    if (a.latitude !== null) return a;
    for (const name of [a.city, a.postalCode].filter(Boolean)) {
      const found = (await getJson(`https://geocoding-api.open-meteo.com/v1/search?count=20&name=${encodeURIComponent(name)}`)).results ?? [];
      const region = a.region.trim().toLowerCase();
      const best = found.find((r: any) => a.postalCode && r.postcodes?.includes(a.postalCode))
        ?? found.find((r: any) => region && (r.admin1?.toLowerCase() === region || (r.country_code === "US" && STATES[region.toUpperCase()] === r.admin1)))
        ?? (region ? undefined : found[0]);
      if (best) {
        return db.update(profileAddress).set({ latitude: Math.round(best.latitude * 100) / 100, longitude: Math.round(best.longitude * 100) / 100 })
          .where(eq(profileAddress.id, a.id)).returning().get();
      }
    }
    return null;
  }

  async function fetchRange(a: Address, from: ISODate, to: ISODate, final: boolean): Promise<void> {
    const host = final ? "https://archive-api.open-meteo.com/v1/archive" : "https://api.open-meteo.com/v1/forecast";
    const { hourly: h } = await getJson(`${host}?latitude=${a.latitude}&longitude=${a.longitude}&start_date=${from}&end_date=${to}&hourly=${HOURLY}&timezone=UTC`);
    const lastHour = Math.floor(Date.now() / 3_600_000);
    const first = hourOf(from);
    const rows = (h.time as string[]).flatMap((_, i) => {
      const hour = first + i;
      const temperatureC = h.temperature_2m[i];
      if (temperatureC === null || hour > lastHour) return [];
      return [{
        addressId: a.id, userId: a.userId, hour, temperatureC, humidity: h.relative_humidity_2m[i], precipitationMm: h.precipitation[i],
        windKmh: h.wind_speed_10m[i], cloudCover: h.cloud_cover[i], solarWm2: h.shortwave_radiation[i], final,
      }];
    });
    db.transaction((tx) => {
      // The address may have been removed while this was loading.
      if (!tx.select().from(profileAddress).where(eq(profileAddress.id, a.id)).get()) return;
      for (let i = 0; i < rows.length; i += 500) {
        tx.insert(weatherHour).values(rows.slice(i, i + 500)).onConflictDoUpdate({
          target: [weatherHour.addressId, weatherHour.hour],
          set: Object.fromEntries((["temperatureC", "humidity", "precipitationMm", "windKmh", "cloudCover", "solarWm2", "final"] as const)
            .map((k) => [k, sql.raw(`excluded.${weatherHour[k].name}`)])),
        }).run();
      }
    });
  }

  /** Days in the range without 24 stored hours that need no further update, joined into runs. */
  function missing(a: Address, from: ISODate, to: ISODate): [ISODate, ISODate][] {
    const day = sql<number>`${weatherHour.hour} / 24`;
    const full = new Set(db.select({ day, n: count() }).from(weatherHour)
      .where(and(eq(weatherHour.addressId, a.id), eq(weatherHour.final, true), gte(weatherHour.hour, hourOf(from)), lt(weatherHour.hour, hourOf(to) + 24)))
      .groupBy(day).all().filter((d) => d.n >= 24).map((d) => d.day));
    const runs: [ISODate, ISODate][] = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      if (full.has(hourOf(d) / 24)) continue;
      const last = runs.at(-1);
      if (last && addDays(last[1], 1) === d && daysBetween(last[0], d) < MAX_CHUNK_DAYS) last[1] = d;
      else runs.push([d, d]);
    }
    return runs;
  }

  async function refresh(userId: number): Promise<void> {
    const addresses = db.select().from(profileAddress).where(eq(profileAddress.userId, userId)).all();
    if (!addresses.length) return;
    const now = utcToday(new Date());
    const statements = db.select().from(statement).where(eq(statement.userId, userId)).all();
    // A month before the earliest statement covers the period it bills for.
    const earliest = statements.map((s) => addDays(s.periodStart ?? statementAnchor(s), s.periodStart ? -1 : -35)).reduce(minDate, addDays(now, -30));
    const archiveEnd = addDays(now, -ARCHIVE_DELAY_DAYS);
    for (const p of addressPeriods(addresses)) {
      const from = maxDate(maxDate(p.from, earliest), "1940-01-01");
      const to = minDate(p.to, now);
      if (from > to) continue;
      const address = await locate(p.address);
      if (!address) continue;
      for (const [a, b] of missing(address, from, minDate(to, archiveEnd))) await fetchRange(address, a, b, true);
      const recent = maxDate(from, addDays(archiveEnd, 1));
      if (recent <= to) await fetchRange(address, recent, to, false);
    }
  }

  return {
    /** Runs once at a time per user, and never throws. */
    refresh(userId: number): Promise<void> {
      const active = running.get(userId);
      if (active) return active;
      const work = refresh(userId)
        .catch((error) => console.warn("Weather was not updated:", error instanceof Error ? error.message : error))
        .finally(() => running.delete(userId));
      running.set(userId, work);
      return work;
    },
    async refreshAll(): Promise<void> {
      for (const u of db.select({ id: userTable.id }).from(userTable).all()) await this.refresh(u.id);
    },
  };
}
export type Weather = ReturnType<typeof createWeather>;

export interface LocalHour { date: ISODate; hour: number; temperatureC: number; humidity: number | null; precipitationMm: number | null; windKmh: number | null; cloudCover: number | null; solarWm2: number | null }

/** Stored hours for a range of local dates, each from the address lived at that day. */
export function localHours(db: Db, user: User, from: ISODate, to: ISODate): LocalHour[] {
  const periods = addressPeriods(db.select().from(profileAddress).where(eq(profileAddress.userId, user.id)).all());
  const format = new Intl.DateTimeFormat("en-CA", { timeZone: user.timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const result: LocalHour[] = [];
  for (const p of periods) {
    const start = maxDate(p.from, from);
    const end = minDate(p.to, to);
    if (start > end) continue;
    const rows = db.select().from(weatherHour)
      .where(and(eq(weatherHour.addressId, p.address.id), gte(weatherHour.hour, hourOf(start) - 14), lt(weatherHour.hour, hourOf(end) + 38)))
      .orderBy(weatherHour.hour).all();
    for (const { hour, ...r } of rows) {
      const parts = Object.fromEntries(format.formatToParts(hour * 3_600_000).map((x) => [x.type, x.value]));
      const date = `${parts.year}-${parts.month}-${parts.day}`;
      if (date < start || date > end) continue;
      result.push({
        date, hour: Number(parts.hour), temperatureC: r.temperatureC, humidity: r.humidity, precipitationMm: r.precipitationMm,
        windKmh: r.windKmh, cloudCover: r.cloudCover, solarWm2: r.solarWm2,
      });
    }
  }
  return result;
}

const STATES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut", DE: "Delaware", DC: "District of Columbia",
  FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois", IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine",
  MD: "Maryland", MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana", NE: "Nebraska", NV: "Nevada",
  NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York", NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon",
  PA: "Pennsylvania", RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah", VT: "Vermont", VA: "Virginia",
  WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};
