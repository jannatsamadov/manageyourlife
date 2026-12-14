// Types of keys.js for the app (Settings → Profile shows the same keys the extension fills forms with).
export type ProfileKey = {
  k: string; // the key, e.g. "first_name"
  g: string; // the group (Azerbaijani name), e.g. "Şəxsi"
  az: string; // label in Azerbaijani
  en: string; // label in English
  computed?: boolean; // built from other keys, not stored
  doc?: boolean; // ID card / FİN / passport: only in the extension, never on the server
  date?: boolean;
  long?: boolean;
  hint?: string;
};
export const KEYS: ProfileKey[];
export const KEY: Record<string, ProfileKey>;
