import { AlertTriangle, Inbox, Loader2, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/contracts/api";

export function StartupScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="size-4 animate-spin" aria-hidden />
      <span role="status">Opening Entity Registry…</span>
    </div>
  );
}

export function StartupError({ message }: { message: string }) {
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <div className="max-w-lg rounded-md border border-border bg-card p-6" role="alert">
        <h1 className="text-lg font-semibold">Saved simulation data could not be opened</h1>
        <p className="mt-2 text-sm text-muted-foreground">{message}</p>
        <Button className="mt-4" onClick={() => window.location.reload()}>
          Try again
        </Button>
      </div>
    </main>
  );
}

function Notice({
  icon,
  title,
  children,
  action,
}: {
  icon: ReactNode;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="text-muted-foreground [&_svg]:size-5">{icon}</span>
      <p className="mt-3 text-sm font-medium">{title}</p>
      {children && <div className="mt-1 max-w-md text-sm text-muted-foreground">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function LoadingState({ label = "Loading" }: { label?: string }) {
  return (
    <div
      className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"
      role="status"
    >
      <Loader2 className="size-4 animate-spin" aria-hidden />
      {label}…
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <Notice icon={<Inbox aria-hidden />} title={title}>
      {children}
    </Notice>
  );
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const api = error instanceof ApiError ? error : null;
  const denied = api?.code === "ACCESS_DENIED";
  return (
    <div role="alert">
      <Notice
        icon={denied ? <Lock aria-hidden /> : <AlertTriangle aria-hidden />}
        title={denied ? "Access denied" : (api?.message ?? "Something went wrong")}
        action={
          !denied && onRetry ? (
            <Button variant="outline" size="sm" onClick={onRetry}>
              Try again
            </Button>
          ) : undefined
        }
      >
        {denied && <p>{api.message}</p>}
        {api?.requestId && (
          <p className="mt-2 font-mono text-xs">
            {api.status} · {api.requestId.slice(0, 12)}
          </p>
        )}
      </Notice>
    </div>
  );
}

/** Inline failure for forms and drawers. */
export function InlineError({ error }: { error: unknown }) {
  if (!error) return null;
  return (
    <p role="alert" className="rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
      {error instanceof Error ? error.message : "Something went wrong."}
    </p>
  );
}
