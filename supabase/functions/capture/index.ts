// Saved things from other sites → the Inbox (#208). The browser extension sends what the owner opens or marks on
// LinkedIn / Instagram / Facebook (saved posts and jobs, the "MYL" collection, a conversation, any page or link via
// "→ MYL"); the Gmail script sends starred / "MYL"-labelled mails. Each becomes one `capture` item, once per source id
// (a resend is skipped). Then the AI sorts the new ones (one call per batch): the Inbox "Kind" (job posting, resource,
// idea, to-do, question) and a one-line comment saying what it is — for a job: role, organisation, place, deadline.
// Auth: a `myl_` token with the write scope, or the app's own session.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { addCapture, ensureKindField } from "../_shared/capture.ts";
import { scopeOf } from "../_shared/items.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
// Sorting is easy: the light model answers in ~1 s (flash-latest took 30–40 s on 2026-12-12); flash only when it is busy.
const MODEL = "gemini-flash-lite-latest", FALLBACK = "gemini-flash-latest";
const AI_KINDS = ["job", "resource", "idea", "todo", "question"];

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

// Where each source's items come from, and the Inbox "Kind" they get (a hint for sorting).
const SOURCES: Record<string, { name: string; kind: string | null }> = {
  linkedin: { name: "LinkedIn", kind: "resource" },
  linkedin_job: { name: "LinkedIn job", kind: "todo" },
  linkedin_message: { name: "LinkedIn message", kind: "todo" },
  instagram: { name: "Instagram", kind: "resource" },
  facebook: { name: "Facebook", kind: "resource" },
  gmail: { name: "Gmail", kind: null },
  web: { name: "Web", kind: "resource" },
};

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The user behind the request; a token must carry the write scope.
async function userOf(req: Request): Promise<{ id: string } | { error: string; status: number }> {
  const bearer = req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/)?.[1];
  if (!bearer) return { error: "token is not valid", status: 401 };
  if (!bearer.startsWith("myl_")) {
    const { data } = await db.auth.getUser(bearer);
    return data.user ? { id: data.user.id } : { error: "token is not valid", status: 401 };
  }
  if (!/^myl_[0-9a-f]{64}$/.test(bearer)) return { error: "token is not valid", status: 401 };
  const { data } = await db.from("api_tokens").select("id, user_id, scopes, expires_at, revoked_at")
    .eq("token_hash", await sha256Hex(bearer)).maybeSingle();
  if (!data || data.revoked_at || (data.expires_at && new Date(data.expires_at) <= new Date())) {
    return { error: "token is not valid", status: 401 };
  }
  if (!(data.scopes as string[]).includes("write")) return { error: "the token needs the write scope", status: 403 };
  await db.from("api_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return { id: data.user_id };
}

const str = (v: unknown, max: number) => String(v ?? "").replace(/\r\n/g, "\n").trim().slice(0, max);
const httpUrl = (v: unknown) => {
  const s = str(v, 2000);
  try {
    const u = new URL(s);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const user = await userOf(req);
  if ("error" in user) return json({ error: user.error }, user.status);

  let body: { items?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad JSON" }, 400);
  }
  const items = (Array.isArray(body.items) ? body.items : []).slice(0, 50);
  if (!items.length) return json({ added: 0, skipped: 0 });

  const { home } = await scopeOf(db, user.id);
  let added = 0, skipped = 0;
  const bad: number[] = [];
  const fresh: Fresh[] = [];
  for (const [i, raw] of items.entries()) {
    const x = (raw ?? {}) as Record<string, unknown>;
    const source = str(x.source, 31);
    const id = str(x.id, 300);
    const meta = SOURCES[source];
    if (!meta || !id) {
      bad.push(i);
      continue;
    }
    const url = httpUrl(x.url);
    const title = str(x.title, 300).replace(/\n+/g, " ");
    const text = str(x.text, 8000);
    const author = str(x.author, 120);
    // Title first (the first line becomes the item's title), then who and the text, then the link.
    const head = title || text.split("\n")[0] || "";
    const rest = [author && `${meta.name} · ${author}`, title ? text : text.split("\n").slice(1).join("\n")].filter(Boolean);
    try {
      const saved = await addCapture(db, {
        workspaceId: home, userId: user.id,
        text: [head, ...rest].join("\n"),
        more: url ? ["", url] : [],
        kind: meta.kind,
        fallbackTitle: `${meta.name}${author ? ` · ${author}` : ""}`,
        source: { source, external_id: id, url, meta: author ? { author } : {} },
      });
      if (saved) {
        added++;
        fresh.push({ id: saved.id, source: meta.name, author, title: head, text: rest.join("\n") });
      } else skipped++;
    } catch (e) {
      console.error("capture:", source, (e as Error).message);
      bad.push(i);
    }
  }
  // The answer goes back at once; the AI sorts in the background (the Inbox shows the Kind a moment later).
  if (fresh.length) {
    const sorting = sortWithAI(home, user.id, fresh).catch((e) => console.error("sort:", (e as Error).message));
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(sorting);
    else await sorting;
  }
  return json({ added, skipped, bad, sorting: fresh.length });
});

