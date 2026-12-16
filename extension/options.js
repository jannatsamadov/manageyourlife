// Settings (#207, #208): the MYL sign-in, the az / en profile, files (CV, letters), what was learned, Inbox options.
// The profile is kept in the app (#216, Settings → Form profile) and read from there; 🔒 keys (ID card, FİN,
// passport) and the files stay in this browser only.
import { KEYS } from "./keys.js";
import { pull, push } from "./profile.js";

const $ = (s) => document.querySelector(s);
let store = await chrome.storage.local.get({ profiles: { az: {}, en: {} }, files: [], mem: {} });
let timer, pushTimer;

// The app's profile (signed in) replaces the cached one; the 🔒 keys stay as they are here.
async function refreshProfile() {
  const fresh = await pull(store.profiles);
  if (!fresh) return;
  store.profiles = fresh;
  await chrome.storage.local.set({ profiles: fresh });
}
await refreshProfile();
const pushSoon = () => {
  clearTimeout(pushTimer);
  pushTimer = setTimeout(async () => {
    const r = await push(store.profiles);
    if (r?.error && r.error !== "login") $("#saved").textContent = "⚠ MYL";
  }, 800);
};

function saved() {
  $("#saved").textContent = "✓";
  clearTimeout(timer);
  timer = setTimeout(() => { $("#saved").textContent = ""; }, 1200);
}

function renderProfile() {
  const body = $("#profile tbody");
  body.textContent = "";
  let group = "";
  for (const k of KEYS) {
    if (k.computed) continue;
    if (k.g !== group) {
      group = k.g;
      const tr = body.insertRow();
      const th = document.createElement("th");
      th.colSpan = 3;
      th.textContent = group;
      tr.append(th);
    }
    const tr = body.insertRow();
    if (k.doc) tr.className = "doc";
    tr.insertCell().textContent = k.az;
    tr.cells[0].title = k.en + (k.hint ? ` (${k.hint})` : "");
    for (const lang of ["az", "en"]) {
      const input = document.createElement(k.long ? "textarea" : "input");
      if (k.long) input.rows = 3;
      input.value = store.profiles[lang]?.[k.k] ?? "";
      if (k.hint) input.placeholder = k.hint;
      input.oninput = () => {
        store.profiles[lang] = { ...store.profiles[lang], [k.k]: input.value.trim() };
        if (!input.value.trim()) delete store.profiles[lang][k.k];
        chrome.storage.local.set({ profiles: store.profiles }).then(saved);
        if (!k.doc) pushSoon();
      };
      tr.insertCell().append(input);
    }
  }
}

function renderFiles() {
  const body = $("#files tbody");
  body.textContent = "";
  for (const f of store.files) {
    const tr = body.insertRow();
    tr.insertCell().textContent = f.name;
    tr.insertCell().textContent = `${Math.round(f.size / 1024)} KB`;
    const del = Object.assign(document.createElement("button"), { textContent: "✕", title: "Faylı çıxar" });
    del.onclick = async () => {
      store.files = store.files.filter((x) => x !== f);
      await chrome.storage.local.set({ files: store.files });
      renderFiles();
    };
    tr.insertCell().append(del);
  }
}

function renderMem() {
  $("#memcount").textContent = `${Object.keys(store.mem).length} xana adı öyrənilib`;
}

$("#addfile").onchange = async (e) => {
  for (const file of e.target.files) {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    store.files = [...store.files.filter((x) => x.name !== file.name), { name: file.name, type: file.type, size: file.size, b64: btoa(bin) }];
  }
  await chrome.storage.local.set({ files: store.files });
  e.target.value = "";
  renderFiles();
  saved();
};

// The sign-in lives in the background (bg.js), the only place that refreshes it.
async function showAccount() {
  const me = await chrome.runtime.sendMessage({ type: "me" });
  $("#signedin").hidden = !me?.email;
  $("#signedout").hidden = !!me?.email;
  $("#who").textContent = me?.email ? `✓ ${me.email}` : "";
}
$("#signin").onclick = async () => {
  $("#autherr").textContent = "";
  $("#signin").disabled = true;
  const r = await chrome.runtime.sendMessage({ type: "signin", email: $("#email").value, password: $("#password").value });
  $("#signin").disabled = false;
  $("#password").value = "";
  if (r?.error) $("#autherr").textContent = r.error;
  else {
    await refreshProfile();
    renderProfile();
  }
  showAccount();
};
$("#password").onkeydown = (e) => { if (e.key === "Enter") $("#signin").click(); };
$("#signout").onclick = async () => { await chrome.runtime.sendMessage({ type: "signout" }); showAccount(); };
showAccount();

const { autoCapture, igFolders, fbLists, feedButtons } = await chrome.storage.local.get({ autoCapture: true, igFolders: "MYL", fbLists: "MYL", feedButtons: true });
$("#auto").checked = autoCapture;
$("#feedButtons").checked = feedButtons;
$("#feedButtons").onchange = async () => { await chrome.storage.local.set({ feedButtons: $("#feedButtons").checked }); saved(); };
$("#igFolders").value = igFolders;
$("#igFolders").onchange = async () => { await chrome.storage.local.set({ igFolders: $("#igFolders").value.trim() || "MYL" }); saved(); };
$("#auto").onchange = async () => { await chrome.storage.local.set({ autoCapture: $("#auto").checked }); saved(); };
$("#fbLists").value = fbLists;
$("#fbLists").onchange = async () => { await chrome.storage.local.set({ fbLists: $("#fbLists").value.trim() || "MYL" }); saved(); };

$("#forget").onclick = async () => {
  if (!confirm("Öyrənilmiş xana adları silinsin?")) return;
  store.mem = {};
  await chrome.storage.local.set({ mem: {} });
  renderMem();
};

$("#import").onclick = () => $("#file").click();
$("#file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    for (const lang of ["az", "en"]) store.profiles[lang] = { ...store.profiles[lang], ...(data.profiles?.[lang] || {}) };
    if (Array.isArray(data.files)) store.files = data.files;
    if (data.mem) store.mem = { ...store.mem, ...data.mem };
    await chrome.storage.local.set({ profiles: store.profiles, files: store.files, mem: store.mem });
    pushSoon();
    renderProfile();
    renderFiles();
    renderMem();
    saved();
  } catch (err) {
    alert(`Fayl oxunmadı: ${err.message}`);
  }
  e.target.value = "";
};

$("#export").onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify(store, null, 2)], { type: "application/json" }));
  Object.assign(document.createElement("a"), { href: url, download: `myl-forms-${new Date().toISOString().slice(0, 10)}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
};

renderProfile();
renderFiles();
renderMem();
