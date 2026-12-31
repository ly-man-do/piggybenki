import type { z } from "zod";
import { backups } from "./backups.ts";
import { bills } from "./bills.ts";
import { checks } from "./checks.ts";
import type { Operation } from "./context.ts";
import { estimator } from "./estimator.ts";
import { expenses } from "./expenses.ts";
import { income } from "./income.ts";
import { profile } from "./profile.ts";
import { reminders } from "./reminders.ts";
import { transfer } from "./transfer.ts";
import { utilities } from "./utilities.ts";

export const operations = { ...profile, ...income, ...expenses, ...checks, ...bills, ...reminders, ...utilities, ...estimator, ...transfer, ...backups };

export type Operations = typeof operations;
export type OperationName = keyof Operations;
export type Input<K extends OperationName> = Operations[K] extends Operation<infer I, any> ? z.input<I> : never;
export type Output<K extends OperationName> = Operations[K] extends Operation<any, infer O> ? Awaited<O> : never;

export { createAuth } from "./auth.ts";
export type { Context, System, User } from "./context.ts";
export { run } from "./context.ts";
export { AppError, type ErrorCode } from "./errors.ts";
export { runJobs, startJobs } from "./jobs.ts";
export { createWeather, type Weather } from "./weather.ts";
export type { PublicUser } from "./profile.ts";
