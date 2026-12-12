// Links inside saved posts (#208). LinkedIn puts every outside link behind lnkd.in (and its redirect pages), Facebook
// and Instagram behind l.facebook.com / l.instagram.com; these give the real address, so an Inbox item opens the page
// itself (a registration form, a job page) and not the post. A link that cannot be resolved stays as it was.

const URL_RE = /https?:\/\/[^\s<>"'()[\]{}]+/g;
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

// The http(s) links written in a text, without trailing punctuation, each once.
export function linksIn(text: string): string[] {
  return [...new Set((text.match(URL_RE) ?? []).map((u) => u.replace(/[.,;:!?…]+$/, "")))];
}

// A redirect wrapper's target (no request needed), else null.
function unwrap(u: string): string | null {
  try {
    const x = new URL(u);
    const host = x.hostname.replace(/^www\./, "");
    if (host === "linkedin.com" && /^\/(redir\/redirect|safety\/go)/.test(x.pathname)) return x.searchParams.get("url");
    if ((host === "l.facebook.com" || host === "lm.facebook.com") && x.pathname === "/l.php") return x.searchParams.get("u");
    if (host === "l.instagram.com") return x.searchParams.get("u");
  } catch {
    return null;
  }
  return null;
}

const decode = (s: string) => s.replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&#39;/g, "'").replace(/&quot;/g, '"');

export async function resolveLink(u: string): Promise<string> {
  const direct = unwrap(u);
  if (direct) return direct;
  let host = "";
  try {
    host = new URL(u).hostname;
  } catch {
    return u;
  }
  if (host !== "lnkd.in") return u;
  try {
    const res = await fetch(u, { redirect: "manual", headers: { "User-Agent": UA }, signal: AbortSignal.timeout(6000) });
    const location = res.headers.get("location");
    if (location) {
      await res.body?.cancel();
      return unwrap(location) ?? (/^https?:\/\//.test(location) ? location : u);
    }
    // lnkd.in answers with a "you are leaving LinkedIn" page; the target is its external link.
    const html = await res.text();
    const m = html.match(/<a[^>]*data-tracking-control-name="external_url_click"[^>]*href="([^"]+)"/) ??
      html.match(/<a[^>]*href="([^"]+)"[^>]*data-tracking-control-name="external_url_click"/);
    return m ? decode(m[1]) : u;
  } catch {
    return u;
  }
}

// Each link → its real address (at most `max`, in parallel).
export async function resolveLinks(urls: string[], max = 10): Promise<Map<string, string>> {
  const list = [...new Set(urls)].slice(0, max);
  const out = await Promise.all(list.map(async (u) => [u, await resolveLink(u)] as const));
  return new Map(out);
}
