// Form profile (#207, #216): the az / en values the browser extension fills forms with, kept in the app
// (profiles.form_profile) so they show and change here too. The extension reads them from the app. Not here: the
// birth date (the Profile section above), built keys (full name…), and ID card / FİN / passport numbers — those stay
// only in the extension on the laptop.
import { useEffect, useState } from "react";
import { Check, ClipboardList, Info } from "lucide-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { KEYS } from "../../../extension/keys.js";
import { useProfile, type FormProfile } from "./useProfile";

const LANGS = ["az", "en"] as const;
const GROUPS: Record<string, string> = {
  Şəxsi: "Personal", Əlaqə: "Contact", Linklər: "Links", İş: "Work", Təhsil: "Education", Digər: "Other",
};
const SHOWN = KEYS.filter((k) => !k.computed && !k.doc && k.k !== "birth_date");

export default function FormProfileCard() {
  const { profile, save } = useProfile();
  const [draft, setDraft] = useState<FormProfile>({});
  const [saved, setSaved] = useState(false);
  useEffect(() => setDraft(profile?.form_profile ?? {}), [profile?.form_profile]);

  const set = (lang: "az" | "en", k: string, v: string) => setDraft((d) => ({ ...d, [lang]: { ...d[lang], [k]: v } }));

  const commit = async (lang: "az" | "en", k: string) => {
    const v = (draft[lang]?.[k] ?? "").trim();
    const before = profile?.form_profile ?? {};
    if (v === (before[lang]?.[k] ?? "")) return;
    const values = { ...before[lang] };
    if (v) values[k] = v;
    else delete values[k];
    try {
      await save({ form_profile: { ...before, [lang]: values } });
      setSaved(true);
      setTimeout(() => setSaved(false), 1200);
    } catch (e) {
      toast({ title: "Not saved", description: (e as Error).message, variant: "destructive" });
    }
  };

  let group = "";
  return (
    <div className="glass-card space-y-4 p-6">
      <div className="flex items-center gap-3">
        <ClipboardList className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold text-foreground">Form profile</h3>
        <Tooltip>
          <TooltipTrigger asChild>
            <Info className="h-3.5 w-3.5 text-muted-foreground" aria-label="What it is for" />
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">
            The browser extension fills forms with these — AZ or EN by the page's language. ID card, FİN and passport
            numbers are kept only in the extension.
          </TooltipContent>
        </Tooltip>
        <Check className={cn("h-4 w-4 text-primary transition-opacity", saved ? "opacity-100" : "opacity-0")} aria-hidden />
      </div>

      <div className="grid grid-cols-[minmax(6rem,9rem)_1fr_1fr] items-center gap-x-2 gap-y-1.5 text-sm">
        <span />
        <span className="text-xs font-medium text-muted-foreground">AZ</span>
        <span className="text-xs font-medium text-muted-foreground">EN</span>
        {SHOWN.map((k) => {
          const head = k.g !== group ? (group = k.g) : null;
          return [
            head && (
              <div key={`g-${head}`} className="col-span-3 pt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground/80">
                {GROUPS[head] ?? head}
              </div>
            ),
            <span key={`l-${k.k}`} className="truncate text-muted-foreground" title={`${k.az}${k.hint ? ` (${k.hint})` : ""}`}>
              {k.en}
            </span>,
            ...LANGS.map((lang) => {
              const Field = k.long ? "textarea" : "input";
              return (
                <Field
                  key={`${lang}-${k.k}`}
                  value={draft[lang]?.[k.k] ?? ""}
                  onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) => set(lang, k.k, e.target.value)}
                  onBlur={() => commit(lang, k.k)}
                  placeholder={k.hint}
                  rows={k.long ? 3 : undefined}
                  aria-label={`${k.en} (${lang.toUpperCase()})`}
                  className="w-full min-w-0 rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground focus:outline-none focus:ring-1 focus:ring-primary"
                />
              );
            }),
          ];
        })}
      </div>
    </div>
  );
}
