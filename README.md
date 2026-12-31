# piggybenki

A self-hosted budget app. You enter income and expenses once, and it plans each paycheck. The full plan is in [docs/spec.md](docs/spec.md); this is version 2.3.3.

## Run it

```bash
docker compose up -d --build
```

Open http://localhost:8080. The first account you create is the administrator, and new sign-ups are off after that until you turn them on in Settings.

- If port 8080 is taken, choose another: `PIGGYBENKI_PORT=8090 docker compose up -d --build`.
- Everything is stored in `./data`, with nightly and pre-upgrade backups in `./data/backups`.
- On Linux the container's user (id 1000) must be able to write to `./data`: `mkdir -p data && sudo chown 1000 data`.
- piggybenki is meant for a home network. To reach it from outside, use a VPN or an HTTPS reverse proxy that sets `X-Forwarded-Proto`.

### Restore a backup

Stop the container, replace `data/savve.db` with the backup file, delete `data/savve.db-wal` and `data/savve.db-shm`, then start it again.

## What it connects to

piggybenki contacts one outside service, [Open-Meteo](https://open-meteo.com/), to compare utility use with the weather. It sends your city or postal code, approximate coordinates and dates, and never your street, name or amounts. Without an address in your profile it sends nothing, and everything else works offline.

## Upgrade from Savve

The app was called Savve before version 2.3. Your data in `./data` works as it is, and you stay signed in. Stop the old container before you start this version, because both use the same port, and set the port with `PIGGYBENKI_PORT` instead of `SAVVE_PORT`.

```bash
docker stop savve-savve-1
```

## Move from the spreadsheet

Open Settings, choose Import workbook, and pick the 2026 budget workbook. The file is read in your browser, and you review every check, expense, bill and date before anything is saved. Settings also exports everything to Excel or CSV.

## Reminders

piggybenki lists bills that are due soon or overdue under Reminders, where you choose how many days ahead to start. You can also turn on notifications for each device. They come from the open page, not from an outside service, so keep piggybenki open in a tab. Browsers allow them only at `localhost` or over HTTPS.

## Change the look

Open Settings, then Appearance. Choose light, dark or system, an accent color, and a shade of gray. The choice is saved to your account.

## Develop

Bun is installed with the project, so only Node is needed to begin.

```bash
npx bun@1.5.0 install
npm run dev
```

Open http://localhost:5173. Set `PORT` to move the API off 8080. Development data is kept in `.dev-data`.

| Command | Does |
|---|---|
| `npm test` | Runs the tests |
| `npm run typecheck` | Checks types |
| `npm run build` | Builds the web app and server |
| `npm run db:generate` | Writes a migration after a change to `packages/data/src/schema.ts` |

## Layout

| Folder | Contents |
|---|---|
| `packages/core` | Pay dates, expense and bill math, estimates, and reading and writing workbooks. No web or database code |
| `packages/data` | Schema, migrations, backups |
| `packages/api` | Services, scheduled jobs and HTTP routes |
| `packages/ui` | React app. `src/client.ts` is the only file that knows about HTTP. Built on [shadcn/ui](https://ui.shadcn.com) (`src/components/ui`) and Lucide icons; theme colors are in `src/themes.css` |
| `apps/server` | Docker entry point |
