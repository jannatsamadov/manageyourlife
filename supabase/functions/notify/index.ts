// Notifications (#20, #11): once a day, from 09:00 in the user's time zone, the user hears what is late, what is due
// today and in the next 3 days, and their own open tasks (Who: Me) — in the linked Telegram chat and as a system
// notification on every browser / device that turned "Notifications" on (Web Push, push_subscriptions). pg_cron calls
// this every hour; each channel row gets at most one message a day (notified_on), so an extra call sends nothing. The
// app's own session with {"test": true} sends that user's message at once (to try it; "only": "push" | "telegram").
// No AI here.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { scopeOf } from "../_shared/items.ts";
import { type PushKeys, sendPush } from "../_shared/webpush.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN")!;
const APP = "https://manageyourlife.netlify.app";
const SEND_FROM_HOUR = 9, SOON_DAYS = 3, MAX_LINES = 8;
const PUSH: PushKeys | null = Deno.env.get("VAPID_PRIVATE_KEY")
  ? { publicKey: Deno.env.get("VAPID_PUBLIC_KEY")!, privateKey: Deno.env.get("VAPID_PRIVATE_KEY")!, subject: APP }
  : null;

type Link = { user_id: string; chat_id: number; time_zone: string; notified_on: string | null };
type Sub = { id: string; user_id: string; endpoint: string; p256dh: string; auth: string; time_zone: string; notified_on: string | null };
type Digest = { html: string; push: { title: string; body: string; url: string; tag: string } };
type Task = { number: number | null; title: string; due_on: string | null; due_time: string | null; props: Record<string, unknown> };

// The user's local day (YYYY-MM-DD) and hour.
function localNow(timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date());
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { day: `${get("year")}-${get("month")}-${get("day")}`, hour: Number(get("hour")) };
}

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const dm = (day: string) => `${day.slice(8, 10)}.${day.slice(5, 7)}`;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const line = (t: Task, tail = "") => `• ${t.number ? `#${t.number} ` : ""}${esc(t.title.slice(0, 90))}${tail}`;

