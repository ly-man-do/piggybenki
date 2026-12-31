import type { Output } from "@piggybenki/api";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useCall } from "./client.ts";
import { useUser } from "./session.tsx";

type Due = Output<"listReminders">[number];

/** Checked while the page is open, including in a background tab, because time passing is what makes a bill due. */
export const useReminders = () => useCall("listReminders", {}, { refetchInterval: 10 * 60_000, refetchIntervalInBackground: true });

/** Browsers offer notifications only at localhost or over HTTPS. */
const supported = isSecureContext && "Notification" in window && "serviceWorker" in navigator && "locks" in navigator;
const onKey = (userId: number) => `savve-notify-${userId}`;
const shownKey = (userId: number) => `savve-notified-${userId}`;
export type NotifyState = "unsupported" | "blocked" | "on" | "off";

export function notifyState(userId: number): NotifyState {
  if (!supported) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  return Notification.permission === "granted" && localStorage.getItem(onKey(userId)) === "on" ? "on" : "off";
}

async function show(title: string, body: string, tag: string) {
  const options = { body, tag, icon: "/icon-192.png" };
  try {
    await navigator.serviceWorker.register("/sw.js");
    await (await navigator.serviceWorker.ready).showNotification(title, options);
  } catch {
    // Some browsers refuse service workers. The page can still show it, except on Android.
    const notice = new Notification(title, options);
    notice.onclick = () => { focus(); dispatchEvent(new Event("savve-open-reminders")); notice.close(); };
  }
}

/** Asks the browser for permission, so it must run from a click. */
export async function turnOn(userId: number): Promise<NotifyState> {
  if (supported && (await Notification.requestPermission()) === "granted") {
    await show("Notifications are on", "piggybenki will tell you here when a bill is due.", "savve-on");
    localStorage.setItem(onKey(userId), "on");
    dispatchEvent(new Event("savve-notify"));
  }
  return notifyState(userId);
}
export function turnOff(userId: number): NotifyState {
  localStorage.removeItem(onKey(userId));
  localStorage.removeItem(shownKey(userId));
  return notifyState(userId);
}

const phrase = (d: Due) => `${d.name} is ${d.reminder.text}`;

/** Shows each reminder once on this device. The lock keeps two open tabs from both showing it. */
async function showNew(userId: number, due: Due[]) {
  await navigator.locks.request("savve-notify", async () => {
    if (notifyState(userId) !== "on") return;
    const shown = new Set<string>(JSON.parse(localStorage.getItem(shownKey(userId)) ?? "[]"));
    const keyOf = (d: Due) => `${d.id}:${d.reminder.key}`;
    const fresh = due.filter((d) => !shown.has(keyOf(d)));
    if (fresh.length) {
      const names = fresh.slice(0, 4).map(phrase).join("\n") + (fresh.length > 4 ? `\nand ${fresh.length - 4} more` : "");
      await show(fresh.length === 1 ? phrase(fresh[0]!) : `${fresh.length} bills need attention`, fresh.length === 1 ? "Open piggybenki to mark it paid." : names, `savve-${keyOf(fresh[0]!)}`);
    }
    // Only current reminders are kept, so the list stays small.
    localStorage.setItem(shownKey(userId), JSON.stringify(due.map(keyOf)));
  });
}

/** Keeps notifications going while someone is signed in. */
export function BillNotifications() {
  const { id } = useUser();
  const { data } = useReminders();
  const navigate = useNavigate();
  const [turnedOn, setTurnedOn] = useState(0);
  useEffect(() => {
    const again = () => setTurnedOn((n) => n + 1);
    addEventListener("savve-notify", again);
    return () => removeEventListener("savve-notify", again);
  }, []);
  useEffect(() => {
    if (data && notifyState(id) === "on") void showNew(id, data).catch((e) => console.warn("Notification was not shown:", e));
  }, [data, id, turnedOn]);
  useEffect(() => {
    if (!supported) return;
    const open = () => navigate("/reminders");
    const fromWorker = (e: MessageEvent) => { if (e.data === "open-reminders") open(); };
    navigator.serviceWorker.addEventListener("message", fromWorker);
    addEventListener("savve-open-reminders", open);
    return () => {
      navigator.serviceWorker.removeEventListener("message", fromWorker);
      removeEventListener("savve-open-reminders", open);
    };
  }, [navigate]);
  return null;
}
