// The signed-in person's profile row (P-70 item 10, T-113; table `profiles`): the birth date (Chronos Timer, forms)
// and the form profile (#216: the az / en values the browser extension fills forms with). The birth date used to
// live in this browser's settings — handed over to the profile once, then dropped there.
import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { dropOldBirthdate, oldBirthdate } from "@/lib/settings";

// { az: { first_name: "…", … }, en: { … } } — keys of extension/keys.js; never ID card / FİN / passport numbers.
export type FormProfile = { az?: Record<string, string>; en?: Record<string, string> };
export type Profile = { birth_date: string | null; form_profile: FormProfile };

export function useProfile() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const key = ["profile", user?.id];

  const query = useQuery({
    queryKey: key,
    enabled: !!user,
    queryFn: async (): Promise<Profile> => {
      const { data, error } = await supabase.from("profiles").select("birth_date, form_profile").eq("user_id", user!.id).maybeSingle();
      if (error) throw error;
      return { birth_date: data?.birth_date ?? null, form_profile: (data?.form_profile ?? {}) as FormProfile };
    },
  });

  const save = useMutation({
    // Only the columns given change (an upsert updates the columns it sends).
    mutationFn: async (p: Partial<Profile>) => {
      const { error } = await supabase.from("profiles").upsert({ user_id: user!.id, ...p }, { onConflict: "user_id" });
      if (error) throw error;
      return p;
    },
    onSuccess: (p) => qc.setQueryData<Profile>(key, (old) => ({ birth_date: null, form_profile: {}, ...old, ...p })),
  });

  // the birth date from the old settings, once
  const loaded = query.data;
  useEffect(() => {
    const old = oldBirthdate();
    if (!loaded || !old) return;
    if (loaded.birth_date) dropOldBirthdate();
    else save.mutateAsync({ birth_date: old }).then(dropOldBirthdate, () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  return { profile: query.data, loading: query.isLoading, save: save.mutateAsync };
}
