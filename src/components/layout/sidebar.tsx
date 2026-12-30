import { Link } from "@tanstack/react-router";
import { PanelLeftClose, PanelLeftOpen } from "lucide-react";
import { useCurrentUser } from "@/hooks/use-simulation";
import { usePermissions } from "@/hooks/use-api";
import { cn } from "@/lib/utils";
import { NAVIGATION } from "./navigation";

export function NavigationMenu({
  collapsed = false,
  onNavigate,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
}) {
  const { can } = usePermissions();
  const { canConfigureSimulation } = useCurrentUser();
  return (
    <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-3">
      {NAVIGATION.map(({ section, items }) => {
        // Settings stay reachable during a simulated Access Control outage.
        const visible = items.filter((i) =>
          i.permission === "simulation.configure" ? canConfigureSimulation : can(i.permission),
        );
        if (visible.length === 0) return null;
        return (
          <div key={section} className="mb-4">
            <p
              className={cn(
                "mb-1 px-2 text-[11px] font-medium text-muted-foreground",
                collapsed && "sr-only",
              )}
            >
              {section}
            </p>
            <ul className="space-y-0.5">
              {visible.map(({ to, label, icon: Icon }) => (
                <li key={to}>
                  <Link
                    to={to}
                    {...(onNavigate ? { onClick: onNavigate } : {})}
                    activeOptions={{ exact: to === "/", includeSearch: false }}
                    title={collapsed ? label : undefined}
                    aria-label={label}
                    className={cn(
                      "flex h-8 items-center gap-2.5 rounded-md px-2 text-[13px] hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring data-[status=active]:bg-accent data-[status=active]:font-medium data-[status=active]:text-accent-foreground",
                      collapsed && "justify-center",
                    )}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden />
                    {!collapsed && <span className="truncate">{label}</span>}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </nav>
  );
}

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const Icon = collapsed ? PanelLeftOpen : PanelLeftClose;
  return (
    <aside
      className={cn(
        "sticky top-14 hidden h-[calc(100vh-3.5rem)] shrink-0 flex-col border-r border-sidebar-border bg-sidebar md:flex",
        collapsed ? "w-14" : "w-56",
      )}
    >
      <NavigationMenu collapsed={collapsed} />
      <button
        type="button"
        onClick={onToggle}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!collapsed}
        className={cn(
          "flex h-10 cursor-pointer items-center gap-2.5 border-t border-sidebar-border px-4 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring",
          collapsed && "justify-center px-0",
        )}
      >
        <Icon className="size-4" aria-hidden />
        {!collapsed && "Collapse"}
      </button>
    </aside>
  );
}
