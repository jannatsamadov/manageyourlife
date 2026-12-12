// The form-filling extension's AI (#207): which profile key does each form field ask for?
// Gets only the fields' labels / types / options and the key names — never a profile value. Answers once per label;
// the extension remembers the answer, so the same label never comes here again.
// Auth: a personal access token (Settings → API & MCP, "myl_…") or an app session JWT.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MODEL = "gemini-flash-latest", FALLBACK = "gemini-flash-lite-latest";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

async function sha256Hex(text: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function userOf(req: Request): Promise<string | null> {
  const bearer = req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/)?.[1];
  if (!bearer) return null;
  if (!bearer.startsWith("myl_")) {
    const { data } = await db.auth.getUser(bearer);
    return data.user?.id ?? null;
  }
  if (!/^myl_[0-9a-f]{64}$/.test(bearer)) return null;
  const { data } = await db.from("api_tokens").select("id, user_id, expires_at, revoked_at").eq("token_hash", await sha256Hex(bearer)).maybeSingle();
  if (!data || data.revoked_at || (data.expires_at && new Date(data.expires_at) <= new Date())) return null;
  await db.from("api_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", data.id);
  return data.user_id;
}

const str = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  if (!(await userOf(req))) return json({ error: "token is not valid" }, 401);

  let body: { fields?: unknown[]; keys?: unknown[] };
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad JSON" }, 400);
  }
  const fields = (Array.isArray(body.fields) ? body.fields : []).slice(0, 60).map((f) => {
    const x = (f ?? {}) as Record<string, unknown>;
    return { label: str(x.label, 160), type: str(x.type, 20), options: (Array.isArray(x.options) ? x.options : []).slice(0, 8).map((o) => str(o, 40)) };
  });
  const keys = (Array.isArray(body.keys) ? body.keys : []).slice(0, 60).map((k) => {
    const x = (k ?? {}) as Record<string, unknown>;
    return { k: str(x.k, 40), about: str(x.about, 60) };
  }).filter((k) => /^[a-z_]+$/.test(k.k));
  if (!fields.length || !keys.length) return json({ matches: [], tokens: 0 });

  const prompt = [
    "Map web-form fields to a person's profile keys.",
    "For each field, give the key whose value should go into it, or null when no key fits.",
    "null for: free-text questions (motivation, opinions, why/how questions), passwords, codes, money, consent, dates other than birth or passport expiry, and anything about other people.",
    "Labels may be Azerbaijani, English, Russian or Turkish.",
    `Keys: ${keys.map((k) => `${k.k} (${k.about})`).join("; ")}`,
    "Fields:",
    ...fields.map((f, i) => `${i}. "${f.label}" [${f.type}]${f.options.length ? ` options: ${f.options.join(" | ")}` : ""}`),
    `Answer only JSON: {"m": [${fields.length} items, key string or null, in field order]}`,
  ].join("\n");

  const call = (model: string) => fetch(GEMINI_URL, {
    method: "POST",
    headers: { Authorization: `Bearer ${Deno.env.get("GEMINI_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, messages: [{ role: "user", content: prompt }], temperature: 0 }),
  });
  let res = await call(MODEL);
  if (res.status === 503 || res.status === 429) res = await call(FALLBACK);
  if (!res.ok) return json({ error: `AI ${res.status}` }, 502);
  const out = await res.json();
  const text: string = out.choices?.[0]?.message?.content ?? "";
  let m: unknown[] = [];
  try {
    m = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).m ?? [];
  } catch {
    return json({ error: "AI answer was not JSON" }, 502);
  }
  const known = new Set(keys.map((k) => k.k));
  const matches = fields.map((_, i) => (typeof m[i] === "string" && known.has(m[i] as string) ? m[i] : null));
  return json({ matches, tokens: out.usage?.total_tokens ?? null });
});
