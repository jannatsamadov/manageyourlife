// The panel (#207): reads the open form, proposes a value per field, the owner checks and presses "Doldur".
// Field → key: the owner's own earlier choice → rules (match.js) → an earlier AI answer → AI (labels only, once per label).
import { KEYS, KEY } from "./keys.js";
import { norm, ruleKey, detectLang, valueFor } from "./match.js";
import { pull } from "./profile.js";

const FORMS_FN = "https://svvnimydbddqxbttofdz.supabase.co/functions/v1/forms";
const SRC = { rule: ["qayda", "Qayda ilə tanındı (0 token)"], me: ["siz", "Əvvəl özünüz seçmişdiniz"], ai: ["AI", "AI tanıdı; cavab yadda saxlanıb, bu ad bir də AI-yə getməyəcək"], file: ["fayl", "Fayl xanası"] };

const $ = (s) => document.querySelector(s);
let tab, page, store, lang, rows = [], signedIn = false;

const status = (t, title = "") => { $("#status").textContent = t; $("#status").title = title; };
const saveMem = () => chrome.storage.local.set({ mem: store.mem });

async function start() {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  store = await chrome.storage.local.get({ profiles: { az: {}, en: {} }, mem: {}, files: [] });
  signedIn = !!(await chrome.runtime.sendMessage({ type: "me" }))?.email;
  // the profile as the app has it now (#216); offline → the copy kept here
  const fresh = signedIn ? await pull(store.profiles) : null;
  if (fresh) {
    store.profiles = fresh;
    chrome.storage.local.set({ profiles: fresh });
  }
  showLogin();
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["page.js"] });
    [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => window.__mylForms.read() });
  } catch {
    $("#rows").innerHTML = `<div class="empty">Bu səhifədə işləmir.</div>`;
    $("#fill").disabled = true;
    return;
  }
  if (!page.fields.length) {
    $("#rows").innerHTML = `<div class="empty">Form tapılmadı.</div>`;
    $("#fill").disabled = true;
    return;
  }
  lang = detectLang(page.fields, page.lang);
  rows = page.fields.map(decide);
  render();
  summary();
  if (!Object.keys(store.profiles.az || {}).length && !Object.keys(store.profiles.en || {}).length) status("Profil boşdur — ⚙");
  const unknown = unknownRows();
  $("#ai").hidden = !unknown.length;
  if (unknown.length && signedIn) ask(unknown);
}

const unknownRows = () => rows.filter((r) => r.f.kind !== "file" && !r.key && !(norm(r.f.label) in store.mem) && norm(r.f.label));

// Signed out: the sign-in form on top of the popup (#212), as in other extensions; "Saytla" signs in from the app.
function showLogin() {
  const form = $("#login");
  form.hidden = signedIn;
  if (signedIn) return;
  form.onsubmit = async (e) => {
    e.preventDefault();
    $("#loginError").textContent = "";
    const r = await chrome.runtime.sendMessage({ type: "signin", email: $("#email").value, password: $("#password").value });
    if (r?.error) {
      $("#loginError").textContent = r.error;
      return;
    }
    signedIn = true;
    form.hidden = true;
    status(`✓ ${r.email}`);
    const unknown = unknownRows();
    if (unknown.length) ask(unknown);
  };
  $("#viaApp").onclick = () => chrome.tabs.create({ url: "https://manageyourlife.netlify.app/settings#extension" });
}

function decide(f) {
  const r = { f, key: null, src: null, value: "", on: false, edited: false };
  if (f.kind === "file") {
    const file = pickFile(f);
    r.key = file ? `file:${file.name}` : null;
    r.src = "file";
    r.value = file?.name || "";
    r.on = !!file;
    return r;
  }
  const nl = norm(f.label);
  const mem = store.mem[nl];
  const rule = ruleKey(f);
  if (mem?.by === "me") [r.key, r.src] = [mem.k || null, "me"];
  else if (rule) [r.key, r.src] = [rule, "rule"];
  else if (mem) [r.key, r.src] = [mem.k || null, "ai"];
  fillValue(r);
  return r;
}

function fillValue(r) {
  if (r.f.kind === "file" || r.edited) return;
  r.value = r.key ? valueFor(r.key, store.profiles[lang], r.f) : "";
  r.on = !!r.value && !r.f.value; // a field the page already holds stays as it is unless ticked
}

// CV in the page's language if there is one: files are named by the owner (e.g. "CV EN.pdf").
function pickFile(f) {
  const files = store.files || [];
  const want = lang === "az" ? /\baz\b|azərb/i : /\ben\b|eng/i;
  return files.find((x) => want.test(x.name)) || files[0] || null;
}

