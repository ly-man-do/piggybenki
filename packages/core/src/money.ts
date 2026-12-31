/** Money is always integer cents. */
export type Cents = number;

/** Reads what a person types ("1,234.56", "$25", "-3"). Returns null when it is not an amount. */
export function parseMoney(text: string): Cents | null {
  const match = /^(-?)\$?(-?)(\d*)(?:\.(\d{0,2}))?$/.exec(text.replace(/[\s,]/g, ""));
  if (!match || (!match[3] && !match[4]) || (match[1] && match[2])) return null;
  const cents = Number(match[3] || 0) * 100 + Number((match[4] ?? "").padEnd(2, "0"));
  if (!Number.isSafeInteger(cents)) return null;
  return (match[1] || match[2]) && cents !== 0 ? -cents : cents;
}

export function formatMoney(cents: Cents, currency = "USD", locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

/** An amount with separators and no currency symbol, for grids and inputs. */
export function formatAmount(cents: Cents, locale = "en-US"): string {
  return new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(cents / 100);
}

/** Percentages are stored as basis points: 10% is 1000. */
export function parsePercent(text: string): number | null {
  const match = /^(\d{1,3})(?:\.(\d{0,2}))?%?$/.exec(text.trim());
  if (!match) return null;
  const bp = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"));
  return bp <= 10_000 ? bp : null;
}

export const formatPercent = (bp: number): string => `${bp / 100}%`;
