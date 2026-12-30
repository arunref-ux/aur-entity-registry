import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";
import type { Permission } from "@/domain/access";
import { usePermissions } from "@/hooks/use-api";
import { cn } from "@/lib/utils";
import { ErrorState, LoadingState } from "./states";
import { ApiError } from "@/contracts/api";

export function PageHeader({
  title,
  section,
  parent,
  description,
  actions,
}: {
  title: string;
  section: string;
  parent?: ReactNode;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <header className="mb-4">
      <nav aria-label="Breadcrumb" className="mb-1.5">
        <ol className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground [&_a]:underline-offset-2 [&_a:hover]:underline">
          <li>
            <Link to="/">Entity Registry</Link>
          </li>
          {[section, parent, title].filter(Boolean).map((item, i, all) => (
            <li key={i} className="flex items-center gap-1">
              <ChevronRight className="size-3" aria-hidden />
              <span aria-current={i === all.length - 1 ? "page" : undefined}>{item}</span>
            </li>
          ))}
        </ol>
      </nav>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
          {description && <p className="mt-0.5 text-sm text-muted-foreground">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}

export function Panel({
  title,
  actions,
  children,
  className,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={cn("rounded-md border border-border bg-card", className)}
      aria-label={title}
    >
      {title && (
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function DetailList({
  items,
  className,
}: {
  items: { label: string; value: ReactNode }[];
  className?: string;
}) {
  return (
    <dl className={cn("grid gap-x-6 gap-y-3 sm:grid-cols-2", className)}>
      {items.map((item) => (
        <div key={item.label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{item.label}</dt>
          <dd className="mt-0.5 break-words text-sm">{item.value ?? "Not available"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Direct-route protection. Services repeat the check, so this only decides what to render. */
export function RequirePermission({
  permission,
  children,
}: {
  permission: Permission;
  children: ReactNode;
}) {
  const { can, isLoading, error, retry } = usePermissions();
  if (isLoading) return <LoadingState label="Checking access" />;
  if (error) return <ErrorState error={error} onRetry={() => void retry()} />;
  if (!can(permission))
    return (
      <Panel>
        <ErrorState
          error={
            new ApiError(
              "ACCESS_DENIED",
              "The current user is not entitled to this page. Choose another persona under Simulation.",
            )
          }
        />
      </Panel>
    );
  return children;
}
