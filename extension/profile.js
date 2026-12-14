// The profile lives in the app (#216; Settings → Form profile, table profiles): the ordinary values (name, address,
// work…) and the birth date. ID card, FİN and passport numbers ("doc" keys) never leave this browser. The copy in
// chrome.storage is a cache for when the app can't be reached, and holds the doc keys.
import { KEYS } from "./keys.js";

export const DOC = new Set(KEYS.filter((k) => k.doc).map((k) => k.k));
const LANGS = ["az", "en"];
const hasValues = (fp) => LANGS.some((l) => Object.keys(fp?.[l] || {}).length);

// What the app has, with this browser's doc keys added. Signed out / offline → null (use the cache).
// The app has no form profile yet but this browser has one (filled before #216) → it goes to the app first.
export async function pull(local) {
  const r = await chrome.runtime.sendMessage({ type: "profile-get" }).catch(() => null);
  if (!r || r.error) return null;
  if (!hasValues(r.form_profile) && hasValues(local)) {
    await push(local);
    return null;
  }
  const out = {};
  for (const l of LANGS) {
    const docs = Object.fromEntries(Object.entries(local?.[l] || {}).filter(([k]) => DOC.has(k)));
    out[l] = { ...(r.form_profile?.[l] || {}), ...docs };
    const birth = r.birth_date || local?.[l]?.birth_date;
    if (birth) out[l].birth_date = birth;
  }
  return out;
}

// To the app: everything but the doc keys; the birth date into its own column (only when set).
export function push(profiles) {
  const form_profile = {};
  for (const l of LANGS) {
    form_profile[l] = Object.fromEntries(Object.entries(profiles?.[l] || {}).filter(([k, v]) => v && !DOC.has(k) && k !== "birth_date"));
  }
  const birth_date = profiles?.az?.birth_date || profiles?.en?.birth_date || null;
  return chrome.runtime.sendMessage({ type: "profile-save", form_profile, birth_date }).catch((e) => ({ error: String(e?.message || e) }));
}
