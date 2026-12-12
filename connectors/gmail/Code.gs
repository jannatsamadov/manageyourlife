// Gmail → ManageYourLife Inbox (#208). Runs in your own Google account (Apps Script) every 10 minutes and sends
// mails you star or label "MYL" to the MYL Inbox, one Inbox item per conversation, once. It can only read mail
// (gmail.readonly); the MYL server never gets access to your mailbox. Stars you gave before the setup are not sent
// (only new ones); put the "MYL" label on an old mail to send it.
//
// Setup (once):
//  1. script.google.com → New project. Project Settings → tick "Show appsscript.json"; paste appsscript.json and this file.
//  2. Project Settings → Script properties → MYL_TOKEN = a token from the app (Settings → MCP, Read + write).
//  3. Run `setup` → allow. Done; `run` then works every 10 minutes. To stop: run `stop`.

const CAPTURE_FN = "https://svvnimydbddqxbttofdz.supabase.co/functions/v1/capture";
const QUERY = "is:starred OR label:myl";
const MAX_SEEN = 3000;

function setup() {
  stop();
  ScriptApp.newTrigger("run").timeBased().everyMinutes(10).create();
  run();
}

function stop() {
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === "run").forEach((t) => ScriptApp.deleteTrigger(t));
}

function run() {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty("MYL_TOKEN");
  if (!token) throw new Error("Script properties: MYL_TOKEN is missing");
  const seen = JSON.parse(props.getProperty("SEEN") || "{}");
  const first = !props.getProperty("STARTED");
  const mylLabel = (Gmail.Users.Labels.list("me").labels || []).find((l) => l.name.toLowerCase() === "myl");

  // Newest matching mails; on the first run up to 500, so that old stars are marked as seen.
  const found = [];
  let pageToken;
  do {
    const page = Gmail.Users.Messages.list("me", { q: QUERY, maxResults: 100, pageToken });
    found.push(...(page.messages || []));
    pageToken = first && found.length < 500 ? page.nextPageToken : null;
  } while (pageToken);

  // One item per conversation: its newest matching mail.
  const threads = new Map();
  for (const m of found) if (!threads.has(m.threadId)) threads.set(m.threadId, m.id);

  const items = [];
  for (const [threadId, id] of threads) {
    if (seen[threadId] === 1) continue;
    const msg = Gmail.Users.Messages.get("me", id, { format: "full" });
    const labelled = !!mylLabel && (msg.labelIds || []).includes(mylLabel.id);
    if (seen[threadId] === "old" && !labelled) continue;
    if (first && !labelled) { seen[threadId] = "old"; continue; }
    const head = (name) => ((msg.payload.headers || []).find((h) => h.name.toLowerCase() === name) || {}).value || "";
    items.push({
      source: "gmail",
      id: threadId,
      url: `https://mail.google.com/mail/u/0/#all/${threadId}`,
      title: head("subject") || "(no subject)",
      author: head("from"),
      text: [head("date"), "", plainText(msg.payload) || msg.snippet || ""].join("\n").slice(0, 4000),
    });
  }

  for (let i = 0; i < items.length; i += 50) {
    const batch = items.slice(i, i + 50);
    const res = UrlFetchApp.fetch(CAPTURE_FN, {
      method: "post",
      contentType: "application/json",
      headers: { Authorization: `Bearer ${token}` },
      payload: JSON.stringify({ items: batch }),
      muteHttpExceptions: true,
    });
    if (res.getResponseCode() !== 200) throw new Error(`MYL ${res.getResponseCode()}: ${res.getContentText().slice(0, 200)}`);
    const bad = new Set(JSON.parse(res.getContentText()).bad || []);
    batch.forEach((x, j) => { if (!bad.has(j)) seen[x.id] = 1; });
  }

  const keys = Object.keys(seen);
  if (keys.length > MAX_SEEN) keys.slice(0, keys.length - MAX_SEEN).forEach((k) => delete seen[k]);
  props.setProperty("SEEN", JSON.stringify(seen));
  props.setProperty("STARTED", "1");
}

// The mail's plain text (or its HTML without tags), quoted replies cut off.
function plainText(part) {
  const decode = (data) => Utilities.newBlob(Utilities.base64DecodeWebSafe(data)).getDataAsString("UTF-8");
  const find = (p, type) => {
    if (p.mimeType === type && p.body && p.body.data) return decode(p.body.data);
    for (const c of p.parts || []) {
      const t = find(c, type);
      if (t) return t;
    }
    return "";
  };
  let text = find(part, "text/plain");
  if (!text) text = find(part, "text/html").replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ");
  const cut = text.search(/\n(On .+wrote:|.+ tarixində .+ yazdı:|-----Original Message-----|From: .+\n)/);
  return (cut > 0 ? text.slice(0, cut) : text).replace(/\n{3,}/g, "\n\n").trim();
}
