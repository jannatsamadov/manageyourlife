-- Form profile (#207; owner 2026-12-15: "Form doldurarkən lazım olan məlumatları əlavə elə … ManageYourLife-a"):
-- the az / en values the browser extension fills forms with, shown and edited in Settings → Profile.
-- Shape: { "az": { "first_name": "…", … }, "en": { … } } — the keys of extension/keys.js; the birth date stays in
-- profiles.birth_date. ID card, FİN and passport numbers never come here: they stay in the extension on the laptop,
-- and the check below refuses those keys.
alter table public.profiles
  add column form_profile jsonb not null default '{}'::jsonb;

alter table public.profiles
  add constraint profiles_form_profile_no_doc_numbers check (
    jsonb_typeof(form_profile) = 'object'
    and not (coalesce(form_profile -> 'az', '{}'::jsonb) ?| array['fin', 'id_card', 'passport', 'passport_expiry'])
    and not (coalesce(form_profile -> 'en', '{}'::jsonb) ?| array['fin', 'id_card', 'passport', 'passport_expiry'])
  );
