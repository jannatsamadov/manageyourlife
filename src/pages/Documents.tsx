// Documents (owner, 2026-12-15: "notes ayrıdı docs ayrı"): the laptop's Documents folder — publications, papers for
// forms and the rest — with its notes and files, apart from Notes. The same view as Notes, loaded on demand.
import { lazy, Suspense } from "react";
import { Loader2 } from "lucide-react";

const VaultView = lazy(() => import("@/components/vault/VaultView"));

export default function Documents() {
  return (
    <div className="mx-auto max-w-6xl animate-fade-in">
      <Suspense fallback={<div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>}>
        <VaultView section="documents" />
      </Suspense>
    </div>
  );
}
