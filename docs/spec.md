# piggybenki: Product and Technical Specification

**Version:** 0.6.0 (draft)
**Date:** 2026-12-30
**Source:** `2026 Budget_ Tracking.xlsx` (tabs: Tracking, Bills Tracking, Expenses, Utilities)

## 1. Overview

piggybenki is a budget app that replaces the spreadsheet. Phase 1 is a self-hosted web app run as a Docker container. Phase 2 adds a local desktop app built with Electrobun.

In both, you define income and expenses once. The app then builds each paycheck's plan, tracks bills and records utility cost and usage against local weather.

### Goals
- Enter a value once and have it appear everywhere it is used.
- Keep a history of what changed, when it changed and when it took effect.
- Never rewrite past paychecks or bills when a current value changes.
- Offer light and dark modes.

### Not in version 1
Bank connections, initiating payments, tax calculation, native mobile apps and shared budgets between users.

### Assumptions to confirm
- Each user has a separate, private budget. A household sharing one budget uses one account.
- Your pay is twice a month (24 checks a year), with dates and amounts that vary slightly.
- Check amounts are take-home pay.
- "How a check was used" means an amount per expense, not every individual purchase.

## 2. Views

| View | Purpose |
|---|---|
| Dashboard | Next check, unallocated amount, bills overdue or due in the next 30 days, warnings |
| Budget | Create and edit expenses and see their history. Each item is called an expense |
| Income | Record how each paycheck was used |
| Bills | Recurring bills, due dates and payments |
| Reminders | Unpaid bills that are due soon or overdue, and notification settings |
| Utilities | Cost, usage and weather charts |
| Estimator | Project income, costs and what is left over a chosen period |
| Profile | Name, address, time zone, preferences |
| Settings | Pay schedules, accounts, theme, import, export; admin: users and backups |

## 3. Profiles and pay

### User profile
- Name, email and password
- Home address
- Time zone (suggested from the address, editable)
- Currency (default USD), temperature unit and theme

The first account created is the administrator, who can turn new sign-ups on or off. Users see only their own data.

The time zone sets what "today" means for due dates and how weather hours are shown. The city or postal code sets the weather location. A move is recorded with an effective date, so past weather stays tied to the old address.

### Pay schedules
| Schedule | Checks a year | Setup |
|---|---|---|
| Weekly | 52 | Weekday |
| Every two weeks | 26 | A known pay date |
| Twice a month (your choice) | 24 | Two days of the month |
| Monthly | 12 | Day of the month |
| Every 3 months, every 6 months or yearly | 4, 2 or 1 | A known payment date |
| Custom | As entered | List of dates |
| No set schedule | None | Each payment is added by hand |

- Each schedule has a default amount, effective dates and a rule for weekends and holidays (earlier, later or no change).
- A user can have more than one income source, each with its own schedule. One is marked primary and funds expenses unless an expense names another.
- Each income has a type: paycheck, business or side work, investment, rental, pension or benefits, or other. The type sets the wording and a usual schedule.
- A single payment can be added to any income, such as a bonus or a payout. On an income with a schedule it is extra, so only percent expenses are taken from it.
- An income with no set schedule cannot be primary, and can only fund expenses entered per check or as a percent.
- Changing schedules creates a new one from an effective date. Past checks stay as they were.

## 4. Budget and expenses

### Fields
- Name, category, notes
- Type: fixed amount or percent of check (tithing and savings are 10%)
- Income it comes from: the primary one, a named one or, for a percent, all income
- Frequency entered: per check, monthly, every 6 months or yearly
- Effective start date and optional end date
- Linked bill (optional)
- Sort order

### Calculated amounts
Enter an amount at any frequency. The app shows the per check, monthly, 6-month and yearly equivalents.

The app converts the entry to a yearly amount, then divides by the number of checks a year (N) in the funding schedule.

| Entered as | Yearly amount | Per check |
|---|---|---|
| Per check | amount x N | amount |
| Monthly | amount x 12 | yearly / N |
| Every 6 months | amount x 2 | yearly / N |
| Yearly | amount | yearly / N |