// The day's digest for one user (Telegram HTML + a short notification), or null when there is nothing to say.
async function digestFor(userId: string, today: string): Promise<Digest | null> {
  const { workspaces } = await scopeOf(db, userId);
  const { data, error } = await db.from("items").select("number, title, due_on, due_time, props")
    .in("workspace_id", workspaces).eq("type", "task").in("status", ["todo", "doing", "waiting"]).is("deleted_at", null)
    .order("due_on", { ascending: true, nullsFirst: false }).order("created_at", { ascending: true }).limit(500);
  if (error) throw error;
  const tasks = (data ?? []) as Task[];
  const soonEnd = addDays(today, SOON_DAYS);
  const late = tasks.filter((t) => t.due_on && t.due_on < today);
  const due = tasks.filter((t) => t.due_on === today);
  const soon = tasks.filter((t) => t.due_on && t.due_on > today && t.due_on <= soonEnd);
  const mine = tasks.filter((t) => t.props?.who === "me" && !(t.due_on && t.due_on <= soonEnd));
  if (!late.length && !due.length && !soon.length && !mine.length) return null;

  const out: string[] = [`🔔 <b>${dm(today)}</b>`];
  const block = (title: string, list: Task[], tail: (t: Task) => string) => {
    if (!list.length) return;
    out.push("", `<b>${title}</b>`, ...list.slice(0, MAX_LINES).map((t) => line(t, tail(t))));
    if (list.length > MAX_LINES) out.push(`… +${list.length - MAX_LINES}`);
  };
  block("Gecikib", late, (t) => ` — ${dm(t.due_on!)}`);
  block("Bu gün son gün", due, (t) => (t.due_time ? ` — ${t.due_time}` : ""));
  block(`Yaxın ${SOON_DAYS} gün`, soon, (t) => ` — ${dm(t.due_on!)} (${daysBetween(today, t.due_on!)} gün)`);
  block(`Sizin işlər (${mine.length})`, mine, () => "");

  // A notification shows a few lines: counts in the title, the most urgent tasks in the body.
  const counts = [late.length && `${late.length} gecikib`, due.length && `${due.length} bu gün`, soon.length && `${soon.length} yaxın günlərdə`]
    .filter(Boolean).join(" · ");
  const top = [...late, ...due, ...soon, ...mine].slice(0, 4).map((t) => `${t.number ? `#${t.number} ` : ""}${t.title.slice(0, 60)}`);
  return {
    html: out.join("\n"),
    push: { title: `🔔 ${dm(today)}${counts ? ` · ${counts}` : ` · ${mine.length} iş`}`, body: top.join("\n"), url: "/tasks", tag: `myl-${today}` },
  };
}

async function sendTelegram(chatId: number, text: string) {
  const res = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId, text, parse_mode: "HTML", disable_web_page_preview: true,
      reply_markup: { inline_keyboard: [[{ text: "Aç", url: `${APP}/tasks` }]] },
    }),
  });
  if (!res.ok) throw new Error(`telegram ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

// One device; a subscription the browser dropped is deleted. True when the push service took it.
async function sendDevice(sub: Sub, digest: Digest) {
  if (!PUSH) return false;
  const r = await sendPush(sub, digest.push, PUSH);
  if (r.gone) await db.from("push_subscriptions").delete().eq("id", sub.id);
  else if (!r.ok) console.error("notify push:", r.status, r.detail);
  return r.ok;
}

function localNowSafe(timeZone: string) {
  try {
    return localNow(timeZone || "UTC");
  } catch {
    return localNow("UTC");
  }
}

const LINK_COLS = "user_id, chat_id, time_zone, notified_on";
const SUB_COLS = "id, user_id, endpoint, p256dh, auth, time_zone, notified_on";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const body = await req.json().catch(() => ({})) as { test?: boolean; only?: "push" | "telegram" };

  // Test: the signed-in user's own message, now, to every channel they have (or only one).
  if (body.test) {
    const bearer = req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/)?.[1];
    const user = bearer ? (await db.auth.getUser(bearer)).data.user : null;
    if (!user) return json({ error: "sign in" }, 401);
    const { data: link } = body.only === "push" ? { data: null } : await db.from("telegram_links").select(LINK_COLS).eq("user_id", user.id).maybeSingle();
    const { data: subs } = body.only === "telegram" ? { data: [] } : await db.from("push_subscriptions").select(SUB_COLS).eq("user_id", user.id);
    if (!link && !subs?.length) return json({ error: "no channel: link Telegram or turn Notifications on" }, 404);
    const zone = (link as Link | null)?.time_zone || (subs as Sub[])[0]?.time_zone || "UTC";
    const digest = await digestFor(user.id, localNowSafe(zone).day) ?? {
      html: "🔔 Bildirişlər işləyir. Bu gün üçün iş yoxdur.",
      push: { title: "🔔 Bildirişlər işləyir", body: "Bu gün üçün iş yoxdur.", url: "/tasks", tag: "myl-test" },
    };
    let telegram = 0, push = 0;
    if (link) {
      await sendTelegram((link as Link).chat_id, digest.html);
      telegram = 1;
    }
    for (const sub of (subs ?? []) as Sub[]) if (await sendDevice(sub, digest)) push++;
    return json({ sent: telegram + push, telegram, push });
  }

  // Scheduled: every channel row whose local day has passed 09:00 and that got nothing today.
  const [{ data: links, error }, { data: subs, error: subError }] = await Promise.all([
    db.from("telegram_links").select(LINK_COLS),
    db.from("push_subscriptions").select(SUB_COLS),
  ]);
  if (error || subError) return json({ error: (error ?? subError)!.message }, 500);
  const digests = new Map<string, Promise<Digest | null>>(); // one build per user and day
  const digest = (userId: string, day: string) => {
    const key = `${userId}:${day}`;
    if (!digests.has(key)) digests.set(key, digestFor(userId, day));
    return digests.get(key)!;
  };
  // Claim the day on the row first, so two calls at once cannot both send.
  const claim = async (table: string, key: string, value: string | number, day: string) => {
    const { data } = await db.from(table).update({ notified_on: day }).eq(key, value)
      .or(`notified_on.is.null,notified_on.lt.${day}`).select(key);
    return !!data?.length;
  };
  let sent = 0, skipped = 0;
  for (const link of (links ?? []) as Link[]) {
    const now = localNowSafe(link.time_zone);
    if (now.hour < SEND_FROM_HOUR || (link.notified_on && link.notified_on >= now.day) || !(await claim("telegram_links", "user_id", link.user_id, now.day))) {
      skipped++;
      continue;
    }
    try {
      const d = await digest(link.user_id, now.day);
      if (d) {
        await sendTelegram(link.chat_id, d.html);
        sent++;
      } else skipped++;
    } catch (e) {
      console.error("notify telegram:", link.user_id, (e as Error).message);
    }
  }
  for (const sub of (subs ?? []) as Sub[]) {
    const now = localNowSafe(sub.time_zone);
    if (!PUSH || now.hour < SEND_FROM_HOUR || (sub.notified_on && sub.notified_on >= now.day) || !(await claim("push_subscriptions", "id", sub.id, now.day))) {
      skipped++;
      continue;
    }
    try {
      const d = await digest(sub.user_id, now.day);
      if (d && await sendDevice(sub, d)) sent++;
      else skipped++;
    } catch (e) {
      console.error("notify push:", sub.user_id, (e as Error).message);
    }
  }
  return json({ sent, skipped });
});
