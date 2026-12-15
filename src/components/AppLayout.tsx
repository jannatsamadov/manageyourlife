import { NavLink, useLocation } from "react-router-dom";
import { Calendar, Settings, LogOut, StickyNote, Trash2, Orbit, ListChecks, Wallet, FolderOpen } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import ChatPanel from "@/components/ChatPanel";
import ItemDrawer from "@/features/items/ItemDrawer";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

const navItems = [
  { title: "Schedule", path: "/", icon: Calendar },
  { title: "Tasks", path: "/tasks", icon: ListChecks },
  { title: "Strategy", path: "/strategy", icon: Orbit },
  { title: "Money", path: "/money", icon: Wallet },
  { title: "Notes", path: "/notes", icon: StickyNote },
  { title: "Documents", path: "/documents", icon: FolderOpen }, // the laptop's Documents folder, apart from Notes
  { title: "Trash", path: "/trash", icon: Trash2 },
];
// Settings and the profile: one page, at the bottom of the menu (owner, 2026-12-15).

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  const { signOut } = useAuth();

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex min-h-screen bg-background">
        <aside className="fixed inset-y-0 left-0 z-50 flex w-14 lg:w-64 flex-col border-r border-border bg-sidebar">
          <nav className="flex-1 space-y-1 p-2 lg:p-4 pt-4">
            {navItems.map((item) => (
              <Tooltip key={item.path}>
                <TooltipTrigger asChild>
                  <NavLink
                    to={item.path}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-2.5 lg:px-3 py-2.5 text-sm font-medium transition-colors justify-center lg:justify-start",
                      location.pathname === item.path
                        ? "bg-primary/10 text-primary"
                        : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                    )}
                  >
                    <item.icon className="h-4 w-4 shrink-0" />
                    <span className="hidden lg:block">{item.title}</span>
                  </NavLink>
                </TooltipTrigger>
                <TooltipContent side="right" className="lg:hidden">
                  {item.title}
                </TooltipContent>
              </Tooltip>
            ))}
          </nav>

          <div className="space-y-1 border-t border-border p-2 lg:p-4">
            <Tooltip>
              <TooltipTrigger asChild>
                <NavLink
                  to="/settings"
                  className={cn(
                    "flex items-center gap-3 rounded-lg px-2.5 lg:px-3 py-2.5 text-sm font-medium transition-colors justify-center lg:justify-start",
                    location.pathname === "/settings"
                      ? "bg-primary/10 text-primary"
                      : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
                  )}
                >
                  <Settings className="h-4 w-4 shrink-0" />
                  <span className="hidden lg:block">Settings</span>
                </NavLink>
              </TooltipTrigger>
              <TooltipContent side="right">
                Settings and profile
              </TooltipContent>
            </Tooltip>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  onClick={signOut}
                  className="flex w-full items-center gap-3 rounded-lg px-2.5 lg:px-3 py-2.5 text-sm font-medium text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground transition-colors justify-center lg:justify-start"
                >
                  <LogOut className="h-4 w-4 shrink-0" />
                  <span className="hidden lg:block">Sign Out</span>
                </button>
              </TooltipTrigger>
              <TooltipContent side="right" className="lg:hidden">
                Sign Out
              </TooltipContent>
            </Tooltip>
          </div>
        </aside>

        <div className="flex flex-1 flex-col pl-14 lg:pl-64">
          <main className="flex-1 overflow-y-auto p-4 lg:p-8">
            {children}
          </main>
        </div>

        <ChatPanel />
        <ItemDrawer />
      </div>
    </TooltipProvider>
  );
}