Per-check amounts round up to the next cent, which matches the sheet (1,234.00 a year becomes 51.42 with 24 checks). Amounts entered per check are not converted when the schedule changes, so the app asks you to review them.

The view also shows total planned per check, month and year, and the remainder against income.

### Change history
- Editing an amount creates a new version with an **effective date**. It does not overwrite the old one.
- Each version stores old value, new value, effective date, time recorded, user and an optional reason.
- Corrections (typos) are a separate action. They replace the wrong value and stay in the audit log.
- Each expense has a timeline and a chart of its amount over time.
- "Delete" ends or archives an expense, so past checks keep it.

Example: the mortgage allocation changes from 812.34 to 845.50 effective 2026-06-01. Earlier checks keep 812.34.

## 5. Income (tracking view)

### Layout
A grid like the current Tracking tab: checks as columns (date and amount), expenses as rows, with total and unallocated at the bottom. The first column stays fixed while scrolling. On narrow screens, show one check at a time.

### Behavior
- The pay schedule generates upcoming checks. Dates and amounts are editable.
- Each check's rows fill in from the expense versions in effect on its date.
- Each cell holds a **planned** amount (automatic), an **actual** amount (editable) and a status: pending, done or skipped.
- Changing an expense updates planned amounts on open checks from the effective date. Actual amounts you typed are never overwritten.
- Percent expenses recalculate when the check amount changes.
- Closing a check locks it. Reopening it is logged.
- One-off lines can be added to a single check.
- A negative unallocated amount is highlighted.

## 6. Bills

### Fields
Name, expected amount (fixed, percent of checks or varies), frequency (per check, monthly, every 2, 3 or 6 months, or yearly), due day, autopay, account with the company (optional nickname and last four digits, in a section that is closed until used), the account it is paid from (nickname and last four digits), linked expense, start and end dates.

### Behavior
- Each bill generates one instance per cycle with expected amount, due date, actual amount, paid date and status (upcoming, due, paid, overdue, not applicable).
- A percentage bill, such as 10% tithing, counts every check dated in its month, from one income or all of them. It follows changes to those checks until it is paid.
- A bill on every check is due on each pay date of one income, which you choose if you have several. It moves with its check, and paid ones are kept.
- Views: month-by-month grid (like the current tab), list by due date and calendar.
- Autopay bills still need confirming, unless you turn on auto-mark for that bill.
- **Funding check:** warn when what the linked expense sets aside over a cycle is less than the bill. For example, a mortgage payment of 1,690.99 while the checks set aside 1,624.68 a month.
- **Date check:** warn on dates far from the cycle. For example, a due date in 1936.

### Reminders
- Lists unpaid bills from a chosen number of days before they are due (3 by default) until they are paid. Reminders can be turned off, and bills on autopay can be left out.
- The menu shows how many there are.
- Dismissing one hides it until the bill reaches its next stage: due soon, due today, then overdue. Changing the due date brings it back.
- Each device can turn on browser notifications. One is shown at each stage, and several bills share one notification. It names the bill and not the amount.
- Notifications come from the open page, so no outside push service is used. They need piggybenki open in a tab, and a browser only allows them at localhost or over HTTPS.

## 7. Utilities

### Data
- **Provider:** for example City Power or Valley Gas.
- **Service:** power, water, gas, trash, internet or custom.
- **Statement:** provider, statement date, service period start and end, due date, total.
- **Statement lines:** one per service, with cost, usage and unit (kWh, TGAL, DTH, GB or pickups). One statement can cover several services, such as power and water.
- Usage is optional for flat-fee services such as trash and internet.
- A statement fills the actual amount on its linked bill, so it is entered only once.

