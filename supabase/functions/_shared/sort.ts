// AI sorting of saved things in the Inbox (#208), used by `capture` (extension, Gmail script) and `gmail`. One call per
// batch of 10 to the light Gemini model. For each item the AI gives:
//   - its Kind (props.kind): job, event, grant, research, resource, idea, todo, question (owner, 2026-12-13: "job,
//     workshop, research, resource, conference … job-a və resource-a atmaq azdır");
//   - a real title (the name of the job / event / call, not the author's LinkedIn headline);
//   - the main link (the registration / application page if there is one, else what the post points to) → items.url,
//     with LinkedIn's lnkd.in links resolved; the post's own address stays in the body and in item_sources;
//   - the deadline → items.due_on; and a comment: exact type · organisation · place · dates · deadline, one sentence
//     in Azerbaijani, and "Qeydiyyat: <link>".
// The captured text itself is left as it came (only short links in it are replaced by their real address).
import type { SupabaseClient } from "npm:@supabase/supabase-js@2.45.4";
import { ensureKindField } from "./capture.ts";
import { linksIn, resolveLinks } from "./links.ts";

const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
// The light model answers in ~1 s (flash-latest took 30–40 s on 2026-12-12); flash only when it is busy.
const MODEL = "gemini-flash-lite-latest", FALLBACK = "gemini-flash-latest";
const BATCH = 10;

export const SAVE_KINDS: Record<string, { name: string; color: string }> = {
  job: { name: "Job", color: "orange" },
  event: { name: "Event", color: "pink" },
  grant: { name: "Call / grant", color: "red" },
  research: { name: "Research", color: "gray" },
  resource: { name: "Resource", color: "purple" },
  idea: { name: "Idea", color: "yellow" },
  todo: { name: "To-do", color: "green" },
  question: { name: "Question", color: "blue" },
};

// sourceUrl: the post / mail itself (never chosen as the main link).
export type Fresh = { id: string; source: string; author: string; title: string; text: string; sourceUrl?: string | null; links?: string[] };

type Answer = Record<string, unknown>;
// A LinkedIn author / company line taken as the title by older extension versions; never shown to the AI as a title
// (the light model copied it even when told not to).
const HEADLINE = / \| |^View company:|^Şirkət:|^[^,]{2,40}, [^,]+ \| /i;
const clip = (v: unknown, n: number) => (typeof v === "string" && v.trim() && v.trim() !== "null" ? v.trim().slice(0, n) : "");
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));

export async function sortWithAI(db: SupabaseClient, workspaceId: string, userId: string, items: Fresh[], replace = false): Promise<number> {
  let done = 0;
  for (let i = 0; i < items.length; i += BATCH) done += await sortBatch(db, workspaceId, userId, items.slice(i, i + BATCH), replace);
  return done;
}

