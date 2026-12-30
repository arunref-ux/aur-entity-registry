import type { Option } from "@/components/common/filters";
import { useApi, usePermissions } from "./use-api";

/** Filter choices taken from the records the current user may see. */
export function useFilterOptions() {
  const { can } = usePermissions();
  const instances = useApi(["instances"], (s) => s.connectorRegistry.listSourceInstances(), {
    enabled: can("source.view"),
  });
  const types = useApi(["entity-types"], (s) => s.entityRegistry.listEntityTypes(), {
    enabled: can("entityType.view"),
  });
  const list = instances.data ?? [];
  const unique = (values: string[]): Option[] =>
    [...new Set(values)].map((value) => ({ value, label: value }));
  return {
    applications: unique(list.map((i) => i.applicationName)),
    instancesFor: (application: string): Option[] =>
      list
        .filter((i) => !application || i.applicationName === application)
        .map((i) => ({ value: i.id, label: i.instanceName })),
    namespacesFor: (instanceId: string): Option[] =>
      unique(
        list.filter((i) => !instanceId || i.id === instanceId).map((i) => i.companyOrNamespace),
      ),
    entityTypes: (types.data ?? []).map((t) => ({ value: t.code, label: t.displayName })),
  };
}
