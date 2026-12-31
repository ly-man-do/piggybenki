import type { PublicUser } from "@piggybenki/api";
import { formatAmount, formatMoney, isCheckCycle, todayIn, type ISODate } from "@piggybenki/core";
import { createContext, useContext, useMemo } from "react";

export const UserContext = createContext<PublicUser | null>(null);
export const useUser = () => useContext(UserContext)!;

const dateFormat = (options: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...options });
  return (date: ISODate) => format.format(new Date(`${date}T00:00:00Z`));
};
export const shortDate = dateFormat({ month: "short", day: "numeric" });
export const longDate = dateFormat({ month: "short", day: "numeric", year: "numeric" });
export const monthName = (cycle: string) => monthYear(`${cycle}-01`);
/** A bill's month, or the date of its check when it comes with every one. */
export const cycleName = (cycle: string) => (isCheckCycle(cycle) ? longDate(cycle) : monthName(cycle));
const monthYear = dateFormat({ month: "long", year: "numeric" });
export const shortMonth = (cycle: string) => shortMonthOf(`${cycle}-01`);
const shortMonthOf = dateFormat({ month: "short" });
export const weekday = dateFormat({ weekday: "short" });

export function useFormat() {
  const { currency, timeZone } = useUser();
  return useMemo(() => ({
    money: (cents: number) => formatMoney(cents, currency),
    amount: formatAmount,
    moment: (iso: string) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short", timeZone }).format(new Date(iso)),
    today: () => todayIn(timeZone),
  }), [currency, timeZone]);
}
