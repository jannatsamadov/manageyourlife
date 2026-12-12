// Gmail → Inbox through the app's Google connection (#208; owner, 2026-12-13: "sadəcə connection eləyim … başqa insanlar
// da texniki iş görməsin"). Settings → Google → "Gmail" adds the gmail.readonly scope; pg_cron calls this every 10
// minutes. For each connected user it reads the mailbox history since the last check (users.history.list): a mail that
// got a star or the "MYL" label (or arrived with one, e.g. by a Gmail filter) becomes one Inbox item per conversation,
// once (item_sources gmail/<thread id>, the same key the Apps Script used), then the AI sorts it (_shared/sort.ts).
// The first check only notes where the history is now: stars from before connecting are not sent; put the "MYL"
// label on an old mail to send it. Read only: nothing in the mailbox is changed.
import { addCapture } from "../_shared/capture.ts";
import { GMAIL_SCOPE, GoogleError, ReconnectNeeded, cors, db, google, json } from "../_shared/google.ts";
import { scopeOf } from "../_shared/items.ts";
import { type Fresh, sortWithAI } from "../_shared/sort.ts";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const MIN_GAP_MS = 2 * 60_000; // an extra call within 2 minutes does nothing

type Conn = { user_id: string; google_email: string | null; gmail_history_id: string | null; gmail_checked_at: string | null };
type Header = { name: string; value: string };
type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: Header[] };

const b64urlText = (data: string) => new TextDecoder().decode(Uint8Array.from(atob(data.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));

// The mail's plain text (or its HTML without tags), quoted replies cut off — as in connectors/gmail/Code.gs.
function plainText(part: Part): string {
  const find = (p: Part, type: string): string => {
    if (p.mimeType === type && p.body?.data) return b64urlText(p.body.data);
    for (const c of p.parts ?? []) {
      const t = find(c, type);
      if (t) return t;
    }
    return "";
  };
  let text = find(part, "text/plain");
  if (!text) {
    text = find(part, "text/html").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
      .replace(/<a [^>]*href="(https?:[^"]+)"[^>]*>/gi, " $1 ").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
  }
  const cut = text.search(/\n(On .+wrote:|.+ tarixində .+ yazdı:|-----Original Message-----|From: .+\n)/);
  return (cut > 0 ? text.slice(0, cut) : text).replace(/\n{3,}/g, "\n\n").trim();
}

async function checkUser(conn: Conn): Promise<number> {
  const uid = conn.user_id;
  const now = new Date().toISOString();
  if (!conn.gmail_history_id) {
    const profile = await google(uid, `${GMAIL}/profile`);
    await db.from("google_connections").update({ gmail_history_id: String(profile.historyId), gmail_checked_at: now }).eq("user_id", uid);
    return 0;
  }

  const labels = await google(uid, `${GMAIL}/labels`);
  const myl = (labels.labels ?? []).find((l: { id: string; name: string }) => l.name.toLowerCase() === "myl")?.id as string | undefined;
  const wanted = (ids: string[] = []) => ids.includes("STARRED") || (!!myl && ids.includes(myl));

  // Mail ids that got a star / the label (or came with one) since the last check, newest history last.
  const found = new Map<string, string>(); // thread id → message id
  let pageToken = "", latest = conn.gmail_history_id;
  for (let page = 0; page < 10; page++) {
    const q = new URLSearchParams({ startHistoryId: conn.gmail_history_id, maxResults: "500" });
    q.append("historyTypes", "labelAdded");
    q.append("historyTypes", "messageAdded");
    if (pageToken) q.set("pageToken", pageToken);
    let h;
    try {
      h = await google(uid, `${GMAIL}/history?${q}`);
    } catch (e) {
      // History older than about a week is gone: start again from now.
      if (e instanceof GoogleError && e.status === 404) {
        const profile = await google(uid, `${GMAIL}/profile`);
        await db.from("google_connections").update({ gmail_history_id: String(profile.historyId), gmail_checked_at: now }).eq("user_id", uid);
        return 0;
      }
      throw e;
    }
    for (const rec of h.history ?? []) {
      for (const la of rec.labelsAdded ?? []) if (wanted(la.labelIds)) found.set(la.message.threadId, la.message.id);
      for (const ma of rec.messagesAdded ?? []) if (wanted(ma.message.labelIds)) found.set(ma.message.threadId, ma.message.id);
    }
    if (h.historyId) latest = String(h.historyId);
    pageToken = h.nextPageToken ?? "";
    if (!pageToken) break;
  }

  const { home } = await scopeOf(db, uid);
  const fresh: Fresh[] = [];
  for (const [threadId, id] of found) {
    let msg;
    try {
      msg = await google(uid, `${GMAIL}/messages/${id}?format=full`);
    } catch (e) {
      if (e instanceof GoogleError && e.status === 404) continue; // deleted since
      throw e;
    }
    if ((msg.labelIds ?? []).some((l: string) => l === "TRASH" || l === "SPAM")) continue;
    const head = (name: string) => ((msg.payload?.headers ?? []) as Header[]).find((x) => x.name.toLowerCase() === name)?.value ?? "";
    const title = head("subject").replace(/\s+/g, " ").trim() || "(no subject)";
    const author = head("from").slice(0, 120);
    const text = [head("date"), "", plainText(msg.payload ?? {}) || msg.snippet || ""].join("\n").slice(0, 4000);
    const url = `https://mail.google.com/mail/${conn.google_email ? `?authuser=${encodeURIComponent(conn.google_email)}` : "u/0/"}#all/${threadId}`;
    const saved = await addCapture(db, {
      workspaceId: home, userId: uid,
      text: [title, `Gmail · ${author}`, text].join("\n"),
      more: ["", url],
      fallbackTitle: `Gmail · ${author}`,
      source: { source: "gmail", external_id: threadId, url, meta: { author } },
    });
    if (saved) fresh.push({ id: saved.id, source: "Gmail", author, title, text, sourceUrl: url });
  }
  await db.from("google_connections").update({ gmail_history_id: latest, gmail_checked_at: now }).eq("user_id", uid);
  if (fresh.length) await sortWithAI(db, home, uid, fresh).catch((e) => console.error("gmail sort:", (e as Error).message));
  return fresh.length;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const { data, error } = await db.from("google_connections")
    .select("user_id, google_email, gmail_history_id, gmail_checked_at")
    .contains("scopes", [GMAIL_SCOPE]).is("last_error", null);
  if (error) return json({ error: error.message }, 500);
  let users = 0, added = 0;
  for (const conn of (data ?? []) as Conn[]) {
    if (conn.gmail_checked_at && Date.now() - new Date(conn.gmail_checked_at).getTime() < MIN_GAP_MS) continue;
    users++;
    try {
      added += await checkUser(conn);
    } catch (e) {
      if (!(e instanceof ReconnectNeeded)) console.error("gmail:", conn.user_id, (e as Error).message);
    }
  }
  return json({ users, added });
});
