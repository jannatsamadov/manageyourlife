// Which profile key a form field asks for (#207) — without AI: the HTML autocomplete attribute, then label words in
// az / en / ru. Order matters: the first rule that fits wins ("e-poçt ünvanı" is an email, not an address).
import { KEY } from "./keys.js";

const AZ = { ə: "e", ı: "i", İ: "i", ö: "o", ü: "u", ş: "s", ç: "c", ğ: "g" };
export function norm(s) {
  return String(s ?? "")
    .replace(/[əıİöüşçğ]/gi, (c) => AZ[c] ?? AZ[c.toLowerCase()] ?? c)
    .toLowerCase()
    .replace(/[*:?()[\]"'«»“”.,;!_/\\|-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

// Never filled from the profile, whatever the label says.
const NEVER = /\b(password|parol|sifre|пароль|captcha|otp|one time|verification code|security (code|question|answer)|cvv|cvc|card number|kart nomresi|iban|amount|mebleg|meblegi|salary|maas|зарплат|pin)\b/;

const AUTOCOMPLETE = {
  "given-name": "first_name", "family-name": "last_name", "additional-name": "patronymic", name: "full_name",
  email: "email", tel: "phone", "tel-national": "phone", bday: "birth_date", sex: "gender",
  country: "country", "country-name": "country", "address-level2": "city", "street-address": "address",
  "address-line1": "address", "postal-code": "postal_code", organization: "employer", "organization-title": "position", url: "website",
};

// [key, pattern on the normalised label]
const RULES = [
  ["fio", /(soyad\w* ad\w* ata\w* ad|ad\w* soyad\w* ata\w* ad|ф ?и ?о\b|фамилия имя отчество)/],
  ["patronymic", /(\bata\w* ad|patronymic|father s name|fathers name|middle name|отчество)/],
  ["full_name", /(\bad\w* (ve )?soyad|soyad\w* ad\w*$|full name|name and surname|name surname|your name|^name$|^adiniz$|tam ad|имя и фамилия|фамилия и имя)/],
  ["last_name", /(soyad|surname|last name|family name|фамилия)/],
  ["first_name", /(^ad$|^adi$|^adiniz$|first name|given name|^имя$|forename)/],
  ["fin", /(\bfin\b|fin kod|ferdi identifikasiya|personal identification number)/],
  ["id_card", /(sexsiyyet vesiqe|vesiqenin|id card|identity card|national id|удостоверени)/],
  ["passport_expiry", /(pasport|passport).*(bitme|etibarlilig|expir|valid)/],
  ["passport", /(pasport|passport|паспорт)/],
  ["birth_date", /(dogum tarix|date of birth|birth date|birthdate|birthday|\bdob\b|дата рождения)/],
  ["birth_place", /(dogum yeri|place of birth|birth place|место рождения)/],
  ["gender", /(^cins|cinsiyyet|\bgender\b|^sex$|^пол$)/],
  ["citizenship", /(vetendasl|milliyyet|citizenship|nationality|гражданство)/],
  ["postal_code", /(poct indeks|\bindeks\b|zip|postal|post code|postcode|индекс)/],
  ["email", /(e ?poct|e ?mail|\bemail\b|elektron poct|почта)/],
  ["linkedin", /linkedin/],
  ["github", /github/],
  ["orcid", /orcid/],
  ["phone", /(telefon|phone|mobil|mobile|elaqe nomre|contact number|whatsapp|телефон)/],
  ["country", /(^olke|olkeniz|\bcountry\b|страна)/],
  ["city", /(seher|\bcity\b|\btown\b|город)/],
  ["address", /(unvan|address|адрес)/],
  ["website", /(website|web sayt|veb sayt|personal page|portfolio|homepage|сайт)/],
  ["university", /(universitet|university|ali mekteb|tehsil muessise|alma mater|вуз|университет)/],
  ["field_of_study", /(ixtisas|specialty|speciality|\bmajor\b|field of study|специальность)/],
  ["graduation_year", /(bitirme ili|graduation year|year of graduation|год окончания)/],
  ["degree", /(tehsil derece|elmi derece|tehsil seviyye|\bdegree\b|education level|level of education|степень)/],
  ["department", /(sobe|department|отдел|кафедр)/],
  ["position", /(vezife|job title|\bposition\b|occupation|\bpese\b|должность)/],
  ["employer", /(is yeri|employer|company|organization|organisation|muessise|teskilat|место работы|организаци)/],
  ["languages", /(dil bilik|xarici dil|bildiyiniz dil|languages|language skills|знание языков)/],
  ["skills", /(bacariq|skills|навыки)/],
  ["about", /(ozunuz haqqinda|haqqinizda|about yourself|about you|tell us about|short bio|\bbio\b|о себе)/],
];

// Fields about another person (a parent's phone, a referee's email) are not the owner's data.
const OTHER = /(valideyn|parent|guardian|emergency|referee|reference person|recommender|tovsiyeci|zamin|heyat yoldas|spouse|rehber|supervisor|manager s)/;

export function ruleKey(field) {
  const label = norm(field.label);
  if (NEVER.test(label) || NEVER.test(norm(field.name)) || OTHER.test(label)) return null;
  const ac = String(field.ac || "").toLowerCase().split(/\s+/).pop();
  if (AUTOCOMPLETE[ac]) return AUTOCOMPLETE[ac];
  if (field.type === "email") return "email";
  if (field.type === "tel") return "phone";
  for (const [k, re] of RULES) if (re.test(label)) return k;
  const name = norm(field.name);
  for (const [k, re] of RULES) if (name && re.test(name)) return k;
  return null;
}

// Azerbaijani letters on the page (or lang="az") → the az profile; anything else → en.
export function detectLang(fields, pageLang) {
  if (/^az/i.test(pageLang || "")) return "az";
  return fields.some((f) => /[əğıİşçöü]/.test(`${f.label} ${f.ph || ""}`)) ? "az" : "en";
}

export function valueFor(key, profile, field) {
  const p = profile || {};
  let v;
  if (key === "full_name") v = [p.first_name, p.last_name].filter(Boolean).join(" ");
  else if (key === "fio") v = [p.last_name, p.first_name, p.patronymic].filter(Boolean).join(" ");
  else v = p[key] ?? "";
  v = String(v);
  if (!v) return "";
  if (KEY[key]?.date && /^\d{4}-\d{2}-\d{2}$/.test(v) && field?.type !== "date") v = formatDate(v, field);
  if (key === "phone" && field?.max && v.length > field.max) v = shortPhone(v, field.max);
  return v;
}

function formatDate(iso, field) {
  const [y, m, d] = iso.split("-");
  const hint = norm(field?.ph);
  if (/mm dd/.test(hint)) return `${m}/${d}/${y}`;
  if (/dd mm/.test(hint) && /\//.test(field?.ph || "")) return `${d}/${m}/${y}`;
  if (/yyyy mm dd|^yyyy/.test(hint)) return iso;
  return `${d}.${m}.${y}`;
}

// "+994 51 845 53 95" in a field of 10 → "0518455395"; of 12 → "994518455395"
function shortPhone(v, max) {
  const digits = v.replace(/\D/g, "");
  if (digits.length <= max) return digits;
  const local = digits.startsWith("994") ? `0${digits.slice(3)}` : digits;
  return local.length <= max ? local : local.slice(-max);
}
