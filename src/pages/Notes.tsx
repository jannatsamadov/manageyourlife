// Notes (P-57): one notes system — the Markdown files of the vault (the same files Obsidian edits on the laptop),
// as a list or a gallery. Loaded on demand. The laptop's Documents folder is its own page (Documents.tsx); a link to a
// note there (?open= / ?folder=) goes on to that page.
import { lazy, Suspense } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { inDocs } from "@/lib/vault";

const VaultView = lazy(() => import("@/components/vault/VaultView"));

export default function Notes() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const target = params.get("open") ?? params.get("folder");
  if (target && inDocs(target)) return <Navigate to={`/documents${search}`} replace />;
  return (
    <div className="mx-auto max-w-6xl animate-fade-in">
      <Suspense fallback={<div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>}>
        <VaultView />
      </Suspense>
    </div>
  );
}
