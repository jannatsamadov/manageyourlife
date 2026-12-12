// Notifications (#20): shows what the server's daily message sends (Web Push) and opens the app on a click.
// Nothing is cached here: the app itself always loads fresh from the network.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(self.registration.showNotification(data.title || "ManageYourLife", {
    body: data.body || "",
    icon: "/favicon.svg",
    tag: data.tag || "myl",
    data: { url: data.url || "/" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/", self.location.origin);
  const url = target.origin === self.location.origin ? target.href : self.location.origin + "/";
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const tab = open.find((c) => c.url.startsWith(self.location.origin));
    if (tab) {
      await tab.focus();
      if ("navigate" in tab) await tab.navigate(url).catch(() => {});
      return;
    }
    await self.clients.openWindow(url);
  })());
});
