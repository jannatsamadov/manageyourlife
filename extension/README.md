# ManageYourLife Forms

A browser extension that fills the open form from your profile after you check it (Edge, Chrome and other Chromium browsers).

- **Install:** `edge://extensions` → Developer mode → Load unpacked → this folder. Shortcut: Alt+Shift+F.
- **Profile:** ⚙ → fill in or import a JSON file (`{"profiles": {"az": {…}, "en": {…}}}`). It stays in this browser.
- **How a field is recognised:** your own earlier choice → rules (the `autocomplete` attribute, label words in az / en / ru) → AI. The AI (`supabase/functions/forms`) gets only the field labels and the key names, never a value; each answer is remembered, so a label goes to the AI once.
- **Never:** submits a form, fills passwords, codes, money or another person's fields, ticks consent boxes.