### Weather
- Store hourly temperature, humidity, precipitation, wind, cloud cover and solar radiation for the location in your profile.
- Proposed source: [Open-Meteo](https://open-meteo.com/en/terms). It needs no API key for non-commercial use under 10,000 calls a day, and requires CC BY 4.0 attribution.
- A scheduled job fetches new hours, backfills from your earliest statement and fills gaps after downtime.
- Values are modeled for the area, not measured at your house.
- The app keeps working if the weather service is unreachable.

### Visualizations
- Cost by month, stacked by service
- Usage by month, compared with the same month last year
- Usage per day against average temperature, using each statement's service period
- Heating and cooling degree days (base 65 F, adjustable) against gas and power use
- Hourly temperature, as a line chart and a day-by-hour heatmap
- Cost per unit over time

Bills give monthly usage only, so weather can be hourly but usage cannot. Hourly usage import from a meter file is a later option.

## 8. Budget estimator

### Periods
One month, any number of months, one year or a custom date range. The start date defaults to today.

### Inputs
All taken from your data, with nothing to re-enter:
- Pay schedules and check amounts
- Expenses, including future changes and end dates
- Bills, including 6-month and yearly ones
- Utility history, to estimate bills that vary (same month last year, otherwise the recent average)
- One-time income or costs you add

A bill linked to an expense is counted once.

### Results
- Total income, costs and amount left over
- Breakdown by category and by month, with a running balance chart
- Months where bills exceed what is set aside
- Each figure marked as fixed or estimated

### Two ways to count
- **By date (default):** counts the checks and bills that fall inside the period, so a month with three checks shows three.
- **Average:** spreads yearly amounts evenly, like the Expenses tab's per month and per year columns.

### What-if scenarios
Change income or expenses, for example a raise or a paid-off loan, and compare with the current plan. Scenarios can be saved and never change real data.

The estimate starts from zero unless you enter a starting balance. It is a projection, not a guarantee.

## 9. Appearance and usability
- Built on shadcn/ui and its theme tokens.
- Light, dark and follow-system modes, plus a choice of accent color and gray, saved per user. Charts follow the theme.
- Desktop and phone layouts.
- Keyboard entry in grids (arrows, Tab, Enter) and undo for the last edit.
- Status is shown with text or icons as well as color, with WCAG AA contrast.

### Icons
- Use icons, never emojis, anywhere in the web or desktop app, including navigation, status, empty states, notifications and menus.
- One icon set throughout: [Lucide](https://lucide.dev), bundled with the app so it works offline.
- Icons follow the text color, so they work in light and dark modes.
- Icon-only buttons have a text label for screen readers and a tooltip.

## 10. Technical design

### Proposed stack
| Layer | Choice |
|---|---|
| Frontend | React, TypeScript, Vite; TanStack Table; Apache ECharts |
| Backend | TypeScript on Bun with Hono; scheduled jobs for weather and cycle generation |
| Database | SQLite through Bun's built-in driver, with Drizzle for migrations |
| Shared code | Workspace packages for calculations, data access, API and UI |
| Packaging | One multi-stage Docker image |

### Container
```yaml
services:
  piggybenki:
    image: piggybenki:0.1.0
    ports: ["8080:8080"]
    volumes: ["./data:/data"]
    environment:
      TZ: America/Denver  # server default; each profile sets its own
    restart: unless-stopped
```
- All state lives in `/data`. Database migrations run at startup, after an automatic backup.
- Health check at `/health`. Nightly backup with configurable retention.
- Runs as a non-root user.

### Main records
`user`, `profile_address`, `income_source`, `pay_schedule`, `paycheck`, `scenario`, `scenario_change`, `one_time_item`, `expense`, `expense_version`, `check_line`, `account`, `bill`, `bill_instance`, `provider`, `statement`, `statement_line`, `weather_hour`, `audit_log`

Money is stored as integer cents. Weather times are stored in UTC and shown in local time.

### Security
- Login required, with hashed passwords and session expiry. No default password.
- Intended for a home network. For remote access, use a VPN or an HTTPS reverse proxy.
- No full account numbers or bank logins are stored. Account fields accept only the last four digits.
- Every record belongs to one user, and every request is checked against that owner.
- The street address stays in your database. Weather and location lookups send only the city or postal code, coordinates and dates.

### Code layout
Built this way from the start so Phase 2 reuses it:

| Package | Contents |
|---|---|
| `core` | Pay schedules, expense math, estimator. No web or database code |
| `data` | Schema, migrations, queries |
| `api` | Application services and scheduled jobs, plus HTTP routes for the server |
| `ui` | React views, themes and icons; calls services over HTTP or Electrobun RPC |
| `apps/server` | Docker entry point |
| `apps/desktop` | Electrobun entry point (Phase 2) |

## 11. Import and export
- One-time import from the workbook, with a preview to map rows and fix problems before saving.
- Items the import should flag: stale income on the Expenses tab, amounts that differ between tabs, `x` markers (treat as not applicable), gas rows without statement dates and the two bad dates.
- Export to CSV and XLSX.

## 12. Delivery phases

### Phase 1: Docker web app

| App version | Scope |
|---|---|
| 0.1 | Container, login, profiles, pay schedules, themes, expenses with history, checks view |
| 0.2 | Bills, funding and date warnings, dashboard |
| 0.3 | Utilities, weather, charts |
| 0.4 | Budget estimator and what-if scenarios |
| 0.5 | Workbook import, export, backup settings |
| 1.0 | Fixes and polish after a parallel run with the sheet (still to do; 2.1 was built first) |
| 2.1 | Reminders for due bills, with browser notifications |
| 2.2 | Several kinds of income, such as paychecks, rent and investment payouts |
| 2.3 | New name, piggybenki, and a welcome screen: shown once to each person, then from How it works in the menu |
| 2.4 | The Expenses page becomes Budget |
| 2.5 | Bills and Income show 1, 3 or 6 months, or a year |

### Phase 2: Desktop app
| App version | Scope |
|---|---|
| 3.0 | Local macOS app with native window and menus, backup and restore |
| 3.1 | Native notifications for due bills, menu bar icon |
| 3.2 | Signed and notarized macOS installer, automatic updates |
| Later, on request | Windows and Linux release builds |

## 13. Phase 2: local desktop app

[Electrobun](https://docs.electrobun.dev/electrobun/guides/what-is-electrobun/) builds desktop apps with TypeScript and web views. It uses Bun by default, so the Phase 1 code carries over.

### Local only
- Data lives in a SQLite file on the computer. No Docker or server is needed, and there is no connection to the web app and no sync.
- The interface talks to the app over Electrobun RPC and opens no network port.
- The only network use is weather and location lookup, plus update checks from 3.2.
- A backup file exported from the web app can be imported to move your data over.

### Behavior
- Same views, themes and calculations as the web app
- Local profile with an optional app lock
- File dialogs for import and export, remembered window size and position
- Due-bill notifications and menu bar icon while the app is running
- Weather and recurring items catch up when the app opens
- Data kept in the operating system's app data folder, separate from the app, so updates do not remove it
- Automatic local backup before each database migration

### Window frame and menus
The app uses the native frame of the operating system it is built for. It does not draw imitation window buttons.

| Build | Title bar and window buttons | Menus and shortcuts |
|---|---|---|
| macOS (default) | `hiddenInset`: content reaches the top, with native traffic lights at top left | macOS menu bar, Command key |
| Windows | `default`: standard title bar and caption buttons | Windows menus, Control key |
| Linux | `default`: title bar from the window manager | In-app menu if native menus are unavailable, Control key |

- On macOS, the header leaves room for the traffic lights and can be dragged to move the window. Controls in it stay clickable.
- Do not use `hiddenInset` on Windows without building replacement window buttons.
- The build selects these settings from the target platform. Fonts follow the system font.
- The app uses the system web view, so no browser engine is bundled.

### Builds
| Command | Result |
|---|---|
| `bun run build:desktop` | macOS only (default), for the architecture of the build machine |
| `bun run build:desktop --target=windows` | Windows, run on Windows |
| `bun run build:desktop --target=linux` | Linux, run on Linux |

- CI builds macOS by default. Other platforms run only when requested.
- macOS 14 or later. Apple Silicon and Intel are separate builds.
- macOS signing and notarization must run on macOS.
- Pin the Electrobun version and test each upgrade.

References: [BrowserWindow options](https://blackboard.sh/electrobun/docs/apis/browser-window/), [cross-platform builds](https://docs.electrobun.dev/electrobun/guides/cross-platform-development/).

### Naming
- App name in the interface, window title, menus and installer: piggybenki, always in lowercase
- Docker image, service and package names: `piggybenki`
- The app was called Savve until version 2.3. The database file, backup files, sign-in cookie and saved browser settings keep `savve` in their names, so upgrading loses nothing
- Icon: Lucide's piggy bank, white on black (`#171717`). The web icons are in `packages/ui/public`, and the Mac one is `assets/icon/piggybenki.icns`

## 14. Acceptance criteria
1. A new expense appears on every open check from its effective date.
2. Changing an amount leaves closed checks unchanged and adds a history entry.
3. Imported 2026 checks match the sheet's per-line amounts to the cent.
4. A bill that is underfunded shows a warning.
5. Utility charts show cost, usage and weather for the same period.
6. Data survives removing and recreating the container.
7. Every view is readable in light and dark modes, and uses icons with no emojis.
8. Each pay schedule type generates the correct check dates and per-check amounts.
9. One user cannot view or change another user's data.
10. A one-year estimate matches the sum of its monthly estimates.
11. Saving a scenario changes no real records.

Version 2.1: a bill gives one notification at each stage on each device, and none once it is paid.

Phase 2:

12. The standalone app runs with Docker stopped and no network.
13. A web app backup imports into the desktop app with identical totals.
14. Updating the app keeps all data.
15. The default build produces only a macOS app.
16. The macOS window shows native traffic lights that do not overlap content, and can be moved, resized and made full screen.

## Change log

| Spec version | Date | Changes |
|---|---|---|
| 0.1.0 | 2026-12-30 | First draft, based on the 2026 workbook |
| 0.2.0 | 2026-12-30 | Added multiple pay schedules and income sources, user profiles with address and time zone, and the budget estimator with what-if scenarios. Each user now has a separate budget. Updated per-check math, data records, security, phases and acceptance criteria |
| 0.3.0 | 2026-12-30 | Added Phase 2 Electrobun desktop app with standalone and connected modes. Changed the backend from Python and FastAPI to TypeScript on Bun so both apps share code. Added code layout |
| 0.4.0 | 2026-12-30 | Desktop app is now local only; removed connected mode. Added native window frame and menu rules for each operating system. macOS is the default build target |
| 0.5.0 | 2026-12-30 | Added icon rules: Lucide icons and no emojis in either app |
| 0.6.0 | 2026-12-30 | Named the app Savve and updated the title, Docker image and service names |
| 0.6.1 | 2026-12-30 | Renamed the Checks section to Income. Added shadcn/ui, and a choice of accent color and gray per user |
| 0.6.2 | 2026-12-30 | Added percentage bills, and account nicknames with the last four digits |
| 0.6.3 | 2026-12-30 | Added a per check frequency for bills |
| 0.7.0 | 2026-12-30 | Moved the desktop app from versions 2.x to 3.x. Version 2.1 is now due-bill reminders in the web app |
| 0.7.1 | 2026-12-30 | Added income types, longer schedules, income with no set schedule and single payments. Added the app icon beside the name |
| 0.7.2 | 2026-12-30 | A percent expense can come from all income |
| 0.8.0 | 2026-12-30 | Renamed the app Piggybonk. Added a welcome screen that explains how the app works |
| 0.8.1 | 2026-12-30 | Renamed the app piggybenki, always in lowercase |
| 0.8.2 | 2026-12-30 | The bill form shows Paid from first and tucks the account with the company into an optional section |
| 0.8.3 | 2026-12-30 | Income and bills are created at least six months ahead and always to the end of a year |
| 0.8.4 | 2026-12-30 | Home shows bills due in the next 30 days |
| 0.9.0 | 2026-12-30 | Renamed the Expenses page to Budget. Its items are still called expenses, and old links still work |
| 0.9.1 | 2026-12-30 | Bills and Income can show 1, 3 or 6 months from the current month, or a calendar year. The choice is kept on each device |
