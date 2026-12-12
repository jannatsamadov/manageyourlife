import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Loader2, Puzzle } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/context/AuthContext";
import { toast } from "@/hooks/use-toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Ext = { version: string; email: string | null };
type Reply = { email: string | null; error: string | null };

// Settings card: the browser extension (#212). Its script on this page answers a "ping" with its version and who is
// signed in; "Connect" gets a one-time code from the server (ext-signin) and hands it to the extension, which makes
// its own session from it. The extension's "Saytla" button opens /settings#extension, which connects by itself.
export default function ExtensionCard() {
  const { user } = useAuth();
  const [ext, setExt] = useState<Ext | "missing" | null>(null);
  const [busy, setBusy] = useState(false);
  const waiting = useRef<((r: Reply) => void) | null>(null);
  const autoDone = useRef(false);
  const post = (data: Record<string, unknown>) => window.postMessage({ source: "myl-app", ...data }, window.location.origin);

  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      if (e.source !== window || e.origin !== window.location.origin || e.data?.source !== "myl-ext") return;
      if (e.data.type === "hello") setExt({ version: String(e.data.version ?? ""), email: e.data.email ?? null });
      if (e.data.type === "signed-in") waiting.current?.({ email: e.data.email ?? null, error: e.data.error ?? null });
    };
    window.addEventListener("message", onMessage);
    post({ type: "ping" });
    const t = setTimeout(() => setExt((x) => x ?? "missing"), 1500);
    return () => {
      window.removeEventListener("message", onMessage);
      clearTimeout(t);
    };
  }, []);

  const connect = useCallback(async () => {
    setBusy(true);
    try {
      const { data, error } = await supabase.functions.invoke<{ token_hash: string }>("ext-signin", { body: {} });
      if (error || !data?.token_hash) throw new Error(error?.message ?? "No code");
      const reply = await new Promise<Reply>((resolve) => {
        waiting.current = resolve;
        setTimeout(() => resolve({ email: null, error: "The extension did not answer" }), 10_000);
        post({ type: "signin", token_hash: data.token_hash });
      });
      waiting.current = null;
      if (reply.error || !reply.email) throw new Error(reply.error ?? "Not signed in");
      setExt((x) => (x && x !== "missing" ? { ...x, email: reply.email } : x));
      toast({ title: "Extension connected", description: reply.email });
    } catch (e: any) {
      toast({ title: "Failed", description: e.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  }, []);

  const connected = !!ext && ext !== "missing" && !!user?.email && ext.email === user.email;

  // Opened from the extension's "Saytla" button: connect at once.
  useEffect(() => {
    if (autoDone.current || window.location.hash !== "#extension" || !ext || ext === "missing") return;
    autoDone.current = true;
    document.getElementById("extension")?.scrollIntoView({ block: "center" });
    if (!connected) connect();
    window.history.replaceState(null, "", window.location.pathname);
  }, [ext, connected, connect]);

  const disconnect = () => {
    post({ type: "signout" });
    setExt((x) => (x && x !== "missing" ? { ...x, email: null } : x));
  };

  return (
    <div id="extension" className="space-y-4 glass-card p-6">
      <div className="flex items-center gap-3">
        <Puzzle className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold text-foreground">Browser extension</h3>
        {ext && ext !== "missing" && (
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <span className={`h-2.5 w-2.5 rounded-full ${connected ? "bg-green-500" : "bg-muted-foreground/40"}`} />
            v{ext.version}
          </span>
        )}
      </div>

      {!ext ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : ext === "missing" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="w-fit text-sm text-muted-foreground">Not installed</span>
          </TooltipTrigger>
          <TooltipContent>
            Fills forms and sends LinkedIn / Instagram / Facebook saves to the Inbox. Soon in Edge Add-ons and the Chrome Web Store; now: edge://extensions → Developer mode → Load unpacked
          </TooltipContent>
        </Tooltip>
      ) : connected ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2 text-sm text-muted-foreground">
            <Check className="h-4 w-4 text-green-500" />
            {ext.email}
          </span>
          <button
            onClick={disconnect}
            className="rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground hover:border-destructive/40 hover:text-destructive"
          >
            Disconnect
          </button>
        </div>
      ) : (
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              onClick={connect}
              disabled={busy}
              className="flex w-fit items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Puzzle className="h-4 w-4" />}
              Connect
            </button>
          </TooltipTrigger>
          <TooltipContent>
            {ext.email ? `The extension is signed in as ${ext.email}; sign it in as ${user?.email ?? "you"}` : "Sign the extension in with this account, no password"}
          </TooltipContent>
        </Tooltip>
      )}
    </div>
  );
}
