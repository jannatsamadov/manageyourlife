// LinkedIn / Instagram / Facebook (#208): on the pages the owner opens, the saved things on screen go to the MYL Inbox
// (only new ones): LinkedIn saved posts and saved jobs; Instagram only the collections named in ⚙ (default "MYL");
// Facebook only the saved lists named in ⚙ (default "MYL"). In a LinkedIn conversation a "→ MYL" button sends it (read
// only: nothing is ever written on LinkedIn). Elsewhere (feed, profiles, groups) each post gets a small "→ MYL" button
// that sends that one post when pressed (⚙ → "Post düyməsi"). The script reads only what is on the screen and
// makes no requests to the site; sending goes through the background (bg.js).
(() => {
  if (window.__mylSites) return;

  const lines = (el) => (el?.innerText || el?.textContent || "").split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  // A collection name as Instagram writes it in the address ("Job ideas" ~ "job-ideas").
  const slug = (s) => {
    try { s = decodeURIComponent(s); } catch { /* as it is */ }
    return s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\u0131/g, "i").replace(/\u0259/g, "e").trim().replace(/[\s_-]+/g, "-");
  };
  const hash = (s) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0; return h.toString(36); };
  // LinkedIn / Facebook lines that say nothing about the post.
  const NOISE = /^(\d+\s*(s|m|h|d|w|mo|yr|y|min|hr|hrs|day|days|week|weeks)\b.*|•.*|follow|following|connect|message|like|comment|repost|send|share|save|saved|unsave|more|see more|…more|\.\.\.more|visible to.*|promoted|edited|\d+(st|nd|rd|th)\+?|1st|2nd|3rd\+?|view .*profile.*|reactions?|\d+ (comments?|reposts?|likes?)|status is (online|offline|reachable)|…\s*see more|view company: .*|[\d.,]+[km]? followers)$/i;
  // The outside links in a card (lnkd.in short links too; the server resolves them), not profiles or the post itself.
  const SKIP = /^https:\/\/([\w-]+\.)?linkedin\.com\/(in|company|school|showcase|feed|posts|search|hashtag|my-items|mynetwork|notifications|messaging)\b/;
  const outLinks = (card) => [...new Set([...card.querySelectorAll("a[href]")].map((a) => a.href)
    .filter((h) => /^https?:\/\//.test(h) && !SKIP.test(h)))].slice(0, 10);

  // The card around a link: the nearest list item, else the nearest box with some text.
  function cardOf(a, linkSel) {
    const li = a.closest("li, [role=listitem], article");
    if (li) return li;
    let el = a;
    for (let i = 0; i < 8 && el.parentElement; i++) {
      el = el.parentElement;
      if (el.querySelectorAll(linkSel).length > 3) break;
      if (lines(el).join(" ").length >= 40) return el;
    }
    return a.parentElement || a;
  }

  function postText(card, author) {
    const ls = lines(card).filter((l) => !NOISE.test(l) && l !== author);
    // The author's headline ("Senior Engineer | AI | IBM") is not the post's title.
    const title = ls.find((l) => l.length >= 25 && !/ \| /.test(l)) || ls.find((l) => !/ \| /.test(l)) || ls[0] || "";
    return { title: title.slice(0, 200), text: ls.join("\n").slice(0, 4000) };
  }

  function linkedinPosts(doc) {
    const sel = 'a[href*="urn:li:activity:"], a[href*="urn:li:ugcPost:"], a[href*="urn:li:share:"]';
    const out = new Map();
    for (const a of doc.querySelectorAll(sel)) {
      const urn = (a.getAttribute("href") || "").match(/urn:li:(activity|ugcPost|share):\d+/)?.[0];
      if (!urn || out.has(urn)) continue;
      const card = cardOf(a, sel);
      const author = lines(card.querySelector('a[href*="/in/"], a[href*="/company/"]'))[0] || "";
      const { title, text } = postText(card, author);
      out.set(urn, { source: "linkedin", id: urn, url: `https://www.linkedin.com/feed/update/${urn}/`, author, title, text, links: outLinks(card) });
    }
    return [...out.values()];
  }

  function linkedinJobs(doc) {
    const sel = 'a[href*="/jobs/view/"]';
    const out = new Map();
    for (const a of doc.querySelectorAll(sel)) {
      const id = (a.getAttribute("href") || "").match(/\/jobs\/view\/(\d+)/)?.[1];
      if (!id || out.has(id)) continue;
      const card = cardOf(a, sel);
      const ls = lines(card).filter((l) => !NOISE.test(l));
      const title = lines(a)[0] || ls[0] || "";
      out.set(id, { source: "linkedin_job", id, url: `https://www.linkedin.com/jobs/view/${id}/`, title, text: ls.filter((l) => l !== title).join("\n").slice(0, 2000) });
    }
    return [...out.values()];
  }

  // The open LinkedIn conversation: who, and its last messages. A new message later makes a new Inbox item.
  function linkedinThread(doc, href) {
    const thread = href.match(/\/messaging\/thread\/([^/?#]+)/)?.[1];
    if (!thread) return null;
    const who = lines(doc.querySelector(".msg-entity-lockup__entity-title, .msg-thread__link-to-profile, .msg-overlay-bubble-header__title, main h2"))[0] || "";
    let msgs = [...doc.querySelectorAll(".msg-s-event-listitem__body")].map((el) => lines(el).join(" ")).filter(Boolean);
    if (!msgs.length) msgs = lines(doc.querySelector(".msg-s-message-list, [role=main], main")).filter((l) => !NOISE.test(l)).slice(-12);
    const last = msgs.slice(-6);
    if (!last.length) return null;
    return {
      source: "linkedin_message", id: `${thread}:${hash(last[last.length - 1])}`,
      url: `https://www.linkedin.com/messaging/thread/${thread}/`, author: who,
      title: `${who || "LinkedIn"}: ${last[last.length - 1].slice(0, 120)}`, text: last.join("\n\n").slice(0, 4000),
    };
  }

  function instagramCollection(doc) {
    const out = new Map();
    for (const a of doc.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')) {
      const m = (a.getAttribute("href") || "").match(/\/(p|reel)\/([\w-]+)/);
      if (!m || out.has(m[2])) continue;
      const alt = (a.querySelector("img")?.getAttribute("alt") || "").trim();
      out.set(m[2], { source: "instagram", id: m[2], url: `https://www.instagram.com/${m[1]}/${m[2]}/`, title: alt.split("\n")[0].slice(0, 200) || "Instagram", text: alt.slice(0, 2000) });
    }
    return [...out.values()];
  }

  // A Facebook saved item's real address (l.php wraps outside links).
  function fbTarget(href, base) {
    try {
      const u = new URL(href, base);
      if (/^l\.facebook\.com$/.test(u.hostname) && u.searchParams.get("u")) return new URL(u.searchParams.get("u")).toString();
      if (!/facebook\.com$/.test(u.hostname)) return u.toString();
      u.hash = "";
      for (const k of [...u.searchParams.keys()]) if (!["v", "story_fbid", "id", "fbid"].includes(k)) u.searchParams.delete(k);
      return u.toString();
    } catch {
      return null;
    }
  }

  function facebookList(doc, base) {
    const main = doc.querySelector("[role=main]") || doc.body;
    const POST = /(\/posts\/|\/videos\/|\/reel\/|\/watch\/?\?v=|story_fbid=|\/permalink\/|\/photo|\/groups\/[^/]+\/(posts|permalink)\/|l\.facebook\.com\/l\.php)/;
    const anchors = [...main.querySelectorAll("a[href]")].filter((a) => POST.test(a.getAttribute("href") || ""));
    const out = new Map();
    for (const a of anchors) {
      const url = fbTarget(a.getAttribute("href"), base);
      if (!url || out.has(url)) continue;
      const card = cardOf(a, "a[href]");
      const { title, text } = postText(card, "");
      out.set(url, { source: "facebook", id: url, url, title: lines(a)[0] || title, text });
    }
    return [...out.values()];
  }

  // What this page offers: { auto: items to send now } or { button: an item to send on click }.
  function scan(doc, href, opts = { igFolders: ["MYL"], fbLists: ["MYL"] }) {
    let u;
    try { u = new URL(href); } catch { return {}; }
    const host = u.hostname, path = u.pathname;
    if (/linkedin\.com$/.test(host)) {
      if (path.startsWith("/my-items/saved-posts")) return { auto: linkedinPosts(doc) };
      if (path.startsWith("/my-items/saved-jobs")) return { auto: linkedinJobs(doc) };
      if (path.startsWith("/messaging/thread/")) return { button: () => linkedinThread(doc, href) };
    }
    // Instagram: only the collections the owner named (⚙ → "IG qovluq", default MYL), never "All posts"
    // (owner, 2026-12-13: "bütün savedləri … elə istəmirəm, ancaq bəlli qovluqdakı savedlər").
    if (/instagram\.com$/.test(host)) {
      const name = path.match(/^\/[^/]+\/saved\/([^/]+)\//)?.[1];
      const folders = (opts.igFolders || ["MYL"]).map(slug);
      if (name && slug(name) !== "all-posts" && folders.includes(slug(name))) return { auto: instagramCollection(doc) };
    }
    // Facebook the same: only the saved lists the owner named (⚙ → "FB siyahı", default MYL), never all saved items
    // (owner, 2026-12-13: "Facebook'u da elə. Yəni siyahı").
    if (/facebook\.com$/.test(host) && path.startsWith("/saved")) {
      if (!u.searchParams.get("list_id")) return {};
      const lists = (opts.fbLists || ["MYL"]).map(slug);
      const named = [...doc.querySelectorAll("[role=main] h1, [role=main] h2, [role=main] [role=heading], title")]
        .some((h) => lists.includes(slug((lines(h)[0] || "").replace(/\s*\|.*$/, ""))));
      if (named) return { auto: facebookList(doc, href) };
    }
    return {};
  }

  // ---- one post in a feed (#208 stage 1): a "→ MYL" button on each post, so only the post the owner picks goes ----
  // Each card gives { el, item() }: item() reads the post when the button is pressed (the text may grow after "see more").
  const top = (els) => els.filter((el) => !els.some((o) => o !== el && o.contains(el)));

  function linkedinFeedItem(card) {
    const urn = (card.getAttribute("data-urn") || card.getAttribute("data-id") || "").match(/urn:li:(activity|ugcPost|share):\d+/)?.[0];
    if (!urn) return null;
    const author = lines(card.querySelector(".update-components-actor__title, .update-components-actor__name, a[href*='/in/'], a[href*='/company/']"))[0] || "";
    const body = card.querySelector(".update-components-text, .feed-shared-update-v2__description, .feed-shared-inline-show-more-text");
    const { title, text } = postText(body || card, author);
    return { source: "linkedin", id: urn, url: `https://www.linkedin.com/feed/update/${urn}/`, author, title: title || author || "LinkedIn", text, links: outLinks(card) };
  }

  function instagramFeedItem(card) {
    const a = [...card.querySelectorAll('a[href*="/p/"], a[href*="/reel/"]')]
      .map((x) => (x.getAttribute("href") || "").match(/\/(p|reel)\/([\w-]+)/)).find(Boolean);
    if (!a) return null;
    const author = lines(card.querySelector("header a[href^='/'], a[role=link][href^='/']"))[0] || "";
    const alt = (card.querySelector("img[alt]")?.getAttribute("alt") || "").trim();
    const { title, text } = postText(card, author);
    return {
      source: "instagram", id: a[2], url: `https://www.instagram.com/${a[1]}/${a[2]}/`, author,
      title: title || alt.split("\n")[0].slice(0, 200) || "Instagram", text: text || alt.slice(0, 2000),
    };
  }

  function facebookFeedItem(card, base) {
    const POST = /(\/posts\/|\/videos\/|\/reel\/|\/watch\/?\?v=|story_fbid=|\/permalink\/|\/photo|\/groups\/[^/]+\/(posts|permalink)\/)/;
    const href = [...card.querySelectorAll("a[href]")].map((x) => x.getAttribute("href") || "").find((h) => POST.test(h));
    const url = href ? fbTarget(href, base) : null;
    const author = lines(card.querySelector("h2, h3, h4, strong"))[0] || "";
    const { title, text } = postText(card, author);
    if (!url && !text) return null;
    // A post with no address of its own: its text names it, and the page it was on is the link back.
    return { source: "facebook", id: url || `text:${hash(text)}`, url: url || base, author, title: title || author || "Facebook", text, links: outLinks(card) };
  }

  // The posts on any page of the three sites (feed, profile, group …), with the reader for each.
  function feedCards(doc, href) {
    let u;
    try { u = new URL(href); } catch { return []; }
    const host = u.hostname;
    if (/linkedin\.com$/.test(host)) {
      const els = [...doc.querySelectorAll('[data-urn^="urn:li:activity:"], [data-urn^="urn:li:ugcPost:"], [data-urn^="urn:li:share:"], [data-id^="urn:li:activity:"], [data-id^="urn:li:ugcPost:"], [data-id^="urn:li:share:"]')];
      return top(els).map((el) => ({ el, item: () => linkedinFeedItem(el) }));
    }
    if (/instagram\.com$/.test(host)) {
      const els = [...doc.querySelectorAll("article")].filter((el) => el.querySelector('a[href*="/p/"], a[href*="/reel/"]'));
      return top(els).map((el) => ({ el, item: () => instagramFeedItem(el) }));
    }
    if (/facebook\.com$/.test(host)) {
      // Comments are articles inside the post's article: only the outermost one is a post.
      const els = [...doc.querySelectorAll("[role=article], div[aria-posinset]")].filter((el) => !el.parentElement?.closest("[role=article], div[aria-posinset]"));
      return top(els).map((el) => ({ el, item: () => facebookFeedItem(el, href) }));
    }
    return [];
  }

  window.__mylSites = { scan, feedCards };
  if (window.__mylTest) return;

  // ---- on the real page ----
  let toastEl, button, timer, lastHref = "";
  const sentHere = new Set();

  function toast(text, title = "") {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.style.cssText = "position:fixed;right:16px;bottom:16px;z-index:2147483647;padding:6px 10px;border-radius:8px;background:#1b5e20;color:#fff;font:13px system-ui;box-shadow:0 2px 8px #0004;transition:opacity .4s";
      document.documentElement.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.title = title;
    toastEl.style.background = text.includes("!") || text.includes("⚙") ? "#b71c1c" : "#1b5e20";
    toastEl.style.opacity = "1";
    clearTimeout(toastEl._t);
    toastEl._t = setTimeout(() => { toastEl.style.opacity = "0"; }, 3500);
  }

  function sendItems(items) {
    return new Promise((resolve) => chrome.runtime.sendMessage({ type: "capture", items }, (r) => resolve(r || { error: "no answer" })));
  }

  function report(r) {
    if (r.error === "login") toast("MYL: daxil olun ⚙", "Extension ⚙ → MYL e-poçtu və şifrəsi");
    else if (r.error) toast(`MYL: ${r.error} !`);
    else if (r.added) toast(`→ MYL +${r.added}`, "Inbox-a əlavə olundu");
  }

  async function autoSend(items) {
    const fresh = items.filter((x) => !sentHere.has(`${x.source}:${x.id}`));
    if (!fresh.length) return;
    fresh.forEach((x) => sentHere.add(`${x.source}:${x.id}`));
    const r = await sendItems(fresh);
    if (r.error) fresh.forEach((x) => sentHere.delete(`${x.source}:${x.id}`));
    report(r);
  }

  function setButton(get) {
    if (!get) { button?.remove(); button = null; return; }
    if (!button) {
      button = document.createElement("button");
      button.textContent = "→ MYL";
      button.title = "Bu söhbəti Inbox-a göndər";
      button.style.cssText = "position:fixed;right:16px;bottom:64px;z-index:2147483647;padding:6px 12px;border:0;border-radius:16px;background:#0a66c2;color:#fff;font:600 13px system-ui;cursor:pointer;box-shadow:0 2px 8px #0004";
      document.documentElement.appendChild(button);
    }
    button.onclick = async () => {
      const item = get();
      if (!item) { toast("MYL: boşdur !"); return; }
      const r = await sendItems([item]);
      if (!r.error && !r.added) toast("→ MYL ✓", "Artıq Inbox-dadır");
      else report(r);
    };
  }

  // A small "→ MYL" on each post the owner sees; nothing goes until it is pressed.
  function addFeedButtons() {
    for (const { el, item } of feedCards(document, location.href)) {
      if (el.querySelector(":scope > .myl-post-btn")) continue;
      const b = document.createElement("button");
      b.className = "myl-post-btn";
      b.type = "button";
      b.textContent = "→ MYL";
      b.title = "Bu postu MYL Inbox-a göndər";
      b.style.cssText = "position:absolute;top:8px;right:56px;z-index:5;padding:2px 9px;border:0;border-radius:12px;background:#0a66c2;color:#fff;font:600 12px system-ui;cursor:pointer;opacity:.85;box-shadow:0 1px 4px #0003";
      if (getComputedStyle(el).position === "static") el.style.position = "relative";
      b.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        const x = item();
        if (!x) { toast("MYL: bu postu oxuya bilmədim !"); return; }
        b.disabled = true;
        const r = await sendItems([x]);
        b.disabled = false;
        if (!r.error) { b.textContent = "✓ MYL"; b.style.background = "#1b5e20"; }
        if (!r.error && !r.added) toast("→ MYL ✓", "Artıq Inbox-dadır");
        else report(r);
      };
      el.appendChild(b);
    }
  }

  function removeFeedButtons() {
    document.querySelectorAll(".myl-post-btn").forEach((b) => b.remove());
  }

  async function run() {
    const { autoCapture, igFolders, fbLists, feedButtons } = await chrome.storage.local.get({ autoCapture: true, igFolders: "MYL", fbLists: "MYL", feedButtons: true });
    const names = (v) => v.split(",").map((s) => s.trim()).filter(Boolean);
    const found = scan(document, location.href, { igFolders: names(igFolders), fbLists: names(fbLists) });
    setButton(found.button);
    if (autoCapture && found.auto?.length) autoSend(found.auto);
    // A saved page that sends by itself, or a conversation with its corner button, needs no post buttons;
    // with "Avto" off, the post buttons let the owner pick single saved posts there too.
    if (feedButtons && !found.button && !(autoCapture && found.auto)) addFeedButtons();
    else removeFeedButtons();
  }

  // At most one scan per 1.5 s, also while the page keeps changing (LinkedIn never stops).
  const later = () => { if (!timer) timer = setTimeout(() => { timer = null; run(); }, 1500); };
  new MutationObserver(later).observe(document.documentElement, { childList: true, subtree: true });
  setInterval(() => { if (location.href !== lastHref) { lastHref = location.href; later(); } }, 1000);
  later();
})();
