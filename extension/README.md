# ManageYourLife extension

A browser extension (Edge, Chrome and other Chromium browsers) that fills the open form from your profile after you check it, and sends what you save on LinkedIn, Instagram and Facebook to your MYL Inbox.

- **Install:** `edge://extensions` → Developer mode → Load unpacked → this folder. After an update: the ↻ button on its card.
- **Sign in:** click the extension icon → e-mail + password (the same as the app), or "Saytla": the app (Settings → Browser extension → Connect) signs it in with a one-time code, no password. ⚙ → Hesab shows who is signed in; "Çıx" ends only the extension's own sign-in.

## Forms (Alt+Shift+F)
- **Profile:** kept in MYL (Settings → Form profile) and read from there when signed in; edit it in the app or in ⚙ (or import a JSON file `{"profiles": {"az": {…}, "en": {…}}}`). 🔒 ID card, FİN and passport numbers stay in this browser only.
- **How a field is recognised:** your own earlier choice → rules (the `autocomplete` attribute, label words in az / en / ru) → AI. The AI (`supabase/functions/forms`) gets only the field labels and the key names, never a value; each answer is remembered, so a label goes to the AI once.
- **Never:** submits a form, fills passwords, codes, money or another person's fields, ticks consent boxes.

## Inbox
- **Automatic, only new ones:** open LinkedIn → My items → Saved posts / Saved jobs, Instagram → Saved → **only the collection(s) named in ⚙ → "IG qovluq"** (default **MYL**; "All posts" is never sent), Facebook → Saved → **only the list(s) named in ⚙ → "FB siyahı"** (default **MYL**; all saved items are never sent). What is on the screen goes to the Inbox; scroll to send more.
- **LinkedIn message:** open the conversation → "→ MYL" button. Read only: nothing is ever written on LinkedIn.
- **Any page or link (YouTube video, article, a post):** the toolbar icon → "→ MYL", or right click → MYL (on the page, a link, a picture or selected text), or Alt+Shift+S. It sends the page's address with its title, who made it (a YouTube channel, the site) and its short description, so it can be sorted and read later without opening it again; selected text goes too. A YouTube video has one address however it was opened (youtu.be, a start time, a playlist), so it goes once. Done by `pageinfo.js`.
- **One post from the feed:** on LinkedIn, Instagram and Facebook every post on the screen (feed, profile, group) gets a small "→ MYL" button in its top corner. Pressing it sends that one post; it turns "✓ MYL", and a second press says "Artıq Inbox-dadır". Nothing goes until you press it. Turn it off in ⚙ → "Post düyməsi". With "Avto" off, the buttons show on the saved pages too, so you can pick single saved posts.
- **Anything else:** right click → "→ MYL" (a page, a link, selected text), or Alt+Shift+S.
- **AI sorting** (`supabase/functions/capture`): each new item gets its Kind (job, resource, idea, to-do, question) and a one-line comment; for a job: role, organisation, place, deadline.
- The extension only reads what you opened; it sends no requests to these sites.

Gmail: `connectors/gmail/` (an Apps Script in your Google account sends starred or "MYL"-labelled mails).
