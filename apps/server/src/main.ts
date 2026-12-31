import { join, normalize, resolve } from "node:path";
import { createWeather, startJobs } from "@piggybenki/api";
import { createHttpApi } from "@piggybenki/api/http";
import { openDatabase } from "@piggybenki/data";

// This file runs from src/ in development and dist/ in the container, both three levels below the root.
const root = resolve(import.meta.dir, "../../..");
const dataDir = resolve(process.env.PIGGYBENKI_DATA ?? join(root, "data"));
const port = Number(process.env.PORT ?? 8080);
const keep = Number(process.env.PIGGYBENKI_BACKUP_KEEP ?? 14);
if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error("PORT must be a port number.");
if (!Number.isInteger(keep) || keep < 1) throw new Error("PIGGYBENKI_BACKUP_KEEP must be a whole number of 1 or more.");

const backups = join(dataDir, "backups");
const db = openDatabase({ path: join(dataDir, "savve.db"), migrations: join(root, "packages/data/migrations"), backups, keep });
const weather = createWeather(db);
const stopJobs = startJobs({ db, backups, keep, weather });
const api = createHttpApi(db, { backups, keep, refreshWeather: (id) => weather.refresh(id) });
const web = join(root, "packages/ui/dist");

const SECURITY_HEADERS = {
  "Content-Security-Policy":
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "same-origin",
};

async function serveWeb(pathname: string): Promise<Response> {
  let path: string;
  try {
    path = normalize(decodeURIComponent(pathname));
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  const file = Bun.file(join(web, path));
  const isAsset = path.startsWith("/assets/");
  if (path !== "/" && join(web, path).startsWith(web) && (await file.exists())) {
    return new Response(file, {
      headers: { ...SECURITY_HEADERS, "Cache-Control": isAsset ? "public, max-age=31536000, immutable" : "no-cache" },
    });
  }
  if (isAsset) return new Response("Not found", { status: 404 });
  return new Response(Bun.file(join(web, "index.html")), { headers: { ...SECURITY_HEADERS, "Cache-Control": "no-cache" } });
}

const server = Bun.serve({
  port,
  fetch(request) {
    const { pathname } = new URL(request.url);
    return pathname === "/health" || pathname.startsWith("/api/") || pathname === "/api" ? api.fetch(request) : serveWeb(pathname);
  },
});
console.log(`piggybenki is running on port ${server.port}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, async () => {
    stopJobs();
    await server.stop();
    db.$client.close();
    process.exit(0);
  });
}
