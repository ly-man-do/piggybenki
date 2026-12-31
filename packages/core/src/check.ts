import type { Cents } from "./money.ts";

export const LINE_STATUSES = ["pending", "done", "skipped"] as const;
export type LineStatus = (typeof LINE_STATUSES)[number];

export interface LineLike { plannedCents: Cents; actualCents: Cents | null; status: LineStatus }

/** What a line takes from its check: nothing if skipped, the actual if there is one, otherwise the plan. */
export const usedAmount = (line: LineLike): Cents =>
  line.status === "skipped" ? 0 : (line.actualCents ?? line.plannedCents);

export function checkTotals(checkCents: Cents, lines: LineLike[]): { used: Cents; unallocated: Cents } {
  const used = lines.reduce((sum, line) => sum + usedAmount(line), 0);
  return { used, unallocated: checkCents - used };
}
