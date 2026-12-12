// Saved things from other sites → the Inbox (#208). The browser extension sends what the owner opens or marks on
// LinkedIn / Instagram / Facebook (saved posts and jobs, the "MYL" collection, a conversation, any page or link via
// "→ MYL"); the Gmail script sends starred / "MYL"-labelled mails. Each becomes one `capture` item, once per source id
// (a resend is skipped). Then the AI sorts the new ones in the background (_shared/sort.ts: Kind, a real title, the main
// / registration link, the deadline, a comment). {"resort": [item ids]} sorts the user's own earlier saves again.
// Auth: a `myl_` token with the write scope, or the app's own session.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { addCapture } from "../_shared/capture.ts";
import { scopeOf } from "../_shared/items.ts";
import { type Fresh, sortWithAI } from "../_shared/sort.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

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
// LinkedIn card lines that say nothing about the post (older extension versions sent them).
const LI_NOISE = /^(status is (online|offline|reachable)|view company: .*|[\d.,]+[km]? followers|…\s*see more|see more|…more|linkedin · status is .*)$/i;
const clean = (source: string, text: string) =>
  source.startsWith("linkedin") ? text.split("\n").filter((l) => !LI_NOISE.test(l.trim())).join("\n") : text;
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

  let body: { items?: unknown[]; resort?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad JSON" }, 400);
  }
  if (Array.isArray(body.resort)) return json(await resort(user.id, body.resort.filter((x) => typeof x === "string").slice(0, 50) as string[]));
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
    const text = clean(source, str(x.text, 8000));
    const author = str(x.author, 120);
    const links = (Array.isArray(x.links) ? x.links : []).map(httpUrl).filter((u): u is string => !!u).slice(0, 10);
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
        fresh.push({ id: saved.id, source: meta.name, author, title: head, text: rest.join("\n"), sourceUrl: url, links });
      } else skipped++;
    } catch (e) {
      console.error("capture:", source, (e as Error).message);
      bad.push(i);
    }
  }
  // The answer goes back at once; the AI sorts in the background (the Inbox shows the Kind a moment later).
  if (fresh.length) {
    const sorting = sortWithAI(db, home, user.id, fresh).catch((e) => console.error("sort:", (e as Error).message));
    if (typeof EdgeRuntime !== "undefined") EdgeRuntime.waitUntil(sorting);
    else await sorting;
  }
  return json({ added, skipped, bad, sorting: fresh.length });
});

// The user's own earlier saves, sorted again with the current rules (the AI's old comment is replaced).
async function resort(userId: string, ids: string[]) {
  if (!ids.length) return { resorted: 0 };
  const { home, workspaces } = await scopeOf(db, userId);
  const { data: rows, error } = await db.from("items").select("id, title, body, url, workspace_id, item_sources(source, url, meta)")
    .in("id", ids).in("workspace_id", workspaces).eq("type", "capture").is("deleted_at", null);
  if (error) throw error;
  const items: Fresh[] = (rows ?? []).map((r) => {
    const src = (r.item_sources as { source: string; url: string | null; meta: Record<string, unknown> }[] | null)?.[0];
    return {
      id: r.id, source: SOURCES[src?.source ?? ""]?.name ?? "Inbox", author: String(src?.meta?.author ?? ""),
      title: r.title, text: clean(src?.source ?? "", r.body ?? ""), sourceUrl: src?.url ?? null,
      // The link the item opens now (a short link left from an earlier run gets resolved too).
      links: r.url && r.url !== src?.url ? [r.url.replace(/[.,;:!?…]+$/, "")] : [],
    };
  });
  return { resorted: await sortWithAI(db, home, userId, items, true) };
}
