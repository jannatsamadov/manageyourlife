// Phone notifications (#20, #11): once a day, from 09:00 in the user's time zone, the linked Telegram chat gets what
// is late, what is due today and in the next 3 days, and the user's own open tasks (Who: Me). pg_cron calls this every
// hour; a user gets at most one message a day (telegram_links.notified_on), so an extra call sends nothing. The app's
// own session with {"test": true} sends that user's message at once (to try it). No AI here.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { scopeOf } from "../_shared/items.ts";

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

type Link = { user_id: string; chat_id: number; time_zone: string; notified_on: string | null };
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

// The message for one user, or null when there is nothing to say.
async function messageFor(link: Link, today: string): Promise<string | null> {
  const { workspaces } = await scopeOf(db, link.user_id);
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
  return out.join("\n");
}

async function send(chatId: number, text: string) {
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

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const body = await req.json().catch(() => ({})) as { test?: boolean };

  // Test: the signed-in user's own message, now.
  if (body.test) {
    const bearer = req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/)?.[1];
    const user = bearer ? (await db.auth.getUser(bearer)).data.user : null;
    if (!user) return json({ error: "sign in" }, 401);
    const { data: link } = await db.from("telegram_links").select("user_id, chat_id, time_zone, notified_on").eq("user_id", user.id).maybeSingle();
    if (!link) return json({ error: "Telegram is not linked" }, 404);
    const text = await messageFor(link as Link, localNow((link as Link).time_zone || "UTC").day);
    if (text) await send((link as Link).chat_id, text);
    return json({ sent: text ? 1 : 0 });
  }

  // Scheduled: every linked user whose local day has passed 09:00 and who got nothing today.
  const { data: links, error } = await db.from("telegram_links").select("user_id, chat_id, time_zone, notified_on");
  if (error) return json({ error: error.message }, 500);
  let sent = 0, skipped = 0;
  for (const link of (links ?? []) as Link[]) {
    let now;
    try {
      now = localNow(link.time_zone || "UTC");
    } catch {
      now = localNow("UTC");
    }
    if (now.hour < SEND_FROM_HOUR || (link.notified_on && link.notified_on >= now.day)) {
      skipped++;
      continue;
    }
    // Claim the day first, so two calls at once cannot both send.
    const { data: claimed } = await db.from("telegram_links").update({ notified_on: now.day }).eq("user_id", link.user_id)
      .or(`notified_on.is.null,notified_on.lt.${now.day}`).select("user_id");
    if (!claimed?.length) {
      skipped++;
      continue;
    }
    try {
      const text = await messageFor(link, now.day);
      if (text) {
        await send(link.chat_id, text);
        sent++;
      } else skipped++;
    } catch (e) {
      console.error("notify:", link.user_id, (e as Error).message);
    }
  }
  return json({ sent, skipped });
});
