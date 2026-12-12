// Notifications on this device (#20): Web Push. The browser asks once; its subscription goes to push_subscriptions
// (save_push_subscription), and the `notify` function sends the daily message to it. Works in Chrome / Edge / Firefox
// on Windows, macOS, Linux and Android; on an iPhone only after "Add to Home Screen".
import { supabase } from "@/integrations/supabase/client";

// The app's VAPID public key (public by design; the private one is a function secret).
const VAPID_PUBLIC_KEY = "BAES9LAM6NwDl6WhVjb5orriiXiH97BcvAp3FC5Hl1waQ0xLuDRrciEIIt45KZHUD7MUqcdiIq8jP2mtmnY_3AU";

export type PushState = "unsupported" | "blocked" | "off" | "on";

export const pushSupported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const keyBytes = (b64url: string) => {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
};

// "Edge · Windows": which device a subscription is, for the list in Settings.
function deviceLabel() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? "Edge" : /OPR\//.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Windows/.test(ua) ? "Windows" : /Mac OS/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} · ${os}` : browser;
}

async function subscription() {
  const reg = await navigator.serviceWorker.getRegistration("/");
  return (await reg?.pushManager.getSubscription()) ?? null;
}

async function save(sub: PushSubscription) {
  const j = sub.toJSON();
  const { error } = await supabase.rpc("save_push_subscription", {
    p_endpoint: j.endpoint!, p_p256dh: j.keys!.p256dh, p_auth: j.keys!.auth,
    p_time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC", p_label: deviceLabel(),
  });
  if (error) throw error;
}

// This device's state; a device that is on but missing on the server (other account, deleted) is saved again.
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  const sub = Notification.permission === "granted" ? await subscription() : null;
  if (!sub) return "off";
  const { data } = await supabase.from("push_subscriptions").select("time_zone").eq("endpoint", sub.endpoint).maybeSingle();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!data || (zone && data.time_zone !== zone)) await save(sub).catch(() => {});
  return "on";
}

export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return "unsupported";
  const permission = await Notification.requestPermission();
  if (permission !== "granted") return permission === "denied" ? "blocked" : "off";
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) }));
  await save(sub);
  return "on";
}

export async function disablePush(): Promise<PushState> {
  const sub = await subscription();
  if (sub) {
    await supabase.from("push_subscriptions").delete().eq("endpoint", sub.endpoint);
    await sub.unsubscribe();
  }
  return "off";
}

// The daily message now, to this user's devices (to try it).
export async function testPush(): Promise<number> {
  const { data, error } = await supabase.functions.invoke<{ push: number }>("notify", { body: { test: true, only: "push" } });
  if (error) throw error;
  return data?.push ?? 0;
}
