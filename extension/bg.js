// Background (#208): sends what the pages collect to the MYL Inbox, and the "→ MYL" menu on any page, link or
// selected text. Each item goes once: sent ids are remembered here, and the server skips a resend too.
const CAPTURE_FN = "https://svvnimydbddqxbttofdz.supabase.co/functions/v1/capture";
const MAX_SENT = 5000;

const sourceOf = (url) => {
  const h = (() => { try { return new URL(url).hostname; } catch { return ""; } })();
  if (/(^|\.)linkedin\.com$/.test(h)) return "linkedin";
  if (/(^|\.)instagram\.com$/.test(h)) return "instagram";
  if (/(^|\.)facebook\.com$/.test(h)) return "facebook";
  return "web";
};

// A page's address without tracking bits, as its id.
const cleanUrl = (url) => {
  try {
    const u = new URL(url);
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|igsh|trk|rcm|refId|trackingId)/i.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return url;
  }
};

async function send(items) {
  const { token, sent = {} } = await chrome.storage.local.get({ token: "", sent: {} });
  const fresh = items.filter((x) => !sent[`${x.source}:${x.id}`]);
  if (!fresh.length) return { added: 0, skipped: items.length };
  if (!token) return { error: "token" };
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
    if (!res.ok) return { error: res.status === 401 || res.status === 403 ? "token" : out?.error || String(res.status), added, skipped };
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
  await chrome.action.setTitle({ title: r.error === "token" ? "MYL: token ⚙" : r.error ? `MYL: ${r.error}` : "MYL ✓", tabId });
  setTimeout(() => chrome.action.setBadgeText({ text: "", tabId }).catch(() => {}), 4000);
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: "myl", title: "→ MYL", contexts: ["page", "link", "selection", "image", "video"] });
  });
});

async function captureFrom(info, tab) {
  const url = cleanUrl(info.linkUrl || info.srcUrl || tab?.url || "");
  if (!url) return;
  const selection = (info.selectionText || "").trim();
  const onPage = !info.linkUrl && !info.srcUrl;
  const item = {
    source: sourceOf(url),
    id: selection && onPage ? `${url}#${hash(selection)}` : url,
    url,
    title: onPage ? (tab?.title || "") : "",
    text: selection,
  };
  const r = await send([item]);
  if (r.error === "token") chrome.runtime.openOptionsPage();
  if (tab?.id) badge(tab.id, r);
}

chrome.contextMenus.onClicked.addListener((info, tab) => { if (info.menuItemId === "myl") captureFrom(info, tab); });

chrome.commands.onCommand.addListener(async (cmd, tab) => {
  if (cmd !== "capture-page" || !tab) return;
  let selectionText = "";
  try {
    const [r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => String(getSelection() || "") });
    selectionText = r?.result || "";
  } catch { /* a page scripts may not run on */ }
  captureFrom({ selectionText }, tab);
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.type !== "capture" || !Array.isArray(msg.items)) return false;
  send(msg.items).then((r) => {
    if (sender.tab?.id && (r.added || r.error)) badge(sender.tab.id, r);
    reply(r);
  });
  return true;
});

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}
