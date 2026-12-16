// Background (#208): the MYL sign-in (the same e-mail + password as the app; this extension's own session, refreshed
// here only), sending what the pages collect to the MYL Inbox, and the "→ MYL" menu on any page, link or selected
// text. Each item goes once: sent ids are remembered here, and the server skips a resend too.
const SUPABASE = "https://svvnimydbddqxbttofdz.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_I3iHd2nIAqL1zw6wiVJgFA_95iSQ5qb"; // public by design (the app's own pages carry it)
const CAPTURE_FN = `${SUPABASE}/functions/v1/capture`;
const MAX_SENT = 5000;
importScripts("pageinfo.js"); // mylCleanUrl, mylPageInfo

// The app's pages, where app.js may pass a one-time sign-in code (#212).
const APP_ORIGINS = ["https://manageyourlife.netlify.app", "http://localhost:8080"];

// ---- sign-in ----
// grant "password" / "refresh_token" → /token; "link" → /verify with the app's one-time code (its own new session).
async function authCall(grant, body) {
  let res;
  try {
    res = await fetch(grant === "link" ? `${SUPABASE}/auth/v1/verify` : `${SUPABASE}/auth/v1/token?grant_type=${grant}`, {
      method: "POST",
      headers: { apikey: PUBLISHABLE_KEY, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error("Bağlantı yoxdur"), { status: 0 });
  }
  const out = await res.json().catch(() => ({}));
  if (!res.ok || !out.access_token) {
    const wrong = res.status === 400 && grant === "password";
    throw Object.assign(new Error(wrong ? "E-poçt və ya şifrə səhvdir" : out.error_description || out.msg || `Giriş ${res.status}`), { status: res.status });
  }
  const session = {
    access_token: out.access_token, refresh_token: out.refresh_token, email: out.user?.email || "",
    expires_at: out.expires_at || Math.floor(Date.now() / 1000) + (out.expires_in || 3600),
  };
  await chrome.storage.local.set({ session });
  return session;
}

let refreshing = null;
// A valid access token (refreshed a minute before it runs out); null when signed out.
async function accessToken() {
  const { session } = await chrome.storage.local.get({ session: null });
  if (!session) return null;
  if (session.expires_at - 60 > Date.now() / 1000) return session.access_token;
  refreshing ??= authCall("refresh_token", { refresh_token: session.refresh_token })
    .catch(async (e) => {
      if (e.status >= 400 && e.status < 500) await chrome.storage.local.remove("session"); // the sign-in ended
      return null;
    })
    .finally(() => { refreshing = null; });
  return (await refreshing)?.access_token ?? null;
}

async function signOut() {
  const { session } = await chrome.storage.local.get({ session: null });
  if (session) {
    // scope=local: only this extension's sign-in ends (the default would sign the user out on every device)
    await fetch(`${SUPABASE}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${session.access_token}` } }).catch(() => {});
  }
  await chrome.storage.local.remove("session");
}

// ---- the form profile in the app (#216): profiles.birth_date + profiles.form_profile of the signed-in user ----
const PROFILES = `${SUPABASE}/rest/v1/profiles`;
const DOC_KEYS = ["fin", "id_card", "passport", "passport_expiry"]; // never sent (the database refuses them too)
const userIdOf = (token) => {
  try {
    return JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub || null;
  } catch {
    return null;
  }
};

const ownPage = (sender) => !!sender?.url && sender.url.startsWith(chrome.runtime.getURL(""));