type Fresh = { id: string; source: string; author: string; title: string; text: string };

// The AI reads each new item (title + the start of its text) and says what it is. Its answer sets the Kind and adds a
// comment; the captured text itself is left as it came.
async function sortWithAI(workspaceId: string, userId: string, items: Fresh[]): Promise<number> {
  const prompt = [
    "The user saved these items on LinkedIn / Instagram / Facebook / Gmail / the web. Sort each one.",
    `kind: one of ${AI_KINDS.join(", ")}. job = a job, grant, fellowship, call or competition one can apply to;`,
    "resource = something to read / watch / learn from; idea = an idea to try; todo = something the user must do",
    "(reply to someone, a meeting, a deadline that is not an application); question = a question to answer.",
    "note: one short sentence in Azerbaijani saying what it is and why it may matter (no praise, no guessing).",
    "For job also: role, org, place (or \"remote\"), deadline as YYYY-MM-DD — null when not written in the text.",
    "Items:",
    ...items.map((x, i) => `${i}. [${x.source}${x.author ? ` · ${x.author}` : ""}] ${x.title}\n${x.text.slice(0, 700)}`),
    `Answer only JSON: {"s": [${items.length} objects {"kind","note","role","org","place","deadline"} in item order]}`,
  ].join("\n");
  const call = (model: string) => fetch(GEMINI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("GEMINI_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], temperature: 0, ...(model === FALLBACK ? { reasoning_effort: "low" } : {}) }),
  });
  let res = await call(MODEL);
  if (res.status === 503 || res.status === 429) res = await call(FALLBACK);
  if (!res.ok) throw new Error(`AI ${res.status}`);
  const text: string = (await res.json()).choices?.[0]?.message?.content ?? "";
  const s = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).s as Record<string, unknown>[];
  if (!Array.isArray(s)) throw new Error("AI answer has no list");

  if (s.some((x) => x?.kind === "job")) await ensureJobKind(workspaceId);
  let done = 0;
  for (const [i, item] of items.entries()) {
    const a = s[i] ?? {};
    const kind = AI_KINDS.includes(String(a.kind)) ? String(a.kind) : null;
    if (!kind) continue;
    const { data: row } = await db.from("items").select("props").eq("id", item.id).single();
    await db.from("items").update({ props: { ...(row?.props ?? {}), kind } }).eq("id", item.id);
    const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() && v !== "null" ? v.trim().slice(0, n) : "");
    const job = kind === "job"
      ? [clip(a.role, 120), clip(a.org, 120), clip(a.place, 80), clip(a.deadline, 10) && `son tarix ${clip(a.deadline, 10)}`].filter(Boolean).join(" · ")
      : "";
    const body = [job && `**${job}**`, clip(a.note, 400)].filter(Boolean).join("\n\n");
    if (body) await db.from("item_comments").insert({ item_id: item.id, body, via: "ai", created_by: userId });
    done++;
  }
  return done;
}

// The Kind field gets a "Job" option the first time the AI finds a job posting.
async function ensureJobKind(workspaceId: string) {
  await ensureKindField(db, workspaceId);
  const { data: field } = await db.from("fields").select("id, options").eq("workspace_id", workspaceId).eq("key", "kind").maybeSingle();
  const options = (field?.options ?? []) as { id: string }[];
  if (field && !options.some((o) => o.id === "job")) {
    await db.from("fields").update({ options: [...options, { id: "job", name: "Job", color: "orange" }] }).eq("id", field.id);
  }
}
