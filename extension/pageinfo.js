// Saving any page (#208): the page's address as its id, and what the page says about itself, read only when the
// owner saves it (the toolbar "→ MYL", right click → MYL, Alt+Shift+S). Loaded by bg.js (importScripts); mylPageInfo
// runs inside the page, so it uses nothing from outside itself.

// A page's address without tracking bits, as its id. A YouTube video has one address however it was opened
// (youtu.be, m.youtube.com, a start time, a playlist), so the same video goes once.
function mylCleanUrl(url) {
  try {
    const u = new URL(url);
    u.hash = "";
    if (u.hostname === "youtu.be" && u.pathname.length > 1) return `https://www.youtube.com/watch?v=${u.pathname.slice(1).split("/")[0]}`;
    if (/(^|\.)youtube\.com$/.test(u.hostname)) {
      u.hostname = "www.youtube.com";
      const v = u.pathname === "/watch" && u.searchParams.get("v");
      if (v) return `https://www.youtube.com/watch?v=${v}`;
      for (const k of ["si", "feature", "pp", "t"]) u.searchParams.delete(k);
    }
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid|igsh|trk|rcm|refId|trackingId)/i.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return url;
  }
}

// Inside the page: its title, who made it, a short description, and the selected text.
function mylPageInfo() {
  const clip = (s, n) => String(s || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim().slice(0, n);
  const text = (sel) => clip(document.querySelector(sel)?.innerText || document.querySelector(sel)?.textContent, 2000);
  const meta = (k) => clip(document.querySelector(`meta[property="${k}"], meta[name="${k}"], meta[itemprop="${k}"]`)?.getAttribute("content"), 2000);
  // Sites that change page without reloading (YouTube …) can keep the first page's meta tags: trust them only when
  // they speak of this address.
  const here = location.href.split("#")[0];
  const ogUrl = meta("og:url") || document.querySelector("link[rel=canonical]")?.getAttribute("href") || "";
  const same = (() => {
    if (!ogUrl) return true;
    try {
      const a = new URL(ogUrl, here), b = new URL(here);
      return a.pathname.replace(/\/$/, "") === b.pathname.replace(/\/$/, "") && (a.searchParams.get("v") || "") === (b.searchParams.get("v") || "");
    } catch { return false; }
  })();
  const og = (k) => (same ? meta(k) : "");
  const youtube = /(^|\.)youtube\.com$/.test(location.hostname);
  const title = clip(
    (youtube && text("ytd-watch-metadata h1, h1.ytd-watch-metadata, #title h1")) || og("og:title") || og("twitter:title") || document.title,
    300,
  );
  const author = clip(
    (youtube && (text("ytd-watch-metadata ytd-channel-name a, #owner ytd-channel-name a, #channel-name a") ||
      document.querySelector('span[itemprop="author"] link[itemprop="name"]')?.getAttribute("content"))) ||
      og("author") || og("article:author") || og("og:site_name") || "",
    120,
  );
  const description = (youtube && text("ytd-watch-metadata #description-inline-expander, #description yt-attributed-string")) ||
    og("og:description") || og("description") || og("twitter:description") || "";
  return { title, author, description: clip(description, 2000), selection: clip(String(getSelection() || ""), 4000) };
}
