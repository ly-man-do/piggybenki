import type { Cadence, Frequency, IncomeKind, LineStatus, ScenarioChange, Service, ThemeBase, ThemeColor, ThemeMode, Unit, WeekendRule } from "@piggybenki/core";
import { sql } from "drizzle-orm";
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex, type AnySQLiteColumn } from "drizzle-orm/sqlite-core";

const id = () => integer("id").primaryKey({ autoIncrement: true });
/** UTC instant as an ISO string. */
const recordedAt = (name: string) => text(name).notNull().default(sql`(strftime('%Y-%m-%dT%H:%M:%fZ','now'))`);
const owner = () => integer("user_id").notNull().references((): AnySQLiteColumn => user.id, { onDelete: "cascade" });
const flag = (name: string) => integer(name, { mode: "boolean" }).notNull().default(false);

export const user = sqliteTable("user", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  isAdmin: flag("is_admin"),
  timeZone: text("time_zone").notNull(),
  currency: text("currency").notNull().default("USD"),
  temperatureUnit: text("temperature_unit").$type<"F" | "C">().notNull().default("F"),
  theme: text("theme").$type<ThemeMode>().notNull().default("system"),
  themeColor: text("theme_color").$type<ThemeColor>().notNull().default("neutral"),
  themeBase: text("theme_base").$type<ThemeBase>().notNull().default("neutral"),
  /** Days before a bill is due that its reminder starts. Null turns reminders off. */
  remindDays: integer("remind_days").default(3),
  remindAutopay: integer("remind_autopay", { mode: "boolean" }).notNull().default(true),
  /** Set once the welcome screen has been seen. */
  welcomed: flag("welcomed"),
  createdAt: recordedAt("created_at"),
});

export const session = sqliteTable("session", {
  tokenHash: text("token_hash").primaryKey(),
  userId: owner(),
  expiresAt: integer("expires_at").notNull(),
}, (t) => [index("session_user").on(t.userId)]);

export const appSetting = sqliteTable("app_setting", { key: text("key").primaryKey(), value: text("value").notNull() });

export const profileAddress = sqliteTable("profile_address", {
  id: id(),
  userId: owner(),
  street: text("street").notNull(),
  city: text("city").notNull(),
  region: text("region").notNull(),
  postalCode: text("postal_code").notNull(),
  effectiveDate: text("effective_date").notNull(),
  /** Found from the city or postal code, and used only for weather. */
  latitude: real("latitude"),
  longitude: real("longitude"),
  createdAt: recordedAt("created_at"),
}, (t) => [uniqueIndex("address_user_date").on(t.userId, t.effectiveDate)]);

export const incomeSource = sqliteTable("income_source", {
  id: id(),
  userId: owner(),
  name: text("name").notNull(),
  kind: text("kind").$type<IncomeKind>().notNull().default("paycheck"),
  isPrimary: flag("is_primary"),
  createdAt: recordedAt("created_at"),
}, (t) => [
  index("income_user").on(t.userId),
  uniqueIndex("income_one_primary").on(t.userId).where(sql`${t.isPrimary} = 1`),
]);

export const paySchedule = sqliteTable("pay_schedule", {
  id: id(),
  userId: owner(),
  incomeSourceId: integer("income_source_id").notNull().references(() => incomeSource.id, { onDelete: "cascade" }),
  cadence: text("cadence", { mode: "json" }).$type<Cadence>().notNull(),
  weekendRule: text("weekend_rule").$type<WeekendRule>().notNull(),
  amountCents: integer("amount_cents").notNull(),
  effectiveFrom: text("effective_from").notNull(),
  effectiveTo: text("effective_to"),
  createdAt: recordedAt("created_at"),
}, (t) => [index("schedule_user").on(t.userId), uniqueIndex("schedule_source_from").on(t.incomeSourceId, t.effectiveFrom)]);

export const paycheck = sqliteTable("paycheck", {
  id: id(),
  userId: owner(),
  incomeSourceId: integer("income_source_id").notNull().references(() => incomeSource.id, { onDelete: "cascade" }),
  /** The date the schedule called for. With the source, it identifies the check when the real date is edited. */
  scheduledDate: text("scheduled_date").notNull(),
  date: text("date").notNull(),
  amountCents: integer("amount_cents").notNull(),
  dateEdited: flag("date_edited"),
  amountEdited: flag("amount_edited"),
  closedAt: text("closed_at"),
  /** Added by hand instead of by a schedule. */
  extra: flag("extra"),
  /** Kept as a marker so a removed check is not generated again. */
  removedAt: text("removed_at"),
}, (t) => [uniqueIndex("paycheck_source_scheduled").on(t.incomeSourceId, t.scheduledDate), index("paycheck_user_date").on(t.userId, t.date)]);

