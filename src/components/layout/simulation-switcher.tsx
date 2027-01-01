import { useNavigate } from "@tanstack/react-router";
import { FlaskConical } from "lucide-react";
import { useId, useState } from "react";
import { InlineError } from "@/components/common/states";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { RoleCode } from "@/domain/access";
import { formatDateTime } from "@/domain/time";
import { useCurrentUser, useSimulation } from "@/hooks/use-simulation";

export function ContextSelectors() {
  const { snapshot, apply } = useSimulation();
  const navigate = useNavigate();
  const [error, setError] = useState<unknown>(null);
  const id = useId();
  const change = async (input: { tenantId?: string; userId?: string }) => {
    setError(null);
    try {
      const next = await apply((s) => s.switchContext(input));
      const role: RoleCode | undefined = next.users.find((u) => u.id === next.state.userId)?.role;
      // Leave the page: its address may name a record of the previous tenant.
      await navigate({
        to: role === "INTERNAL_DEVELOPER" ? "/simulation-settings" : "/",
        replace: true,
      });
    } catch (cause) {
      setError(cause);
    }
  };
  return (
    <div className="space-y-3">
      <div>
        <label htmlFor={`${id}-tenant`} className="mb-1 block text-xs text-muted-foreground">
          Simulated tenant
        </label>
        <Select
          value={snapshot.state.tenantId}
          onValueChange={(tenantId) => void change({ tenantId })}
        >
          <SelectTrigger id={`${id}-tenant`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {snapshot.tenants.map((t) => (
              <SelectItem key={t.id} value={t.id}>
                {t.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div>
        <label htmlFor={`${id}-user`} className="mb-1 block text-xs text-muted-foreground">
          Simulated user
        </label>
        <Select value={snapshot.state.userId} onValueChange={(userId) => void change({ userId })}>
          <SelectTrigger id={`${id}-user`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {snapshot.users
              .filter((u) => !u.id.startsWith("demo-"))
              .map((u) => (
                <SelectItem key={u.id} value={u.id}>
                  {u.name} · {u.roleLabel}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
      </div>
      <InlineError error={error} />
    </div>
  );
}

export function SimulationSwitcher() {
  const { snapshot, apply } = useSimulation();
  const { user } = useCurrentUser();
  const { outages, now } = snapshot.state;
  const down = Object.values(outages).some(Boolean);
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className="border-dashed border-warning/60 bg-warning-soft text-warning shadow-none hover:bg-warning-soft hover:text-warning"
        >
          <FlaskConical aria-hidden />
          Simulation
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[22rem]" key={snapshot.state.epoch}>
        <p className="text-sm font-semibold">Simulated context</p>
        <p className="mb-3 mt-0.5 text-xs text-muted-foreground">
          Development facility. This is not sign-in and has no production equivalent.
        </p>
        <ContextSelectors />
        <p className="mt-3 text-xs text-muted-foreground">
          Simulation time: {formatDateTime(now)} IST
          {user.delegation && (
            <>
              <br />
              Delegation: {formatDateTime(user.delegation.validFrom)} to{" "}
              {formatDateTime(user.delegation.validUntil)}
            </>
          )}
        </p>
        {down && (
          <Button
            variant="outline"
            size="sm"
            className="mt-3 w-full"
            onClick={() => void apply((s) => s.restoreServices())}
          >
            Restore unavailable services
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