async function sortBatch(db: SupabaseClient, workspaceId: string, userId: string, items: Fresh[], replace: boolean): Promise<number> {
  // Every outside link of each item, resolved (lnkd.in → the page itself).
  const raw = items.map((x) => [...new Set([...(x.links ?? []), ...linksIn(x.text)])].filter((u) => u !== x.sourceUrl).slice(0, 10));
  const real = await resolveLinks(raw.flat(), 40);
  const links = raw.map((list) => [...new Set(list.map((u) => real.get(u) ?? u))].filter((u) => !isPostOrProfile(u)));

  const today = new Date().toISOString().slice(0, 10);
  const prompt = [
    "The user saved these items on LinkedIn / Instagram / Facebook / Gmail / the web. Say what each one is.",
    "kind — one of: job = a vacancy, internship or position to apply for; event = a workshop, conference, webinar,",
    "meetup, hackathon, summer school or a course with dates; grant = a grant, fellowship, scholarship, competition,",
    "award or call for papers / proposals; research = a paper, study, dataset or research result; resource = an article,",
    "tool, repository, video, guide or self-paced course to read / use / learn from; idea = an idea to try; todo = something",
    "the user must do (reply to someone, a meeting, a deadline that is not an application); question = a question to answer.",
    'type — the exact kind in 1–3 English words ("Workshop", "Conference", "Internship", "PhD position", "Fellowship", "Article", "GitHub repo").',
    "title — what the item is about, at most 80 characters, in the item's own language: the name of the job / event / call /",
    "thing (role and organisation for a job), written from the text. The \"Saved as\" line is often the author's name, LinkedIn",
    "headline or a company line (\"Senior Engineer | AI | IBM\", \"View company: …\", \"Founder, X | MBA\") — then never reuse it.",
    "note — one short sentence in Azerbaijani: what it is and why it may matter (no praise, no guessing).",
    "org, place (city and country, or \"online\"), when (event dates: YYYY-MM-DD or YYYY-MM-DD..YYYY-MM-DD), deadline (last day",
    `to apply or register, YYYY-MM-DD) — null when the text does not say. Today is ${today}.`,
    "link — the number of the item's main link in its Links list: the application / registration page if there is one, else",
    "the page the item is about; null when no link fits. register — true when that link is where one applies or registers.",
    "Items:",
    ...items.map((x, i) => [
      `${i}. [${x.source}${x.author ? ` · ${x.author}` : ""}] Saved as: ${HEADLINE.test(x.title) ? "—" : x.title}`,
      x.text.slice(0, 900),
      links[i].length ? `Links: ${links[i].map((u, k) => `${k + 1}) ${u}`).join("  ")}` : "Links: none",
    ].join("\n")),
    `Answer only JSON: {"s": [${items.length} objects {"kind","type","title","note","org","place","when","deadline","link","register"} in item order]}`,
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
  const s = JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)).s as Answer[];
  if (!Array.isArray(s)) throw new Error("AI answer has no list");

  await ensureKinds(db, workspaceId, s.map((a) => String(a?.kind)));
  let done = 0;
  for (const [i, item] of items.entries()) {
    const a = s[i] ?? {};
    const kind = SAVE_KINDS[String(a.kind)] ? String(a.kind) : null;
    if (!kind) continue;
    const n = Number(a.link);
    const main = Number.isInteger(n) && n >= 1 && n <= links[i].length ? links[i][n - 1] : null;
    const deadline = clip(a.deadline, 10);
    const aiTitle = clip(a.title, 120).replace(/\s+/g, " ");
    // A headline from the AI too: the text's first real line instead (only when the old title is a headline).
    const firstLine = () => item.text.split("\n").map((l) => l.trim())
      .find((l) => l.length >= 12 && !HEADLINE.test(l) && l !== item.author && !/^(LinkedIn|Gmail|Instagram|Facebook|Web) · /.test(l));
    const title = !HEADLINE.test(aiTitle) ? aiTitle : HEADLINE.test(item.title) ? (firstLine() ?? "").slice(0, 120) : "";

    const { data: row } = await db.from("items").select("props, body, url, due_on").eq("id", item.id).single();
    let body: string | null = row?.body ?? null;
    if (body) for (const [short, full] of real) if (short !== full && raw[i].includes(short)) body = body.split(short).join(full);
    // No main link from the AI: a short link the item already opens is still replaced by its real address.
    const own = row?.url ? real.get(row.url.replace(/[.,;:!?…]+$/, "")) : undefined;
    const url = main ?? (own && own !== row?.url ? own : null);
    await db.from("items").update({
      props: { ...(row?.props ?? {}), kind },
      ...(title ? { title } : {}),
      ...(url ? { url } : {}),
      ...(body !== (row?.body ?? null) ? { body } : {}),
      ...(isDay(deadline) && !row?.due_on ? { due_on: deadline } : {}),
    }).eq("id", item.id);

    const when = clip(a.when, 25).replace("..", " – ");
    const head = [clip(a.type, 40), clip(a.org, 120), clip(a.place, 80), when, isDay(deadline) && `son tarix ${deadline}`].filter(Boolean).join(" · ");
    const comment = [head && `**${head}**`, clip(a.note, 400), main && (a.register === true ? `Qeydiyyat: ${main}` : `Link: ${main}`)]
      .filter(Boolean).join("\n\n");
    if (replace) await db.from("item_comments").delete().eq("item_id", item.id).eq("via", "ai");
    if (comment) await db.from("item_comments").insert({ item_id: item.id, body: comment, via: "ai", created_by: userId });
    done++;
  }
  return done;
}

// The post itself, a profile or a hashtag page: not a page the item is about.
function isPostOrProfile(u: string) {
  try {
    const x = new URL(u);
    const host = x.hostname.replace(/^www\./, "");
    if (host === "linkedin.com") return /^\/(feed\/update|posts|in|company|school|showcase|feed\/hashtag|search)\b/.test(x.pathname);
    if (host === "instagram.com" || host === "facebook.com") return /^\/(p|reel|explore\/tags|[^/]+\/?$)/.test(x.pathname);
    return false;
  } catch {
    return true;
  }
}

// The Kind field gets the options the AI used (Job, Event … the first time each one appears).
async function ensureKinds(db: SupabaseClient, workspaceId: string, kinds: string[]) {
  await ensureKindField(db, workspaceId);
  const { data: field } = await db.from("fields").select("id, options").eq("workspace_id", workspaceId).eq("key", "kind").maybeSingle();
  if (!field) return;
  const options = (field.options ?? []) as { id: string }[];
  const add = [...new Set(kinds)].filter((k) => SAVE_KINDS[k] && !options.some((o) => o.id === k)).map((k) => ({ id: k, ...SAVE_KINDS[k] }));
  if (add.length) await db.from("fields").update({ options: [...options, ...add] }).eq("id", field.id);
}
