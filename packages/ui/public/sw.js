// Shows bill notifications and opens piggybenki when one is clicked. It stores nothing and handles no requests.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const [page] = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    if (!page) return self.clients.openWindow("/reminders");
    page.postMessage("open-reminders");
    return page.focus();
  })());
});
