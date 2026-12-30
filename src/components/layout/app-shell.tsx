import { Link } from "@tanstack/react-router";
import { Bell, CircleHelp, Menu } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { useApi, usePermissions } from "@/hooks/use-api";
import { useCurrentUser, useSimulation } from "@/hooks/use-simulation";
import { readSidebarCollapsed, saveSidebarCollapsed } from "@/services/preferences";
import { NavigationMenu, Sidebar } from "./sidebar";
import { SimulationSwitcher } from "./simulation-switcher";

/** Number of records that need a reviewer, linked to the queue itself. */
function ReviewIndicator() {
  const { data } = useApi(["review-indicator"], (s) =>
    s.entityMapping.listMappings({ pageSize: 1 }),
  );
  const count = data ? data.counts.SUGGESTED + data.counts.CONFLICT : 0;
  return (
    <Button asChild variant="ghost" size="icon-sm" className="relative">
      <Link
        to="/mapping"
        search={{ mappingStatus: data?.counts.CONFLICT ? "CONFLICT" : "SUGGESTED" }}
        aria-label={`${count} mappings need review`}
        title={`${count} mappings need review`}
      >
        <Bell aria-hidden />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-danger px-1 text-[10px] font-medium text-destructive-foreground">
            {count}
          </span>
        )}
      </Link>
    </Button>
  );
}

function Header() {
  const { user, tenant } = useCurrentUser();
  const { can } = usePermissions();
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-card px-3 md:px-4">
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetTrigger asChild>
          <Button variant="ghost" size="icon-sm" className="md:hidden" aria-label="Open navigation">
            <Menu aria-hidden />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" className="w-64 p-0 pt-10" aria-describedby={undefined}>
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <NavigationMenu onNavigate={() => setMenuOpen(false)} />
        </SheetContent>
      </Sheet>
      <Link to="/" className="flex min-w-0 items-baseline gap-2 whitespace-nowrap">
        <span className="hidden text-sm font-semibold text-primary sm:inline">Aurumi</span>
        <span className="truncate text-sm font-semibold sm:border-l sm:border-border sm:pl-2">
          Entity Registry
        </span>
      </Link>
      <div className="ml-auto flex items-center gap-1.5 md:gap-3">
        <div className="hidden text-right text-xs leading-tight md:block">
          <p className="font-medium" data-testid="current-tenant">
            {tenant.name}
          </p>
          <p className="text-muted-foreground" data-testid="current-user">
            {user.name} · {user.roleLabel}
          </p>
        </div>
        <SimulationSwitcher />
        {can("mapping.view") && <ReviewIndicator />}
        {can("reference.view") && (
          <Button asChild variant="ghost" size="icon-sm">
            <Link
              to="/implementation-reference"
              aria-label="Open Implementation Reference"
              title="Implementation Reference"
            >
              <CircleHelp aria-hidden />
            </Link>
          </Button>
        )}
      </div>
    </header>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { snapshot } = useSimulation();
  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const toggle = () => {
    saveSidebarCollapsed(!collapsed);
    setCollapsed(!collapsed);
  };
  return (
    <div className="min-h-screen">
      <a
        href="#main"
        className="sr-only z-50 rounded-md bg-card px-3 py-2 text-sm focus:not-sr-only focus:absolute focus:left-3 focus:top-2"
      >
        Skip to content
      </a>
      <Header />
      <div className="flex">
        <Sidebar collapsed={collapsed} onToggle={toggle} />
        {/* A new epoch remounts the page, so no drawer or form survives a context switch. */}
        <main
          id="main"
          key={snapshot.state.epoch}
          className="mx-auto min-w-0 max-w-[1500px] flex-1 p-4 md:p-5"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