async function profileGet() {
  const token = await accessToken();
  if (!token) return { error: "login" };
  const res = await fetch(`${PROFILES}?select=birth_date,form_profile`, { headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}` } });
  if (!res.ok) return { error: String(res.status) };
  const [row] = await res.json();
  return { birth_date: row?.birth_date ?? null, form_profile: row?.form_profile ?? {} };
}

async function profileSave(formProfile, birthDate) {
  const token = await accessToken();
  if (!token) return { error: "login" };
  const clean = {};
  for (const lang of ["az", "en"]) {
    clean[lang] = Object.fromEntries(Object.entries(formProfile?.[lang] || {}).filter(([k, v]) => typeof v === "string" && v && !DOC_KEYS.includes(k)));
  }
  const body = { user_id: userIdOf(token), form_profile: clean, ...(birthDate ? { birth_date: birthDate } : {}) };
  const res = await fetch(`${PROFILES}?on_conflict=user_id`, {
    method: "POST",
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify(body),
  });
  return res.ok ? {} : { error: (await res.text()).slice(0, 200) || String(res.status) };
}

const sourceOf = (url) => {
  const h = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
  if (/(^|\.)linkedin\.com$/.test(h)) return "linkedin";
  if (/(^|\.)instagram\.com$/.test(h)) return "instagram";
  if (/(^|\.)facebook\.com$/.test(h)) return "facebook";
  return "web";
};

const cleanUrl = (url) => mylCleanUrl(url);

async function send(items) {
  const { sent = {} } = await chrome.storage.local.get({ sent: {} });
  const fresh = items.filter((x) => !sent[`${x.source}:${x.id}`]);
  if (!fresh.length) return { added: 0, skipped: items.length };
  const token = await accessToken();
  if (!token) return { error: "login" };
  let added = 0, skipped = items.length - fresh.length;
  for (let i = 0; i < fresh.length; i += 50) {
    const batch = fresh.slice(i, i + 50);
    let res, out;
    try {
      res = await fetch(CAPTURE_FN, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ items: batch }),
      });
      out = await res.json();
    } catch (e) {
      return { error: String(e.message || e), added, skipped };
    }
    if (!res.ok) return { error: res.status === 401 || res.status === 403 ? "login" : out?.error || String(res.status), added, skipped };
    const bad = new Set(out.bad || []);
    batch.forEach((x, j) => { if (!bad.has(j)) sent[`${x.source}:${x.id}`] = Date.now(); });
    added += out.added || 0;
    skipped += out.skipped || 0;
  }
  const keys = Object.keys(sent);
  if (keys.length > MAX_SENT) keys.sort((a, b) => sent[a] - sent[b]).slice(0, keys.length - MAX_SENT).forEach((k) => delete sent[k]);
  await chrome.storage.local.set({ sent });
  return { added, skipped };
}

async function badge(tabId, r) {
  const text = r.error ? "!" : r.added ? `+${r.added}` : "✓";
  await chrome.action.setBadgeBackgroundColor({ color: r.error ? "#c62828" : "#2e7d32", tabId });
  await chrome.action.setBadgeText({ text, tabId });
  await chrome.action.setTitle({ title: r.error === "login" ? "MYL: daxil olun ⚙" : r.error ? `MYL: ${r.error}` : "MYL ✓", tabId });
  setTimeout(() => chrome.action.setBadgeText({ text: "", tabId }).catch(() => {}), 4000);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "myl", title: "→ MYL", contexts: ["page", "link", "selection", "image", "video"] });
  });
});

// A page, link, picture or selection → the Inbox. The page itself also gives its title, author (a YouTube channel …)
// and description, so it can be sorted and read later without opening it again.
async function captureFrom(info, tab) {
  const onPage = !info.linkUrl && !info.srcUrl;
  let page = {};
  if (onPage && tab?.id) {
    try {
      [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: mylPageInfo });
    } catch { /* a page scripts may not run on: its address and tab title are enough */ }
  }
  const url = cleanUrl(info.linkUrl || info.srcUrl || tab?.url || "");
  if (!url) return { error: "no page" };
  const selection = (info.selectionText || page?.selection || "").trim();
  const item = {
    source: sourceOf(url),
    id: selection && onPage ? `${url}#${hash(selection)}` : url,
    url,
    title: onPage ? (page?.title || tab?.title || "") : "",
    author: page?.author || "",
    text: [selection, page?.description].filter(Boolean).join("\n\n"),
  };
  const r = await send([item]);
  if (r.error === "login") chrome.runtime.openOptionsPage();
  if (tab?.id) badge(tab.id, r);
  return r;
}

chrome.contextMenus.onClicked.addListener((info, tab) => { if (info.menuItemId === "myl") captureFrom(info, tab); });

chrome.commands.onCommand.addListener((cmd, tab) => {
  if (cmd === "capture-page" && tab) captureFrom({}, tab);
});

// Messages from the pages (capture), the popup (token) and the settings (signin / signout / me).
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  const run = {
    capture: async () => {
      const r = await send(Array.isArray(msg.items) ? msg.items : []);
      if (sender.tab?.id && (r.added || r.error)) badge(sender.tab.id, r);
      return r;
    },
    token: async () => ({ token: await accessToken() }),
    // the popup's "→ MYL": the open tab
    page: async () => (ownPage(sender) ? captureFrom({}, await chrome.tabs.get(Number(msg.tabId))) : { error: "not allowed" }),
    // only for the extension's own pages (popup, settings), never for a script on a web page
    "profile-get": async () => (ownPage(sender) ? profileGet() : { error: "not allowed" }),
    "profile-save": async () => (ownPage(sender) ? profileSave(msg.form_profile, msg.birth_date) : { error: "not allowed" }),
    signin: () => authCall("password", { email: String(msg.email || "").trim(), password: String(msg.password || "") })
      .then((s) => ({ email: s.email }), (e) => ({ error: e.message })),
    "signin-link": async () => {
      if (!APP_ORIGINS.includes(new URL(sender.url || "about:blank").origin)) return { error: "only from the app" };
      return authCall("link", { type: "magiclink", token_hash: String(msg.token_hash || "") })
        .then((s) => ({ email: s.email }), (e) => ({ error: e.message }));
    },
    signout: async () => (await signOut(), {}),
    me: async () => {
      const { session } = await chrome.storage.local.get({ session: null });
      return session ? { email: session.email } : {};
    },
  }[msg?.type];
  if (!run) return false;
  run().then(reply, (e) => reply({ error: String(e.message || e) }));
  return true;
});

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