export const expense = sqliteTable("expense", {
  id: id(),
  userId: owner(),
  name: text("name").notNull(),
  category: text("category").notNull().default(""),
  notes: text("notes").notNull().default(""),
  startDate: text("start_date").notNull(),
  endDate: text("end_date"),
  sortOrder: integer("sort_order").notNull().default(0),
  /** Set when a new pay schedule makes a per-check amount worth a second look. */
  needsReview: flag("needs_review"),
  createdAt: recordedAt("created_at"),
}, (t) => [index("expense_user").on(t.userId)]);

export const expenseVersion = sqliteTable("expense_version", {
  id: id(),
  userId: owner(),
  expenseId: integer("expense_id").notNull().references(() => expense.id, { onDelete: "cascade" }),
  type: text("type").$type<"fixed" | "percent">().notNull(),
  amountCents: integer("amount_cents"),
  frequency: text("frequency").$type<Frequency>(),
  percentBp: integer("percent_bp"),
  /** Null means the primary income source. */
  incomeSourceId: integer("income_source_id").references(() => incomeSource.id, { onDelete: "set null" }),
  /** Set when a percentage comes out of every income. */
  allIncome: flag("all_income"),
  effectiveDate: text("effective_date").notNull(),
  reason: text("reason").notNull().default(""),
  recordedAt: recordedAt("recorded_at"),
}, (t) => [index("version_expense").on(t.expenseId, t.effectiveDate), index("version_user").on(t.userId)]);

export const checkLine = sqliteTable("check_line", {
  id: id(),
  userId: owner(),
  paycheckId: integer("paycheck_id").notNull().references(() => paycheck.id, { onDelete: "cascade" }),
  /** Null for a one-off line, which uses `label`. */
  expenseId: integer("expense_id").references(() => expense.id, { onDelete: "restrict" }),
  label: text("label"),
  plannedCents: integer("planned_cents").notNull(),
  actualCents: integer("actual_cents"),
  status: text("status").$type<LineStatus>().notNull().default("pending"),
}, (t) => [uniqueIndex("line_check_expense").on(t.paycheckId, t.expenseId), index("line_user").on(t.userId)]);

/** A label such as "Checking 1234". Full account numbers are never stored. */
export const account = sqliteTable("account", {
  id: id(),
  userId: owner(),
  /** A nickname, such as Checking. */
  name: text("name").notNull(),
  /** Never more than the last four digits. */
  last4: text("last4").notNull().default(""),
}, (t) => [uniqueIndex("account_user_name").on(t.userId, t.name, t.last4)]);

export const bill = sqliteTable("bill", {
  id: id(),
  userId: owner(),
  name: text("name").notNull(),
  category: text("category").notNull().default(""),
  notes: text("notes").notNull().default(""),
  /** Null when the amount varies or is a percentage. */
  expectedCents: integer("expected_cents"),
  /** Set when the bill is a percentage of the checks in its month. */
  percentBp: integer("percent_bp"),
  /** The income a percentage counts. Null means all of it. */
  incomeSourceId: integer("income_source_id").references(() => incomeSource.id, { onDelete: "set null" }),
  /** The account with the company being paid. Never more than the last four digits. */
  accountNickname: text("account_nickname").notNull().default(""),
  accountLast4: text("account_last4").notNull().default(""),
  intervalMonths: integer("interval_months").notNull(),
  firstDue: text("first_due").notNull(),
  dueDay: integer("due_day").notNull(),
  endDate: text("end_date"),
  autopay: flag("autopay"),
  /** Marks an autopay bill as paid on its due date without asking. */
  autoMark: flag("auto_mark"),
  accountId: integer("account_id").references(() => account.id, { onDelete: "set null" }),
  expenseId: integer("expense_id").references(() => expense.id, { onDelete: "set null" }),
  createdAt: recordedAt("created_at"),
}, (t) => [index("bill_user").on(t.userId)]);