function render() {
  for (const b of document.querySelectorAll("#lang button")) b.classList.toggle("on", b.dataset.lang === lang);
  const box = $("#rows");
  box.textContent = "";
  for (const r of rows) {
    const row = document.createElement("div");
    row.className = `row${r.on ? "" : " off"}${r.done ? " done" : ""}`;
    const tick = Object.assign(document.createElement("input"), { type: "checkbox", checked: r.on });
    tick.onchange = () => { r.on = tick.checked; row.classList.toggle("off", !r.on); };
    const label = document.createElement("div");
    label.className = "label";
    label.textContent = r.f.label || r.f.name || "(adsız)";
    label.title = [r.f.label, r.f.options?.length ? `Variantlar: ${r.f.options.slice(0, 12).join(" · ")}` : "", r.f.value ? `İndi: ${r.f.value}` : ""].filter(Boolean).join("\n");
    if (r.src) {
      const tag = document.createElement("i");
      [tag.textContent, tag.title] = SRC[r.src];
      label.append(tag);
    }
    const sel = document.createElement("select");
    if (r.f.kind === "file") {
      sel.append(new Option("—", ""));
      for (const x of store.files || []) sel.append(new Option(x.name, `file:${x.name}`));
    } else {
      sel.append(new Option("—", ""));
      for (const k of KEYS) sel.append(new Option(k[lang] || k.en, k.k));
    }
    sel.value = r.key || "";
    sel.title = "Bu xana nəyi soruşur? Seçiminiz yadda qalır.";
    sel.onchange = () => {
      r.key = sel.value || null;
      if (r.f.kind === "file") {
        r.value = r.key ? r.key.slice(5) : "";
        r.on = !!r.key;
      } else {
        r.edited = false;
        r.src = "me";
        store.mem[norm(r.f.label)] = { k: r.key || "", by: "me" };
        saveMem();
        fillValue(r);
        if (r.value) r.on = true;
      }
      render();
    };
    const val = Object.assign(document.createElement("input"), { value: r.value, readOnly: r.f.kind === "file" });
    val.title = r.f.kind === "file" ? "Fayl" : "Dəyər — burada dəyişə bilərsiniz (yalnız bu dəfə üçün)";
    val.oninput = () => { r.value = val.value; r.edited = true; r.on = !!val.value; tick.checked = r.on; row.classList.toggle("off", !r.on); };
    row.append(tick, label, sel, val);
    if (r.error) {
      const err = document.createElement("div");
      err.className = "err";
      err.textContent = r.error;
      row.append(document.createElement("span"), err);
    }
    box.append(row);
  }
}

function summary() {
  const known = rows.filter((r) => r.on).length;
  status(`${known} / ${rows.length} hazır`, "Doldurulacaq xanalar / formdakı bütün xanalar");
}

async function ask(list) {
  const { token } = await chrome.runtime.sendMessage({ type: "token" });
  if (!token) { chrome.runtime.openOptionsPage(); return; }
  $("#ai").disabled = true;
  status("AI…");
  const labels = [...new Map(list.map((r) => [norm(r.f.label), r])).values()].slice(0, 60);
  try {
    const res = await fetch(FORMS_FN, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        fields: labels.map((r) => ({ label: r.f.label, type: r.f.type, options: (r.f.options || []).slice(0, 8) })),
        keys: KEYS.map((k) => ({ k: k.k, about: k.en })),
      }),
    });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || res.status);
    labels.forEach((r, i) => {
      const k = KEY[out.matches?.[i]] ? out.matches[i] : "";
      store.mem[norm(r.f.label)] = { k, by: "ai" };
    });
    await saveMem();
    for (const r of rows) {
      const m = store.mem[norm(r.f.label)];
      if (!r.key && m?.by === "ai" && m.k) { r.key = m.k; r.src = "ai"; fillValue(r); }
    }
    render();
    summary();
    status($("#status").textContent + ` · AI ${out.tokens ?? "?"} token`, "Bu formun tanınmayan xanaları üçün xərclənən token");
    $("#ai").hidden = true;
  } catch (e) {
    status(`AI xətası: ${e.message}`);
    $("#ai").disabled = false;
  }
}

async function fill() {
  const plan = [];
  for (const r of rows) {
    if (!r.on || !r.value) continue;
    const item = { i: r.f.i, value: r.value };
    if (r.f.kind === "file") {
      const x = (store.files || []).find((f) => `file:${f.name}` === r.key);
      if (!x) continue;
      item.file = x;
    }
    plan.push(item);
  }
  if (!plan.length) return status("Seçilmiş xana yoxdur");
  $("#fill").disabled = true;
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: (p, f) => window.__mylForms.fill(p, f),
    args: [plan, page.fields],
  });
  let ok = 0;
  for (const x of result) {
    const r = rows.find((y) => y.f.i === x.i);
    if (!r) continue;
    r.done = !x.error;
    r.error = x.error || "";
    if (!x.error) ok++;
  }
  render();
  status(`✓ ${ok} / ${plan.length} dolduruldu`, "Formu yoxlayıb özünüz göndərin");
  $("#fill").disabled = false;
}

for (const b of document.querySelectorAll("#lang button")) {
  b.onclick = () => { lang = b.dataset.lang; for (const r of rows) fillValue(r); render(); summary(); };
}
$("#fill").onclick = fill;
$("#settings").onclick = () => chrome.runtime.openOptionsPage();
// "→ MYL": this page (YouTube video, a post, an article …) to the Inbox, with its title, author and description,
// to sort and read later. The same as right click → MYL or Alt+Shift+S.
$("#save").onclick = async () => {
  const [t] = await chrome.tabs.query({ active: true, currentWindow: true });
  $("#save").disabled = true;
  const r = await chrome.runtime.sendMessage({ type: "page", tabId: t.id });
  $("#save").disabled = false;
  if (r?.error === "login") status("MYL: daxil olun");
  else if (r?.error) status(`MYL: ${r.error}`);
  else if (r?.added) { status("→ MYL ✓ Inbox-a əlavə olundu"); $("#save").textContent = "✓ MYL"; }
  else status("Artıq Inbox-dadır");
};
$("#ai").onclick = () => ask(rows.filter((r) => r.f.kind !== "file" && !r.key && norm(r.f.label)));
start();
