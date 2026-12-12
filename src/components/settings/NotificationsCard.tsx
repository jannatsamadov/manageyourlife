import { useCallback, useEffect, useState } from "react";
import { Bell, BellOff, Loader2, Send } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/hooks/use-toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { disablePush, enablePush, pushState, testPush, type PushState } from "@/lib/push";

const TIP: Record<PushState, string> = {
  on: "This device gets the daily message (09:00): late, due today, next 3 days, your tasks",
  off: "Daily message (09:00) as a notification on this device, even with the app closed",
  blocked: "Notifications are blocked for this site: allow them in the browser's site settings",
  unsupported: "Not in this browser. iPhone: Share → Add to Home Screen, then open the app from there",
};

// Settings card: Web Push on this device (#20). Telegram (its own card) gets the same daily message.
export default function NotificationsCard() {
  const [state, setState] = useState<PushState | null>(null);
  const [devices, setDevices] = useState(0);
  const [busy, setBusy] = useState<"switch" | "test" | null>(null);

  const load = useCallback(async () => {
    setState(await pushState().catch(() => "off" as const));
    const { count } = await supabase.from("push_subscriptions").select("id", { count: "exact", head: true });
    setDevices(count ?? 0);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (kind: NonNullable<typeof busy>, job: () => Promise<void>) => {
    setBusy(kind);
    try {
      await job();
    } catch (e: any) {
      toast({ title: "Failed", description: e.message, variant: "destructive" });
    } finally {
      setBusy(null);
      load();
    }
  };

  const toggle = () => run("switch", async () => {
    const next = state === "on" ? await disablePush() : await enablePush();
    if (next === "blocked") toast({ title: "Blocked", description: TIP.blocked, variant: "destructive" });
  });
  const test = () => run("test", async () => {
    const n = await testPush();
    toast({ title: n ? "Sent" : "Not sent", description: n ? undefined : "No device took it", variant: n ? undefined : "destructive" });
  });

  const button = "flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm text-foreground hover:border-primary/40 hover:text-primary disabled:opacity-50";

  return (
    <div className="space-y-4 glass-card p-6">
      <div className="flex items-center gap-3">
        <Bell className="h-5 w-5 text-primary" />
        <h3 className="text-lg font-semibold text-foreground">Notifications</h3>
        {state && (
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="flex items-center gap-2 text-sm text-muted-foreground">
                <span className={`h-2.5 w-2.5 rounded-full ${state === "on" ? "bg-green-500" : state === "blocked" ? "bg-destructive" : "bg-muted-foreground/40"}`} />
                {devices > 0 ? `${devices} device${devices === 1 ? "" : "s"}` : ""}
              </span>
            </TooltipTrigger>
            <TooltipContent>{TIP[state]}</TooltipContent>
          </Tooltip>
        )}
      </div>

      {!state ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : state === "unsupported" || state === "blocked" ? (
        <Tooltip>
          <TooltipTrigger asChild>
            <span className="flex w-fit items-center gap-2 text-sm text-muted-foreground">
              <BellOff className="h-4 w-4" />
              {state === "blocked" ? "Blocked" : "Not here"}
            </span>
          </TooltipTrigger>
          <TooltipContent>{TIP[state]}</TooltipContent>
        </Tooltip>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={toggle}
                disabled={!!busy}
                className={state === "on" ? button : "flex items-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50"}
              >
                {busy === "switch" ? <Loader2 className="h-4 w-4 animate-spin" /> : state === "on" ? <BellOff className="h-4 w-4" /> : <Bell className="h-4 w-4" />}
                {state === "on" ? "Turn off" : "Turn on"}
              </button>
            </TooltipTrigger>
            <TooltipContent>{TIP[state]}</TooltipContent>
          </Tooltip>
          {state === "on" && (
            <Tooltip>
              <TooltipTrigger asChild>
                <button onClick={test} disabled={!!busy} className={button}>
                  {busy === "test" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  Test
                </button>
              </TooltipTrigger>
              <TooltipContent>Send today's message to your devices now</TooltipContent>
            </Tooltip>
          )}
        </div>
      )}
    </div>
  );
}
