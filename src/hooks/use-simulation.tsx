import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { StartupError, StartupScreen } from "@/components/common/states";
import type { Services, SimulationSnapshot } from "@/contracts/services";
import { ROLE_PERMISSIONS } from "@/domain/access";
import { loadServices } from "@/services";

interface SimulationContextValue {
  services: Services;
  snapshot: SimulationSnapshot;
  /** Runs a simulation change and discards everything loaded under the previous context. */
  apply: (
    change: (s: Services["simulation"]) => Promise<SimulationSnapshot>,
  ) => Promise<SimulationSnapshot>;
  /** Changes with every tenant, persona or settings change. */
  currentEpoch: () => number;
}

const SimulationContext = createContext<SimulationContextValue | null>(null);
const CHANNEL = "aurumi-er:context";

export function SimulationProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [services, setServices] = useState<Services | null>(null);
  const [snapshot, setSnapshot] = useState<SimulationSnapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const epoch = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);

  const adopt = useCallback(
    (next: SimulationSnapshot) => {
      epoch.current = next.state.epoch;
      void queryClient.cancelQueries();
      queryClient.clear();
      setSnapshot(next);
    },
    [queryClient],
  );

  useEffect(() => {
    let active = true;
    loadServices()
      .then(async (loaded) => {
        const first = await loaded.simulation.getSnapshot();
        if (!active) return;
        setServices(loaded);
        adopt(first);
      })
      .catch((cause: unknown) => {
        if (active) setError(cause instanceof Error ? cause.message : "Saved data is unavailable.");
      });
    return () => {
      active = false;
    };
  }, [adopt]);

  // Tabs share one stored context, so a switch in one tab must clear the others too.
  useEffect(() => {
    if (!services || typeof BroadcastChannel === "undefined") return;
    const bus = new BroadcastChannel(CHANNEL);
    channel.current = bus;
    bus.onmessage = () => void services.simulation.getSnapshot().then(adopt);
    return () => {
      channel.current = null;
      bus.close();
    };
  }, [services, adopt]);

  const value = useMemo(
    () =>
      services && snapshot
        ? {
            services,
            snapshot,
            currentEpoch: () => epoch.current,
            apply: async (change: (s: Services["simulation"]) => Promise<SimulationSnapshot>) => {
              const next = await change(services.simulation);
              adopt(next);
              channel.current?.postMessage("changed");
              return next;
            },
          }
        : null,
    [services, snapshot, adopt],
  );

  if (error) return <StartupError message={error} />;
  if (!value) return <StartupScreen />;
  return <SimulationContext.Provider value={value}>{children}</SimulationContext.Provider>;
}

export function useSimulation(): SimulationContextValue {
  const value = useContext(SimulationContext);
  if (!value) throw new Error("useSimulation must be used inside SimulationProvider.");
  return value;
}

export function useCurrentUser() {
  const { snapshot } = useSimulation();
  const user = snapshot.users.find((u) => u.id === snapshot.state.userId);
  const tenant = snapshot.tenants.find((t) => t.id === snapshot.state.tenantId);
  if (!user || !tenant) throw new Error("The simulated context is incomplete.");
  return {
    user,
    tenant,
    canConfigureSimulation: ROLE_PERMISSIONS[user.role].includes("simulation.configure"),
  };
}
