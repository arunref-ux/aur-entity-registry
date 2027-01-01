import type { AccessControlService, ImplementationReferenceService } from "@/contracts/services";
import type { SimulationRuntime } from "../runtime";
import { authorise } from "./access-control";

export const REFERENCE_VERSION = "Entity Registry v1.0 — Phase 2B.1";

export function createImplementationReference(
  runtime: SimulationRuntime,
  access: AccessControlService,
): ImplementationReferenceService {
  return {
    getReference: (options) =>
      runtime.call(options, async (_ctx, downstream) => {
        await authorise(access, "reference.view", downstream);
        const [{ default: markdown }, state] = await Promise.all([
          import("../../../docs/implementation-reference.md?raw"),
          runtime.state(),
        ]);
        return { version: REFERENCE_VERSION, markdown, docStudioUrl: state.docStudioUrl };
      }),
  };
}
