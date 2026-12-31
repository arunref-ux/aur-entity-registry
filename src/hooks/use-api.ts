import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError, type ApiResponse } from "@/contracts/api";
import type { Services } from "@/contracts/services";
import type { Permission } from "@/domain/access";
import { useSimulation } from "./use-simulation";

/** Read through a service. The epoch in the key keeps every context's results apart (AC-24). */
export function useApi<T>(
  key: readonly unknown[],
  request: (services: Services) => Promise<ApiResponse<T>>,
  options: { enabled?: boolean; keepPrevious?: boolean } = {},
) {
  const { services, snapshot } = useSimulation();
  return useQuery({
    queryKey: [snapshot.state.epoch, ...key],
    queryFn: async () => (await request(services)).data,
    enabled: options.enabled ?? true,
    retry: false,
    refetchOnWindowFocus: false,
    ...(options.keepPrevious ? { placeholderData: keepPreviousData } : {}),
  });
}

/** Change data through a service, then refresh everything derived from it. */
export function useCommand<TInput, TResult>(
  command: (services: Services, input: TInput) => Promise<ApiResponse<TResult>>,
  options: { success: string | ((result: TResult) => string); onSuccess?: (r: TResult) => void },
) {
  const { services, currentEpoch } = useSimulation();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: TInput) => {
      const epoch = currentEpoch();
      const response = await command(services, input);
      return { data: response.data, epoch };
    },
    onSuccess: async ({ data, epoch }) => {
      if (epoch !== currentEpoch()) return;
      toast.success(typeof options.success === "string" ? options.success : options.success(data));
      options.onSuccess?.(data);
      await queryClient.invalidateQueries();
    },
    onError: (error) => {
      // Refresh so the screen shows the version that won.
      if (error instanceof ApiError && error.code === "STALE_REVISION") {
        toast.error(error.message);
        void queryClient.invalidateQueries();
      }
    },
  });
}

export function usePermissions() {
  const query = useApi(["permissions"], (s) => s.accessControl.getEffectivePermissions());
  const granted: readonly Permission[] = query.data ?? [];
  return {
    can: (permission: Permission) => granted.includes(permission),
    isLoading: query.isPending,
    error: query.error,
    retry: query.refetch,
  };
}