export const billInstance = sqliteTable("bill_instance", {
  id: id(),
  userId: owner(),
  billId: integer("bill_id").notNull().references(() => bill.id, { onDelete: "cascade" }),
  /** The month it belongs to, as YYYY-MM. */
  cycle: text("cycle").notNull(),
  dueDate: text("due_date").notNull(),
  dueEdited: flag("due_edited"),
  expectedCents: integer("expected_cents"),
  percentBp: integer("percent_bp"),
  actualCents: integer("actual_cents"),
  paidDate: text("paid_date"),
  notApplicable: flag("not_applicable"),
  /** The key of the reminder that was dismissed. */
  reminderDismissed: text("reminder_dismissed"),
}, (t) => [uniqueIndex("instance_bill_cycle").on(t.billId, t.cycle), index("instance_user_due").on(t.userId, t.dueDate)]);

export const provider = sqliteTable("provider", {
  id: id(),
  userId: owner(),
  name: text("name").notNull(),
  billId: integer("bill_id").references(() => bill.id, { onDelete: "set null" }),
}, (t) => [uniqueIndex("provider_user_name").on(t.userId, t.name)]);

export const statement = sqliteTable("statement", {
  id: id(),
  userId: owner(),
  providerId: integer("provider_id").notNull().references(() => provider.id, { onDelete: "cascade" }),
  statementDate: text("statement_date"),
  periodStart: text("period_start"),
  periodEnd: text("period_end"),
  dueDate: text("due_date"),
  totalCents: integer("total_cents").notNull(),
  /** The bill this statement filled in. */
  billInstanceId: integer("bill_instance_id").references(() => billInstance.id, { onDelete: "set null" }),
  createdAt: recordedAt("created_at"),
}, (t) => [index("statement_user").on(t.userId), index("statement_provider").on(t.providerId)]);

export const statementLine = sqliteTable("statement_line", {
  id: id(),
  userId: owner(),
  statementId: integer("statement_id").notNull().references(() => statement.id, { onDelete: "cascade" }),
  service: text("service").$type<Service>().notNull(),
  /** Names a custom service. */
  label: text("label").notNull().default(""),
  /** Null when the provider gives one total for several services. */
  costCents: integer("cost_cents"),
  usage: real("usage"),
  unit: text("unit").$type<Unit>(),
}, (t) => [index("statement_line_statement").on(t.statementId), index("statement_line_user").on(t.userId)]);

/** Metric values. `hour` counts whole hours since 1970 in UTC. */
export const weatherHour = sqliteTable("weather_hour", {
  addressId: integer("address_id").notNull().references(() => profileAddress.id, { onDelete: "cascade" }),
  hour: integer("hour").notNull(),
  userId: owner(),
  temperatureC: real("temperature_c").notNull(),
  humidity: real("humidity"),
  precipitationMm: real("precipitation_mm"),
  windKmh: real("wind_kmh"),
  cloudCover: real("cloud_cover"),
  solarWm2: real("solar_wm2"),
  /** Recent hours come from the forecast model and are replaced once the archive has them. */
  final: flag("final"),
}, (t) => [primaryKey({ columns: [t.addressId, t.hour] }), index("weather_user").on(t.userId)]);

export const oneTimeItem = sqliteTable("one_time_item", {
  id: id(),
  userId: owner(),
  name: text("name").notNull(),
  date: text("date").notNull(),
  /** Positive for income, negative for a cost. */
  amountCents: integer("amount_cents").notNull(),
}, (t) => [index("one_time_user").on(t.userId)]);

export const scenario = sqliteTable("scenario", {
  id: id(),
  userId: owner(),
  name: text("name").notNull(),
  createdAt: recordedAt("created_at"),
}, (t) => [index("scenario_user").on(t.userId)]);

export const scenarioChange = sqliteTable("scenario_change", {
  id: id(),
  userId: owner(),
  scenarioId: integer("scenario_id").notNull().references(() => scenario.id, { onDelete: "cascade" }),
  change: text("change", { mode: "json" }).$type<ScenarioChange>().notNull(),
}, (t) => [index("scenario_change_scenario").on(t.scenarioId), index("scenario_change_user").on(t.userId)]);

export const auditLog = sqliteTable("audit_log", {
  id: id(),
  userId: owner(),
  entity: text("entity").notNull(),
  entityId: integer("entity_id").notNull(),
  action: text("action").notNull(),
  before: text("before", { mode: "json" }),
  after: text("after", { mode: "json" }),
  reason: text("reason").notNull().default(""),
  recordedAt: recordedAt("recorded_at"),
}, (t) => [index("audit_entity").on(t.userId, t.entity, t.entityId)]);
