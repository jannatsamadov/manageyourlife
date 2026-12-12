// Runs inside the page (injected only when the popup opens, #207): lists the form's fields and fills the ones the
// owner ticked. Knows native inputs / selects / radios and ARIA ones (Google Forms: role=radio, role=listbox).
// Never submits, never touches passwords, hidden fields or ticks consent boxes.
(() => {
  if (window.__mylForms) return;
  const SKIP = new Set(["hidden", "submit", "button", "reset", "image", "password", "search", "checkbox", "range", "color"]);
  let els = [];

  const text = (el) => (el ? (el.innerText ?? el.textContent ?? "") : "").replace(/\s+/g, " ").trim();
  const clean = (s) => String(s || "").replace(/[*✱]/g, " ").replace(/\s+/g, " ").trim().slice(0, 160);

  function shown(el) {
    if (el.closest("[hidden], [aria-hidden='true'], template")) return false;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === "none" || s.visibility === "hidden") return false;
    }
    if (window.__mylTest) return true; // jsdom has no layout
    const r = el.getBoundingClientRect();
    return r.width > 0 || r.height > 0;
  }

  function byIds(ids) {
    return (ids || "").split(/\s+/).map((id) => text(document.getElementById(id))).filter(Boolean).join(" ");
  }

  // The words a person reads next to the field.
  function labelOf(el) {
    const own = byIds(el.getAttribute("aria-labelledby"));
    if (own) return own;
    const labels = el.labels ? [...el.labels].map(text).filter(Boolean) : [];
    if (labels.length) return labels.join(" ");
    if (el.getAttribute("aria-label")) return el.getAttribute("aria-label");
    const item = el.closest("[role='listitem']");
    const heading = item && item.querySelector("[role='heading']");
    if (heading) return text(heading);
    if (el.placeholder) return el.placeholder;
    if (el.title) return el.title;
    for (let up = el, n = 0; up && n < 4; up = up.parentElement, n++) {
      for (let s = up.previousElementSibling; s; s = s.previousElementSibling) {
        const t = text(s);
        if (t && t.length <= 120 && !s.querySelector("input, select, textarea")) return t;
        if (t) break;
      }
    }
    return (el.name || el.id || "").replace(/[_\-[\]]+/g, " ");
  }

  function optionText(o) {
    return clean(o.getAttribute("data-value") || o.getAttribute("data-answer-value") || o.getAttribute("aria-label") || text(o));
  }

  function read() {
    els = [];
    const out = [];
    const add = (el, f) => { f.i = els.length; els.push(el); out.push(f); };
    const radios = new Map();
    for (const el of document.querySelectorAll("input, textarea, select")) {
      const type = (el.type || el.tagName).toLowerCase();
      if (SKIP.has(type) || el.disabled || !shown(el)) continue;
      if (type === "radio") {
        const key = `${el.form ? [...document.forms].indexOf(el.form) : -1}|${el.name || Math.random()}`;
        if (!radios.has(key)) radios.set(key, []);
        radios.get(key).push(el);
        continue;
      }
      if (el.readOnly && type !== "file") continue;
      const f = {
        kind: type === "file" ? "file" : el.tagName === "SELECT" ? "select" : "text", type, label: clean(labelOf(el)),
        name: el.name || el.id || "", ac: el.getAttribute("autocomplete") || "", ph: el.placeholder || "",
        required: el.required || el.getAttribute("aria-required") === "true",
        max: el.maxLength > 0 ? el.maxLength : 0, value: type === "file" ? "" : el.value || "",
      };
      if (f.kind === "select") {
        f.options = [...el.options].filter((o) => o.value !== "" || o.index > 0).map((o) => clean(o.text));
        f.value = el.selectedIndex > 0 ? clean(el.options[el.selectedIndex].text) : "";
      }
      if (f.kind === "file") f.accept = el.accept || "";
      add(el, f);
    }
    for (const group of radios.values()) {
      const first = group[0];
      const fs = first.closest("fieldset");
      const label = (fs && text(fs.querySelector("legend"))) || labelOf(first.closest("[role='radiogroup']") || first);
      const checked = group.find((r) => r.checked);
      add(group, { kind: "radio", type: "radio", label: clean(label), name: first.name || "", options: group.map((r) => clean(r.labels?.[0] ? text(r.labels[0]) : r.value)), value: checked ? clean(checked.labels?.[0] ? text(checked.labels[0]) : checked.value) : "" });
    }
    for (const g of document.querySelectorAll("[role='radiogroup']")) {
      if (g.querySelector("input[type='radio']") || !shown(g)) continue;
      const opts = [...g.querySelectorAll("[role='radio']")];
      if (!opts.length) continue;
      const on = opts.find((o) => o.getAttribute("aria-checked") === "true");
      add(g, { kind: "aria-radio", type: "radio", label: clean(labelOf(g)), name: "", options: opts.map(optionText), value: on ? optionText(on) : "" });
    }
    for (const g of document.querySelectorAll("[role='listbox']")) {
      if (g.closest("select") || !shown(g)) continue;
      const opts = [...g.querySelectorAll("[role='option']")].filter((o) => optionText(o));
      if (!opts.length) continue;
      const on = opts.find((o) => o.getAttribute("aria-selected") === "true");
      add(g, { kind: "listbox", type: "select", label: clean(labelOf(g)), name: "", options: opts.map(optionText), value: on ? optionText(on) : "" });
    }
    return { url: location.href, lang: document.documentElement.lang || "", fields: out };
  }

  // ── filling ──
  const AZ = { ə: "e", ı: "i", İ: "i", ö: "o", ü: "u", ş: "s", ç: "c", ğ: "g" };
  const n = (s) => String(s || "").replace(/[əıİöüşçğ]/gi, (c) => AZ[c] ?? AZ[c.toLowerCase()] ?? c).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const SAME = [["kisi", "male", "man", "erkek", "мужской", "м"], ["qadin", "female", "woman", "kadin", "женский", "ж"],
    ["magistr", "master", "masters", "msc", "ma", "магистр"], ["bakalavr", "bachelor", "bachelors", "bsc", "ba", "бакалавр"],
    ["doktorantura", "phd", "doctorate", "doctor of philosophy", "fəlsəfə doktoru", "felsefe doktoru", "доктор"],
    ["azerbaycan", "azerbaijan", "азербайджан"], ["azerbaycanli", "azerbaijani"]].map((g) => g.map(n));

  function pick(options, value) {
    const v = n(value);
    if (!v) return -1;
    const opts = options.map(n);
    let i = opts.indexOf(v);
    if (i < 0) {
      const group = SAME.find((g) => g.includes(v) || g.some((s) => s.length > 3 && v.startsWith(s)));
      if (group) i = opts.findIndex((o) => group.includes(o) || group.some((s) => s.length > 3 && o.startsWith(s)));
    }
    if (i < 0) i = opts.findIndex((o) => o && (o.startsWith(v) || v.startsWith(o)));
    if (i < 0 && v.length > 3) i = opts.findIndex((o) => o.includes(v));
    return i;
  }

  function setValue(el, v) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    el.focus?.();
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, v);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.blur?.();
  }

  function flash(el) {
    const t = el instanceof Array ? el[0] : el;
    if (!t?.style) return;
    const old = t.style.outline;
    t.style.outline = "2px solid #22c55e";
    setTimeout(() => { t.style.outline = old; }, 1500);
  }

  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  async function fillOne(el, f, item) {
    if (f.kind === "text") {
      let v = item.value;
      if (f.type === "date") v = /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : v.replace(/^(\d{2})\.(\d{2})\.(\d{4})$/, "$3-$2-$1");
      setValue(el, v);
      return el.value === v ? null : "the page changed the value";
    }
    if (f.kind === "select") {
      const i = pick(f.options, item.value);
      if (i < 0) return "no such option";
      const opt = [...el.options].filter((o) => o.value !== "" || o.index > 0)[i];
      setValue(el, opt.value);
      return null;
    }
    if (f.kind === "radio") {
      const i = pick(f.options, item.value);
      if (i < 0) return "no such option";
      el[i].click();
      return null;
    }
    if (f.kind === "aria-radio") {
      const i = pick(f.options, item.value);
      if (i < 0) return "no such option";
      el.querySelectorAll("[role='radio']")[i].click();
      return null;
    }
    if (f.kind === "listbox") {
      const i = pick(f.options, item.value);
      if (i < 0) return "no such option";
      const want = f.options[i];
      el.click();
      await wait(350);
      const opt = [...document.querySelectorAll("[role='option']")].reverse().find((o) => optionText(o) === want && shown(o));
      if (!opt) return "the list did not open";
      opt.click();
      await wait(250);
      return null;
    }
    if (f.kind === "file") {
      if (!item.file) return "no file";
      const bytes = Uint8Array.from(atob(item.file.b64), (c) => c.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([bytes], item.file.name, { type: item.file.type || "application/pdf" }));
      el.files = dt.files;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return null;
    }
    return "unknown field";
  }

  async function fill(plan, fields) {
    const result = [];
    for (const item of plan) {
      const el = els[item.i], f = fields[item.i];
      if (!el || !f) { result.push({ i: item.i, error: "field gone — open the panel again" }); continue; }
      try {
        const error = await fillOne(el, f, item);
        if (!error) flash(el);
        result.push({ i: item.i, error });
      } catch (e) {
        result.push({ i: item.i, error: String(e?.message || e) });
      }
    }
    return result;
  }

  window.__mylForms = { read, fill, pick };
})();
